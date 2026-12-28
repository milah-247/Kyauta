import { Keypair, Networks } from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import { checkAccounts } from "../lib/payment";

const config = {
  network: "testnet" as const,
  networkPassphrase: Networks.TESTNET,
  horizonUrl: "https://horizon.test",
  rpcUrl: "https://rpc.test",
  contractId: "",
};

test("tipping yourself is refused, and names the account Freighter is using", async () => {
  const address = Keypair.random().publicKey();
  const error: Error = await checkAccounts(config, address, address).catch((e) => e);
  expect(error.message).toContain("can't tip your own address");
  expect(error.message).toContain(`${address.slice(0, 8)}…${address.slice(-4)}`);
});
