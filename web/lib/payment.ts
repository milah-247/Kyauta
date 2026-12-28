// Account checks, and the "tip now" payment.
import {
  Asset, Horizon, Memo, Operation, type Transaction, TransactionBuilder,
} from "@stellar/stellar-sdk";
import type { PublicConfig } from "./config";
import { type Target, TipError, tipMemo } from "./tip";

/** The most we offer per transaction, in stroops (0.001 XLM). Usually far less is charged. */
export const MAX_FEE = "10000";
export const SIGNING_WINDOW_SECS = 300;

/** The network did not say whether the payment went through. */
export class UnknownOutcomeError extends Error {}

type HorizonFailure = {
  response?: {
    status?: number;
    data?: { extras?: { result_codes?: { transaction?: string; operations?: string[] } } };
  };
};

async function loadAccount(server: Horizon.Server, address: string, ifMissing: string) {
  try {
    return await server.loadAccount(address);
  } catch (error) {
    if ((error as HorizonFailure).response?.status === 404) throw new TipError(ifMissing);
    throw new TipError("Could not reach the Stellar network. Try again shortly.");
  }
}

/** Check that both accounts can take part in a tip. Returns the sender's account. */
export async function checkAccounts(config: PublicConfig, sender: string, recipient: string) {
  if (sender === recipient)
    throw new TipError(
      `You can't tip your own address. Freighter is using ${sender.slice(0, 8)}…${sender.slice(-4)}, ` +
        "which is also the recipient. Switch accounts in Freighter, or change the recipient.",
    );

  const server = new Horizon.Server(config.horizonUrl);
  const on = `on the ${config.network} network`;
  const [source, destination] = await Promise.all([
    loadAccount(server, sender, `Your account isn't funded ${on} yet. Add some XLM first.`),
    loadAccount(
      server,
      recipient,
      `The recipient's account isn't funded ${on}, so it can't receive this tip. ` +
        "Ask them to activate it by adding at least 1 XLM, then try again. Nothing was sent.",
    ),
  ]);
  // Usually an exchange. Our memo would replace the one it needs, and the tip could be lost.
  if (destination.data_attr["config.memo_required"] === "MQ==")
    throw new TipError(
      "This address needs its own memo, which usually means it belongs to an exchange. " +
        "Ask the recipient for a personal wallet address. Nothing was sent.",
    );
  return source;
}

export async function buildPayment(
  config: PublicConfig,
  tip: { target: Target; sender: string; recipient: string; amount: string; note: string },
): Promise<Transaction> {
  const source = await checkAccounts(config, tip.sender, tip.recipient);
  return new TransactionBuilder(source, {
    fee: MAX_FEE,
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(
      Operation.payment({
        destination: tip.recipient,
        asset: Asset.native(),
        amount: tip.amount,
      }),
    )
    .addMemo(Memo.hash(tipMemo(tip.target, tip.note)))
    .setTimeout(SIGNING_WINDOW_SECS)
    .build();
}

const FAILURES: Record<string, string> = {
  op_no_destination: "The recipient's account isn't funded, so it can't receive this tip.",
  op_underfunded: "You don't have enough XLM. Stellar also keeps a small reserve in your account.",
  tx_insufficient_balance: "You don't have enough XLM to pay the network fee.",
  tx_too_late: "The transaction expired before it was signed. Try again.",
  tx_bad_seq: "Your account sent another transaction at the same time. Try again.",
  tx_insufficient_fee: "The network is busy. Try again shortly.",
};

export async function submitPayment(config: PublicConfig, transaction: Transaction) {
  try {
    await new Horizon.Server(config.horizonUrl).submitTransaction(transaction);
  } catch (error) {
    const codes = (error as HorizonFailure).response?.data?.extras?.result_codes;
    // Only a result code proves the payment failed. After a timeout or a dropped
    // connection it may still go through, so never suggest paying again.
    if (!codes) throw new UnknownOutcomeError();
    const code = codes.operations?.find((c) => c !== "op_success") ?? codes.transaction ?? "";
    throw new TipError(`${FAILURES[code] ?? `The payment failed (${code}).`} Nothing was sent.`);
  }
}
