/** The tip page for a GitHub path, or null if it isn't a pull request or issue. */
function tipUrl(appUrl, path) {
  const match = /^\/([^/]+)\/([^/]+)\/(pull|issues)\/(\d+)(?:\/|$)/.exec(path);
  if (!match) return null;
  const [, owner, repo, kind, number] = match;
  const type = kind === "pull" ? "pull" : "issue";
  return `${appUrl}/tip?${new URLSearchParams({ owner, repo, type, number })}`;
}
