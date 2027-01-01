// Run with: node --test extension/test/*.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const { amountProblem, signUrl, threadTips, feedStatus } = runInNewContext(
  `${read("tips.js")}; ({ amountProblem, signUrl, threadTips, feedStatus })`, { URL, URLSearchParams },
);

const page = "https://app.test/tip?owner=Octo&repo=Hello&type=pull&number=12";
const target = { owner: "octo", repo: "hello", type: "pull", number: 12 };
const recipient = `G${"A".repeat(55)}`;
const escrow = (chain, more) => ({
  contractId: "C1", tipId: "1", ...more,
  chain: { sender: "GSENDER", recipient, amount: "5", status: 0, expiry: 1, expired: false, ...chain },
});
const activity = (...tips) => ({ network: "testnet", tips });

test("the manifest uses the address in config.js (if not, run sync-url.mjs)", () => {
  const appUrl = /APP_URL = "([^"]+)"/.exec(read("config.js"))[1];
  const manifest = JSON.parse(read("manifest.json"));
  assert.deepEqual(manifest.host_permissions, [`${appUrl}/*`]);
  assert.deepEqual(manifest.content_scripts[1].matches, [`${appUrl}/tip*`]);
  assert.equal(manifest.permissions, undefined);
});

test("amounts follow the web app's rules", () => {
  for (const good of ["1", "0.5", "0.0000001", "12345678901"]) assert.equal(amountProblem(good), "", good);
  for (const bad of ["", "0", "0.0", "-1", "1.", ".5", "1e3", "0.00000001", "1,5", "123456789012"])
    assert.notEqual(amountProblem(bad), "", bad);
});

test("the signing address keeps the tip page and adds the request after #", () => {
  assert.equal(
    signUrl(page, { action: "tip", amount: "2.5", mode: "merge" }),
    `${page}#kyauta?action=tip&amount=2.5&mode=merge`,
  );
  assert.equal(signUrl(page, { action: "refund", amount: "9" }), `${page}#kyauta?action=refund`);
});

test("escrow tips are waiting, refundable, paid or refunded", () => {
  const status = (chain) => threadTips([escrow(chain)], activity(), page)[0].status;
  assert.equal(status({}), "escrow");
  assert.equal(status({ expired: true }), "refundable");
  assert.equal(status({ status: 1, expired: true }), "paid");
  assert.equal(status({ status: 2, expired: true }), "refunded");
  assert.equal(threadTips([{ contractId: "C1", tipId: "1" }], activity(), page)[0].status, "unknown");
});

test("tips link to the best transaction that is known for certain", () => {
  const made = { target, recipient, amount: "5", status: "escrow", txHash: "made" };
  const href = (escrows, feed) => threadTips(escrows, feed, page)[0].link.href;
  assert.match(href([escrow({ status: 1 }, { payoutTx: "payout" })], activity(made)), /testnet\/tx\/payout$/);
  assert.match(href([escrow()], activity(made)), /testnet\/tx\/made$/);
  assert.match(href([escrow()], activity()), /testnet\/contract\/C1$/);
  // Two equal tips: the feed can't tell which is which.
  assert.match(href([escrow(), escrow()], activity(made)), /contract\/C1$/);
  assert.match(href([escrow()], activity(made, made)), /contract\/C1$/);
});

test("direct tips come from the feed, for this thread only", () => {
  const sent = { target, recipient, amount: "1", status: "sent", txHash: "a" };
  const other = { ...sent, target: { ...target, number: 13 } };
  const issue = { ...sent, target: { ...target, type: "issue" } };
  const tips = threadTips([], activity(sent, other, issue), page);
  assert.equal(tips.length, 1);
  assert.match(tips[0].link.href, /tx\/a$/);
});

test("a feed tip becomes refundable after 30 days", () => {
  const day = 24 * 60 * 60 * 1000;
  const tip = { status: "escrow", at: 0 };
  assert.equal(feedStatus(tip, 29 * day), "escrow");
  assert.equal(feedStatus(tip, 31 * day), "refundable");
  assert.equal(feedStatus({ status: "sent", at: 0 }, 31 * day), "sent");
});
