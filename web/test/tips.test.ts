import {
  Account, Asset, Contract, Keypair, nativeToScVal, Networks, rpc,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
// `after` needs a running server; what it does is covered in github.test.ts.
vi.mock("next/server", () => ({ after: () => {} }));

import { POST } from "../app/api/tips/route";
import { listEscrows } from "../lib/db";
import {
  checkAmount, fromStroops, parseGithubLink, parseTarget, tipMemo, tipPath, toStroops,
} from "../lib/tip";

const sender = Keypair.random().publicKey();
const recipient = Keypair.random().publicKey();
const target = { owner: "octo-org", repo: "hello", type: "pull" as const, number: 12 };

const contractId = Asset.native().contractId(Networks.TESTNET); // any valid contract id

let counter = 0;
let claim: Record<string, unknown>;
let tx: Record<string, unknown>;
let operations: Record<string, unknown>[];

// Each test starts from a valid claim and the matching Horizon answers.
beforeEach(() => {
  vi.stubEnv("STELLAR_NETWORK", "testnet");
  vi.stubEnv("NETWORK_PASSPHRASE", Networks.TESTNET);
  vi.stubEnv("HORIZON_URL", "https://horizon.test");
  vi.stubEnv("RPC_URL", "https://rpc.test");
  vi.stubEnv("CONTRACT_ID", contractId);
  vi.stubEnv("DATABASE_PATH", ":memory:");

  const txHash = (++counter).toString(16).padStart(64, "0");
  claim = { mode: "now", target, sender, recipient, amount: "1.5", note: "Thanks!", txHash };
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
  vi.restoreAllMocks();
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
  ["mode", { mode: "later" }],
  ["issue on merge", { mode: "merge", note: "", target: { ...target, type: "issue" } }],
  ["note on merge", { mode: "merge" }],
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

test("stroops are formatted as XLM", () => {
  expect([1n, 5_000_000n, 10_000_000n, 1_000_000_000n].map(fromStroops)).toEqual([
    "0.0000001", "0.5", "1", "100",
  ]);
});

// Tips on merge: the RPC server is faked, but transactions and values are real XDR.
const u32 = (value: number) => nativeToScVal(value, { type: "u32" });

interface Escrow {
  call: { contract: string; fn: string; copies: number };
  tx: { status: string; feeBump: boolean };
  stored: Record<string, unknown> | undefined;
}

function fakeEscrow(change: (escrow: Escrow) => void = () => {}): string {
  const tipId = BigInt(++counter);
  Object.assign(claim, { mode: "merge", note: "" });
  const escrow: Escrow = {
    call: { contract: contractId, fn: "create", copies: 1 },
    tx: { status: "SUCCESS", feeBump: false },
    stored: {
      sender, recipient, amount: 15_000_000n, expiry: 1n, reference: "octo-org/hello#12", status: u32(0),
    },
  };
  change(escrow);

  const builder = new TransactionBuilder(new Account(sender, "1"), {
    fee: "100", networkPassphrase: Networks.TESTNET,
  }).setTimeout(0);
  for (let i = 0; i < escrow.call.copies; i++)
    builder.addOperation(new Contract(escrow.call.contract).call(escrow.call.fn));
  vi.spyOn(rpc.Server.prototype, "getTransaction").mockResolvedValue({
    ...escrow.tx,
    envelopeXdr: builder.build().toEnvelope(),
    returnValue: nativeToScVal(tipId, { type: "u64" }),
  } as never);
  vi.spyOn(rpc.Server.prototype, "simulateTransaction").mockResolvedValue(
    (escrow.stored
      ? { result: { retval: nativeToScVal(escrow.stored) } }
      : { error: "HostError: Error(Contract, #1)" }) as never,
  );
  return tipId.toString();
}

test("records an escrow tip with its contract id, once", async () => {
  const tipId = fakeEscrow();
  expect((await post()).status).toBe(201);
  expect((await post()).status).toBe(409);
  expect(listEscrows({ ...target, owner: "Octo-Org" }, "testnet")[0]).toEqual({ contractId, tipId });
  // The same escrow tip claimed through another hash.
  expect((await post({ ...claim, txHash: "f".repeat(64) })).status).toBe(409);
});

test.each<[string, (e: Escrow) => void, number, string]>([
  ["not found yet", (e) => (e.tx.status = "NOT_FOUND"), 404, "not on the testnet"],
  ["failed", (e) => (e.tx.status = "FAILED"), 422, "failed on chain"],
  ["fee-bump", (e) => (e.tx.feeBump = true), 422, "Fee-bump"],
  ["other contract", (e) => (e.call.contract = Asset.native().contractId(Networks.PUBLIC)), 422, "did not create"],
  ["other function", (e) => (e.call.fn = "refund"), 422, "did not create"],
  ["contract state lags", (e) => (e.stored = undefined), 404, "not on the testnet"],
  ["other PR", (e) => (e.stored!.reference = "octo-org/hello#13"), 422, "not made for this"],
  ["wrong sender", (e) => (e.stored!.sender = recipient), 422, "sender"],
  ["wrong recipient", (e) => (e.stored!.recipient = sender), 422, "recipient"],
  ["wrong amount", (e) => (e.stored!.amount = 14_999_999n), 422, "amount"],
  ["already closed", (e) => (e.stored!.status = u32(1)), 422, "already been paid"],
])("rejects an escrow claim that does not match: %s", async (_name, change, status, message) => {
  fakeEscrow(change);
  const result = await post();
  expect(result.status).toBe(status);
  expect(result.body.error).toContain(message);
});

test("GitHub links are understood", () => {
  for (const link of [
    "https://github.com/octo-org/hello/pull/12", " github.com/octo-org/hello/pull/12/files ",
    "https://www.github.com/octo-org/hello/pull/12#issuecomment-1",
  ]) {
    expect(parseGithubLink(link)).toEqual(target);
  }
  const issue = parseGithubLink("https://github.com/octo-org/hello/issues/7?x=1");
  expect(tipPath(issue)).toBe("/tip?owner=octo-org&repo=hello&type=issue&number=7");
  for (const link of [
    "", "hello", "https://github.com/octo-org/hello", "https://github.com/octo-org/hello/pulls",
    "https://evil.example/github.com/octo-org/hello/pull/12", "https://github.com/a/b/pull/12abc",
  ]) {
    expect(() => parseGithubLink(link)).toThrow();
  }
});
