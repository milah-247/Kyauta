// Server configuration, read from web/.env.
import { Networks, StrKey } from "@stellar/stellar-sdk";

/** The part of the configuration that is safe to send to the browser. */
export interface PublicConfig {
  network: "testnet" | "public";
  networkPassphrase: string;
  horizonUrl: string;
  rpcUrl: string;
  contractId: string;
}

export function publicConfig(): PublicConfig {
  const network = process.env.STELLAR_NETWORK || "testnet";
  if (network !== "testnet" && network !== "public")
    throw new Error("STELLAR_NETWORK must be testnet or public");

  const networkPassphrase = process.env.NETWORK_PASSPHRASE;
  if (networkPassphrase !== (network === "public" ? Networks.PUBLIC : Networks.TESTNET))
    throw new Error(`NETWORK_PASSPHRASE does not match STELLAR_NETWORK=${network}`);

  const horizonUrl = process.env.HORIZON_URL;
  if (!horizonUrl) throw new Error("HORIZON_URL is not set");
  const rpcUrl = process.env.RPC_URL;
  if (!rpcUrl) throw new Error("RPC_URL is not set");
  const contractId = process.env.CONTRACT_ID;
  if (!contractId || !StrKey.isValidContract(contractId))
    throw new Error("CONTRACT_ID is missing or invalid. Run scripts/deploy-testnet.sh");
  return { network, networkPassphrase, horizonUrl, rpcUrl, contractId };
}
