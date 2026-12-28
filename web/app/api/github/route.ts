import { createHmac, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { linkWallet } from "../../../lib/db";
import { postComment } from "../../../lib/github";
import { settle } from "../../../lib/settle";
import { checkAddress, TipError } from "../../../lib/tip";

// The parts of GitHub's payloads that we use.
interface Payload {
  action: string;
  repository: { name: string; owner: { login: string } };
  comment?: { body: string; created_at: string; user: { id: number; login: string } | null };
  issue?: { number: number };
  pull_request?: { number: number; merged: boolean };
}

const MAX_BODY_BYTES = 5_000_000;

/** GitHub webhook. Answers at once and works afterwards, as GitHub only waits 10 seconds. */
export async function POST(request: Request): Promise<Response> {
  const secret = process.env.WEBHOOK_SECRET;
  if (!secret) {
    console.error("WEBHOOK_SECRET is not set, so webhooks are refused.");
    return new Response("Not configured", { status: 500 });
  }
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES)
    return new Response("Too large", { status: 413 });
  const body = Buffer.from(await request.arrayBuffer());
  if (!isSigned(body, request.headers.get("x-hub-signature-256"), secret))
    return new Response("Invalid signature", { status: 401 });

  let payload: Payload;
  try {
    payload = JSON.parse(body.toString("utf8"));
  } catch {
    return new Response("Set the webhook's content type to application/json", { status: 400 });
  }

  const event = request.headers.get("x-github-event");
  if (event === "issue_comment" && payload.action === "created") return onComment(payload);
  if (event === "pull_request" && payload.action === "closed" && payload.pull_request?.merged) {
    const { number } = payload.pull_request;
    const { owner, name } = payload.repository;
    after(() => settle({ owner: owner.login, repo: name, type: "pull", number }, true));
    return new Response("Releasing tips", { status: 202 });
  }
  return new Response("Ignored");
}

function isSigned(body: Buffer, header: string | null, secret: string): boolean {
  const expected = Buffer.from(
    `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
  );
  const actual = Buffer.from(header ?? "");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * Handle "/wallet G...". Only new comments count: maintainers can edit other
 * people's comments, so an edit doesn't prove who chose the address.
 */
function onComment({ comment, issue, repository }: Payload): Response {
  const [command, input] = comment?.body.trim().split(/\s+/) ?? [];
  if (command !== "/wallet" || !comment?.user || !issue) return new Response("Ignored");

  let reply: string;
  try {
    const address = checkAddress(input, "wallet");
    if (!linkWallet(comment.user, address, comment.created_at)) return new Response("Already linked");
    reply = `✅ @${comment.user.login}, tips for you will go to \`${address}\`. Comment \`/wallet G...\` again to change it.`;
  } catch (error) {
    if (!(error instanceof TipError)) throw error;
    reply = /^S[A-Z2-7]{55}$/.test(input ?? "")
      ? `⚠️ @${comment.user.login}, that looks like a **secret key**, and it is now public. Move your funds to a new account and stop using this one. Never share a key that starts with S.`
      : `@${comment.user.login}, that isn't a valid Stellar address. Use \`/wallet G...\` with your public address, which starts with G and has 56 characters.`;
  }
  const target = { owner: repository.owner.login, repo: repository.name, number: issue.number };
  after(() => postComment(target, reply).catch(console.error));
  return new Response("Wallet command handled", { status: 202 });
}
