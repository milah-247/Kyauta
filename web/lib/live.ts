// What the live parts of the site show. Server only.
import { type PublicConfig, publicConfig } from "./config";
import {
  type EscrowRecord, listEscrows, listOpenEscrows, listRecent, type RecentTip, setStatus, sumTips,
} from "./db";
import { type EscrowTip, readTip, STATUS } from "./escrow";
import { getThread, isConnectedRepo } from "./github";
import { settle } from "./settle";
import { escrowReference, fromStroops, type Target } from "./tip";

export type FeedStatus = "sent" | "escrow" | "paid" | "refunded";

/** One tip in the public feed. Notes are left out: they are strangers' words. */
export interface FeedTip {
  id: number;
  target: Target;
  recipient: string;
  /** In XLM. */
  amount: string;
  status: FeedStatus;
  /** The transaction that paid the tip out, or else the one that made it. */
  txHash: string;
  /** Unix time in milliseconds. */
  at: number;
}

export interface Activity {
  network: PublicConfig["network"];
  tips: FeedTip[];
  /** Amounts are in XLM. */
  totals: { count: number; paid: string; held: string };
  /** The server's clock, so that "2 min ago" is the same everywhere. */
  now: number;
}

export interface EscrowView extends EscrowRecord {
  /** Missing if the contract could not be read. */
  chain?: {
    sender: string;
    recipient: string;
    /** In XLM. */
    amount: string;
    status: number;
    /** Unix time in seconds. */
    expiry: number;
    expired: boolean;
  };
}

const FEED_LENGTH = 8;
const REFRESH_MS = 10_000;
const REFRESH_BATCH = 20;
const REUSE_MS = 3_000;
const CATCH_UP_MS = 60_000;

// Limits that all visitors share. On globalThis because Next.js can load this
// file separately for each route.
const shared = ((globalThis as { kyautaLive?: Shared }).kyautaLive ??= {
  refreshedAt: 0,
  reads: new Map(),
  caughtUp: new Map(),
});
interface Shared {
  refreshedAt: number;
  reads: Map<string, { at: number; tip: Promise<EscrowTip | undefined> }>;
  caughtUp: Map<string, number>;
}

function feedStatus(status: number | null): FeedStatus {
  if (status === null) return "sent";
  if (status === STATUS.released) return "paid";
  return status === STATUS.refunded ? "refunded" : "escrow";
}

function toFeed({ owner, repo, type, number, ...tip }: RecentTip): FeedTip {
  return {
    id: tip.id,
    target: { owner, repo, type, number },
    recipient: tip.recipient,
    amount: fromStroops(BigInt(tip.stroops)),
    status: feedStatus(tip.status),
    txHash: tip.payoutTx ?? tip.txHash,
    at: Date.parse(`${tip.createdAt.replace(" ", "T")}Z`),
  };
}

const total = (stroops: string) => (stroops === "0" ? "0" : fromStroops(BigInt(stroops)));

/** The latest verified tips and their totals, as last read from the contract. */
export function loadActivity(): Activity {
  const { network } = publicConfig();
  const { count, paid, held } = sumTips(network);
  return {
    network,
    tips: listRecent(network, FEED_LENGTH).map(toFeed),
    totals: { count, paid: total(paid), held: total(held) },
    now: Date.now(),
  };
}

/** Ask the contract which waiting tips were paid or refunded, at most every 10 seconds. */
export async function refreshStatuses(): Promise<void> {
  if (Date.now() - shared.refreshedAt < REFRESH_MS) return;
  shared.refreshedAt = Date.now();
  const config = publicConfig();
  await Promise.all(
    listOpenEscrows(config.network, REFRESH_BATCH).map((record) =>
      readShared(config, record).catch((error) => {
        setStatus(record); // let the others go first next time
        console.error(`Tip ${record.tipId} could not be read:`, error);
      }),
    ),
  );
}

/** Read a tip from the contract, sharing the answer between visitors for a moment. */
function readShared(config: PublicConfig, record: EscrowRecord): Promise<EscrowTip | undefined> {
  const key = `${record.contractId}:${record.tipId}`;
  const now = Date.now();
  for (const [old, { at }] of shared.reads) if (now - at >= REUSE_MS) shared.reads.delete(old);
  const recent = shared.reads.get(key);
  if (recent) return recent.tip;
  const tip = readTip(config, record.contractId, record.tipId).then((read) => {
    setStatus(record, read?.status);
    return read;
  });
  shared.reads.set(key, { at: now, tip });
  return tip;
}

/** Escrow tips for one pull request, with their state read from the contract. */
export function loadEscrows(target: Target, config: PublicConfig): Promise<EscrowView[]> {
  return Promise.all(
    listEscrows(target, config.network).map(async (record) => {
      const tip = await readShared(config, record).catch((error) => {
        console.error(error);
        return undefined;
      });
      if (!tip) return record;
      return {
        ...record,
        chain: {
          sender: tip.sender,
          recipient: tip.recipient,
          amount: fromStroops(tip.amount),
          status: tip.status,
          expiry: Number(tip.expiry),
          expired: Date.now() / 1000 >= Number(tip.expiry),
        },
      };
    }),
  );
}

/**
 * GitHub doesn't resend failed webhooks. While someone is watching a waiting
 * tip, ask GitHub once a minute whether its pull request was merged.
 */
export async function catchUp(target: Target): Promise<void> {
  if (!isConnectedRepo(target)) return;
  const key = escrowReference(target);
  if (Date.now() - (shared.caughtUp.get(key) ?? 0) < CATCH_UP_MS) return;
  shared.caughtUp.set(key, Date.now());
  const { state } = await getThread(target);
  if (state === "merged") await settle(target, true);
}
