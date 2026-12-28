import type { TipMode } from "../../lib/tip";

interface Props {
  amount: string;
  recipient: string;
  note: string;
  mode: TipMode;
  /** GitHub login, when the recipient is the address that person linked. */
  login?: string;
}

/** The gift tag that shows a tip while it is being written. */
export default function TipCard({ amount, recipient, note, mode, login }: Props) {
  const short = recipient.length > 12 ? `${recipient.slice(0, 5)}…${recipient.slice(-4)}` : recipient;
  return (
    <figure className="gift-card" aria-label="Preview of your tip">
      <img src="/logo.svg" alt="" width={128} height={128} />
      <p className={amount ? "amount" : "amount blank"}>{amount || "0"} <small>XLM</small></p>
      <p>For {login ? `@${login}` : short ? <code>{short}</code> : "a contributor"}</p>
      {mode === "now" && note.trim() && <blockquote>{note}</blockquote>}
      <figcaption>{mode === "merge" ? "Paid when it’s merged" : "Paid right away"}</figcaption>
    </figure>
  );
}
