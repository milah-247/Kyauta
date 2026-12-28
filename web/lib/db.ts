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
}

let db: Database.Database | undefined;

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
      `INSERT INTO tips (tx_hash, network, owner, repo, type, number, sender, recipient, stroops, note, contract_id, tip_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    )
    .run(
      tip.txHash, tip.network, owner.toLowerCase(), repo.toLowerCase(), type, number,
      tip.sender, tip.recipient, tip.stroops.toString(), tip.note,
      tip.escrow?.contractId ?? null, tip.escrow?.tipId ?? null,
    );
  return result.changes === 1;
}

/** The latest escrow tips recorded for a pull request, newest first. */
export function listEscrows({ owner, repo, type, number }: Target, network: string): EscrowRecord[] {
  return open()
    .prepare(
      `SELECT contract_id AS contractId, tip_id AS tipId FROM tips
       WHERE owner = ? AND repo = ? AND type = ? AND number = ? AND network = ?
         AND tip_id IS NOT NULL
       ORDER BY id DESC LIMIT 20`,
    )
    .all(owner.toLowerCase(), repo.toLowerCase(), type, number, network) as EscrowRecord[];
}
