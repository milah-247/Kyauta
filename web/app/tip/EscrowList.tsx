"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { PublicConfig } from "../../lib/config";
import { buildRefund, STATUS, submitContractCall } from "../../lib/escrow";
import { explorerUrl } from "../../lib/explorer";
import type { EscrowView } from "../../lib/live";
import { UnknownOutcomeError } from "../../lib/payment";
import { type Target, TipError, tipPath } from "../../lib/tip";
import { connectWallet, signWithWallet } from "../../lib/wallet";
import { usePolling } from "../usePolling";

function describe({ status, expiry, expired }: NonNullable<EscrowView["chain"]>): string {
  if (status === STATUS.released) return "Paid to the recipient";
  if (status === STATUS.refunded) return "Refunded to the sender";
  const date = new Date(expiry * 1000).toISOString().slice(0, 16).replace("T", " ");
  return expired ? `Expired on ${date} UTC` : `Waiting for the merge, until ${date} UTC`;
}

const isWaiting = ({ chain }: EscrowView) => !chain || chain.status === STATUS.open;

interface Props {
  escrows: EscrowView[];
  config: PublicConfig;
  target: Target;
}

/** The escrow tips for this pull request. Updates by itself until all are paid or refunded. */
export default function EscrowList({ escrows: initial, config, target }: Props) {
  // Tips seen waiting while this page was open, to point out when they are paid.
  const waited = useRef(new Set<string>());
  const [watch, setWatch] = useState(true);
  const { data: escrows, online } = usePolling(
    tipPath(target).replace("/tip", "/api/tips"), initial, watch && initial.length > 0,
  );
  for (const escrow of escrows) if (isWaiting(escrow)) waited.current.add(escrow.tipId);
  const justPaid = (escrow: EscrowView) =>
    escrow.chain?.status === STATUS.released && waited.current.has(escrow.tipId);
  // The link to the payout arrives a moment after the payout itself.
  const pending = escrows.some((escrow) => isWaiting(escrow) || (justPaid(escrow) && !escrow.payoutTx));
  if (watch !== pending) setWatch(pending);
  const router = useRouter();
  const [active, setActive] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  if (escrows.length === 0) return null;

  async function refund(escrow: EscrowView, sender: string) {
    setActive(escrow.tipId);
    setError("");
    try {
      setBusy("Connecting to Freighter…");
      const address = await connectWallet(config);
      if (address !== sender)
        throw new TipError(`Switch Freighter to the account that sent this tip: ${sender}`);
      const transaction = await buildRefund(config, escrow, address);
      setBusy("Waiting for your signature in Freighter…");
      const signed = await signWithWallet(config, transaction, address);
      setBusy("Refunding…");
      await submitContractCall(config, signed);
      router.refresh();
    } catch (e) {
      if (e instanceof UnknownOutcomeError)
        setError("The network was slow to confirm the refund. Reload in a moment to check it.");
      else if (e instanceof TipError) setError(e.message);
      else {
        console.error(e);
        setError("Something went wrong. Please try again.");
      }
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="escrows">
      <header>
        <h2>Tips on merge for this pull request</h2>
        {watch && <p className={online ? "pulse" : "pulse off"} role="status">{online ? "Live" : "Reconnecting…"}</p>}
      </header>
      <ul>
        {escrows.map((escrow) => (
          <li key={`${escrow.contractId}-${escrow.tipId}`}>
            {escrow.chain ? (
              <>
                <strong>{escrow.chain.amount} XLM</strong>
                <span>To <code>{escrow.chain.recipient}</code></span>
                <span className={justPaid(escrow) ? "message success" : undefined} aria-live="polite">
                  {justPaid(escrow) ? "Merged and paid to the recipient" : describe(escrow.chain)}
                </span>
                {escrow.payoutTx && (
                  <a
                    href={explorerUrl(config.network, "tx", escrow.payoutTx)}
                    target="_blank" rel="noreferrer"
                  >
                    View the payout
                  </a>
                )}
                {escrow.chain.status === STATUS.open && escrow.chain.expired && (
                  <button
                    className="secondary" disabled={!!busy}
                    onClick={() => refund(escrow, escrow.chain!.sender)}
                  >
                    Refund to sender
                  </button>
                )}
              </>
            ) : (
              <span>Tip {escrow.tipId}: could not be read from the network. Trying again…</span>
            )}
            {active === escrow.tipId && (
              <div aria-live="polite">
                {busy && <p className="message">{busy}</p>}
                {error && <p className="message error">{error}</p>}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
