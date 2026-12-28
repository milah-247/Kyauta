import type { Metadata } from "next";
import { DM_Sans, Outfit } from "next/font/google";
import Link from "next/link";
import type { ReactNode } from "react";
import "./globals.css";
import { CONTRACT_URL, REPO_URL } from "./links";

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

export default function Layout({ children }: { children: ReactNode }) {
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
              <a href={CONTRACT_URL} target="_blank" rel="noreferrer">Escrow contract</a>
            </nav>
          </div>
        </footer>
      </body>
    </html>
  );
}
