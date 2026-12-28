import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";
import { publicConfig } from "../../lib/config";
import { findWallet } from "../../lib/db";
import { getThread } from "../../lib/github";
import { loadEscrows } from "../../lib/live";
import { settle } from "../../lib/settle";
import { parseTarget, targetUrl, TipError, type Target } from "../../lib/tip";
import EscrowList from "./EscrowList";
import TipForm from "./TipForm";

export const metadata: Metadata = { title: "Send a tip" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function TipPage({ searchParams }: Props) {
  let target: Target;
  try {
    target = parseTarget(await searchParams);
  } catch (error) {
    if (!(error instanceof TipError)) throw error;
    return (
      <div className="wrap tip-missing">
        <h1>Which pull request or issue?</h1>
        <p>{error.message}</p>
        <p>
          Open this page from the Kyauta button on GitHub, or{" "}
          <Link href="/">paste a link on the home page</Link>.
        </p>
      </div>
    );
  }

  const config = publicConfig();
  const isPull = target.type === "pull";
  const [escrows, { state, author, title }] = await Promise.all([
    loadEscrows(target, config),
    getThread(target),
  ]);
  const wallet = author && findWallet(author.id);
  // GitHub doesn't resend failed webhooks, so catch up on anything that was missed.
  after(() => settle(target, state === "merged"));
  const name = `${target.owner}/${target.repo}#${target.number}`;
  return (
    <div className="wrap tip">
      <TipForm
        target={target} config={config} pull={isPull ? state : undefined}
        author={author?.login} wallet={wallet}
        heading={
          <>
            <h1>Send a tip</h1>
            <p className="thread">
              {title && <strong>{title}</strong>}
              <a href={targetUrl(target)} target="_blank" rel="noreferrer">{name}</a>
              <span>
                {isPull ? "Pull request" : "Issue"}
                {author && ` by @${author.login}`}
              </span>
            </p>
          </>
        }
      >
        <EscrowList escrows={escrows} config={config} target={target} />
      </TipForm>
    </div>
  );
}
