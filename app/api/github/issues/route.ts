import { NextRequest, NextResponse } from 'next/server';
import { parseGitHubUrl } from '@/lib/github-parse';
import { getGitHubTokenFromRequest, githubFetchJson } from '@/lib/github-api-server';

export async function GET(req: NextRequest) {
  const repoParam = req.nextUrl.searchParams.get('repo') || '';
  const queryText = (req.nextUrl.searchParams.get('q') || '').trim().slice(0, 120);
  const parsed = parseGitHubUrl(repoParam);
  if (!parsed) {
    return NextResponse.json({ error: 'Invalid repository.' }, { status: 400 });
  }

  const token = getGitHubTokenFromRequest(req);
  const q = queryText
    ? `${queryText} repo:${parsed.fullName}`
    : `repo:${parsed.fullName} is:issue`;

  const res = await githubFetchJson<{
    total_count: number;
    items: Array<{
      number: number;
      title: string;
      state: string;
      html_url: string;
      created_at: string;
      pull_request?: unknown;
    }>;
  }>(`/search/issues?q=${encodeURIComponent(q)}&per_page=10`, token);

  if (!res.ok || !res.data) {
    return NextResponse.json({ error: res.error || 'Could not search GitHub issues.' }, { status: res.status });
  }

  return NextResponse.json({
    totalCount: res.data.total_count,
    items: res.data.items.map((item) => ({
      number: item.number,
      title: item.title,
      state: item.state,
      url: item.html_url,
      isPr: Boolean(item.pull_request),
      createdAt: item.created_at,
    })),
  });
}
