import { publicConfig } from "../../lib/config";
import { parseTarget, targetUrl, TipError, type Target } from "../../lib/tip";
import TipForm from "./TipForm";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function TipPage({ searchParams }: Props) {
  let target: Target;
  try {
    target = parseTarget(await searchParams);
  } catch (error) {
    if (!(error instanceof TipError)) throw error;
    return (
      <>
        <h1>🎁 Kyauta</h1>
        <p className="message error">
          {error.message} Open this page from the Kyauta button on a pull request or issue.
        </p>
      </>
    );
  }

  const config = publicConfig();
  return (
    <>
      <h1>🎁 Send a tip</h1>
      <p>
        For{" "}
        <a href={targetUrl(target)} target="_blank" rel="noreferrer">
          {target.owner}/{target.repo}#{target.number}
        </a>{" "}
        ({target.type === "pull" ? "pull request" : "issue"})
      </p>
      <p className={`network ${config.network}`}>
        {config.network === "public"
          ? "Public network: this sends real funds"
          : "Testnet: test XLM with no real value"}
      </p>
      <TipForm target={target} config={config} />
    </>
  );
}
