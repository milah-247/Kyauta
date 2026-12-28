// GitHub API calls, made as the Kyauta bot. Server only.
import type { Target } from "./tip";

/** "unknown" if GitHub would not say, "unsupported" if our webhook doesn't cover the repository. */
export type PullState = "open" | "merged" | "closed" | "unknown" | "unsupported";

export interface Author {
  id: number;
  login: string;
}

async function github(path: string, init?: { method: string; body: string }): Promise<unknown> {
  // Not GITHUB_TOKEN: Codespaces sets that itself, which would hide the one in web/.env.
  const token = process.env.KYAUTA_GITHUB_TOKEN;
  const response = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2026-03-10",
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path}`);
  return response.json();
}

/** Whether this is the repository whose webhook reports merges to us. */
export function isConnectedRepo({ owner, repo }: Pick<Target, "owner" | "repo">): boolean {
  return `${owner}/${repo}`.toLowerCase() === process.env.KYAUTA_REPO?.toLowerCase();
}

export interface Thread {
  state: PullState;
  author?: Author;
  title?: string;
}

/** What GitHub says about a pull request or issue. The state only matters for pull requests. */
export async function getThread(target: Target): Promise<Thread> {
  const { owner, repo, type, number } = target;
  let state: PullState = "unknown";
  let author: Author | undefined;
  let title: string | undefined;
  try {
    const kind = type === "pull" ? "pulls" : "issues";
    const thread = (await github(`/repos/${owner}/${repo}/${kind}/${number}`)) as {
      state: string;
      title: string;
      merged?: boolean;
      user: Author | null;
    };
    state = thread.merged ? "merged" : thread.state === "open" ? "open" : "closed";
    title = thread.title;
    if (thread.user) author = { id: thread.user.id, login: thread.user.login };
  } catch (error) {
    console.warn(String(error));
  }
  if (!isConnectedRepo(target)) state = "unsupported";
  return { state, author, title };
}

/** Comment on a pull request or issue. GitHub treats both as issues here. */
export async function postComment(
  { owner, repo, number }: Pick<Target, "owner" | "repo" | "number">,
  body: string,
): Promise<void> {
  await github(`/repos/${owner}/${repo}/issues/${number}/comments`, {
    method: "POST",
    body: JSON.stringify({ body }),
  });
}
