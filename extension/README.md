# Kyauta browser extension

Tip open-source contributors on [Stellar](https://stellar.org) from any GitHub pull request or issue. It works with [Kyauta](https://kyauta-production.up.railway.app), and runs on the Stellar **testnet** only, with test XLM that has no real value.

- Adds a **Tip** button to every pull request and issue
- Pay now, or lock the tip until the pull request is merged
- Shows whether the contributor has linked a wallet
- Shows each tip as paid, in escrow or refundable, with links to the Stellar explorer
- Lets the sender take back a tip that wasn't merged within 30 days
- Shows recent tips and totals in the toolbar popup

## Before you start

1. Install the [Freighter wallet](https://www.freighter.app) (now called Varial) in the same browser. It is what signs your tips.
2. Switch it to **Test Net** and fund the account with Friendbot.
3. [Download Kyauta](https://github.com/milah-247/Kyauta/archive/refs/heads/main.zip) and unzip it somewhere permanent. The browser reads the extension from that folder, so don't move or delete it.

## Install on Chrome

This also works in Edge, Brave and other Chromium browsers.

1. Open `chrome://extensions`.
2. Turn on **Developer mode**, at the top right.
3. Click **Load unpacked** and choose the `extension` folder, the one with `manifest.json` directly inside.
4. Click the puzzle icon in the toolbar and pin **Kyauta**.
5. Reload any GitHub tabs that were already open.

## Install on Firefox

You need Firefox 128 or later on a computer.

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…**
3. Open the `extension` folder and choose the `manifest.json` file.
4. Reload any GitHub tabs that were already open.

Firefox removes temporary add-ons when it closes, so repeat these steps after a restart. A permanent install needs a copy signed by Mozilla, which doesn't exist yet.

## Send your first tip

1. Open a pull request or issue on GitHub and click **Tip**, at the bottom right.
2. Choose an amount, then **Pay now** or **When it's merged**.
3. Click **Continue to sign**. Kyauta opens in a small window with your choices filled in.
4. Check the recipient, amount and network, then sign in Freighter.

"When it's merged" only works on open pull requests in the repository that Kyauta is connected to. "Pay now" works everywhere.

**To receive tips,** comment `/wallet` and your Stellar address on a pull request or issue where Kyauta is set up. Only share the address that starts with G. A key that starts with S is secret.

## If something goes wrong

| Problem | What to do |
|---|---|
| "Manifest file is missing or unreadable" | Choose the `extension` folder itself, not the folder around it. |
| No Tip button | Open a single pull request or issue, not the list, and reload the page. |
| No Tip button in Firefox | Open `about:addons`, choose Kyauta, then **Permissions**, and allow github.com and the Kyauta site. |
| "Freighter was not found" | Check that Freighter is on in this browser, then reload the signing window. |
| "Kyauta was updated. Reload this page" | Reload the GitHub tab. |

## Privacy and permissions

The extension can only access github.com and the Kyauta web app. When you open the panel, it asks Kyauta about that pull request or issue. It never asks for, stores or sends a secret key: signing happens in your wallet.

## For developers

`APP_URL` in [config.js](config.js) is the only setting. After changing it, copy it to the manifest, then reload the extension:

```sh
node extension/sync-url.mjs
```

Run the tests with `node --test extension/test/*.mjs`.
