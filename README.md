<img src="web/public/logo.svg" alt="" width="160">

# Kyauta

Kyauta ("gift") lets anyone Reward open-source contributors on [Stellar](https://stellar.org), straight from a GitHub pull request or issue. Built for Stellar Hacks: Full Orbit.

Reviews, triage, docs and small fixes often go unpaid, and sending a small payment across borders usually means leaving GitHub to ask for wallet details. Kyauta is for:

- **Maintainers and sponsors** who want to say thank you with a Freighter wallet.
- **Contributors**, starting with African open-source communities, who only need a Stellar address.

## How it works

1. A contributor comments `/wallet G...` on GitHub to link their Stellar address.
2. A sender clicks the Kyauta button on the pull request or issue. The contributor's address is already filled in.
3. The sender picks when to pay, and signs in Freighter:
   - **Now:** XLM goes straight to the contributor.
   - **When this pull request is merged:** XLM waits in a Soroban escrow contract. Merging releases it, with nothing more for the sender to do. If there's no merge within 30 days, the sender can take it back.
4. A bot comments on GitHub with a link to every transaction.

live demo on :https://kyauta-production.up.railway.app
## Architecture

```mermaid
flowchart LR
  E[Browser extension] -->|opens| T[Tip page]
  T -->|signs with| F[Freighter]
  F -->|payment or escrow| S[(Stellar)]
  T -->|transaction hash| A[Server]
  A -->|verifies and releases| S
  G[GitHub] -->|signed webhook| A
  A -->|comments| G
```

| Folder | What it is |
|---|---|
| [contracts/tip-escrow](contracts/tip-escrow) | Soroban escrow contract in Rust: `create`, `release`, `refund`, `get` |
| [web](web) | Next.js app: home page with a live tip feed, tip page, `POST /api/tips`, GitHub webhook, SQLite database |
| [extension](extension) | Manifest V3 extension that adds the button. No keys, no special permissions |
| [scripts](scripts) | Testnet deployment and a live smoke test |

## On testnet

Contract: [`CDR2LFED4625K4NPW4WKDZTQA47JCZFHW5MKNPMRVWFMV4YLXVRRNBZY`](https://stellar.expert/explorer/testnet/contract/CDR2LFED4625K4NPW4WKDZTQA47JCZFHW5MKNPMRVWFMV4YLXVRRNBZY)

| Transaction | Hash |
|---|---|
| Tip now, signed with Freighter | [`e933c8b9…`](https://stellar.expert/explorer/testnet/tx/e933c8b920a3adc7d3b49d5e4d67e90da65c879fcc166cacad8d163d00461a7d) |
| Tip held in escrow, signed with Freighter | [`7abbcb4f…`](https://stellar.expert/explorer/testnet/tx/7abbcb4f9682ef6d1a1b6d6c1ef5876993739978310dc828f719ebb882b85fdd) |
| The same tip, paid when [PR #3](https://github.com/milah-247/Kyauta/pull/3) was merged | [`24d76a1a…`](https://stellar.expert/explorer/testnet/tx/24d76a1a1dfe4a1edf0975141f3aa73e0801f4dcf129e4b63d17ecd1200b8484) |
| Expired tip, refunded to the sender | [`c47e3f81…`](https://stellar.expert/explorer/testnet/tx/c47e3f81a3e745d14389b15c58cb448cf04dabf3f9d57c69ff8518067df1ca76) |

**What has been tested:** the full flow, from linking a wallet on GitHub to a payout after a real merge, using the Freighter extension on testnet. The app was offline when PR #3 was merged, so GitHub's merge event was redelivered later, and the payout followed within seconds. The refund was run by a test script.

## Quick start

To try the site on your computer you only need Node.js 24 and the [Freighter](https://www.freighter.app) browser extension:

```sh
git clone https://github.com/milah-247/Kyauta.git
cd Kyauta/web
cp .env.example .env
npm ci
npm run dev
```

Open <http://localhost:3000>, switch Freighter to Test Net, fund your account with Friendbot and paste a GitHub link. This uses our testnet contract. "Tip now" works from here; paying tips on merge needs the full setup below.

## Full setup

You need [Rust](https://rustup.rs), [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 30 or later, Node.js 24, and the [Freighter](https://www.freighter.app) browser extension (renamed Varial in October 2026).

**1. Deploy the contract.** This creates and funds testnet accounts, deploys your own copy of the contract, and writes `web/.env`:

```sh
rustup target add wasm32v1-none
./scripts/deploy-testnet.sh
```

**2. Start the web app:**

```sh
cd web
npm ci
npm run dev
```

Switch Freighter to Test Net, fund your account with Friendbot, and open
<http://localhost:3000/tip?owner=OWNER&repo=REPO&type=pull&number=1> with a real repository and number. "Tip now" works from here. You can also paste a GitHub link on the home page. Steps 3 and 4 add tip on merge and the button.

**3. Connect a GitHub repository.** Set these in `web/.env`, never in `.env.example`:

| Variable | Value |
|---|---|
| `KYAUTA_REPO` | The repository, as `owner/repo` |
| `KYAUTA_GITHUB_TOKEN` | A fine-grained token for that repository, with read and write access to Issues and Pull requests |
| `WEBHOOK_SECRET` | A random string, for example from `openssl rand -hex 32` |

Then add a webhook in the repository's settings:

- **Payload URL:** `https://YOUR-PUBLIC-URL/api/github`
- **Content type:** `application/json`
- **Secret:** the same `WEBHOOK_SECRET`
- **Events:** Issue comments and Pull requests

**4. Install the extension.** It opens our live site. To use your own app, set `APP_URL` in [extension/config.js](extension/config.js) to its address. In Chrome, open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and pick the `extension` folder.

### Host it

[web/Dockerfile](web/Dockerfile) runs the app on any host that takes containers. The app needs three things there:

- The variables from your `web/.env`, with `APP_URL` set to the public address
- A permanent disk mounted at `/app/data`. Without one, a restart loses track of tips that wait in escrow
- A single instance, because the database is one SQLite file

Then point the GitHub webhook and `APP_URL` in [extension/config.js](extension/config.js) to the new address. Don't run a second copy with the same keys, or the bot may comment twice.

### Tests

```sh
cargo test                              # contract
(cd web && npm test)                    # web app
node --test extension/test/*.mjs        # extension
./scripts/smoke-testnet.sh              # deployed contract, live on testnet
```

### Mainnet

Testnet is the default. To use real funds, deploy the contract to mainnet with a new oracle key, then set `STELLAR_NETWORK=public` along with the matching `NETWORK_PASSPHRASE`, `RPC_URL`, `HORIZON_URL`, `CONTRACT_ID` and `ORACLE_SECRET`. Tips are then capped at 5 XLM and the page warns about real funds. The contract has not been audited, and Kyauta has not been run on mainnet.

## Who you have to trust

**The server is trusted to report merges.** It holds the oracle key, so whoever controls it could release a tip before the merge, or fail to release one.

The contract limits what that key can do. The recipient, amount and expiry are fixed when the tip is made, so the oracle can't send funds to anyone else. Once a tip expires, only a refund to the sender is possible, and anyone can trigger it.

Other safeguards:

- The server checks every transaction on chain before recording it, and never records a hash twice.
- Each tip is tied on chain to its pull request or issue, so it can't be claimed for a different one.
- Every GitHub webhook signature is verified.
- Only new `/wallet` comments count. Maintainers can edit other people's comments, so edits are ignored.

## Limitations

- XLM only. No USDC or cash-out to local currency.
- One connected repository per deployment for tip on merge and the bot. Tip now works for any repository.
- The recipient's Stellar account must already be funded.
- Escrow tips can't be cancelled early and can't have a note.
- If the sender closes the page after paying but before the tip is recorded, the payment stands but Kyauta doesn't know about it. For an escrow tip, that means a merge won't release it, and the refund has to be made by calling the contract directly.
- GitHub doesn't resend failed webhooks. Missed payouts are made the next time someone opens the tip page, within about a minute if it is already open, or when the webhook is redelivered, as long as the tip hasn't expired.
- SQLite needs a host with a persistent disk, and a single server instance.


## Licence

[MIT](LICENSE)
