import { NextRequest, NextResponse } from 'next/server';
import { parseGitHubUrl, isSafeRepoPath } from '@/lib/github-parse';
import { fetchGitHubFileContent, getGitHubTokenFromRequest } from '@/lib/github-api-server';

export async function GET(req: NextRequest) {
  const repoParam = req.nextUrl.searchParams.get('repo') || '';
  const filePath = req.nextUrl.searchParams.get('path') || '';
  const refParam = req.nextUrl.searchParams.get('ref') || req.nextUrl.searchParams.get('branch') || 'HEAD';

  const parsed = parseGitHubUrl(repoParam);
  if (!parsed || !filePath) {
    return NextResponse.json({ error: 'Missing repository or file path.' }, { status: 400 });
  }
  if (!isSafeRepoPath(filePath)) {
    return NextResponse.json({ error: 'Invalid file path.' }, { status: 400 });
  }

  const allowMissing = req.nextUrl.searchParams.get('allowMissing') === '1';

  const token = getGitHubTokenFromRequest(req);
  const res = await fetchGitHubFileContent(parsed.owner, parsed.repo, filePath, refParam, token);
  if (!res.ok || typeof res.content !== 'string') {
    if (allowMissing && (res.status === 404 || /not found/i.test(res.error || ''))) {
      return NextResponse.json({
        repoFullName: parsed.fullName,
        path: filePath,
        ref: refParam,
        exists: false,
        sha: '',
        size: 0,
        content: '',
      });
    }
    return NextResponse.json(
      { error: res.error || 'Unable to fetch file content.' },
      { status: res.status || 404 }
    );
  }

  return NextResponse.json({
    repoFullName: parsed.fullName,
    path: filePath,
    ref: refParam,
    exists: true,
    sha: res.sha || '',
    size: res.size || Buffer.byteLength(res.content, 'utf8'),
    content: res.content,
  });
}
