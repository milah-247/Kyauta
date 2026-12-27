"use client";

import { type FormEvent, useState } from "react";
import type { PublicConfig } from "../../lib/config";
import { buildPayment, submitPayment, UnknownOutcomeError } from "../../lib/payment";
import {
  checkAddress, checkAmount, checkNote, MAINNET_CAP_XLM, MAX_NOTE_LENGTH, type Target,
  type TipClaim, TipError,
} from "../../lib/tip";
import { connectWallet, signWithWallet, toHex } from "../../lib/wallet";

type Step = "edit" | "review" | "sent" | "recorded";

export default function TipForm({ target, config }: { target: Target; config: PublicConfig }) {
  const [step, setStep] = useState<Step>("edit");
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [sender, setSender] = useState("");
  const [claim, setClaim] = useState<TipClaim>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  /** Run one step, showing progress and turning failures into a message. */
  async function run(action: () => Promise<void>) {
    setError("");
    try {
      await action();
    } catch (e) {
      if (!(e instanceof TipError)) console.error(e);
      setError(e instanceof TipError ? e.message : "Something went wrong. Please try again.");
    } finally {
      setBusy("");
    }
  }

  const review = (event: FormEvent) => {
    event.preventDefault();
    return run(async () => {
      checkAddress(recipient, "recipient");
      checkAmount(amount, config.network);
      checkNote(note);
      setBusy("Connecting to Freighter…");
      const address = await connectWallet(config);
      setBusy("Checking both accounts…");
      // Built again when signing; this run is to report problems early.
      await buildPayment(config, { target, sender: address, recipient, amount, note });
      setSender(address);
      setStep("review");
    });
  };

  const send = () =>
    run(async () => {
      setBusy("Waiting for your signature in Freighter…");
      const payment = await buildPayment(config, { target, sender, recipient, amount, note });
      const signed = await signWithWallet(config, payment, sender);
      const sent = { target, sender, recipient, amount, note, txHash: toHex(signed.hash()) };

      setBusy("Sending your tip…");
      try {
        await submitPayment(config, signed);
      } catch (e) {
        if (!(e instanceof UnknownOutcomeError)) throw e;
        setClaim(sent);
        setStep("sent");
        throw new TipError(
          "The network was slow to confirm your payment. It may still go through, so don't pay again. Wait a moment, then check it below.",
        );
      }
      setClaim(sent);
      setStep("sent");
      await record(sent);
    });

  async function record(sent: TipClaim) {
    setBusy("Verifying on chain…");
    const response = await fetch("/api/tips", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sent),
    }).catch(() => undefined);
    // 409: an earlier attempt was recorded, but its answer never reached us.
    if (response?.status !== 201 && response?.status !== 409) {
      const body = await response?.json().catch(() => undefined);
      throw new TipError(body?.error ?? "Could not reach the Kyauta server.");
    }
    setStep("recorded");
  }

  const message = (
    <div aria-live="polite">
      {busy && <p className="message">{busy}</p>}
      {error && <p className="message error">{error}</p>}
    </div>
  );

  if (claim && (step === "sent" || step === "recorded"))
    return (
      <section>
        {step === "recorded" && (
          <p className="message success">
            {claim.amount} XLM sent and verified on chain. Thank you!
          </p>
        )}
        {message}
        <p>
          Transaction:{" "}
          <a
            href={`https://stellar.expert/explorer/${config.network}/tx/${claim.txHash}`}
            target="_blank"
            rel="noreferrer"
          >
            <code>{claim.txHash}</code>
          </a>
        </p>
        {step === "sent" && !busy && (
          <button onClick={() => run(() => record(claim))}>Check and record this tip</button>
        )}
      </section>
    );

  if (step === "review")
    return (
      <section>
        <dl>
          <dt>Amount</dt>
          <dd>{amount} XLM</dd>
          <dt>To</dt>
          <dd><code>{recipient}</code></dd>
          <dt>From</dt>
          <dd><code>{sender}</code></dd>
          <dt>Network</dt>
          <dd>{config.network === "public" ? "Public (real funds)" : "Testnet"}</dd>
          {note && (<><dt>Note</dt><dd>{note}</dd></>)}
        </dl>
        <p>Payments can&apos;t be undone. Check the address before you sign.</p>
        {message}
        <div className="actions">
          <button className="secondary" disabled={!!busy} onClick={() => { setError(""); setStep("edit"); }}>
            Back
          </button>
          <button disabled={!!busy} onClick={send}>
            {config.network === "public" ? "Send real funds" : "Confirm and sign"}
          </button>
        </div>
      </section>
    );

  return (
    <form onSubmit={review}>
      <label>
        Recipient&apos;s Stellar address
        <input
          value={recipient} onChange={(e) => setRecipient(e.target.value.trim())}
          placeholder="G…" autoComplete="off" spellCheck={false} required
        />
      </label>
      <label>
        Amount in XLM{config.network === "public" && ` (up to ${MAINNET_CAP_XLM})`}
        <input
          value={amount} onChange={(e) => setAmount(e.target.value.trim())}
          inputMode="decimal" placeholder="1" autoComplete="off" required
        />
      </label>
      <label>
        Note (optional, will be public)
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={MAX_NOTE_LENGTH} rows={2} />
      </label>
      {message}
      <button disabled={!!busy}>Connect Freighter and review</button>
    </form>
  );
}
