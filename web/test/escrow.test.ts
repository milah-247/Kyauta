import {
  Account, Asset, Horizon, Keypair, Networks, type Operation, rpc, scValToNative,
} from "@stellar/stellar-sdk";
import { afterEach, expect, test, vi } from "vitest";
import { buildEscrow, DEFAULT_ESCROW_DAYS, ESCROW_DAYS } from "../lib/escrow";

const config = {
  network: "testnet" as const,
  networkPassphrase: Networks.TESTNET,
  horizonUrl: "https://horizon.test",
  rpcUrl: "https://rpc.test",
  contractId: Asset.native().contractId(Networks.TESTNET), // any valid contract id
};
const CLOSE_TIME = 1_800_000_000;
const CONTRACT_LIMIT_SECS = 30 * 24 * 60 * 60; // MAX_EXPIRY_SECS in the contract

afterEach(() => vi.restoreAllMocks());

test.each(ESCROW_DAYS)("a tip that waits %i days expires that long after the latest ledger", async (days) => {
  const sender = Keypair.random().publicKey();
  vi.spyOn(Horizon.Server.prototype, "loadAccount").mockImplementation(async (address) =>
    Object.assign(new Account(address, "1"), { data_attr: {} }) as unknown as Horizon.AccountResponse,
  );
  vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockResolvedValue(
    { closeTime: String(CLOSE_TIME) } as unknown as rpc.Api.GetLatestLedgerResponse,
  );
  vi.spyOn(rpc.Server.prototype, "prepareTransaction").mockImplementation(async (tx) => tx as never);

  const transaction = await buildEscrow(config, {
    target: { owner: "octo-org", repo: "hello", type: "pull", number: 12 },
    sender, recipient: Keypair.random().publicKey(), amount: "1", days,
  });

  const { func } = transaction.operations[0] as Operation.InvokeHostFunction;
  if (func.type !== "hostFunctionTypeInvokeContract") throw new Error("not a contract call");
  const expiry = Number(scValToNative(func.invokeContract.args[3]));
  expect(expiry - CLOSE_TIME).toBe(days * 24 * 60 * 60);
  expect(expiry - CLOSE_TIME).toBeLessThanOrEqual(CONTRACT_LIMIT_SECS);
});

test("30 days is the default", () => {
  expect(DEFAULT_ESCROW_DAYS).toBe(30);
  expect(ESCROW_DAYS).toContain(DEFAULT_ESCROW_DAYS);
});
