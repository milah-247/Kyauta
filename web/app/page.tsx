import { after } from "next/server";
import { type Activity, loadActivity, refreshStatuses } from "../lib/live";
import LinkForm from "./LinkForm";
import LiveTips from "./LiveTips";
import {
  CONTRACT_URL, DEMO_LOCKED_URL, DEMO_PAID_URL, EXTENSION_URL, FREIGHTER_URL,
} from "./links";

// The network comes from the server's settings, so don't fix it at build time.
export const dynamic = "force-dynamic";

function Out({ href, children }: { href: string; children: string }) {
  return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
}

/** The page is still useful without the feed, so a problem here only hides it. */
function activity(): Activity | undefined {
  try {
    return loadActivity();
  } catch (error) {
    console.error("The live feed could not be loaded:", error);
    return undefined;
  }
}

export default function Home() {
  const live = activity();
  if (live) after(refreshStatuses);
  const testnet = process.env.STELLAR_NETWORK !== "public";
  return (
    <>
      <section className="hero">
        <div className="wrap">
          <div>
            <h1>Tip the people behind your pull requests</h1>
            <p className="lead">
              Send XLM to a contributor from any GitHub pull request or issue. Pay now, or lock the
              tip and let the merge pay it.
            </p>
            <LinkForm />
            {testnet && <p className="quiet">Running on Stellar testnet, with test XLM only.</p>}
          </div>
          <img src="/gift.svg" alt="An open gift box with a coin, a merge and code bursting out" width={512} height={512} />
        </div>
      </section>

      {live && <LiveTips initial={live} />}

      <section className="wrap band" id="how">
        <h2>How a tip travels</h2>
        <ol className="steps">
          <li>
            <div>
              <h3>The contributor links a wallet</h3>
              <p>One comment on GitHub, once. Kyauta remembers the address for every later tip.</p>
            </div>
            <figure className="comment">
              <figcaption>Contributor</figcaption>
              <code>/wallet GCQQZLWC…QWE6</code>
            </figure>
          </li>
          <li>
            <div>
              <h3>You choose when to pay</h3>
              <p>Pick an amount and sign in Freighter. Kyauta never sees your secret key.</p>
            </div>
            <figure className="options" aria-label="The two ways to pay">
              <span>Now</span>
              <span className="picked">When it&apos;s merged</span>
            </figure>
          </li>
          <li>
            <div>
              <h3>The merge pays it out</h3>
              <p>The tip reaches the contributor, and a comment links to the transaction.</p>
            </div>
            <figure className="comment">
              <figcaption>Kyauta</figcaption>
              <span><strong>1 XLM tip paid</strong> from escrow</span>
            </figure>
          </li>
        </ol>
      </section>

      <section className="escrow">
        <div className="wrap">
          <div>
            <h2>If it never merges, you get it back</h2>
            <p>
              A tip on merge waits in a Soroban smart contract, not in anyone&apos;s account. The
              contributor, the amount and the deadline are fixed when you sign.
            </p>
            <p>
              Kyauta&apos;s server tells the contract when a pull request is merged, so you trust it
              to report that honestly. It can&apos;t send your tip to anyone else.
            </p>
          </div>
          <dl>
            <div><dt>Merged within 30 days</dt><dd>The contributor is paid</dd></div>
            <div><dt>Not merged in time</dt><dd>You take the tip back</dd></div>
          </dl>
        </div>
      </section>

      <section className="wrap band proof">
        <h2>Follow a real one</h2>
        <p>
          We tipped 1 test XLM on one of Kyauta&apos;s own pull requests. Merging it paid the tip,
          and you can check both transactions on the public ledger.
        </p>
        <ul>
          <li><Out href={DEMO_LOCKED_URL}>Tip locked in escrow</Out></li>
          <li><Out href={DEMO_PAID_URL}>Tip paid after the merge</Out></li>
          <li><Out href={CONTRACT_URL}>The escrow contract</Out></li>
        </ul>
      </section>

      <section className="wrap band start" id="start">
        <div>
          <h2>To send tips</h2>
          <ol>
            <li>Install the <Out href={FREIGHTER_URL}>Freighter wallet</Out>, now called Varial.</li>
            <li>{testnet ? "Switch it to Test Net and fund it with Friendbot." : "Add some XLM to your account."}</li>
            <li>
              Paste a GitHub link above, or add the{" "}
              <Out href={EXTENSION_URL}>Kyauta browser extension</Out> for a button on every pull
              request and issue.
            </li>
          </ol>
        </div>
        <div>
          <h2>To receive tips</h2>
          <ol>
            <li>Get a Stellar address that already holds a little XLM.</li>
            <li>Comment <code>/wallet</code> and your address on a pull request or issue where Kyauta is set up.</li>
            <li>Only share the address that starts with G. A key that starts with S is secret.</li>
          </ol>
        </div>
      </section>
    </>
  );
}
