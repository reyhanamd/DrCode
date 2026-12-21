import { NextRequest, NextResponse } from 'next/server';
import { parseGitHubUrl } from '@/lib/github-parse';
import { getGitHubTokenFromRequest, fetchGitHubFileContent } from '@/lib/github-api-server';

export async function GET(req: NextRequest) {
  const repoParam = req.nextUrl.searchParams.get('repo') || '';
  const pathParam = req.nextUrl.searchParams.get('path') || '';
  const refParam = req.nextUrl.searchParams.get('ref') || 'HEAD';

  const parsed = parseGitHubUrl(repoParam);
  if (!parsed) {
    return NextResponse.json({ error: 'Invalid repository identifier.' }, { status: 400 });
  }
  if (!pathParam) {
    return NextResponse.json({ error: 'File path is required.' }, { status: 400 });
  }

  const token = getGitHubTokenFromRequest(req);
  const result = await fetchGitHubFileContent(parsed.owner, parsed.repo, pathParam, refParam, token);
  if (!result.ok) {
    return NextResponse.json({ error: result.error || 'Could not fetch file.' }, { status: result.status || 400 });
  }

  return NextResponse.json({
    path: pathParam,
    ref: refParam,
    sha: result.sha,
    size: result.size,
    content: result.content,
  });
}
