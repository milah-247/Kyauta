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
  return db;
}

export function hasTip(txHash: string): boolean {
  return open().prepare("SELECT 1 FROM tips WHERE tx_hash = ?").get(txHash) !== undefined;
}

/** Save a verified tip. Returns false if its hash was already recorded. */
export function saveTip(tip: Tip): boolean {
  const { owner, repo, type, number } = tip.target;
  const result = open()
    .prepare(
      `INSERT INTO tips (tx_hash, network, owner, repo, type, number, sender, recipient, stroops, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (tx_hash) DO NOTHING`,
    )
    .run(
      tip.txHash, tip.network, owner.toLowerCase(), repo.toLowerCase(), type, number,
      tip.sender, tip.recipient, tip.stroops.toString(), tip.note,
    );
  return result.changes === 1;
}
