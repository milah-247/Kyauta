// Links shown on the site. The contract and transactions are the project's own
// testnet demo; the footer links to the contract this app is set up with.
import { explorerUrl } from "../lib/explorer";

export const REPO_URL = "https://github.com/milah-247/Kyauta";
export const EXTENSION_URL = `${REPO_URL}/tree/main/extension`;
export const FREIGHTER_URL = "https://www.freighter.app";
export const DEMO_CONTRACT_URL = explorerUrl("testnet", "contract", "CDR2LFED4625K4NPW4WKDZTQA47JCZFHW5MKNPMRVWFMV4YLXVRRNBZY");
export const DEMO_LOCKED_URL = explorerUrl("testnet", "tx", "7abbcb4f9682ef6d1a1b6d6c1ef5876993739978310dc828f719ebb882b85fdd");
export const DEMO_PAID_URL = explorerUrl("testnet", "tx", "24d76a1a1dfe4a1edf0975141f3aa73e0801f4dcf129e4b63d17ecd1200b8484");
