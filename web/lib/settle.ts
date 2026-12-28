// Pays out merged tips and has the bot report every tip on GitHub. Server only.
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { type PublicConfig, publicConfig } from "./config";
import {
  listUnsettled, markAnnounced, markSettled, setReleaseTx, type UnsettledTip,
} from "./db";
import { buildRelease, type EscrowTip, readTip, STATUS, submitContractCall } from "./escrow";
import { isConnectedRepo, postComment } from "./github";
import { fromStroops, type Target } from "./tip";
import { toHex } from "./hex";

// One run at a time: the oracle account can only send one transaction at once,
// and overlapping runs could comment twice. Kept on globalThis because Next.js
// can load this file separately for each route, and they must share one queue.
const shared = globalThis as { kyautaQueue?: Promise<unknown> };

/**
 * Do whatever is still outstanding for the tips on a pull request or issue.
 * Every step is checked and remembered, so running this again is always safe.
 */
export function settle(target: Target, merged: boolean): Promise<void> {
  const run = (shared.kyautaQueue ?? Promise.resolve()).then(() => settleAll(target, merged));
  shared.kyautaQueue = run.catch(() => {});
  return run;
}

async function settleAll(target: Target, merged: boolean): Promise<void> {
  if (!isConnectedRepo(target)) return;
  const config = publicConfig();
  for (const tip of listUnsettled(target, config.network)) {
    try {
      await settleOne(tip, target, merged, config);
    } catch (error) {
      // Keep going; this tip is picked up again on the next run.
      console.error(`Tip ${tip.txHash} is not settled yet:`, error);
    }
  }
}

async function settleOne(
  tip: UnsettledTip, target: Target, merged: boolean, config: PublicConfig,
): Promise<void> {
  const { contractId, tipId } = tip;
  const chain = contractId && tipId ? await readTip(config, contractId, tipId) : undefined;

  if (contractId && tipId && chain?.status === STATUS.open && merged) {
    if (Date.now() / 1000 < Number(chain.expiry)) {
      const release = await buildRelease(config, { contractId, tipId }, oracle().publicKey());
      release.sign(oracle());
      // Saved first, so the hash isn't lost if we stop before the network answers.
      setReleaseTx(tip.id, toHex(release.hash()));
      tip.releaseTx = toHex(release.hash());
      await submitContractCall(config, release);
      chain.status = STATUS.released;
    }
  }

  if (!tip.announced) {
    await postComment(target, tipComment(tip, chain, config));
    markAnnounced(tip.id);
  }
  if (!chain) markSettled(tip.id);
  if (chain?.status === STATUS.refunded) markSettled(tip.id);
  if (chain?.status === STATUS.released) {
    const tx = await confirmedTx(tip, config);
    await postComment(target, releaseComment(tip, tx, config));
    if (!tx) setReleaseTx(tip.id, null); // so the site never links to a failed attempt
    markSettled(tip.id);
  }
}

function oracle(): Keypair {
  const secret = process.env.ORACLE_SECRET;
  if (!secret) throw new Error("ORACLE_SECRET is not set");
  return Keypair.fromSecret(secret);
}

/** The saved release hash, if that transaction is the one that went through. */
async function confirmedTx(tip: UnsettledTip, config: PublicConfig): Promise<string | undefined> {
  if (!tip.releaseTx) return undefined;
  const { status } = await new rpc.Server(config.rpcUrl).getTransaction(tip.releaseTx);
  return status === rpc.Api.GetTransactionStatus.SUCCESS ? tip.releaseTx : undefined;
}

const explorer = (config: PublicConfig, path: string) =>
  `https://stellar.expert/explorer/${config.network}/${path}`;

const footer = (config: PublicConfig) =>
  config.network === "testnet" ? " (testnet, no real value)" : "";

/** The note is someone else's text: show it as code, so it can't add links or mentions. */
function quoteNote(note: string): string {
  const text = note.replace(/`/g, "'").replace(/\s+/g, " ").trim();
  return text && `\n\nNote: \`${text}\``;
}

function tipComment(tip: UnsettledTip, chain: EscrowTip | undefined, config: PublicConfig): string {
  const amount = `${fromStroops(BigInt(tip.stroops))} XLM`;
  const link = `[View the transaction](${explorer(config, `tx/${tip.txHash}`)})${footer(config)}`;
  if (!chain)
    return `🎁 **${amount} tip sent** to \`${tip.recipient}\`.${quoteNote(tip.note)}\n\n${link}`;
  const until = new Date(Number(chain.expiry) * 1000).toISOString().slice(0, 10);
  return (
    `🎁 **${amount} tip held in escrow** for \`${tip.recipient}\`. ` +
    `It is paid when this pull request is merged. If that hasn't happened by ${until}, ` +
    `the sender can take it back.\n\n${link}`
  );
}

function releaseComment(tip: UnsettledTip, tx: string | undefined, config: PublicConfig): string {
  const link = tx
    ? `[View the transaction](${explorer(config, `tx/${tx}`)})`
    : `[View the contract](${explorer(config, `contract/${tip.contractId}`)})`;
  return (
    `✅ **${fromStroops(BigInt(tip.stroops))} XLM tip paid** from escrow to ` +
    `\`${tip.recipient}\`.\n\n${link}${footer(config)}`
  );
}
