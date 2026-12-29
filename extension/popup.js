const $ = (id) => document.getElementById(id);
$("app").href = APP_URL;

/** A pasted GitHub link's path, or "" if it isn't one. */
function githubPath(link) {
  try {
    const url = new URL(/^https?:\/\//i.test(link) ? link : `https://${link}`);
    return /^(www\.)?github\.com$/.test(url.hostname) ? url.pathname : "";
  } catch {
    return "";
  }
}

$("link-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const url = tipUrl(APP_URL, githubPath($("link").value.trim()));
  if (url) chrome.tabs.create({ url });
  else $("error").textContent = "Paste the full link to a pull request or issue, like https://github.com/owner/repo/pull/12.";
});
$("link").addEventListener("input", () => { $("error").textContent = ""; });

const githubPathOf = ({ owner, repo, type, number }) =>
  `/${owner}/${repo}/${type === "pull" ? "pull" : "issues"}/${number}`;

async function takeBack(path, button) {
  button.disabled = true;
  const answer = await chrome.runtime.sendMessage({ type: "sign", action: "refund", path });
  button.disabled = false;
  if (answer?.error) $("error").textContent = answer.error;
}

function row(tip, network, now) {
  const { owner, repo, number } = tip.target;
  const path = githubPathOf(tip.target);
  const status = feedStatus(tip, now);
  const item = el(
    "li", {},
    el("strong", { textContent: `${tip.amount} XLM` }),
    el("span", { className: `status ${status}`, textContent: STATUS_LABELS[status] }),
    outLink({ href: `https://github.com${path}`, text: `${owner}/${repo}#${number}` }),
    outLink({ href: explorerUrl(network, "tx", tip.txHash), text: "Transaction" }),
    el("small", {}, "To ", el("code", { textContent: shortAddress(tip.recipient), title: tip.recipient })),
    el("small", { textContent: new Date(tip.at).toLocaleDateString(undefined, { dateStyle: "medium" }) }),
  );
  if (status === "refundable") {
    const back = el("button", { type: "button", textContent: "Take it back" });
    back.addEventListener("click", () => takeBack(path, back));
    item.append(back);
  }
  return item;
}

async function load() {
  try {
    const response = await fetch(`${APP_URL}/api/activity`, {
      credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`Kyauta answered ${response.status}`);
    const { network, tips, totals, now } = await response.json();
    if (network !== "testnet") $("network").textContent = "Not testnet: tips are off";
    $("count").textContent = totals.count;
    $("paid").textContent = `${totals.paid} XLM`;
    $("held").textContent = `${totals.held} XLM`;
    $("tips").replaceChildren(
      tips.length
        ? el("ul", {}, ...tips.map((tip) => row(tip, network, now)))
        : el("p", { textContent: "No tips yet." }),
    );
  } catch (error) {
    console.error(error);
    $("tips").replaceChildren(el("p", { textContent: "Kyauta could not be reached. Try again shortly." }));
  }
}

load();
