import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";
import { type PublicConfig, publicConfig } from "../../lib/config";
import { findWallet, listEscrows } from "../../lib/db";
import { readTip } from "../../lib/escrow";
import { getThread } from "../../lib/github";
import { settle } from "../../lib/settle";
import { parseTarget, fromStroops, targetUrl, TipError, type Target } from "../../lib/tip";
import EscrowList, { type EscrowView } from "./EscrowList";
import TipForm from "./TipForm";

/** Escrow tips for this target, with their current state read from the contract. */
function loadEscrows(target: Target, config: PublicConfig): Promise<EscrowView[]> {
  return Promise.all(
    listEscrows(target, config.network).map(async (record) => {
      const tip = await readTip(config, record.contractId, record.tipId).catch((error) => {
        console.error(error);
        return undefined;
      });
      if (!tip) return record;
      return {
        ...record,
        chain: {
          sender: tip.sender,
          recipient: tip.recipient,
          amount: fromStroops(tip.amount),
          status: tip.status,
          expiry: Number(tip.expiry),
          expired: Date.now() / 1000 >= Number(tip.expiry),
        },
      };
    }),
  );
}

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
      <aside>
        <img src="/gift.svg" alt="" width={512} height={512} />
        <h1>Send a tip</h1>
        <p className="thread">
          {title && <strong>{title}</strong>}
          <a href={targetUrl(target)} target="_blank" rel="noreferrer">{name}</a>
          <span>
            {isPull ? "Pull request" : "Issue"}
            {author && ` by @${author.login}`}
          </span>
        </p>
        <p className={`network ${config.network}`}>
          {config.network === "public"
            ? "Public network: this sends real funds"
            : "Testnet: test XLM with no real value"}
        </p>
      </aside>
      <div className="panel">
        <TipForm
          target={target} config={config} pull={isPull ? state : undefined}
          author={author?.login} wallet={wallet}
        />
        <EscrowList escrows={escrows} config={config} />
      </div>
    </div>
  );
}
