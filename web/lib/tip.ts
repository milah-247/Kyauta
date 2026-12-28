// Tip rules shared by the browser and the server.
import { hash, StrKey } from "@stellar/stellar-sdk";

export type TargetType = "pull" | "issue";

/** The pull request or issue a tip is for. */
export interface Target {
  owner: string;
  repo: string;
  type: TargetType;
  number: number;
}

/** Pay straight away, or hold the tip in escrow until the pull request is merged. */
export type TipMode = "now" | "merge";

/** What the browser reports to POST /api/tips after paying. */
export interface TipClaim {
  mode: TipMode;
  target: Target;
  sender: string;
  recipient: string;
  /** In XLM, for example "1.5". */
  amount: string;
  note: string;
  txHash: string;
}

export const MAX_NOTE_LENGTH = 200;
export const MAINNET_CAP_XLM = "5";

/** A problem the user can act on; the message is safe to show. */
export class TipError extends Error {}

export function parseTarget(input: Record<string, unknown>): Target {
  const { owner, repo, type } = input;
  const number = Number(input.number);
  if (typeof owner !== "string" || !/^[a-z\d][a-z\d-]{0,38}$/i.test(owner))
    throw new TipError("The GitHub owner is missing or invalid.");
  if (typeof repo !== "string" || !/^[\w.-]{1,100}$/.test(repo) || /^\.+$/.test(repo))
    throw new TipError("The GitHub repository is missing or invalid.");
  if (type !== "pull" && type !== "issue")
    throw new TipError("The type must be pull or issue.");
  if (!Number.isSafeInteger(number) || number < 1)
    throw new TipError("The pull request or issue number is missing or invalid.");
  return { owner, repo, type, number };
}

/** Read a pasted GitHub link to a pull request or issue. */
export function parseGithubLink(link: string): Target {
  const match = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s]+)\/(pull|issues)\/(\d+)(?:[/?#]\S*)?$/i.exec(
    link.trim(),
  );
  if (!match)
    throw new TipError(
      "Paste the full link to a pull request or issue, like https://github.com/owner/repo/pull/12.",
    );
  const [, owner, repo, kind, number] = match;
  return parseTarget({ owner, repo, type: kind.toLowerCase() === "pull" ? "pull" : "issue", number });
}

/** The address of the tip page for a pull request or issue. */
export function tipPath({ owner, repo, type, number }: Target): string {
  return `/tip?${new URLSearchParams({ owner, repo, type, number: String(number) })}`;
}

export function targetUrl({ owner, repo, type, number }: Target): string {
  return `https://github.com/${owner}/${repo}/${type === "pull" ? "pull" : "issues"}/${number}`;
}

/** Convert an XLM amount to stroops (1 XLM = 10,000,000), without rounding. */
export function toStroops(amount: unknown): bigint {
  const match = typeof amount === "string" && /^(\d{1,11})(?:\.(\d{1,7}))?$/.exec(amount);
  const stroops = match ? BigInt(match[1] + (match[2] ?? "").padEnd(7, "0")) : 0n;
  if (stroops <= 0n)
    throw new TipError("Enter an amount above 0, with at most 7 decimal places.");
  return stroops;
}

/** Format stroops as XLM, without trailing zeros. */
export function fromStroops(stroops: bigint): string {
  const digits = stroops.toString().padStart(8, "0");
  return `${digits.slice(0, -7)}.${digits.slice(-7)}`.replace(/\.?0+$/, "");
}

export function checkAmount(amount: unknown, network: string): bigint {
  const stroops = toStroops(amount);
  if (network === "public" && stroops > toStroops(MAINNET_CAP_XLM))
    throw new TipError(`Tips are capped at ${MAINNET_CAP_XLM} XLM on the public network.`);
  return stroops;
}

export function checkAddress(address: unknown, who: string): string {
  if (typeof address !== "string" || !StrKey.isValidEd25519PublicKey(address))
    throw new TipError(`The ${who} address is not a valid Stellar address (it starts with G).`);
  return address;
}

export function checkNote(note: unknown): string {
  if (typeof note !== "string" || note.length > MAX_NOTE_LENGTH)
    throw new TipError(`The note can be at most ${MAX_NOTE_LENGTH} characters.`);
  return note;
}

/** The contract's name for a pull request. GitHub names are case-insensitive. */
export function escrowReference({ owner, repo, number }: Target): string {
  return `${owner}/${repo}#${number}`.toLowerCase();
}

/**
 * Memo hash that ties a payment to one pull request or issue and its note.
 * The sender signs it, so nobody can claim the payment for something else.
 */
export function tipMemo(target: Target, note: string): Uint8Array {
  const { owner, repo, type, number } = target;
  // GitHub names are case-insensitive.
  return hash(
    JSON.stringify(["kyauta:v1", owner.toLowerCase(), repo.toLowerCase(), type, number, note]),
  );
}
