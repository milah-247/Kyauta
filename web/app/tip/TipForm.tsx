"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { PublicConfig } from "../../lib/config";
import {
  buildEscrow, DAY_SECS, DEFAULT_ESCROW_DAYS, ESCROW_DAYS, type EscrowDays, submitContractCall,
} from "../../lib/escrow";
import type { PullState } from "../../lib/github";
import { toHex } from "../../lib/hex";
import { buildPayment, submitPayment, UnknownOutcomeError } from "../../lib/payment";
import { clearPending, loadPending, savePending } from "../../lib/pending";
import {
  checkAddress, checkAmount, checkNote, MAINNET_CAP_XLM, MAX_NOTE_LENGTH, type Target,
  type TipClaim, TipError, type TipMode,
} from "../../lib/tip";
import { connectWallet, signWithWallet } from "../../lib/wallet";
import TipCard from "./TipCard";

const PRESETS = ["1", "2", "5"];

/** The visitor's local date, that many days from now. */
const dateIn = (days: number) =>
  new Date(Date.now() + days * DAY_SECS * 1000).toLocaleDateString("en", { dateStyle: "long" });

/** The message for a value that breaks a rule, or nothing if it is fine or still empty. */
function problem(value: string, check: () => unknown): string | undefined {
  if (!value) return undefined;
  try {
    check();
    return undefined;
  } catch (e) {
    return (e as Error).message;
  }
}

type Field = "mode" | "days" | "recipient" | "amount" | "note";
type Step = "edit" | "review" | "sent" | "recorded";

interface Props {
  target: Target;
  config: PublicConfig;
  /** Only set for pull requests. */
  pull?: PullState;
  /** GitHub login of whoever opened the pull request or issue. */
  author?: string;
  /** The address the author linked with /wallet. */
  wallet?: string;
  /** Shown above the gift card. */
  heading: ReactNode;
  /** Shown below the form. */
  children: ReactNode;
}

export default function TipForm({ target, config, pull, author, wallet, heading, children }: Props) {
  const router = useRouter();
  const [mode, setMode] = useState<TipMode>("now");
  const [days, setDays] = useState<EscrowDays>(DEFAULT_ESCROW_DAYS);
  const [step, setStep] = useState<Step>("edit");
  const [recipient, setRecipient] = useState(wallet ?? "");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [sender, setSender] = useState("");
  const [claim, setClaim] = useState<TipClaim>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [addressLeft, setAddressLeft] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const editing = useRef<Field>(undefined);

  // Coming back from the review to change one thing: go straight to it.
  useEffect(() => {
    if (step !== "edit" || !editing.current) return;
    form.current?.querySelector<HTMLElement>(`[name="${editing.current}"]:not([type="radio"]), [name="${editing.current}"]:checked`)?.focus();
    editing.current = undefined;
  }, [step]);

  // Pick up a payment that was sent before but never recorded.
  useEffect(() => {
    const pending = loadPending(config.network, target);
    if (!pending) return;
    setClaim(pending);
    setStep("sent");
    // The page sends new objects on every refresh; this should only run once.
  }, []);

  const onMerge = mode === "merge";
  // Without a future merge, an escrowed tip would only sit there until it expires.
  const canTipOnMerge = pull === "open" || pull === "unknown";

  const build = (from: string) =>
    onMerge
      ? buildEscrow(config, { target, sender: from, recipient, amount, days })
      : buildPayment(config, { target, sender: from, recipient, amount, note });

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
      await build(address);
      setSender(address);
      setStep("review");
    });
  };

  const send = () =>
    run(async () => {
      setBusy("Waiting for your signature in Freighter…");
      const signed = await signWithWallet(config, await build(sender), sender);
      const sent = {
        mode, target, sender, recipient, amount,
        note: onMerge ? "" : note,
        txHash: toHex(signed.hash()),
      };

      setBusy("Sending your tip…");
      savePending(config.network, sent);
      try {
        await (onMerge ? submitContractCall : submitPayment)(config, signed);
      } catch (e) {
        if (!(e instanceof UnknownOutcomeError)) {
          clearPending(config.network, target);
          throw e;
        }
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
    const post = () =>
      fetch("/api/tips", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sent),
      }).catch(() => undefined);
    let response = await post();
    // 404: the server's Stellar node may be a ledger behind the browser's.
    for (let i = 0; response?.status === 404 && i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      response = await post();
    }
    // 409: an earlier attempt was recorded, but its answer never reached us.
    if (response?.status !== 201 && response?.status !== 409) {
      const body = await response?.json().catch(() => undefined);
      throw new TipError(body?.error ?? "Could not reach the Kyauta server.");
    }
    clearPending(config.network, target);
    setStep("recorded");
    router.refresh(); // show the new tip in the escrow list
  }

  function startAgain() {
    clearPending(config.network, target);
    setClaim(undefined);
    setError("");
    setStep("edit");
  }

  function edit(field?: Field) {
    editing.current = field;
    setError("");
    setStep("edit");
  }

  const editButton = (field: Field, name: string) => (
    <button className="edit" disabled={!!busy} onClick={() => edit(field)} aria-label={`Change the ${name}`}>
      Edit
    </button>
  );

  // Once a tip is signed, the card shows what was signed.
  const shown = claim ?? { amount, recipient, note, mode };
  const layout = (content: ReactNode) => (
    <>
      <aside>
        {heading}
        <TipCard
          amount={shown.amount} recipient={shown.recipient} note={shown.note} mode={shown.mode}
          login={wallet && shown.recipient === wallet ? author : undefined}
        />
        <p className={`network ${config.network}`}>
          {config.network === "public"
            ? "Public network: this sends real funds"
            : "Testnet: test XLM with no real value"}
        </p>
      </aside>
      <div className="panel">
        {content}
        {children}
      </div>
    </>
  );

  const message = (
    <div aria-live="polite">
      {busy && <p className="message">{busy}</p>}
      {error && <p className="message error">{error}</p>}
    </div>
  );

  if (claim && (step === "sent" || step === "recorded"))
    return layout(
      <section>
        {step === "recorded" && (
          <p className="message success">
            {claim.mode === "merge"
              ? `${claim.amount} XLM is in escrow, verified on chain. It will be paid when this pull request is merged.`
              : `${claim.amount} XLM sent and verified on chain. Thank you!`}
          </p>
        )}
        {step === "sent" && !busy && (
          <p>
            Your {claim.amount} XLM tip was signed, but Kyauta hasn&apos;t recorded it yet. Check it
            before you send another one.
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
          <div className="actions">
            <button className="secondary" onClick={startAgain}>Discard</button>
            <button onClick={() => run(() => record(claim))}>Check and record this tip</button>
          </div>
        )}
      </section>,
    );

  if (step === "review")
    return layout(
      <section>
        <h2>Check your tip</h2>
        <dl className="review">
          <dt>Amount</dt>
          <dd>{amount} XLM {editButton("amount", "amount")}</dd>
          <dt>To</dt>
          <dd><code>{recipient}</code> {editButton("recipient", "recipient")}</dd>
          <dt>From</dt>
          <dd><code>{sender}</code></dd>
          <dt>Network</dt>
          <dd>{config.network === "public" ? "Public (real funds)" : "Testnet"}</dd>
          <dt>Paid</dt>
          <dd><span>{onMerge ? "When this pull request is merged" : "Now"}</span> {pull && canTipOnMerge && editButton("mode", "payment time")}</dd>
          {onMerge && (
            <>
              <dt>Deadline</dt>
              <dd><span>{days} days after you sign, around {dateIn(days)}</span> {editButton("days", "deadline")}</dd>
            </>
          )}
          {!onMerge && (<><dt>Note</dt><dd><span>{note || "None"}</span> {editButton("note", "note")}</dd></>)}
        </dl>
        <p>
          {onMerge
            ? `Your XLM is held by the escrow contract. If the pull request isn't merged within ${days} days, you can get it back here. You can't cancel before then.`
            : "Payments can't be undone. Check the address before you sign."}
        </p>
        {message}
        <div className="actions">
          <button className="secondary" disabled={!!busy} onClick={() => edit()}>
            Back
          </button>
          <button disabled={!!busy} onClick={send}>
            {config.network === "public" ? "Send real funds" : "Confirm and sign"}
          </button>
        </div>
      </section>,
    );

  const addressProblem = addressLeft ? problem(recipient, () => checkAddress(recipient, "recipient")) : undefined;
  const amountProblem = problem(amount, () => checkAmount(amount, config.network));

  return layout(
    <form onSubmit={review} ref={form}>
      {pull && (
        <fieldset>
          <legend>When to pay</legend>
          <label className="choice">
            <input type="radio" name="mode" value="now" checked={!onMerge} onChange={() => setMode("now")} />
            <span>Now<small>Sent straight to their wallet</small></span>
          </label>
          <label className="choice">
            <input
              type="radio" name="mode" value="merge" checked={onMerge} disabled={!canTipOnMerge}
              onChange={() => setMode("merge")}
            />
            <span>
              When this pull request is merged
              <small>Held in escrow until then, or until a deadline you choose</small>
            </span>
          </label>
          {!canTipOnMerge && (
            <p>
              {pull === "unsupported"
                ? "Kyauta isn't connected to this repository, so you can only tip now."
                : `This pull request is already ${pull}, so you can only tip now.`}
            </p>
          )}
          {pull === "unknown" && onMerge && (
            <p>GitHub couldn&apos;t confirm that this pull request is open. Check it before you pay.</p>
          )}
        </fieldset>
      )}
      {onMerge && (
        <fieldset className="days">
          <legend>If it isn&apos;t merged, take the tip back after</legend>
          {ESCROW_DAYS.map((choice) => (
            <label className="choice" key={choice}>
              <input
                type="radio" name="days" value={choice} checked={days === choice}
                onChange={() => setDays(choice)}
              />
              <span>{choice} days</span>
            </label>
          ))}
          <p>You can&apos;t cancel before then.</p>
        </fieldset>
      )}
      <label>
        Recipient&apos;s Stellar address
        <input
          name="recipient" value={recipient} onChange={(e) => setRecipient(e.target.value.trim())}
          onBlur={() => setAddressLeft(true)} aria-invalid={!!addressProblem}
          placeholder="G…" autoComplete="off" spellCheck={false} required
        />
      </label>
      <div className="field-error" aria-live="polite">{addressProblem}</div>
      {author && (
        <p className="hint">
          {!wallet
            ? `@${author} hasn't linked a wallet. They can comment "/wallet G..." with their address on GitHub.`
            : recipient === wallet
              ? `This is the address @${author} linked on GitHub.`
              : `This is not the address @${author} linked on GitHub.`}
        </p>
      )}
      <label>
        Amount in XLM{config.network === "public" && ` (up to ${MAINNET_CAP_XLM})`}
        <input
          name="amount" value={amount} onChange={(e) => setAmount(e.target.value.trim())}
          aria-invalid={!!amountProblem}
          inputMode="decimal" placeholder="1" autoComplete="off" required
        />
      </label>
      <div className="field-error" aria-live="polite">{amountProblem}</div>
      <div className="presets" role="group" aria-label="Common amounts">
        {PRESETS.map((preset) => (
          <button
            key={preset} type="button" className="secondary" aria-pressed={amount === preset}
            onClick={() => setAmount(preset)}
          >
            {preset} XLM
          </button>
        ))}
      </div>
      {!onMerge && (
        <label>
          Note (optional, will be public)
          <textarea name="note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={MAX_NOTE_LENGTH} rows={2} />
          <small>{MAX_NOTE_LENGTH - note.length} characters left</small>
        </label>
      )}
      {message}
      <button disabled={!!busy}>Connect Freighter and review</button>
    </form>,
  );
}
