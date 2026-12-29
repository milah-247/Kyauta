import type { Metadata } from "next";
import { DM_Sans, Outfit } from "next/font/google";
import Link from "next/link";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { publicConfig } from "../lib/config";
import { explorerUrl } from "../lib/explorer";
import "./globals.css";
import { REPO_URL } from "./links";

const body = DM_Sans({ subsets: ["latin"], variable: "--font-body" });
const display = Outfit({ subsets: ["latin"], variable: "--font-display" });

const description =
  "Send XLM to open-source contributors from any GitHub pull request or issue. Pay now, or when it's merged.";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL || "http://localhost:3000"),
  title: { default: "Kyauta: tip GitHub contributors on Stellar", template: "%s | Kyauta" },
  description,
  openGraph: { siteName: "Kyauta", type: "website", description },
  twitter: { card: "summary_large_image" },
};

/** The contract this app is set up with. A problem in the settings only hides the link. */
function contractUrl(): string | undefined {
  try {
    const { network, contractId } = publicConfig();
    return explorerUrl(network, "contract", contractId);
  } catch (error) {
    console.error("The footer can't link to the contract:", error);
    return undefined;
  }
}

export default async function Layout({ children }: { children: ReactNode }) {
  // The settings may only be there when the app runs, so don't read them at build time.
  await connection();
  const contract = contractUrl();
  return (
    <html lang="en" className={`${body.variable} ${display.variable}`}>
      <body>
        <header className="site-header">
          <div className="wrap">
            <Link href="/" className="brand">
              <img src="/logo.svg" alt="" width={36} height={36} />
              Kyauta
            </Link>
            <nav aria-label="Main">
              {/* Plain links: Next.js ignores a second click on the same section. */}
              <a href="/#how">How it works</a>
              <a href="/#start">Get started</a>
              <a href={REPO_URL} target="_blank" rel="noreferrer">GitHub</a>
            </nav>
          </div>
        </header>
        <main>{children}</main>
        <footer className="site-footer">
          <div className="wrap">
            <p>Kyauta means &ldquo;gift&rdquo; in Hausa.</p>
            <nav aria-label="Footer">
              <a href={REPO_URL} target="_blank" rel="noreferrer">Source code</a>
              {contract && <a href={contract} target="_blank" rel="noreferrer">Escrow contract</a>}
            </nav>
          </div>
        </footer>
      </body>
    </html>
  );
}
