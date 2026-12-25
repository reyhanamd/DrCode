import { NextRequest, NextResponse } from 'next/server';
import { parseGitHubUrl } from '@/lib/github-parse';
import { getGitHubTokenFromRequest, githubFetchJson } from '@/lib/github-api-server';

interface CheckRunItem {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  html_url?: string;
}

interface CommitStatusItem {
  id?: number;
  context: string;
  state: string;
  description?: string;
  target_url?: string;
}

/**
 * Fetches live GitHub Actions Check Runs and Commit Statuses for a PR commit SHA
 * so users can verify real CI build/test status directly in DrCode.
 */
export async function GET(req: NextRequest) {
  const repoParam = req.nextUrl.searchParams.get('repo') || '';
  const refParam = (req.nextUrl.searchParams.get('ref') || '').trim();

  const parsedRepo = parseGitHubUrl(repoParam);
  if (!parsedRepo) {
    return NextResponse.json({ error: 'Invalid GitHub repository.' }, { status: 400 });
  }
  if (!/^[0-9a-f]{7,40}$/i.test(refParam)) {
    return NextResponse.json({ error: 'Invalid commit SHA.' }, { status: 400 });
  }

  const token = getGitHubTokenFromRequest(req);
  if (!token) {
    return NextResponse.json(
      { error: 'Connect GitHub or add your token in Settings to inspect live CI checks.' },
      { status: 401 }
    );
  }

  const base = `/repos/${encodeURIComponent(parsedRepo.owner)}/${encodeURIComponent(parsedRepo.repo)}/commits/${encodeURIComponent(refParam)}`;

  const [checkRunsRes, statusRes] = await Promise.all([
    githubFetchJson<{ total_count?: number; check_runs?: CheckRunItem[] }>(
      `${base}/check-runs`,
      token
    ),
    githubFetchJson<{ state?: string; statuses?: CommitStatusItem[] }>(
      `${base}/status`,
      token
    ),
  ]);

  const checks: Array<{
    name: string;
    state: 'success' | 'failure' | 'pending';
    detail: string;
    url?: string;
  }> = [];

  if (checkRunsRes.ok && Array.isArray(checkRunsRes.data?.check_runs)) {
    for (const run of checkRunsRes.data.check_runs.slice(0, 20)) {
      const state: 'success' | 'failure' | 'pending' =
        run.status !== 'completed'
          ? 'pending'
          : run.conclusion === 'success' || run.conclusion === 'neutral' || run.conclusion === 'skipped'
          ? 'success'
          : 'failure';
      checks.push({
        name: run.name,
        state,
        detail: run.status === 'completed' ? run.conclusion || 'completed' : run.status,
        url: run.html_url,
      });
    }
  }

  if (statusRes.ok && Array.isArray(statusRes.data?.statuses)) {
    for (const st of statusRes.data.statuses.slice(0, 20)) {
      const state: 'success' | 'failure' | 'pending' =
        st.state === 'success'
          ? 'success'
          : st.state === 'failure' || st.state === 'error'
          ? 'failure'
          : 'pending';
      checks.push({
        name: st.context,
        state,
        detail: st.description || st.state,
        url: st.target_url,
      });
    }
  }

  const overall: 'success' | 'failure' | 'pending' | 'none' =
    checks.length === 0
      ? 'none'
      : checks.some((c) => c.state === 'failure')
      ? 'failure'
      : checks.some((c) => c.state === 'pending')
      ? 'pending'
      : 'success';

  return NextResponse.json({
    overall,
    totalChecks: checks.length,
    checks,
  });
}
