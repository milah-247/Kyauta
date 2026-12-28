/** The state of a pull request, or "unknown" if GitHub would not say. */
export type PullState = "open" | "merged" | "closed" | "unknown";

export async function pullState(owner: string, repo: string, number: number): Promise<PullState> {
  const token = process.env.GITHUB_TOKEN;
  try {
    const response = await fetch(`https://api.github.com/repos/${owner}/${repo}/pulls/${number}`, {
      headers: {
        Accept: "application/vnd.github+json",
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return "unknown";
    const pull: { state: string; merged: boolean } = await response.json();
    if (pull.merged) return "merged";
    return pull.state === "open" ? "open" : "closed";
  } catch {
    return "unknown";
  }
}
