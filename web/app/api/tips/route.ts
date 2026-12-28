import { after } from "next/server";
import { publicConfig } from "../../../lib/config";
import { hasTip, saveTip } from "../../../lib/db";
import { STATUS } from "../../../lib/escrow";
import { getThread } from "../../../lib/github";
import { catchUp, loadEscrows } from "../../../lib/live";
import { settle } from "../../../lib/settle";
import { parseTarget, TipError } from "../../../lib/tip";
import { VerifyError, verifyTip } from "../../../lib/verify";

const MAX_BODY_LENGTH = 4_000;

/** The escrow tips for one pull request, polled by the tip page. */
export async function GET(request: Request): Promise<Response> {
  try {
    const target = parseTarget(Object.fromEntries(new URL(request.url).searchParams));
    const escrows = await loadEscrows(target, publicConfig());
    if (escrows.some((escrow) => escrow.chain?.status === STATUS.open)) after(() => catchUp(target));
    return Response.json(escrows, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof TipError) return Response.json({ error: error.message }, { status: 400 });
    console.error("GET /api/tips failed:", error);
    return Response.json({ error: "Something went wrong on the server." }, { status: 500 });
  }
}

/** Record a tip, once it has been verified on chain. */
export async function POST(request: Request): Promise<Response> {
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_LENGTH) throw new VerifyError(413, "The request is too large.");
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new VerifyError(400, "Expected a JSON object.");
    }

    const reused = new VerifyError(409, "This transaction has already been recorded.");
    const txHash = (body as { txHash?: unknown } | null)?.txHash;
    if (typeof txHash === "string" && hasTip(txHash)) throw reused;
    const tip = await verifyTip(body, publicConfig());
    // The database's unique constraint settles two requests racing each other.
    if (!saveTip(tip)) throw reused;
    // Comment on GitHub, and pay out at once if the pull request was merged meanwhile.
    after(async () => {
      const { state } = await getThread(tip.target);
      await settle(tip.target, state === "merged");
    });
    return Response.json({ txHash: tip.txHash }, { status: 201 });
  } catch (error) {
    if (error instanceof VerifyError)
      return Response.json({ error: error.message }, { status: error.status });
    console.error("POST /api/tips failed:", error);
    return Response.json({ error: "Something went wrong on the server." }, { status: 500 });
  }
}
