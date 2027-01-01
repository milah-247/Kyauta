// Runs on the web app's tip page. When the extension opened it, fill in the form
// the way the visitor would. It never submits, signs, or fills in a recipient.
const TRY_MS = 200;
const GIVE_UP_MS = 15_000;

/** Change a field so that React notices. */
function type(input, value) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Fill in the tip. Returns true once the page has taken it over. */
function fillTip(amount, mode) {
  const form = document.querySelector(".tip form");
  if (!form) return false;
  const merge = form.querySelector('input[name="mode"][value="merge"]');
  // The page hides the note for tips on merge, which shows what it has selected.
  const onMerge = !form.querySelector('textarea[name="note"]');
  const wantMerge = mode === "merge";
  // It was merged or closed meanwhile. The page says so; don't turn this into a direct payment.
  if (wantMerge && (!merge || merge.disabled)) return true;
  if (wantMerge && !onMerge) {
    if (merge.checked) form.querySelector('input[name="mode"][value="now"]').click();
    merge.click();
    return false;
  }
  const field = form.querySelector('input[name="amount"]');
  // The gift card only follows once the page is running.
  if (document.querySelector(".gift-card .amount")?.firstChild?.textContent.trim() === amount) return true;
  if (field.value === amount) type(field, "");
  type(field, amount);
  return false;
}

/** Point out the page's own refund buttons. */
function showRefund() {
  const buttons = document.querySelectorAll(".escrows li button.secondary");
  for (const button of buttons) button.classList.add("kyauta-refund");
  buttons[0]?.scrollIntoView({ block: "center" });
  return buttons.length > 0;
}

function start() {
  const [name, query] = location.hash.split("?");
  if (name !== "#kyauta") return;
  // Before the page's own scripts read the address, so that a reload doesn't fill it in again.
  history.replaceState(history.state, "", location.pathname + location.search);
  document.addEventListener("DOMContentLoaded", () => run(query));
}

function run(query) {
  if (!document.querySelector(".network.testnet")) return;
  const request = new URLSearchParams(query);
  const amount = request.get("amount") ?? "";
  const step =
    request.get("action") === "refund" ? showRefund
    : /^\d{1,11}(\.\d{1,7})?$/.test(amount) ? () => fillTip(amount, request.get("mode"))
    : undefined;
  if (!step) return;
  const stopAt = Date.now() + GIVE_UP_MS;
  (function attempt() {
    if (!step() && Date.now() < stopAt) setTimeout(attempt, TRY_MS);
  })();
}

start();
