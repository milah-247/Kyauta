"use client";

import { useRef } from "react";
import { explorerUrl } from "../lib/explorer";
import type { Activity, FeedStatus, FeedTip } from "../lib/live";
import { usePolling } from "./usePolling";

const LABELS: Record<FeedStatus, string> = {
  sent: "Sent",
  escrow: "In escrow",
  paid: "Paid on merge",
  refunded: "Refunded",
};

function ago(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

const key = (tip: FeedTip) => `${tip.id}-${tip.status}`;

/** Totals and the latest tips, updated while the page is open. */
export default function LiveTips({ initial }: { initial: Activity }) {
  const { data, online } = usePolling("/api/activity", initial, true);
  const { tips, totals, network, now } = data;
  // Rows that were there on arrival don't light up; new or changed ones do.
  const seen = useRef(new Set(initial.tips.map(key)));

  return (
    <section className="wrap band live">
      <header>
        <h2>Tips, as they happen</h2>
        <p className={online ? "pulse" : "pulse off"} role="status">{online ? "Live" : "Reconnecting…"}</p>
      </header>
      <dl className="totals">
        <div><dt>Tips sent</dt><dd>{totals.count}</dd></div>
        <div><dt>Paid to contributors</dt><dd>{totals.paid} <small>XLM</small></dd></div>
        <div><dt>Waiting in escrow</dt><dd>{totals.held} <small>XLM</small></dd></div>
      </dl>
      {tips.length === 0 ? (
        <p className="empty">No tips yet. Paste a link above to send the first one.</p>
      ) : (
        <ul className="feed">
          {tips.map((tip) => (
            <li key={key(tip)} className={seen.current.has(key(tip)) ? undefined : "fresh"}>
              <strong>{tip.amount} XLM</strong>
              <span className="where">
                {tip.target.owner}/{tip.target.repo}#{tip.target.number}
                <small>to <code>{tip.recipient.slice(0, 5)}…{tip.recipient.slice(-4)}</code></small>
              </span>
              <span className={`status ${tip.status === "escrow" ? "held" : tip.status}`}>{LABELS[tip.status]}</span>
              <time dateTime={new Date(tip.at).toISOString()}>{ago(tip.at, now)}</time>
              <a
                href={explorerUrl(network, "tx", tip.txHash)}
                target="_blank" rel="noreferrer"
                aria-label={`View the transaction for the ${tip.amount} XLM tip`}
              >
                View
              </a>
            </li>
          ))}
        </ul>
      )}
      <p className="source">
        Every tip here was checked on the Stellar {network === "public" ? "network" : "testnet"} before it was listed.
      </p>
    </section>
  );
}
