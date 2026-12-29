// Talks to the web app for the GitHub panel, which can't: the app's API only
// answers its own pages and this extension.
//
// Chrome runs this as a service worker, which loads the other files itself.
// Firefox runs it as a page that already has them, from the manifest's "scripts".
if (typeof importScripts === "function") importScripts("config.js", "target.js", "tips.js");

async function get(url) {
  const response = await fetch(url, {
    credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Kyauta answered ${response.status}`);
  return response;
}

const json = (url) => get(url).then((response) => response.json());

const handlers = {
  /** The tip page's HTML, which says who the contributor is and whether they linked a wallet. */
  page: (tipPage) => get(tipPage).then((response) => response.text()),

  async tips(tipPage) {
    const [escrows, activity] = await Promise.all([
      json(tipPage.replace("/tip?", "/api/tips?")),
      json(`${APP_URL}/api/activity`),
    ]);
    return { escrows, activity };
  },

  /** Open the web app in a small window. Wallets work there, as on any web page. */
  async sign(tipPage, request) {
    const { network } = await json(`${APP_URL}/api/activity`);
    if (network !== "testnet") throw new Error("This extension only works on the Stellar testnet.");
    await chrome.windows.create({
      url: signUrl(tipPage, request), type: "popup", width: 520, height: 820, focused: true,
    });
  },
};

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  // Addresses are built here from the GitHub path, so only the tip page can be opened.
  const tipPage = tipUrl(APP_URL, message.path ?? "");
  const handler = Object.hasOwn(handlers, message.type) && handlers[message.type];
  if (!tipPage || !handler) return false;
  handler(tipPage, message).then(
    (value) => respond({ value }),
    (error) => respond({
      error: error.name === "TimeoutError" || error instanceof TypeError
        ? "Kyauta could not be reached. Try again shortly."
        : error.message,
    }),
  );
  return true; // the answer comes later
});
