import { NextRequest, NextResponse } from 'next/server';
import { parseGitHubUrl, detectTechAndUnsupported, isSafeBranchName } from '@/lib/github-parse';
import { getGitHubTokenFromRequest, githubFetchJson } from '@/lib/github-api-server';
import { fetchGitRefsOverSmartHttp, fetchPublicRepoArchive } from '@/lib/github-public-archive';

export async function GET(req: NextRequest) {
  const rawUrl = req.nextUrl.searchParams.get('url') || '';
  const requestedBranch = req.nextUrl.searchParams.get('branch') || '';
  const parsed = parseGitHubUrl(rawUrl);

  if (!parsed) {
    return NextResponse.json(
      { error: 'Enter a valid GitHub repository URL or owner/repo shorthand.' },
      { status: 400 }
    );
  }

  if (requestedBranch && !isSafeBranchName(requestedBranch)) {
    return NextResponse.json({ error: 'Invalid branch name.' }, { status: 400 });
  }

  const token = getGitHubTokenFromRequest(req);

  if (!token) {
    const smartRefs = await fetchGitRefsOverSmartHttp(parsed.owner, parsed.repo, requestedBranch || undefined);
    if (!smartRefs.ok) {
      return NextResponse.json(
        { error: smartRefs.error || 'Repository not found or inaccessible.' },
        { status: smartRefs.status || 404 }
      );
    }

    const archive = await fetchPublicRepoArchive(parsed.owner, parsed.repo, smartRefs.headSha);
    if (!archive.ok) {
      return NextResponse.json(
        { error: archive.error || 'Could not load repository files.' },
        { status: archive.status || 502 }
      );
    }

    const filePaths = archive.allPaths.slice(0, 800);
    const analysis = detectTechAndUnsupported(filePaths);
    const primaryLanguage = analysis.detectedTech[0] || '';

    return NextResponse.json({
      repository: {
        owner: parsed.owner,
        name: parsed.repo,
        fullName: parsed.fullName,
        htmlUrl: parsed.htmlUrl,
        description: '',
        defaultBranch: smartRefs.defaultBranch,
        activeBranch: smartRefs.activeBranch,
        commitSha: smartRefs.headSha,
        commitMessage: '',
        primaryLanguage,
        languages: analysis.detectedTech.slice(0, 12),
        stars: 0,
        forks: 0,
        openIssues: 0,
        visibility: 'public' as const,
        fileCount: archive.allPaths.length,
        treeTruncated: archive.allPaths.length > 800,
      },
      branches: smartRefs.branches.slice(0, 30),
      tree: filePaths.map((p) => ({ path: p, type: 'blob' as const })),
      detectedTech: analysis.detectedTech,
      unsupportedComponents: analysis.unsupportedComponents,
      previewSupport: analysis.previewSupport,
    });
  }

  const repoRes = await githubFetchJson<{
    id: number;
    name: string;
    full_name: string;
    owner: { login: string };
    html_url: string;
    description: string | null;
    default_branch: string;
    private: boolean;
    language: string | null;
    stargazers_count: number;
    forks_count: number;
    open_issues_count: number;
    pushed_at: string;
  }>(`/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`, token);

  if (!repoRes.ok || !repoRes.data) {
    return NextResponse.json(
      { error: repoRes.error || 'Repository not found or inaccessible.' },
      { status: repoRes.status === 404 ? 404 : repoRes.status }
    );
  }

  const repo = repoRes.data;
  const activeBranch = requestedBranch || repo.default_branch;

  const [branchesRes, languagesRes, commitRes] = await Promise.all([
    githubFetchJson<Array<{ name: string; commit: { sha: string } }>>(
      `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/branches?per_page=30`,
      token
    ),
    githubFetchJson<Record<string, number>>(
      `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/languages`,
      token
    ),
    githubFetchJson<{ sha: string; commit: { message: string; author?: { date?: string } } }>(
      `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/commits/${encodeURIComponent(activeBranch)}`,
      token
    ),
  ]);

  const commitSha = commitRes.data?.sha || 'unknown';
  const treeRes = await githubFetchJson<{
    truncated?: boolean;
    tree?: Array<{ path: string; type: 'blob' | 'tree'; size?: number; sha?: string }>;
  }>(
    `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/git/trees/${encodeURIComponent(commitSha)}?recursive=1`,
    token
  );

  const rawTree = treeRes.data?.tree || [];
  const filteredTree = rawTree
    .filter((item) => !item.path.startsWith('node_modules/') && !item.path.startsWith('.git/'))
    .slice(0, 800);

  const filePaths = filteredTree.filter((item) => item.type === 'blob').map((item) => item.path);
  const analysis = detectTechAndUnsupported(filePaths);
  const languages = languagesRes.data ? Object.keys(languagesRes.data).slice(0, 12) : [];

  return NextResponse.json({
    repository: {
      owner: repo.owner.login,
      name: repo.name,
      fullName: repo.full_name,
      htmlUrl: repo.html_url,
      description: repo.description || '',
      defaultBranch: repo.default_branch,
      activeBranch,
      commitSha,
      commitMessage: commitRes.data?.commit?.message?.split('\n')[0] || '',
      primaryLanguage: repo.language || languages[0] || '',
      languages,
      stars: repo.stargazers_count || 0,
      forks: repo.forks_count || 0,
      openIssues: repo.open_issues_count || 0,
      visibility: repo.private ? 'private' : 'public',
      fileCount: filePaths.length,
      treeTruncated: Boolean(treeRes.data?.truncated || rawTree.length > 800),
    },
    branches: (branchesRes.data || []).map((b) => ({ name: b.name, sha: b.commit.sha })),
    tree: filteredTree,
    detectedTech: analysis.detectedTech,
    unsupportedComponents: analysis.unsupportedComponents,
    previewSupport: analysis.previewSupport,
    rateRemaining: repoRes.rateRemaining,
  });
}
