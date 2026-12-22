import { NextRequest } from 'next/server';
import {
  GITHUB_SESSION_COOKIE,
  getCredentialSession,
  verifySignedSessionValue,
} from './oauth';
import { isAuditableSourcePath } from './github-parse';

export function resolveGitHubTokenFromRequest(req?: NextRequest): string | null {
  if (req) {
    const rawCookie = req.cookies.get(GITHUB_SESSION_COOKIE)?.value;
    const sessionId = verifySignedSessionValue(rawCookie);
    const session = getCredentialSession(sessionId ?? undefined);
    if (session?.githubToken) {
      return session.githubToken;
    }
  }
  const envToken = (process.env.GITHUB_TOKEN || '').trim();
  return envToken || null;
}

export function buildGitHubHeaders(token: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'DrCode-Auditor/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export interface RepoMetadata {
  fullName: string;
  owner: string;
  repo: string;
  defaultBranch: string;
  language: string;
  description: string;
  stars: number;
  isPrivate: boolean;
  htmlUrl: string;
}

export interface RepoTreeEntry {
  path: string;
  size: number;
  sha: string;
}

async function fetchPublicRawText(
  owner: string,
  repo: string,
  branch: string,
  path: string
): Promise<string | null> {
  const encodedPath = path
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  const url = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${encodedPath}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'DrCode-Auditor/1.0' },
    cache: 'no-store',
  });
  if (!res.ok) return null;
  return res.text();
}

export async function fetchGitHubRepoMetadata(
  owner: string,
  repo: string,
  token: string | null
): Promise<RepoMetadata> {
  const res = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    { headers: buildGitHubHeaders(token), cache: 'no-store' }
  );

  if (res.status === 404) {
    throw new Error(`Repository "${owner}/${repo}" was not found or is private.`);
  }

  if (res.status === 403 || res.status === 429) {
    // Public fallback via raw HTML / package check if GitHub REST API throttles unauthenticated IP
    const mainPackage = await fetchPublicRawText(owner, repo, 'main', 'package.json');
    const masterPackage = mainPackage === null
      ? await fetchPublicRawText(owner, repo, 'master', 'package.json')
      : null;
    if (mainPackage !== null || masterPackage !== null) {
      return {
        fullName: `${owner}/${repo}`,
        owner,
        repo,
        defaultBranch: mainPackage !== null ? 'main' : 'master',
        language: 'TypeScript',
        description: '',
        stars: 0,
        isPrivate: false,
        htmlUrl: `https://github.com/${owner}/${repo}`,
      };
    }
    throw new Error('GitHub temporarily throttled unauthenticated inspection for this host. Add a GitHub token in Settings or retry shortly.');
  }

  if (!res.ok) {
    throw new Error(`Unable to inspect repository (${res.status}).`);
  }

  const data = (await res.json()) as {
    full_name: string;
    default_branch: string;
    language?: string | null;
    description?: string | null;
    stargazers_count?: number;
    private?: boolean;
    html_url?: string;
  };

  return {
    fullName: data.full_name || `${owner}/${repo}`,
    owner,
    repo,
    defaultBranch: data.default_branch || 'main',
    language: data.language || 'TypeScript',
    description: data.description || '',
    stars: data.stargazers_count || 0,
    isPrivate: Boolean(data.private),
    htmlUrl: data.html_url || `https://github.com/${owner}/${repo}`,
  };
}

export async function fetchGitHubRepoTree(
  owner: string,
  repo: string,
  branch: string,
  token: string | null
): Promise<RepoTreeEntry[]> {
  const res = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    { headers: buildGitHubHeaders(token), cache: 'no-store' }
  );

  if (!res.ok) {
    if (res.status === 404) {
      throw new Error(`Branch "${branch}" not found in ${owner}/${repo}.`);
    }
    throw new Error(`Unable to list repository tree (${res.status}).`);
  }

  const data = (await res.json()) as {
    tree?: Array<{ path?: string; type?: string; size?: number; sha?: string }>;
  };

  return (data.tree || [])
    .filter((entry) => entry.type === 'blob' && Boolean(entry.path) && isAuditableSourcePath(entry.path!))
    .filter((entry) => (entry.size ?? 0) <= 180000)
    .map((entry) => ({
      path: entry.path!,
      size: entry.size ?? 0,
      sha: entry.sha ?? '',
    }));
}

export async function fetchGitHubFileContent(
  owner: string,
  repo: string,
  branch: string,
  filePath: string,
  token: string | null
): Promise<string> {
  // Always try zero-token raw.githubusercontent.com first for speed and zero REST API quota consumption
  if (!token) {
    const raw = await fetchPublicRawText(owner, repo, branch, filePath);
    if (raw !== null) return raw;
  }

  const encodedPath = filePath
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
  const res = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`,
    { headers: buildGitHubHeaders(token), cache: 'no-store' }
  );

  if (!res.ok) {
    const fallbackRaw = await fetchPublicRawText(owner, repo, branch, filePath);
    if (fallbackRaw !== null) return fallbackRaw;
    throw new Error(`Unable to load "${filePath}" (${res.status}).`);
  }

  const data = (await res.json()) as { content?: string; encoding?: string };
  if (data.encoding === 'base64' && typeof data.content === 'string') {
    return Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8');
  }

  const rawText = await fetchPublicRawText(owner, repo, branch, filePath);
  if (rawText !== null) return rawText;
  throw new Error(`Unsupported encoding for "${filePath}".`);
}
