"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { PublicConfig } from "../../lib/config";
import { buildRefund, STATUS, submitContractCall } from "../../lib/escrow";
import { UnknownOutcomeError } from "../../lib/payment";
import { TipError } from "../../lib/tip";
import { connectWallet, signWithWallet } from "../../lib/wallet";

export interface EscrowView {
  contractId: string;
  tipId: string;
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

function describe({ status, expiry, expired }: NonNullable<EscrowView["chain"]>): string {
  if (status === STATUS.released) return "Paid to the recipient";
  if (status === STATUS.refunded) return "Refunded to the sender";
  const date = new Date(expiry * 1000).toISOString().slice(0, 16).replace("T", " ");
  return expired ? `Expired on ${date} UTC` : `Waiting for the merge, until ${date} UTC`;
}

export default function EscrowList({ escrows, config }: { escrows: EscrowView[]; config: PublicConfig }) {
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
      <h2>Tips in escrow for this pull request</h2>
      <ul>
        {escrows.map((escrow) => (
          <li key={`${escrow.contractId}-${escrow.tipId}`}>
            {escrow.chain ? (
              <>
                <strong>{escrow.chain.amount} XLM</strong>
                <span>To <code>{escrow.chain.recipient}</code></span>
                <span>{describe(escrow.chain)}</span>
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
              <span>Tip {escrow.tipId}: could not be read from the network. Reload to try again.</span>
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
