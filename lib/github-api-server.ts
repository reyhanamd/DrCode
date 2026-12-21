import { isSafeBranchName, isSafeRepoPath } from './github-parse';
import { SESSION_COOKIE_NAME, getSessionToken, parseCookieHeader } from './oauth';

const GITHUB_API_BASE = 'https://api.github.com';

export function buildGitHubHeaders(token?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'DrCode-Platform',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const trimmed = token?.trim();
  if (trimmed && trimmed.length >= 10 && trimmed.length <= 300) {
    headers.Authorization = `Bearer ${trimmed}`;
  }
  return headers;
}

export function getSessionIdFromRequest(req: Request): string | undefined {
  return parseCookieHeader(req.headers.get('cookie'), SESSION_COOKIE_NAME);
}

/**
 * Reads the authenticated GitHub access token strictly from the server-side
 * HttpOnly OAuth session cookie. Public repository reads work cleanly when this
 * returns null.
 */
export function getGitHubTokenFromRequest(req: Request): string | null {
  const sessionId = getSessionIdFromRequest(req);
  return getSessionToken(sessionId);
}

export async function githubFetchJson<T>(
  path: string,
  token?: string | null,
  init?: RequestInit
): Promise<{
  ok: boolean;
  status: number;
  data: T | null;
  error?: string;
  rateRemaining?: string | null;
  scopes?: string[];
}> {
  if (!path.startsWith('/')) {
    return { ok: false, status: 400, data: null, error: 'Invalid GitHub API path.' };
  }
  const url = `${GITHUB_API_BASE}${path}`;
  try {
    const res = await fetch(url, {
      ...init,
      headers: {
        ...buildGitHubHeaders(token),
        ...(init?.headers as Record<string, string> | undefined),
      },
      cache: 'no-store',
    });

    const rateRemaining = res.headers.get('x-ratelimit-remaining');
    const scopesHeader = res.headers.get('x-oauth-scopes');
    const scopes = scopesHeader
      ? scopesHeader.split(',').map((s) => s.trim()).filter(Boolean)
      : [];

    if (!res.ok) {
      let message = `GitHub API error (${res.status})`;
      try {
        const body = (await res.json()) as { message?: string };
        if (body?.message) message = body.message;
      } catch {
        // ignore JSON parse failure
      }
      if (res.status === 403 && rateRemaining === '0') {
        message = 'GitHub public API rate limit reached. Connect your GitHub account in Integrations for higher limits.';
      }
      return { ok: false, status: res.status, data: null, error: message, rateRemaining, scopes };
    }

    const data = (await res.json()) as T;
    return { ok: true, status: res.status, data, rateRemaining, scopes };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      data: null,
      error: err instanceof Error ? err.message : 'Network error reaching GitHub API.',
    };
  }
}

export async function fetchGitHubFileContent(
  owner: string,
  repo: string,
  filePath: string,
  ref: string,
  token?: string | null
): Promise<{ ok: boolean; content?: string; sha?: string; size?: number; error?: string; status?: number }> {
  if (!isSafeRepoPath(filePath)) {
    return { ok: false, error: 'Invalid file path.', status: 400 };
  }
  if (!isSafeBranchName(ref) && !/^[a-f0-9]{7,40}$/i.test(ref)) {
    return { ok: false, error: 'Invalid branch or commit reference.', status: 400 };
  }
  const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
  const res = await githubFetchJson<{
    type?: string;
    encoding?: string;
    content?: string;
    sha?: string;
    size?: number;
  }>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`,
    token
  );

  if (!res.ok || !res.data) {
    return { ok: false, error: res.error || 'Could not load file from GitHub.', status: res.status };
  }
  if (res.data.type !== 'file') {
    return { ok: false, error: 'Selected path is not a file.', status: 400 };
  }
  if (typeof res.data.size === 'number' && res.data.size > 400_000) {
    return { ok: false, error: 'File exceeds the 400 KB browser inspection limit.', status: 413 };
  }
  if (res.data.encoding === 'base64' && typeof res.data.content === 'string') {
    const content = Buffer.from(res.data.content.replace(/\n/g, ''), 'base64').toString('utf8');
    return { ok: true, content, sha: res.data.sha, size: res.data.size };
  }
  return { ok: false, error: 'Unsupported file encoding.', status: 415 };
}
