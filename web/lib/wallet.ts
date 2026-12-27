// All wallet access lives here. Freighter was renamed Varial in October 2026;
// this package still works with it, and @stellar/varial-sdk is its successor.
import {
  getNetworkDetails, isConnected, requestAccess, signTransaction,
} from "@stellar/freighter-api";
import { type Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import type { PublicConfig } from "./config";
import { TipError } from "./tip";

/** Ask for the user's address, checking that the wallet is on our network. */
export async function connectWallet(config: PublicConfig): Promise<string> {
  const connection = await isConnected();
  if (connection.error || !connection.isConnected)
    throw new TipError(
      "Freighter (now called Varial) was not found. Install the browser extension, then reload.",
    );
  const access = await requestAccess();
  if (access.error || !access.address)
    throw new TipError("Freighter did not share your address. Unlock it and approve this site.");
  await checkNetwork(config);
  return access.address;
}

async function checkNetwork(config: PublicConfig) {
  const details = await getNetworkDetails();
  if (details.error || details.networkPassphrase !== config.networkPassphrase)
    throw new TipError(
      `Switch Freighter to the ${config.network === "public" ? "main" : "test"} network, then try again.`,
    );
}

export async function signWithWallet(
  config: PublicConfig,
  transaction: Transaction,
  address: string,
): Promise<Transaction> {
  await checkNetwork(config);
  const result = await signTransaction(transaction.toXDR(), {
    networkPassphrase: config.networkPassphrase,
    address,
  });
  if (result.error || !result.signedTxXdr)
    throw new TipError("The transaction was not signed. Nothing was sent.");
  const signed = TransactionBuilder.fromXDR(
    result.signedTxXdr,
    config.networkPassphrase,
  ) as Transaction;
  if (toHex(signed.hash()) !== toHex(transaction.hash()))
    throw new TipError("The wallet changed the transaction, so it was not sent.");
  return signed;
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
