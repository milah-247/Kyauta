import { expect, test } from "vitest";
import { DEMO_CONTRACT_URL, DEMO_LOCKED_URL, DEMO_PAID_URL } from "../app/links";
import { explorerUrl } from "../lib/explorer";

test("explorer links follow the network", () => {
  expect(explorerUrl("public", "contract", "CABC")).toBe("https://stellar.expert/explorer/public/contract/CABC");
  expect(explorerUrl("testnet", "tx", "ab12")).toBe("https://stellar.expert/explorer/testnet/tx/ab12");
});

test("the demo links stay on testnet", () => {
  for (const url of [DEMO_CONTRACT_URL, DEMO_LOCKED_URL, DEMO_PAID_URL])
    expect(url).toMatch(/^https:\/\/stellar\.expert\/explorer\/testnet\/(tx\/[0-9a-f]{64}|contract\/C[A-Z2-7]{55})$/);
});
