// Helpers shared by the GitHub panel, the popup and the background worker.
// Nothing here pays: the web app builds, checks and sends every transaction.

/** The contract's Status enum, as GET /api/tips reports it. */
const CHAIN_STATUS = { 0: "escrow", 1: "paid", 2: "refunded" };

const STATUS_LABELS = {
  sent: "Paid",
  paid: "Paid on merge",
  escrow: "In escrow",
  refundable: "Refundable",
  refunded: "Refunded",
  unknown: "Checking…",
};

/** How long a tip waits for a merge, as set by the web app. */
const ESCROW_MS = 30 * 24 * 60 * 60 * 1000;

/** What is wrong with an amount, or "" if it is fine. The web app checks it again. */
function amountProblem(amount) {
  return /^\d{1,11}(\.\d{1,7})?$/.test(amount) && /[1-9]/.test(amount)
    ? ""
    : "Enter an amount above 0, with at most 7 decimal places.";
}

/**
 * The tip page, with instructions for sign.js after the "#". That part of an
 * address stays in the browser. There is never a recipient in it: the web app
 * looks that up itself.
 */
function signUrl(tipPage, { action, amount = "", mode = "" }) {
  const values = action === "refund" ? { action } : { action, amount, mode };
  return `${tipPage}#kyauta?${new URLSearchParams(values)}`;
}

const shortAddress = (address) => `${address.slice(0, 5)}…${address.slice(-4)}`;

const explorerUrl = (network, kind, id) => `https://stellar.expert/explorer/${network}/${kind}/${id}`;

/** Whether a tip from the public feed belongs to this tip page. */
function isForPage(tip, tipPage) {
  const page = new URL(tipPage).searchParams;
  return ["owner", "repo", "type", "number"].every(
    (key) => String(tip.target[key]).toLowerCase() === page.get(key).toLowerCase(),
  );
}

/**
 * Every tip we can show for one pull request or issue: its escrow tips, then
 * the direct ones that are still in the public feed.
 */
function threadTips(escrows, activity, tipPage) {
  const network = activity?.network ?? "testnet";
  const feed = (activity?.tips ?? []).filter((tip) => isForPage(tip, tipPage));

  const held = escrows.map(({ contractId, chain, payoutTx }) => {
    const contract = { href: explorerUrl(network, "contract", contractId), text: "View the contract" };
    if (!chain) return { status: "unknown", link: contract };
    const { amount, recipient, sender, expiry, expired } = chain;
    let status = CHAIN_STATUS[chain.status] ?? "unknown";
    if (status === "escrow" && expired) status = "refundable";
    // The feed knows the transaction that made the tip, but not the tip's id, so
    // only use it when there is no doubt about which tip it means.
    const same = (tip) => tip.recipient === recipient && tip.amount === amount;
    const matches = feed.filter((tip) => tip.status !== "sent" && same(tip));
    const alone = escrows.filter((other) => other.chain && same(other.chain)).length === 1;
    const madeTx = alone && matches.length === 1 && matches[0].status !== "paid" && matches[0].txHash;
    let link = contract;
    if (payoutTx) link = { href: explorerUrl(network, "tx", payoutTx), text: "View the payout" };
    else if (madeTx) link = { href: explorerUrl(network, "tx", madeTx), text: "View the tip" };
    return { status, amount, recipient, sender, expiry, link };
  });

  const direct = feed
    .filter((tip) => tip.status === "sent")
    .map(({ status, amount, recipient, txHash }) => ({
      status, amount, recipient,
      link: { href: explorerUrl(network, "tx", txHash), text: "View the payment" },
    }));
  return [...held, ...direct];
}

/** A feed tip's status. The feed doesn't say when a waiting tip has expired. */
function feedStatus(tip, now) {
  return tip.status === "escrow" && now - tip.at > ESCROW_MS ? "refundable" : tip.status;
}

/** Create an element. Text is always added as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith("aria-")) node.setAttribute(name, value);
    else if (value !== undefined) node[name] = value;
  }
  node.append(...children.filter((child) => child || child === 0));
  return node;
}

const outLink = ({ href, text }) =>
  el("a", { href, target: "_blank", rel: "noopener noreferrer", textContent: text });
