import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Asset, Keypair, Networks, rpc } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const background = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("next/server", () => ({
  after: (work: () => Promise<unknown>) => background.push(Promise.resolve().then(work)),
}));
// The contract is faked here; scripts/smoke-testnet.sh and the tip page exercise the real one.
const contract = vi.hoisted(() => ({
  tips: {} as Record<string, { status: number; expiry: bigint }>,
  releases: [] as string[],
  submit: async () => {},
}));
vi.mock("../lib/escrow", () => ({
  STATUS: { open: 0, released: 1, refunded: 2 },
  readTip: async (_config: unknown, _contract: string, id: string) =>
    contract.tips[id] && { ...contract.tips[id] },
  buildRelease: async (_config: unknown, { tipId }: { tipId: string }) => ({
    tipId,
    sign: () => {},
    hash: () => new Uint8Array(32).fill(Number(tipId)),
  }),
  submitContractCall: async (_config: unknown, { tipId }: { tipId: string }) => {
    await contract.submit();
    contract.tips[tipId].status = 1;
    contract.releases.push(tipId);
  },
}));

import { POST } from "../app/api/github/route";
import { findWallet, listUnsettled, saveTip } from "../lib/db";

const SECRET = "test secret";
const repository = { name: "Hello", owner: { login: "Octo" } };
const address = Keypair.random().publicKey();
const later = BigInt(Math.floor(Date.now() / 1000) + 1_000);
let comments: { url: string; body: string }[];
let counter = 0;
let number: number; // a fresh pull request for every test

beforeEach(() => {
  number = ++counter;
  comments = [];
  Object.assign(contract, { tips: {}, releases: [], submit: async () => {} });
  const env = {
    STELLAR_NETWORK: "testnet", NETWORK_PASSPHRASE: Networks.TESTNET,
    HORIZON_URL: "https://horizon.test", RPC_URL: "https://rpc.test",
    CONTRACT_ID: Asset.native().contractId(Networks.TESTNET), DATABASE_PATH: ":memory:",
    KYAUTA_REPO: "octo/hello", KYAUTA_GITHUB_TOKEN: "token", WEBHOOK_SECRET: SECRET,
    ORACLE_SECRET: Keypair.random().secret(),
  };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    comments.push({ url, body: JSON.parse(String(init.body)).body });
    return Response.json({}, { status: 201 });
  });
  vi.spyOn(rpc.Server.prototype, "getTransaction").mockResolvedValue({ status: "SUCCESS" } as never);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function deliver(event: string, payload: unknown, signature?: string) {
  const body = JSON.stringify(payload);
  const valid = `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
  const response = await POST(
    new Request("http://app.test/api/github", {
      method: "POST", body,
      headers: { "x-github-event": event, "x-hub-signature-256": signature ?? valid },
    }),
  );
  await Promise.all(background.splice(0));
  return response.status;
}

const comment = (body: string, id: number, created_at = "2026-12-28T10:00:00Z", action = "created") =>
  deliver("issue_comment", {
    action, repository, issue: { number },
    comment: { body, created_at, user: { id, login: "ada" } },
  });
const merge = (merged = true) =>
  deliver("pull_request", { action: "closed", repository, pull_request: { number, merged } });

/** Record a tip; with a tipId it is held in escrow. */
function record(tipId?: string, note = "", expiry = later) {
  if (tipId) contract.tips[tipId] = { status: 0, expiry };
  saveTip({
    txHash: `${number}-${tipId ?? "now"}`, network: "testnet",
    target: { owner: "octo", repo: "hello", type: "pull", number },
    sender: address, recipient: address, stroops: 15_000_000n, note,
    escrow: tipId ? { contractId: "C", tipId: `${tipId}` } : undefined,
  });
}
const unsettled = () =>
  listUnsettled({ owner: "octo", repo: "hello", type: "pull", number }, "testnet").length;

test("accepts GitHub's documented signature and refuses everything else", async () => {
  vi.stubEnv("WEBHOOK_SECRET", "It's a Secret to Everybody");
  const send = async (signature?: string, body = "Hello, World!") =>
    (await POST(new Request("http://app.test/", {
      method: "POST", body, headers: signature ? { "x-hub-signature-256": signature } : {},
    }))).status;
  const good = "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17";
  expect(await send(good)).toBe(400); // signature accepted; the body just isn't JSON
  expect(await send(good, "Hello, World?")).toBe(401);
  expect(await send(good.replace("7571", "7572"))).toBe(401);
  expect(await send("sha256=")).toBe(401);
  expect(await send()).toBe(401);
  vi.stubEnv("WEBHOOK_SECRET", "");
  expect(await send(good)).toBe(500);
});

test("a forged merge releases nothing", async () => {
  record("1");
  const status = await deliver(
    "pull_request",
    { action: "closed", repository, pull_request: { number, merged: true } },
    `sha256=${"0".repeat(64)}`,
  );
  expect([status, contract.releases, comments]).toEqual([401, [], []]);
});

test("/wallet links the comment's author", async () => {
  expect(await comment(`/wallet ${address}\nthanks!`, 101)).toBe(202);
  expect(findWallet(101)).toBe(address);
  expect(comments[0].url).toContain(`/repos/Octo/Hello/issues/${number}/comments`);
  expect(comments[0].body).toContain(address);
});

test("an older or repeated /wallet delivery changes nothing", async () => {
  const newer = Keypair.random().publicKey();
  await comment(`/wallet ${newer}`, 102, "2026-12-28T11:00:00Z");
  await comment(`/wallet ${address}`, 102, "2026-12-28T10:00:00Z");
  await comment(`/wallet ${newer}`, 102, "2026-12-28T11:00:00Z");
  expect(findWallet(102)).toBe(newer);
  expect(comments).toHaveLength(1);
});

test("edited comments and ordinary comments are ignored", async () => {
  await comment(`/wallet ${address}`, 103, undefined, "edited");
  await comment(`please use /wallet ${address}`, 103);
  await comment(`/wallets ${address}`, 103);
  expect(findWallet(103)).toBeUndefined();
  expect(comments).toEqual([]);
});

test("bad addresses get a helpful reply, and secret keys are never repeated", async () => {
  await comment("/wallet GABC", 104);
  await comment("/wallet", 104);
  const secret = Keypair.random().secret();
  await comment(`/wallet ${secret}`, 104);
  expect(findWallet(104)).toBeUndefined();
  expect(comments.map((c) => /isn't a valid/.test(c.body))).toEqual([true, true, false]);
  expect(comments[2].body).toContain("secret key");
  expect(comments[2].body).not.toContain(secret);
});

test("a merge pays every escrow tip once, however often it is delivered", async () => {
  record("2");
  record("3");
  await Promise.all([merge(), merge()]);
  await merge();
  expect(contract.releases).toEqual(["2", "3"]);
  expect(comments).toHaveLength(4); // held in escrow + paid, for both tips
  expect(comments[1].body).toContain(`tx/${"02".repeat(32)}`);
  expect(unsettled()).toBe(0);
});

test("closing without merging, or expiring first, pays nothing", async () => {
  record("4");
  await merge(false);
  expect(contract.releases).toEqual([]);
  contract.tips["4"].expiry = 1n;
  await merge();
  expect(contract.releases).toEqual([]);
});

test("a failed release is retried, and doesn't block other tips", async () => {
  record("5");
  record("6");
  let calls = 0;
  contract.submit = async () => {
    if (++calls === 1) throw new Error("network down");
  };
  await merge();
  expect(contract.releases).toEqual(["6"]);
  await merge();
  expect(contract.releases).toEqual(["6", "5"]);
  expect(unsettled()).toBe(0);
});

test("if GitHub is down, tips are still paid and the comment is made later", async () => {
  record("7");
  const working = fetch;
  vi.stubGlobal("fetch", async () => new Response("", { status: 503 }));
  await merge();
  expect(contract.releases).toEqual(["7"]);
  vi.stubGlobal("fetch", working);
  await merge();
  expect(contract.releases).toEqual(["7"]);
  expect(comments).toHaveLength(2);
});

test("notes can't inject links or mentions", async () => {
  record(undefined, "`@everyone\n[free](https://evil.example)`");
  await merge();
  expect(comments[0].body).toContain("Note: `'@everyone [free](https://evil.example)'`");
});

test("other repositories are left alone", async () => {
  vi.stubEnv("KYAUTA_REPO", "octo/other");
  record("8");
  await merge();
  expect([contract.releases, comments]).toEqual([[], []]);
});

test("separately loaded copies of the server code still comment only once", async () => {
  // Next.js can load this code once per route, each with its own module state.
  const folder = mkdtempSync(join(tmpdir(), "kyauta-"));
  vi.stubEnv("DATABASE_PATH", join(folder, "test.db"));
  const load = async () => {
    vi.resetModules();
    return { ...(await import("../lib/settle")), ...(await import("../lib/db")) };
  };
  const [page, route] = [await load(), await load()];
  const target = { owner: "octo", repo: "hello", type: "pull" as const, number };
  contract.tips["9"] = { status: 0, expiry: later };
  route.saveTip({
    txHash: `${number}-copies`, network: "testnet", target, sender: address, recipient: address,
    stroops: 1n, note: "", escrow: { contractId: "C", tipId: "9" },
  });

  await Promise.all([page.settle(target, true), route.settle(target, true)]);
  expect(contract.releases).toEqual(["9"]);
  expect(comments).toHaveLength(2); // held in escrow + paid
  rmSync(folder, { recursive: true });
});
