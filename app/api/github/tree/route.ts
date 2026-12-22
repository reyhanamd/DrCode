import { NextRequest, NextResponse } from 'next/server';
import { parseRepoSlug } from '@/lib/github-parse';
import {
  fetchGitHubRepoMetadata,
  fetchGitHubRepoTree,
  resolveGitHubTokenFromRequest,
} from '@/lib/github-api';

export async function GET(req: NextRequest) {
  const repoParam = req.nextUrl.searchParams.get('repo') || '';
  const parsed = parseRepoSlug(repoParam);
  if (!parsed) {
    return NextResponse.json({ error: 'Invalid repository parameter.' }, { status: 400 });
  }

  const token = resolveGitHubTokenFromRequest(req);
  try {
    const metadata = await fetchGitHubRepoMetadata(parsed.owner, parsed.repo, token);
    const tree = await fetchGitHubRepoTree(parsed.owner, parsed.repo, metadata.defaultBranch, token);
    return NextResponse.json({ metadata, tree });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load repository files.' },
      { status: 500 }
    );
  }
}
