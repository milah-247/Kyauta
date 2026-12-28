// Remembers a payment in the browser until the server has recorded it, so
// closing the page at the wrong moment doesn't lose track of the tip.
import { escrowReference, type Target, type TipClaim } from "./tip";

const key = (network: string, target: Target) =>
  `kyauta:pending:${network}:${target.type}:${escrowReference(target)}`;

export function savePending(network: string, claim: TipClaim): void {
  try {
    localStorage.setItem(key(network, claim.target), JSON.stringify(claim));
  } catch {
    // Storage can be blocked or full. Tipping still works, just without this safety net.
  }
}

export function loadPending(network: string, target: Target): TipClaim | undefined {
  try {
    const saved = localStorage.getItem(key(network, target));
    return saved ? (JSON.parse(saved) as TipClaim) : undefined;
  } catch {
    return undefined;
  }
}

export function clearPending(network: string, target: Target): void {
  try {
    localStorage.removeItem(key(network, target));
  } catch {
    // Nothing was saved either.
  }
}
