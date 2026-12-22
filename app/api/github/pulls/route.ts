import { NextRequest, NextResponse } from 'next/server';
import { getGitHubTokenFromRequest, githubFetchJson } from '@/lib/github-api-server';
import { parseGitHubUrl } from '@/lib/github-parse';

export interface LiveGitHubPullSummary {
  id: number;
  number: number;
  title: string;
  body: string;
  state: 'open' | 'closed';
  merged: boolean;
  repoFullName: string;
  htmlUrl: string;
  authorLogin: string;
  authorAvatar: string;
  createdAt: string;
  updatedAt: string;
  source: 'authored' | 'repo';
}

interface SearchIssueItem {
  id: number;
  number: number;
  title: string;
  body?: string | null;
  state: string;
  html_url: string;
  repository_url?: string;
  pull_request?: { merged_at?: string | null };
  user?: { login?: string; avatar_url?: string };
  created_at?: string;
  updated_at?: string;
}

interface RepoPullItem {
  id: number;
  number: number;
  title: string;
  body?: string | null;
  state: string;
  merged_at?: string | null;
  html_url: string;
  user?: { login?: string; avatar_url?: string };
  created_at?: string;
  updated_at?: string;
}

function repoFromApiUrl(apiUrl: string | undefined): string {
  if (!apiUrl) return '';
  const match = apiUrl.match(/\/repos\/([^/]+\/[^/]+)$/);
  return match ? match[1] : '';
}

export async function GET(req: NextRequest) {
  const token = getGitHubTokenFromRequest(req);
  if (!token) {
    return NextResponse.json({
      connected: false,
      userLogin: null,
      pulls: [],
    });
  }

  const viewerRes = await githubFetchJson<{ login?: string }>('/user', token);
  if (!viewerRes.ok || !viewerRes.data?.login) {
    return NextResponse.json(
      {
        connected: false,
        userLogin: null,
        pulls: [],
        error: viewerRes.error || 'Could not verify GitHub connection.',
      },
      { status: 401 }
    );
  }

  const login = viewerRes.data.login;
  const byUrl = new Map<string, LiveGitHubPullSummary>();

  const searchRes = await githubFetchJson<{ items?: SearchIssueItem[] }>(
    `/search/issues?q=${encodeURIComponent(`author:${login} is:pr`)}&sort=updated&order=desc&per_page=40`,
    token
  );

  if (searchRes.ok && Array.isArray(searchRes.data?.items)) {
    for (const item of searchRes.data.items) {
      if (!item.html_url) continue;
      byUrl.set(item.html_url, {
        id: item.id,
        number: item.number,
        title: item.title || `Pull Request #${item.number}`,
        body: item.body || '',
        state: item.state === 'open' ? 'open' : 'closed',
        merged: Boolean(item.pull_request?.merged_at),
        repoFullName: repoFromApiUrl(item.repository_url),
        htmlUrl: item.html_url,
        authorLogin: item.user?.login || login,
        authorAvatar: item.user?.avatar_url || '',
        createdAt: item.created_at || '',
        updatedAt: item.updated_at || '',
        source: 'authored',
      });
    }
  }

  const rawRepos = req.nextUrl.searchParams.get('repos') || '';
  const validRepos = rawRepos
    .split(',')
    .map((r) => parseGitHubUrl(r.trim()))
    .filter((r): r is NonNullable<typeof r> => Boolean(r))
    .slice(0, 6);

  if (validRepos.length > 0) {
    const repoResults = await Promise.all(
      validRepos.map(async (repo) => {
        const res = await githubFetchJson<RepoPullItem[]>(
          `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(
            repo.repo
          )}/pulls?state=all&sort=updated&direction=desc&per_page=10`,
          token
        );
        return { fullName: repo.fullName, items: res.ok && Array.isArray(res.data) ? res.data : [] };
      })
    );

    for (const group of repoResults) {
      for (const item of group.items) {
        if (!item.html_url || byUrl.has(item.html_url)) continue;
        byUrl.set(item.html_url, {
          id: item.id,
          number: item.number,
          title: item.title || `Pull Request #${item.number}`,
          body: item.body || '',
          state: item.state === 'open' ? 'open' : 'closed',
          merged: Boolean(item.merged_at),
          repoFullName: group.fullName,
          htmlUrl: item.html_url,
          authorLogin: item.user?.login || 'unknown',
          authorAvatar: item.user?.avatar_url || '',
          createdAt: item.created_at || '',
          updatedAt: item.updated_at || '',
          source: 'repo',
        });
      }
    }
  }

  const pulls = Array.from(byUrl.values()).sort((a, b) => {
    const ta = Date.parse(a.updatedAt || a.createdAt || '') || 0;
    const tb = Date.parse(b.updatedAt || b.createdAt || '') || 0;
    return tb - ta;
  });

  return NextResponse.json({
    connected: true,
    userLogin: login,
    pulls,
  });
}
