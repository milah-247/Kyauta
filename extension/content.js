const button = document.createElement("a");
button.id = "kyauta-button";
button.textContent = "Tip";
button.title = "Send a tip on Stellar with Kyauta";
button.target = "_blank";
button.rel = "noopener noreferrer";
button.setAttribute("aria-haspopup", "dialog");

const REFRESH_MS = 10_000;
/** The open panel: its element, the tip page it is for, and how to stop it. */
let panel;

/** Show the button on pull requests and issues, and hide it everywhere else. */
function update() {
  const url = tipUrl(APP_URL, location.pathname);
  if (panel && panel.url !== url) closePanel();
  if (!url) {
    button.remove();
    return;
  }
  button.href = url;
  // Outside <body>, which GitHub replaces when it navigates.
  if (!button.isConnected) document.documentElement.append(button);
}

// The link still opens the full tip page with Ctrl, Shift or the middle button.
button.addEventListener("click", (event) => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (panel) closePanel();
  else openPanel(button.href);
});

/** Ask the background worker for something. */
async function ask(type, path, details) {
  let answer;
  try {
    answer = await chrome.runtime.sendMessage({ ...details, type, path });
  } catch {
    // The extension was updated or reloaded, which cuts this page off from it.
    throw new Error("Kyauta was updated. Reload this page to continue.");
  }
  if (!answer || answer.error) throw new Error(answer?.error ?? "Something went wrong. Please try again.");
  return answer.value;
}

/** Read what the tip page says about the contributor and the pull request. */
function readPage(html) {
  const page = new DOMParser().parseFromString(html, "text/html");
  const recipient = page.querySelector('.tip input[name="recipient"]');
  if (!recipient) throw new Error("The tip page could not be read.");
  const merge = page.querySelector('.tip input[name="mode"][value="merge"]');
  return {
    testnet: !!page.querySelector(".network.testnet"),
    author: / by @(\S+)$/.exec(page.querySelector(".thread span")?.textContent ?? "")?.[1],
    wallet: recipient.getAttribute("value") || undefined,
    canTipOnMerge: !!merge && !merge.hasAttribute("disabled"),
    // Why a tip can't wait for the merge, in the web app's words.
    reason: page.querySelector(".tip fieldset > p")?.textContent,
  };
}

function closePanel() {
  const hadFocus = panel.element.contains(document.activeElement);
  panel.stop.abort();
  panel.element.remove();
  panel = undefined;
  if (hadFocus && button.isConnected) button.focus();
}

function openPanel(url) {
  const path = location.pathname;
  const isPull = new URL(url).searchParams.get("type") === "pull";
  const stop = new AbortController();
  const wallet = el("div", { className: "kyauta-wallet" }, el("p", { textContent: "Checking their wallet…" }));
  const form = el("div");
  const tips = el("div", {}, el("p", { textContent: "Loading tips…" }));
  const message = el("p", { className: "kyauta-error", role: "alert" });
  const close = el("button", { type: "button", className: "kyauta-close", textContent: "×", "aria-label": "Close" });
  close.addEventListener("click", closePanel);
  const element = el(
    "section", { id: "kyauta-panel", role: "dialog", "aria-label": "Tip with Kyauta" },
    el("header", {}, el("h2", { textContent: isPull ? "Tip this pull request" : "Tip this issue" }), close),
    wallet, form, message,
    el("h3", { textContent: "Tips here" }), tips,
    el("footer", {},
      el("span", { textContent: "Stellar testnet: test XLM only" }),
      outLink({ href: url, text: "Full tip page" })),
  );
  element.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closePanel();
    event.stopPropagation(); // keep GitHub's keyboard shortcuts out of our fields
  });
  panel = { element, url, stop };
  document.documentElement.append(element);
  close.focus();

  async function sign(details, control) {
    message.textContent = "";
    control.disabled = true;
    try {
      await ask("sign", path, details);
    } catch (error) {
      message.textContent = error.message;
    } finally {
      control.disabled = false;
    }
  }

  ask("page", path).then(readPage).then((page) => {
    if (!page.testnet) throw new Error("This extension only works on the Stellar testnet.");
    wallet.replaceChildren(...walletStatus(page));
    form.replaceChildren(tipForm(page, isPull, sign));
  }).catch((error) => {
    wallet.replaceChildren(el("p", { textContent: "Their wallet could not be checked." }));
    message.textContent = error.message;
  });

  let loading = false;
  async function refresh() {
    if (document.hidden || loading) return;
    loading = true;
    try {
      const { escrows, activity } = await ask("tips", path);
      showTips(tips, threadTips(escrows, activity, url), sign);
    } catch (error) {
      // Keep showing the last answer, if there was one.
      if (!tips.querySelector("ul")) tips.replaceChildren(el("p", { textContent: error.message }));
    } finally {
      loading = false;
    }
  }
  refresh();
  const timer = setInterval(refresh, REFRESH_MS);
  stop.signal.addEventListener("abort", () => clearInterval(timer));
  // Coming back from the signing window.
  window.addEventListener("focus", refresh, { signal: stop.signal });
}

function walletStatus({ author, wallet }) {
  const who = author ? `@${author}` : "The contributor";
  const status = wallet
    ? el("p", { className: "kyauta-linked" }, `${who} linked a wallet: `, el("code", { textContent: shortAddress(wallet), title: wallet }))
    : el("p", {
      textContent: author
        ? `${who} hasn't linked a wallet yet. You can still enter their address in the next step.`
        : "Kyauta couldn't tell who opened this. You can enter their address in the next step.",
    });
  const help = el(
    "details", {},
    el("summary", { textContent: wallet ? "How to change it" : "How to link a wallet" }),
    el("p", {}, "They comment ", el("code", { textContent: "/wallet G…" }),
      " with their own Stellar address, on a pull request or issue where Kyauta is set up. It works for every later tip."),
    el("p", { textContent: "Only share the address that starts with G. A key that starts with S is secret." }),
  );
  return [status, help];
}

function tipForm({ author, wallet, canTipOnMerge, reason }, isPull, sign) {
  const amount = el("input", {
    id: "kyauta-amount", inputMode: "decimal", placeholder: "1", autocomplete: "off",
    "aria-describedby": "kyauta-summary",
  });
  const presets = ["1", "2", "5"].map((value) => {
    const preset = el("button", { type: "button", textContent: `${value} XLM`, "aria-pressed": "false" });
    preset.addEventListener("click", () => { amount.value = value; show(); });
    return preset;
  });
  const choice = (value, title, detail, props) => el(
    "label", {},
    el("input", { type: "radio", name: "kyauta-mode", value, ...props }),
    el("span", {}, title, el("small", { textContent: detail })),
  );
  const why = !isPull ? "Only pull requests can be tipped on merge." : reason;
  const summary = el("p", { id: "kyauta-summary", className: "kyauta-summary" });
  const next = el("button", { className: "kyauta-primary", textContent: "Continue to sign" });
  const form = el(
    "form", { noValidate: true },
    el("label", { htmlFor: "kyauta-amount", textContent: "Amount in XLM" }), amount,
    el("div", { className: "kyauta-presets" }, ...presets),
    el("fieldset", {},
      el("legend", { textContent: "When to pay" }),
      choice("now", "Pay now", "Sent straight to their wallet", { checked: true }),
      choice("merge", "When it's merged", "Held in escrow for up to 30 days", { disabled: !canTipOnMerge })),
    !canTipOnMerge && why && el("p", { textContent: why }),
    summary, next,
  );
  const mode = () => form.querySelector('input[name="kyauta-mode"]:checked').value;

  /** Say who gets what, and where, before anything is opened. */
  function show() {
    const value = amount.value.trim();
    for (const preset of presets) preset.setAttribute("aria-pressed", String(preset.textContent === `${value} XLM`));
    const problem = value && amountProblem(value);
    amount.setAttribute("aria-invalid", String(!!problem));
    const to = wallet ? `${author ? `@${author}` : "the contributor"} (${shortAddress(wallet)})` : "an address you enter next";
    summary.textContent = problem || (value
      ? `${value} XLM to ${to}, on Stellar testnet, ${mode() === "merge" ? "paid when it's merged" : "paid now"}. You check it again before you sign in Freighter.`
      : "Choose an amount to continue.");
  }
  form.addEventListener("input", show);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const value = amount.value.trim();
    if (amountProblem(value)) {
      amount.setAttribute("aria-invalid", "true");
      summary.textContent = amountProblem(value);
      amount.focus();
      return;
    }
    sign({ action: "tip", amount: value, mode: mode() }, next);
  });
  show();
  return form;
}

function showTips(container, tips, sign) {
  // Leave the list alone while nothing changed, so it keeps its focus.
  const state = JSON.stringify(tips);
  if (container.dataset.state === state) return;
  container.dataset.state = state;
  if (tips.length === 0) {
    container.replaceChildren(el("p", { textContent: "No recent tips here yet." }));
    return;
  }
  container.replaceChildren(el("ul", {}, ...tips.map((tip) => {
    const { status, amount, recipient, sender, expiry, link } = tip;
    const until = expiry && new Date(expiry * 1000).toLocaleDateString(undefined, { dateStyle: "medium" });
    const item = el(
      "li", {},
      el("strong", { textContent: amount ? `${amount} XLM` : "Tip" }),
      el("span", { className: `kyauta-status kyauta-${status}`, textContent: STATUS_LABELS[status] }),
      recipient && el("span", {}, "To ", el("code", { textContent: shortAddress(recipient), title: recipient })),
      status === "escrow" && el("small", { textContent: `Waiting for the merge, until ${until}` }),
      status === "refundable" && el("small", { textContent: `Not merged by ${until}. The sender (${shortAddress(sender)}) can take it back.` }),
      outLink(link),
    );
    if (status === "refundable") {
      const back = el("button", { type: "button", textContent: `Take back ${amount} XLM` });
      back.addEventListener("click", () => sign({ action: "refund" }, back));
      item.append(back);
    }
    return item;
  })));
}

update();
// GitHub changes pages without reloading, so content scripts only run once.
if (window.navigation) {
  window.navigation.addEventListener("currententrychange", update);
} else {
  setInterval(update, 1000);
}
