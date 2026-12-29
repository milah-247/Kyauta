// Where the Kyauta web app runs, without a trailing slash. This is the only
// setting. Chrome also needs the address in manifest.json, so after changing it
// run "node extension/sync-url.mjs", then reload the extension and GitHub.
const APP_URL = "https://kyauta-production.up.railway.app";
