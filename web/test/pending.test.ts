import { afterEach, expect, test, vi } from "vitest";
import { clearPending, loadPending, savePending } from "../lib/pending";
import type { TipClaim } from "../lib/tip";

const target = { owner: "Octo", repo: "Hello", type: "pull" as const, number: 12 };
const claim: TipClaim = {
  mode: "merge", target, sender: "GA", recipient: "GB", amount: "1", note: "", txHash: "ab",
};

function fakeStorage() {
  const items = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
  });
}
afterEach(() => vi.unstubAllGlobals());

test("a payment is remembered for its own pull request and network only", () => {
  fakeStorage();
  savePending("testnet", claim);
  expect(loadPending("testnet", { ...target, owner: "octo" })).toEqual(claim);
  expect(loadPending("testnet", { ...target, number: 13 })).toBeUndefined();
  expect(loadPending("testnet", { ...target, type: "issue" })).toBeUndefined();
  expect(loadPending("public", target)).toBeUndefined();
  clearPending("testnet", target);
  expect(loadPending("testnet", target)).toBeUndefined();
});

test("blocked or damaged storage never breaks the page", () => {
  vi.stubGlobal("localStorage", {
    getItem: () => "{not json",
    setItem: () => { throw new Error("full"); },
    removeItem: () => { throw new Error("blocked"); },
  });
  expect(() => savePending("testnet", claim)).not.toThrow();
  expect(loadPending("testnet", target)).toBeUndefined();
  expect(() => clearPending("testnet", target)).not.toThrow();
});
