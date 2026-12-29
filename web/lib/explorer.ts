// Links to the public block explorer. Used by the browser and the server.
import type { PublicConfig } from "./config";

export function explorerUrl(
  network: PublicConfig["network"], kind: "tx" | "contract", id: string,
): string {
  return `https://stellar.expert/explorer/${network}/${kind}/${id}`;
}
