import type { PublicConfig } from "./config";
import type { Tip } from "./db";
import {
  checkAddress, checkAmount, checkNote, parseTarget, TipError, tipMemo, toStroops,
} from "./tip";

/** Verification failure, with the HTTP status to answer with. */
export class VerifyError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

// The Horizon fields we rely on.
interface HorizonTransaction {
  hash: string;
  successful: boolean;
  memo_type: string;
  memo?: string;
  fee_bump_transaction?: unknown;
}
interface HorizonOperation {
  type: string;
  from?: string;
  to?: string;
  asset_type?: string;
  amount?: string;
}

async function horizon<T>(config: PublicConfig, path: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(config.horizonUrl.replace(/\/$/, "") + path, {
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new VerifyError(502, "Could not reach the Stellar network. Try again shortly.");
  }
  if (response.status === 404)
    throw new VerifyError(404, `This transaction is not on the ${config.network} network yet.`);
  if (!response.ok)
    throw new VerifyError(502, "The Stellar network returned an error. Try again shortly.");
  return response.json();
}

/**
 * Check a claimed tip against the ledger. Nothing in the claim is trusted: the
 * transaction must be exactly the payment our tip page builds for it.
 */
export async function verifyTip(input: unknown, config: PublicConfig): Promise<Tip> {
  if (typeof input !== "object" || input === null)
    throw new VerifyError(400, "Expected a JSON object.");
  const body = input as Record<string, unknown>;

  let tip: Tip;
  try {
    const { txHash } = body;
    if (typeof txHash !== "string" || !/^[0-9a-f]{64}$/.test(txHash))
      throw new TipError("The transaction hash must be 64 lowercase hex characters.");
    tip = {
      txHash,
      network: config.network,
      target: parseTarget((body.target ?? {}) as Record<string, unknown>),
      sender: checkAddress(body.sender, "sender"),
      recipient: checkAddress(body.recipient, "recipient"),
      stroops: checkAmount(body.amount, config.network),
      note: checkNote(body.note ?? ""),
    };
  } catch (error) {
    if (error instanceof TipError) throw new VerifyError(400, error.message);
    throw error;
  }

  const tx = await horizon<HorizonTransaction>(config, `/transactions/${tip.txHash}`);
  // A fee-bump transaction can be looked up by two hashes, which would let one
  // payment be recorded twice. Our page never creates them.
  if (tx.hash !== tip.txHash || tx.fee_bump_transaction)
    throw new VerifyError(422, "Fee-bump transactions are not supported.");
  if (!tx.successful) throw new VerifyError(422, "This transaction failed on chain.");
  const memo = Buffer.from(tipMemo(tip.target, tip.note)).toString("base64");
  if (tx.memo_type !== "hash" || tx.memo !== memo)
    throw new VerifyError(422, "This payment was not made for this pull request or issue.");

  const { _embedded } = await horizon<{ _embedded: { records: HorizonOperation[] } }>(
    config,
    `/transactions/${tip.txHash}/operations`,
  );
  const [payment, ...others] = _embedded.records;
  if (payment?.type !== "payment" || others.length > 0)
    throw new VerifyError(422, "This transaction is not a single payment.");
  if (payment.asset_type !== "native") throw new VerifyError(422, "The payment is not in XLM.");
  if (payment.from !== tip.sender) throw new VerifyError(422, "The sender does not match.");
  if (payment.to !== tip.recipient) throw new VerifyError(422, "The recipient does not match.");
  if (toStroops(payment.amount) !== tip.stroops)
    throw new VerifyError(422, "The amount does not match.");
  return tip;
}
