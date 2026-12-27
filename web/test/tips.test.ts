import { Keypair, Networks } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { POST } from "../app/api/tips/route";
import { checkAmount, parseTarget, tipMemo, toStroops } from "../lib/tip";

const sender = Keypair.random().publicKey();
const recipient = Keypair.random().publicKey();
const target = { owner: "octo-org", repo: "hello", type: "pull" as const, number: 12 };

let counter = 0;
let claim: Record<string, unknown>;
let tx: Record<string, unknown>;
let operations: Record<string, unknown>[];

// Each test starts from a valid claim and the matching Horizon answers.
beforeEach(() => {
  vi.stubEnv("STELLAR_NETWORK", "testnet");
  vi.stubEnv("NETWORK_PASSPHRASE", Networks.TESTNET);
  vi.stubEnv("HORIZON_URL", "https://horizon.test");
  vi.stubEnv("DATABASE_PATH", ":memory:");

  const txHash = (++counter).toString(16).padStart(64, "0");
  claim = { target, sender, recipient, amount: "1.5", note: "Thanks!", txHash };
  const memo = Buffer.from(tipMemo(target, "Thanks!")).toString("base64");
  tx = { hash: txHash, successful: true, memo_type: "hash", memo };
  operations = [
    { type: "payment", from: sender, to: recipient, asset_type: "native", amount: "1.5000000" },
  ];
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json(url.endsWith("/operations") ? { _embedded: { records: operations } } : tx),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function post(body: unknown = claim) {
  const response = await POST(
    new Request("http://app.test/api/tips", { method: "POST", body: JSON.stringify(body) }),
  );
  return { status: response.status, body: await response.json() };
}

test("records a valid tip once and rejects a reused hash", async () => {
  expect((await post()).status).toBe(201);
  expect(await post()).toEqual({
    status: 409,
    body: { error: "This transaction has already been recorded." },
  });
});

test("records only one of two simultaneous requests", async () => {
  const results = await Promise.all([post(), post()]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
});

test("a rejected claim can be corrected and sent again", async () => {
  expect((await post({ ...claim, amount: "2" })).status).toBe(422);
  expect((await post()).status).toBe(201);
});

test.each([
  ["failed", () => (tx.successful = false), "failed on chain"],
  ["fee-bump", () => (tx.fee_bump_transaction = {}), "Fee-bump"],
  ["no memo", () => Object.assign(tx, { memo_type: "none", memo: undefined }), "not made for this"],
  ["other PR", () => (claim.target = { ...target, number: 13 }), "not made for this"],
  ["issue, not PR", () => (claim.target = { ...target, type: "issue" }), "not made for this"],
  ["changed note", () => (claim.note = "Something else"), "not made for this"],
  ["wrong sender", () => (operations[0].from = recipient), "sender"],
  ["wrong recipient", () => (operations[0].to = sender), "recipient"],
  ["wrong amount", () => (operations[0].amount = "1.4999999"), "amount"],
  ["other asset", () => (operations[0].asset_type = "credit_alphanum4"), "not in XLM"],
  ["other operation", () => (operations[0].type = "create_account"), "single payment"],
  ["extra operation", () => operations.push(operations[0]), "single payment"],
])("rejects a transaction that does not match: %s", async (_name, change, message) => {
  change();
  const result = await post();
  expect(result.status).toBe(422);
  expect(result.body.error).toContain(message);
});

test.each([
  ["hash", { txHash: "abc" }],
  ["uppercase hash", { txHash: "A".repeat(64) }],
  ["recipient", { recipient: "GABC" }],
  ["amount", { amount: "0" }],
  ["note", { note: "x".repeat(201) }],
  ["target", { target: null }],
])("rejects malformed input: %s", async (_name, change) => {
  expect((await post({ ...claim, ...change })).status).toBe(400);
});

test("reports unknown transactions and Horizon outages", async () => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
  expect((await post()).status).toBe(404);
  vi.stubGlobal("fetch", async () => { throw new Error("offline"); });
  expect((await post()).status).toBe(502);
});

test("amounts are exact, and capped only on the public network", () => {
  expect(toStroops("0.0000001")).toBe(1n);
  expect(toStroops("12.5")).toBe(125_000_000n);
  for (const bad of ["", "0", "-1", "1e3", "1,5", "0.00000001", " 1", 1]) {
    expect(() => toStroops(bad)).toThrow();
  }
  expect(checkAmount("5", "public")).toBe(50_000_000n);
  expect(() => checkAmount("5.0000001", "public")).toThrow("capped");
  expect(checkAmount("100", "testnet")).toBe(1_000_000_000n);
});

test("targets are validated", () => {
  expect(parseTarget({ ...target, number: "12" })).toEqual(target);
  for (const bad of [{ owner: "a/b" }, { repo: ".." }, { type: "x" }, { number: "1.5" }, { number: "" }]) {
    expect(() => parseTarget({ ...target, ...bad })).toThrow();
  }
});
