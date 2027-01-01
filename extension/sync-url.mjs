// Copy APP_URL from config.js into manifest.json, which can't read it itself.
// Run with: node extension/sync-url.mjs
import { readFileSync, writeFileSync } from "node:fs";

const manifestFile = new URL("manifest.json", import.meta.url);
const config = readFileSync(new URL("config.js", import.meta.url), "utf8");
const appUrl = /APP_URL = "(https?:\/\/[^"/]+)"/.exec(config)?.[1];
if (!appUrl) throw new Error("APP_URL in config.js must look like https://example.com, with no slash at the end.");

const manifest = readFileSync(manifestFile, "utf8");
const current = JSON.parse(manifest).host_permissions[0].replace(/\/\*$/, "");
writeFileSync(manifestFile, manifest.replaceAll(`"${current}/`, `"${appUrl}/`));
console.log(`manifest.json now uses ${appUrl}`);
