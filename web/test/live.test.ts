import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Asset, Keypair, Networks, rpc } from "@stellar/stellar-sdk";
import Database from "better-sqlite3";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const background = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("next/server", () => ({
  after: (work: () => Promise<unknown>) => background.push(Promise.resolve().then(work)),
}));
const contract = vi.hoisted(() => ({ tips: {} as Record<string, number>, reads: 0, down: false }));
vi.mock("../lib/escrow", () => ({
  STATUS: { open: 0, released: 1, refunded: 2 },
  readTip: async (_config: unknown, _contract: string, id: string) => {
    contract.reads++;
    if (contract.down) throw new Error("offline");
    return { sender: "S", recipient: "R", amount: 20_000_000n, expiry: 9_999_999_999n, status: contract.tips[id] };
  },
  buildRelease: async (_config: unknown, { tipId }: { tipId: string }) => ({
    tipId, sign: () => {}, hash: () => new Uint8Array(32).fill(Number(tipId)),
  }),
  submitContractCall: async (_config: unknown, { tipId }: { tipId: string }) => {
    contract.tips[tipId] = 1;
  },
}));

const target = { owner: "octo", repo: "hello", type: "pull" as const, number: 5 };
let merged: boolean;
let githubReads: number;
let time: number;
let folder: string;

beforeEach(() => {
  vi.resetModules(); // a fresh database for every test
  delete (globalThis as { kyautaLive?: unknown }).kyautaLive;
  Object.assign(contract, { tips: {}, reads: 0, down: false });
  merged = false;
  githubReads = 0;
  time = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => time);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(rpc.Server.prototype, "getTransaction").mockResolvedValue({ status: "SUCCESS" } as never);
  folder = mkdtempSync(join(tmpdir(), "kyauta-"));
  const env = {
    STELLAR_NETWORK: "testnet", NETWORK_PASSPHRASE: Networks.TESTNET,
    HORIZON_URL: "https://horizon.test", RPC_URL: "https://rpc.test",
    CONTRACT_ID: Asset.native().contractId(Networks.TESTNET), DATABASE_PATH: ":memory:",
    KYAUTA_REPO: "octo/hello", KYAUTA_GITHUB_TOKEN: "token", ORACLE_SECRET: Keypair.random().secret(),
  };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    if (init.method === "POST") return Response.json({});
    githubReads++;
    return Response.json({ state: merged ? "closed" : "open", merged, title: "T", user: null });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  rmSync(folder, { recursive: true });
});

async function record(id: string, stroops: bigint, escrow: boolean, network = "testnet") {
  if (escrow) contract.tips[id] = 0;
  (await import("../lib/db")).saveTip({
    txHash: `tx${id}`, network, target, sender: "S", recipient: "R", stroops,
    note: "a private-ish note", escrow: escrow ? { contractId: "C", tipId: id } : undefined,
  });
}

async function get(path: "activity" | "tips", query = "") {
  const { GET } = path === "tips"
    ? await import("../app/api/tips/route") : await import("../app/api/activity/route");
  const response = await GET(new Request(`http://app.test/api/${path}${query}`));
  const body = await response.json();
  await Promise.all(background.splice(0));
  return { status: response.status, body };
}
const thread = "?owner=octo&repo=hello&type=pull&number=5";

test("the feed and totals follow the contract", async () => {
  await record("1", 15_000_000n, false);
  await record("2", 20_000_000n, true);
  await record("3", 30_000_000n, true);
  await record("4", 90_000_000n, false, "public");
  const before = (await get("activity")).body;
  expect(before.totals).toEqual({ count: 3, paid: "1.5", held: "5" });
  expect(before.tips.map((tip: { status: string }) => tip.status)).toEqual(["escrow", "escrow", "sent"]);
  expect(JSON.stringify(before)).not.toContain("private-ish");

  Object.assign(contract.tips, { 2: 1, 3: 2 });
  time += 11_000;
  await get("activity"); // notices the change in the background
  const later = (await get("activity")).body;
  expect(later.totals).toEqual({ count: 3, paid: "3.5", held: "0" });
  expect(later.tips.map((tip: { status: string }) => tip.status)).toEqual(["refunded", "paid", "sent"]);
});

test("many visitors cause few contract reads", async () => {
  await record("1", 1n, true);
  for (let i = 0; i < 20; i++) await get("activity");
  expect(contract.reads).toBe(1);
});

test("an empty or unreachable network still gives an answer", async () => {
  expect((await get("activity")).body.totals).toEqual({ count: 0, paid: "0", held: "0" });
  await record("1", 10_000_000n, true);
  contract.down = true;
  time += 11_000;
  await get("activity");
  expect((await get("activity")).body.totals.held).toBe("1");
  expect((await get("tips", thread)).body).toEqual([{ contractId: "C", tipId: "1" }]);
});

test("watching a waiting tip pays it after a merge whose webhook was missed", async () => {
  await record("1", 20_000_000n, true);
  expect((await get("tips", thread)).body[0].chain.status).toBe(0);
  merged = true;
  await get("tips", thread);
  expect([contract.tips[1], githubReads]).toEqual([0, 1]); // GitHub is asked once a minute
  time += 61_000;
  await get("tips", thread);
  expect([contract.tips[1], githubReads]).toEqual([1, 2]);
  time += 4_000;
  const [tip] = (await get("tips", thread)).body;
  expect(tip).toMatchObject({ payoutTx: "01".repeat(32), chain: { status: 1 } });
  const [listed] = (await get("activity")).body.tips;
  expect(listed).toMatchObject({ status: "paid", txHash: "01".repeat(32) });
});

test("a payout that isn't confirmed is not linked", async () => {
  await record("1", 20_000_000n, true);
  merged = true;
  vi.mocked(rpc.Server.prototype.getTransaction).mockResolvedValue({ status: "FAILED" } as never);
  await get("tips", thread);
  const { listEscrows } = await import("../lib/db");
  expect(listEscrows(target, "testnet")).toEqual([{ contractId: "C", tipId: "1" }]);
});

test("a bad target is refused", async () => {
  expect((await get("tips", "?owner=octo")).status).toBe(400);
});

test("escrow tips from an older database are listed once their status is known", async () => {
  const path = join(folder, "old.db");
  const old = new Database(path);
  old.exec(`
    CREATE TABLE tips (id INTEGER PRIMARY KEY, tx_hash TEXT NOT NULL UNIQUE, network TEXT NOT NULL,
      owner TEXT NOT NULL, repo TEXT NOT NULL, type TEXT NOT NULL, number INTEGER NOT NULL,
      sender TEXT NOT NULL, recipient TEXT NOT NULL, stroops TEXT NOT NULL, note TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, contract_id TEXT, tip_id TEXT);
    INSERT INTO tips (tx_hash, network, owner, repo, type, number, sender, recipient, stroops, note, contract_id, tip_id)
    VALUES ('old', 'testnet', 'octo', 'hello', 'pull', 5, 'S', 'R', '20000000', '', 'C', '9');
  `);
  old.close();
  vi.stubEnv("DATABASE_PATH", path);
  contract.tips[9] = 2;
  expect((await get("activity")).body.tips).toEqual([]);
  expect((await get("activity")).body.tips).toMatchObject([{ status: "refunded", txHash: "old" }]);
});
