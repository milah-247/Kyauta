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

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function TipPage({ searchParams }: Props) {
  let target: Target;
  try {
    target = parseTarget(await searchParams);
  } catch (error) {
    if (!(error instanceof TipError)) throw error;
    return (
      <>
        <h1>🎁 Kyauta</h1>
        <p className="message error">
          {error.message} Open this page from the Kyauta button on a pull request or issue.
        </p>
      </>
    );
  }

  const config = publicConfig();
  const isPull = target.type === "pull";
  const [escrows, { state, author }] = await Promise.all([
    loadEscrows(target, config),
    getThread(target),
  ]);
  const wallet = author && findWallet(author.id);
  // GitHub doesn't resend failed webhooks, so catch up on anything that was missed.
  after(() => settle(target, state === "merged"));
  return (
    <>
      <h1>🎁 Send a tip</h1>
      <p>
        For{" "}
        <a href={targetUrl(target)} target="_blank" rel="noreferrer">
          {target.owner}/{target.repo}#{target.number}
        </a>{" "}
        ({isPull ? "pull request" : "issue"})
      </p>
      <p className={`network ${config.network}`}>
        {config.network === "public"
          ? "Public network: this sends real funds"
          : "Testnet: test XLM with no real value"}
      </p>
      <TipForm
        target={target} config={config} pull={isPull ? state : undefined}
        author={author?.login} wallet={wallet}
      />
      <EscrowList escrows={escrows} config={config} />
    </>
  );
}
