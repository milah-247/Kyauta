import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Target } from "./tip";

export interface Tip {
  txHash: string;
  network: string;
  target: Target;
  sender: string;
  recipient: string;
  stroops: bigint;
  note: string;
  /** Set for tips held in escrow. */
  escrow?: EscrowRecord;
}

export interface EscrowRecord {
  contractId: string;
  tipId: string;
  /** The transaction that paid the tip out, once that is confirmed. */
  payoutTx?: string;
}

let db: Database.Database | undefined;

// Until a tip is settled, release_tx is only the latest attempt.
const PAYOUT_TX = "CASE WHEN settled = 1 THEN release_tx END";

function open(): Database.Database {
  if (db) return db;
  const path = process.env.DATABASE_PATH || "data/kyauta.db";
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  db = new Database(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS tips (
      id INTEGER PRIMARY KEY,
      tx_hash TEXT NOT NULL UNIQUE,
      network TEXT NOT NULL,
      owner TEXT NOT NULL,
      repo TEXT NOT NULL,
      type TEXT NOT NULL,
      number INTEGER NOT NULL,
      sender TEXT NOT NULL,
      recipient TEXT NOT NULL,
      stroops TEXT NOT NULL,
      note TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  // Added with the escrow flow; older databases do not have these columns yet.
  const columns = db.pragma("table_info(tips)") as { name: string }[];
  if (!columns.some((column) => column.name === "tip_id"))
    db.exec("ALTER TABLE tips ADD COLUMN contract_id TEXT; ALTER TABLE tips ADD COLUMN tip_id TEXT;");
  // Added with the GitHub bot. Tips from before it count as done, so it stays quiet about them.
  if (!columns.some((column) => column.name === "settled"))
    db.exec(`
      ALTER TABLE tips ADD COLUMN release_tx TEXT;
      ALTER TABLE tips ADD COLUMN announced INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE tips ADD COLUMN settled INTEGER NOT NULL DEFAULT 1;
    `);
  // Added with the live feed. An escrow tip without a status hasn't been read from the contract yet.
  if (!columns.some((column) => column.name === "status"))
    db.exec(`
      ALTER TABLE tips ADD COLUMN status INTEGER;
      ALTER TABLE tips ADD COLUMN checked_at INTEGER NOT NULL DEFAULT 0;
    `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS wallets (
      github_id INTEGER PRIMARY KEY,
      login TEXT NOT NULL,
      address TEXT NOT NULL,
      linked_at TEXT NOT NULL
    )
  `);
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS tips_escrow ON tips (contract_id, tip_id)");
  return db;
}

export function hasTip(txHash: string): boolean {
  return open().prepare("SELECT 1 FROM tips WHERE tx_hash = ?").get(txHash) !== undefined;
}

/** Save a verified tip. Returns false if its hash or escrow tip was already recorded. */
export function saveTip(tip: Tip): boolean {
  const { owner, repo, type, number } = tip.target;
  const result = open()
    .prepare(
      `INSERT INTO tips (tx_hash, network, owner, repo, type, number, sender, recipient, stroops, note, contract_id, tip_id, status, announced, settled)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0) ON CONFLICT DO NOTHING`,
    )
    .run(
      tip.txHash, tip.network, owner.toLowerCase(), repo.toLowerCase(), type, number,
      tip.sender, tip.recipient, tip.stroops.toString(), tip.note,
      tip.escrow?.contractId ?? null, tip.escrow?.tipId ?? null,
      tip.escrow ? 0 : null, // verified as open just before this
    );
  return result.changes === 1;
}

/** The latest escrow tips recorded for a pull request, newest first. */
export function listEscrows({ owner, repo, type, number }: Target, network: string): EscrowRecord[] {
  const rows = open()
    .prepare(
      `SELECT contract_id AS contractId, tip_id AS tipId, ${PAYOUT_TX} AS payoutTx FROM tips
       WHERE owner = ? AND repo = ? AND type = ? AND number = ? AND network = ?
         AND tip_id IS NOT NULL
       ORDER BY id DESC LIMIT 20`,
    )
    .all(owner.toLowerCase(), repo.toLowerCase(), type, number, network) as (EscrowRecord & { payoutTx: string | null })[];
  return rows.map(({ payoutTx, ...tip }) => (payoutTx ? { ...tip, payoutTx } : tip));
}

/** A recorded tip as listed in the live feed. */
export interface RecentTip {
  id: number;
  txHash: string;
  owner: string;
  repo: string;
  type: "pull" | "issue";
  number: number;
  recipient: string;
  stroops: string;
  /** The contract's status, or null for a tip that was paid directly. */
  status: number | null;
  payoutTx: string | null;
  /** UTC, as "YYYY-MM-DD HH:MM:SS". */
  createdAt: string;
}

// Escrow tips are left out until their status has been read from the contract.
const KNOWN = "network = ? AND (tip_id IS NULL OR status IS NOT NULL)";

export function listRecent(network: string, limit: number): RecentTip[] {
  return open()
    .prepare(
      `SELECT id, tx_hash AS txHash, owner, repo, type, number, recipient, stroops, status,
              ${PAYOUT_TX} AS payoutTx, created_at AS createdAt
       FROM tips WHERE ${KNOWN} ORDER BY id DESC LIMIT ?`,
    )
    .all(network, limit) as RecentTip[];
}

/** How many tips were recorded, and the stroops that were paid or still wait in escrow. */
export function sumTips(network: string): { count: number; paid: string; held: string } {
  return open()
    .prepare(
      `SELECT COUNT(*) AS count,
              CAST(COALESCE(SUM(CASE WHEN status IS NULL OR status = 1 THEN CAST(stroops AS INTEGER) END), 0) AS TEXT) AS paid,
              CAST(COALESCE(SUM(CASE WHEN status = 0 THEN CAST(stroops AS INTEGER) END), 0) AS TEXT) AS held
       FROM tips WHERE ${KNOWN}`,
    )
    .get(network) as { count: number; paid: string; held: string };
}

/** Escrow tips that were not closed when last checked, least recently checked first. */
export function listOpenEscrows(network: string, limit: number): EscrowRecord[] {
  return open()
    .prepare(
      `SELECT contract_id AS contractId, tip_id AS tipId FROM tips
       WHERE network = ? AND tip_id IS NOT NULL AND (status IS NULL OR status = 0)
       ORDER BY checked_at, id DESC LIMIT ?`,
    )
    .all(network, limit) as EscrowRecord[];
}

/** Remember a tip's status in the contract. Without one, only note that we looked. */
export function setStatus({ contractId, tipId }: EscrowRecord, status?: number): void {
  open()
    .prepare(
      `UPDATE tips SET checked_at = ?, status = COALESCE(?, status)
       WHERE contract_id = ? AND tip_id = ?`,
    )
    .run(Date.now(), status ?? null, contractId, tipId);
}

/** A recorded tip that still needs a comment or a payout. */
export interface UnsettledTip {
  id: number;
  txHash: string;
  recipient: string;
  stroops: string;
  note: string;
  contractId: string | null;
  tipId: string | null;
  /** The last release we tried to send, which may not have gone through. */
  releaseTx: string | null;
  /** Whether the bot has commented that the tip was made (0 or 1). */
  announced: number;
}

export function listUnsettled({ owner, repo, type, number }: Target, network: string): UnsettledTip[] {
  return open()
    .prepare(
      `SELECT id, tx_hash AS txHash, recipient, stroops, note, contract_id AS contractId,
              tip_id AS tipId, release_tx AS releaseTx, announced
       FROM tips
       WHERE owner = ? AND repo = ? AND type = ? AND number = ? AND network = ? AND settled = 0
       ORDER BY id`,
    )
    .all(owner.toLowerCase(), repo.toLowerCase(), type, number, network) as UnsettledTip[];
}

export function setReleaseTx(id: number, txHash: string | null): void {
  open().prepare("UPDATE tips SET release_tx = ? WHERE id = ?").run(txHash, id);
}

export function markAnnounced(id: number): void {
  open().prepare("UPDATE tips SET announced = 1 WHERE id = ?").run(id);
}

export function markSettled(id: number): void {
  open().prepare("UPDATE tips SET settled = 1 WHERE id = ?").run(id);
}

/**
 * Link a GitHub account to an address. The id is used because logins can change
 * hands. Returns false for a repeated or older delivery, which changes nothing.
 */
export function linkWallet(
  user: { id: number; login: string }, address: string, commentedAt: string,
): boolean {
  const result = open()
    .prepare(
      `INSERT INTO wallets (github_id, login, address, linked_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (github_id) DO UPDATE
       SET login = excluded.login, address = excluded.address, linked_at = excluded.linked_at
       WHERE excluded.linked_at > wallets.linked_at`,
    )
    .run(user.id, user.login, address, commentedAt);
  return result.changes === 1;
}

export function findWallet(githubId: number): string | undefined {
  const row = open().prepare("SELECT address FROM wallets WHERE github_id = ?").get(githubId);
  return (row as { address: string } | undefined)?.address;
}
