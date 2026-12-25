import { isSafeBranchName, isSafeRepoPath } from './github-parse';
import {
  CRED_COOKIE_NAME,
  GITHUB_SESSION_COOKIE,
  GITHUB_VAULT_COOKIE,
  SESSION_COOKIE_NAME,
  decryptCredentialVault,
  getCredentialSession,
  getSessionToken,
  parseCookieHeader,
  verifySignedSessionValue,
  type CredentialSessionEntry,
} from './oauth';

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
  const cookieHeader = req.headers.get('cookie');
  const signedGithubSession = verifySignedSessionValue(
    parseCookieHeader(cookieHeader, GITHUB_SESSION_COOKIE)
  );
  if (signedGithubSession) return signedGithubSession;
  return parseCookieHeader(cookieHeader, SESSION_COOKIE_NAME);
}

export function getCredentialSessionFromRequest(req: Request): CredentialSessionEntry | null {
  const cookieHeader = req.headers.get('cookie');

  const vault = decryptCredentialVault(parseCookieHeader(cookieHeader, GITHUB_VAULT_COOKIE));
  if (vault?.githubToken) return vault;

  const vaultHeader = req.headers.get('x-drcode-gh-vault');
  const fromHeader = decryptCredentialVault(vaultHeader);
  if (fromHeader?.githubToken) return fromHeader;

  const credId = parseCookieHeader(cookieHeader, CRED_COOKIE_NAME);
  const fromCred = getCredentialSession(credId);
  if (fromCred) return fromCred;

  const signedGithubSession = verifySignedSessionValue(
    parseCookieHeader(cookieHeader, GITHUB_SESSION_COOKIE)
  );
  const fromSigned = getCredentialSession(signedGithubSession ?? undefined);
  if (fromSigned) return fromSigned;

  const oauthSessionId = parseCookieHeader(cookieHeader, SESSION_COOKIE_NAME);
  return getCredentialSession(oauthSessionId);
}

/**
 * Reads the authenticated GitHub access token strictly from the server-side
 * HttpOnly credential session (Settings PAT) or OAuth session cookie.
 * Public repository reads work cleanly when this returns null.
 */
export function getGitHubTokenFromRequest(req: Request): string | null {
  const cred = getCredentialSessionFromRequest(req);
  if (cred?.githubToken) return cred.githubToken;
  const sessionId = getSessionIdFromRequest(req);
  const sessionToken = getSessionToken(sessionId);
  if (sessionToken) return sessionToken;
  const envToken = (process.env['GITHUB_TOKEN'] || '').trim();
  return envToken || null;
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
      if ((res.status === 403 || res.status === 429) && rateRemaining === '0') {
        message = 'GitHub temporarily throttled API requests. Please try again in a moment.';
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

  if (!token) {
    try {
      const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(ref)}/${encodedPath}`;
      const rawRes = await fetch(rawUrl, {
        headers: { 'User-Agent': 'DrCode-Platform' },
        cache: 'no-store',
      });
      if (rawRes.ok) {
        const contentLength = Number(rawRes.headers.get('content-length') || 0);
        if (contentLength > 400_000) {
          return { ok: false, error: 'File exceeds the 400 KB browser inspection limit.', status: 413 };
        }
        const content = await rawRes.text();
        if (Buffer.byteLength(content, 'utf8') > 400_000) {
          return { ok: false, error: 'File exceeds the 400 KB browser inspection limit.', status: 413 };
        }
        return { ok: true, content, size: Buffer.byteLength(content, 'utf8') };
      }
      if (rawRes.status === 404) {
        return { ok: false, error: 'File not found on GitHub.', status: 404 };
      }
    } catch {
      // Fall through to GitHub REST API if raw CDN fails transiently
    }
  }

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
