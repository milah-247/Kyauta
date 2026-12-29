// Talking to the escrow contract. Used by the browser and the server.
import {
  Account, Address, Contract, nativeToScVal, Operation, rpc, scValToNative, StrKey,
  type Transaction, TransactionBuilder, type xdr,
} from "@stellar/stellar-sdk";
import type { PublicConfig } from "./config";
import { checkAccounts, MAX_FEE, SIGNING_WINDOW_SECS, UnknownOutcomeError } from "./payment";
import { escrowReference, type Target, TipError, toStroops } from "./tip";

/** A tip as stored in the contract. */
export interface EscrowTip {
  sender: string;
  recipient: string;
  amount: bigint;
  /** Unix time in seconds. */
  expiry: bigint;
  reference: string;
  status: number;
}

/** Values of the contract's Status enum. */
export const STATUS = { open: 0, released: 1, refunded: 2 } as const;

/** How many days a tip can wait for its merge. The contract allows at most 30. */
export const ESCROW_DAYS = [7, 14, 30] as const;
export type EscrowDays = (typeof ESCROW_DAYS)[number];
export const DEFAULT_ESCROW_DAYS: EscrowDays = 30;

export const DAY_SECS = 24 * 60 * 60;

// Numbers 1 to 8 are our contract's errors; 10 is the XLM token's.
const CONTRACT_ERRORS: Record<string, string> = {
  1: "This tip was not found in the escrow contract.",
  4: "This tip has already been paid out or refunded.",
  5: "This tip has expired, so it can only be refunded.",
  6: "This tip hasn't expired yet, so it can't be refunded.",
  10: "You don't have enough XLM. Stellar also keeps a small reserve in your account.",
};

function toTipError(message: string): TipError {
  const code = /Error\(Contract, #(\d+)\)/.exec(message)?.[1];
  const known = code && CONTRACT_ERRORS[code];
  return new TipError(
    known ?? "The escrow contract could not be called. Nothing was sent. Try again shortly.",
  );
}

const u64 = (value: bigint) => nativeToScVal(value, { type: "u64" });

/** Simulate a call to work out its resources, leaving it ready to sign. */
async function prepare(
  config: PublicConfig,
  source: ConstructorParameters<typeof TransactionBuilder>[0],
  operation: xdr.Operation,
): Promise<Transaction> {
  const transaction = new TransactionBuilder(source, {
    fee: MAX_FEE,
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(operation)
    .setTimeout(SIGNING_WINDOW_SECS)
    .build();
  try {
    return await new rpc.Server(config.rpcUrl).prepareTransaction(transaction);
  } catch (error) {
    throw toTipError(String(error));
  }
}

/** Build the transaction that locks a tip until its pull request is merged. */
export async function buildEscrow(
  config: PublicConfig,
  tip: { target: Target; sender: string; recipient: string; amount: string; days: EscrowDays },
): Promise<Transaction> {
  const source = await checkAccounts(config, tip.sender, tip.recipient);
  // The contract measures its 30-day limit from the ledger's clock, which may differ from ours.
  const { closeTime } = await new rpc.Server(config.rpcUrl).getLatestLedger().catch(() => {
    throw new TipError("Could not reach the Stellar network. Try again shortly.");
  });
  return prepare(
    config,
    source,
    new Contract(config.contractId).call(
      "create",
      new Address(tip.sender).toScVal(),
      new Address(tip.recipient).toScVal(),
      nativeToScVal(toStroops(tip.amount), { type: "i128" }),
      u64(BigInt(closeTime) + BigInt(tip.days * DAY_SECS)),
      nativeToScVal(escrowReference(tip.target), { type: "string" }),
    ),
  );
}

type TipRef = { contractId: string; tipId: string };

export const buildRefund = (config: PublicConfig, tip: TipRef, caller: string) =>
  buildClose(config, "refund", tip, caller);

/** Only works when the caller is the contract's oracle. */
export const buildRelease = (config: PublicConfig, tip: TipRef, oracle: string) =>
  buildClose(config, "release", tip, oracle);

async function buildClose(
  config: PublicConfig, action: "refund" | "release", tip: TipRef, caller: string,
): Promise<Transaction> {
  const source = await new rpc.Server(config.rpcUrl).getAccount(caller).catch(() => {
    throw new TipError("The account could not be loaded. Try again shortly.");
  });
  return prepare(
    config,
    source,
    new Contract(tip.contractId).call(action, u64(BigInt(tip.tipId))),
  );
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Send a signed contract call and wait until the ledger has settled it. */
export async function submitContractCall(config: PublicConfig, transaction: Transaction) {
  const server = new rpc.Server(config.rpcUrl);
  let result: rpc.Api.GetTransactionResponse;
  try {
    let sent = await server.sendTransaction(transaction);
    // The network has not queued it; sending the same transaction again is safe.
    for (let i = 0; sent.status === "TRY_AGAIN_LATER" && i < 4; i++) {
      await pause(3_000);
      sent = await server.sendTransaction(transaction);
    }
    if (sent.status === "ERROR")
      throw new TipError("The network rejected the transaction. Nothing was sent. Try again.");
    result = await server.pollTransaction(sent.hash, { attempts: 30 });
  } catch (error) {
    if (error instanceof TipError) throw error;
    throw new UnknownOutcomeError();
  }
  if (result.status === rpc.Api.GetTransactionStatus.FAILED)
    throw new TipError("The transaction failed on chain, so no funds moved. Try again.");
  if (result.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new UnknownOutcomeError();
}

/** Read a tip from the contract. Returns undefined if it does not exist. */
export async function readTip(
  config: PublicConfig,
  contractId: string,
  tipId: string,
): Promise<EscrowTip | undefined> {
  // Simulations need a source account, but it does not have to exist.
  const nobody = new Account(StrKey.encodeEd25519PublicKey(new Uint8Array(32)), "0");
  const transaction = new TransactionBuilder(nobody, {
    fee: MAX_FEE,
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(new Contract(contractId).call("get", u64(BigInt(tipId))))
    .setTimeout(SIGNING_WINDOW_SECS)
    .build();
  const result = await new rpc.Server(config.rpcUrl).simulateTransaction(transaction);
  if (rpc.Api.isSimulationError(result)) {
    if (result.error.includes("Error(Contract, #1)")) return undefined;
    throw new Error(`Could not read tip ${tipId}: ${result.error}`);
  }
  return scValToNative(result.result!.retval) as EscrowTip;
}

/** Whether a transaction is exactly one direct call to `create` on the contract. */
export function isCreateCall(transaction: Transaction, contractId: string): boolean {
  const [operation, ...others] = transaction.operations;
  if (others.length > 0 || operation?.type !== "invokeHostFunction") return false;
  const { func } = operation as Operation.InvokeHostFunction;
  if (func.type !== "hostFunctionTypeInvokeContract") return false;
  const { contractAddress, functionName } = func.invokeContract;
  return (
    Address.fromScAddress(contractAddress).toString() === contractId &&
    functionName.toString() === "create"
  );
}
