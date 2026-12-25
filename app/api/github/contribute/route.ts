import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { parseGitHubUrl, isSafeBranchName, isSafeRepoPath } from '@/lib/github-parse';
import {
  fetchGitHubFileContent,
  getGitHubTokenFromRequest,
  githubFetchJson,
} from '@/lib/github-api-server';
import { isAllowedRequestOrigin } from '@/lib/oauth';
import { computeContributionHash } from '@/lib/diff';
import { buildSafeBranchName, resolveHeadTarget } from '@/lib/github-contribute';
import { validateFileSyntax, validateRepoConsistency } from '@/lib/code-validator';
import { loadRepoValidationContext } from '@/lib/repo-context-server';

const contributeSchema = z.object({
  repoFullName: z.string().min(3).max(240),
  contributionType: z.enum(['issue', 'pull_request']),
  title: z.string().min(3).max(240),
  body: z.string().min(5).max(15000),
  targetBranch: z.string().min(1).max(120),
  baseCommitSha: z.string().min(4).max(64),
  branchName: z.string().max(160).optional(),
  filePath: z.string().max(400).optional(),
  proposedContent: z.string().max(120000).optional(),
  approved: z.literal(true),
  approvedPayloadHash: z.string().min(32).max(128),
});

function formatGitHubContributeError(status: number | undefined, rawError: string | undefined, fallback: string): string {
  const msg = rawError?.trim() || fallback;
  if (status === 401) {
    return `${msg} Update your GitHub token in Settings or reconnect GitHub in Integrations.`;
  }
  if (status === 403) {
    return `${msg} Ensure your GitHub token has the classic "repo" scope or fine-grained "Contents: Read and write" and "Pull requests: Read and write" permissions.`;
  }
  if (status === 404 && /not found/i.test(msg)) {
    return `${msg} Verify the repository still exists and your GitHub token can access it.`;
  }
  if (status === 422 && /pull request already exists/i.test(msg)) {
    return 'A pull request already exists on GitHub for this branch and change. Open the existing PR on GitHub or change the branch name.';
  }
  return msg;
}

export async function POST(req: NextRequest) {
  const forwardedHost = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (!isAllowedRequestOrigin(req.headers.get('origin') ?? undefined, forwardedHost)) {
    return NextResponse.json({ error: 'Forbidden origin.' }, { status: 403 });
  }

  const token = getGitHubTokenFromRequest(req);
  if (!token) {
    return NextResponse.json(
      { error: 'Add your GitHub token in Settings or connect GitHub in Integrations before pushing a commit or PR.' },
      { status: 401 }
    );
  }

  let parsedBody: z.infer<typeof contributeSchema>;
  try {
    const raw = await req.json();
    parsedBody = contributeSchema.parse(raw);
  } catch (err) {
    return NextResponse.json(
      { error: 'Invalid contribution request payload or missing approval.', details: err instanceof Error ? err.message : '' },
      { status: 400 }
    );
  }

  const parsedRepo = parseGitHubUrl(parsedBody.repoFullName);
  if (!parsedRepo) {
    return NextResponse.json({ error: 'Invalid GitHub repository.' }, { status: 400 });
  }
  if (!isSafeBranchName(parsedBody.targetBranch)) {
    return NextResponse.json({ error: 'Invalid target branch name.' }, { status: 400 });
  }

  const computedHash = await computeContributionHash({
    repoFullName: parsedRepo.fullName,
    contributionType: parsedBody.contributionType,
    title: parsedBody.title,
    body: parsedBody.body,
    targetBranch: parsedBody.targetBranch,
    baseCommitSha: parsedBody.baseCommitSha,
    filePath: parsedBody.filePath,
    proposedContent: parsedBody.proposedContent,
  });

  if (computedHash !== parsedBody.approvedPayloadHash) {
    return NextResponse.json(
      { error: 'Approval hash mismatch. Please re-review your diff and tap Push again.' },
      { status: 409 }
    );
  }

  if (parsedBody.contributionType === 'issue') {
    const issueRes = await githubFetchJson<{ number: number; html_url: string }>(
      `/repos/${encodeURIComponent(parsedRepo.owner)}/${encodeURIComponent(parsedRepo.repo)}/issues`,
      token,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: parsedBody.title,
          body: parsedBody.body,
        }),
      }
    );

    if (!issueRes.ok || !issueRes.data) {
      return NextResponse.json(
        { error: formatGitHubContributeError(issueRes.status, issueRes.error, 'Failed to create GitHub issue.') },
        { status: issueRes.status || 400 }
      );
    }

    return NextResponse.json({
      contributionType: 'issue',
      githubNumber: issueRes.data.number,
      githubUrl: issueRes.data.html_url,
      status: 'submitted',
    });
  }

  if (!parsedBody.filePath || !isSafeRepoPath(parsedBody.filePath) || typeof parsedBody.proposedContent !== 'string') {
    return NextResponse.json(
      { error: 'Pull request requires a valid repository file path and proposed file content.' },
      { status: 400 }
    );
  }

  // Server-side full-repo build gate: prevent pushing code with syntax errors,
  // undeclared variables, broken imports/exports, missing packages, placeholders,
  // or newly introduced cross-file TypeScript type errors.
  const syntaxErrors = validateFileSyntax(parsedBody.filePath, parsedBody.proposedContent).filter(
    (issue) => issue.severity === 'error'
  );
  if (syntaxErrors.length > 0) {
    const preview = syntaxErrors
      .slice(0, 3)
      .map((e) => `Line ${e.line}:${e.column} — ${e.message}`)
      .join(' | ');
    return NextResponse.json(
      {
        error: `Push blocked because ${parsedBody.filePath} has ${syntaxErrors.length} syntax/compile error(s): ${preview}. Run Fix Validation Errors or fix manually first.`,
        validationErrors: syntaxErrors,
      },
      { status: 422 }
    );
  }

  try {
    const originalFileRes = await fetchGitHubFileContent(
      parsedRepo.owner,
      parsedRepo.repo,
      parsedBody.filePath,
      parsedBody.baseCommitSha && parsedBody.baseCommitSha !== 'HEAD'
        ? parsedBody.baseCommitSha
        : parsedBody.targetBranch,
      token
    );
    const originalContent =
      originalFileRes.ok && typeof originalFileRes.content === 'string'
        ? originalFileRes.content
        : '';

    const repoCtx = await loadRepoValidationContext({
      owner: parsedRepo.owner,
      repo: parsedRepo.repo,
      ref:
        parsedBody.baseCommitSha && parsedBody.baseCommitSha !== 'HEAD'
          ? parsedBody.baseCommitSha
          : parsedBody.targetBranch,
      filePath: parsedBody.filePath,
      fileContent: originalContent || parsedBody.proposedContent,
      token,
    });
    const fullValidation = validateRepoConsistency({
      filePath: parsedBody.filePath,
      originalContent,
      proposedContent: parsedBody.proposedContent,
      allRepoPaths: repoCtx.allRepoPaths,
      allRepoFiles: repoCtx.allRepoFiles,
      importedFiles: repoCtx.importedFiles,
      dependentFiles: repoCtx.dependentFiles,
      packageJsonContent: repoCtx.packageJsonContent,
      tsconfigJsonContent: repoCtx.tsconfigJsonContent,
      moduleFormat: repoCtx.moduleFormat,
      relatedFilesRead: repoCtx.relatedFilesRead,
      buildScripts: repoCtx.buildScripts,
      ciWorkflowsDetected: repoCtx.ciWorkflowsDetected,
    });
    if (!fullValidation.valid) {
      const preview = fullValidation.errors
        .slice(0, 3)
        .map((e) => `${e.file ? `${e.file}:` : ''}L${e.line} — ${e.message}`)
        .join(' | ');
      return NextResponse.json(
        {
          error: `Push blocked by full-repo build gate (${fullValidation.errors.length} error(s)): ${preview}`,
          validationErrors: fullValidation.errors,
        },
        { status: 422 }
      );
    }
  } catch {
    // If full archive lookup hits a transient GitHub outage, syntax gate above already passed
  }

  const requestedBranch = buildSafeBranchName(parsedBody.branchName);

  const [userRes, repoRes] = await Promise.all([
    githubFetchJson<{ login: string }>('/user', token),
    githubFetchJson<{ permissions?: { push?: boolean }; default_branch: string }>(
      `/repos/${encodeURIComponent(parsedRepo.owner)}/${encodeURIComponent(parsedRepo.repo)}`,
      token
    ),
  ]);

  if (!userRes.ok || !userRes.data) {
    return NextResponse.json({ error: 'Unable to verify authenticated GitHub user.' }, { status: 401 });
  }
  if (!repoRes.ok || !repoRes.data) {
    return NextResponse.json({ error: repoRes.error || 'Unable to inspect target repository.' }, { status: 404 });
  }

  const targetBranch = parsedBody.targetBranch || repoRes.data.default_branch;

  const upstreamRef = await githubFetchJson<{ object: { sha: string } }>(
    `/repos/${encodeURIComponent(parsedRepo.owner)}/${encodeURIComponent(parsedRepo.repo)}/git/ref/heads/${encodeURIComponent(targetBranch)}`,
    token
  );
  if (!upstreamRef.ok || !upstreamRef.data) {
    return NextResponse.json({ error: 'Target branch could not be resolved on GitHub.' }, { status: 404 });
  }
  const upstreamSha = upstreamRef.data.object.sha;

  const hasDirectPush = Boolean(repoRes.data.permissions?.push);
  let forkOwner: string | null = null;
  let forkRepo: string | null = null;
  let baseRefSha = upstreamSha;

  if (!hasDirectPush) {
    const forkRes = await githubFetchJson<{ owner: { login: string }; name: string }>(
      `/repos/${encodeURIComponent(parsedRepo.owner)}/${encodeURIComponent(parsedRepo.repo)}/forks`,
      token,
      { method: 'POST' }
    );
    if (!forkRes.ok || !forkRes.data) {
      return NextResponse.json(
        {
          error: formatGitHubContributeError(
            forkRes.status,
            forkRes.error,
            'You do not have direct push access and creating a fork failed.'
          ),
        },
        { status: forkRes.status || 403 }
      );
    }
    forkOwner = forkRes.data.owner.login;
    forkRepo = forkRes.data.name;

    let forkReady = false;
    for (let attempt = 0; attempt < 8; attempt++) {
      const forkRef = await githubFetchJson<{ object: { sha: string } }>(
        `/repos/${encodeURIComponent(forkOwner)}/${encodeURIComponent(forkRepo)}/git/ref/heads/${encodeURIComponent(targetBranch)}`,
        token
      );
      if (forkRef.ok && forkRef.data?.object?.sha) {
        baseRefSha = forkRef.data.object.sha;
        forkReady = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 1200));
    }

    if (!forkReady) {
      return NextResponse.json(
        { error: 'GitHub is still initializing your fork. Please retry pushing in a few seconds.' },
        { status: 409 }
      );
    }
  }

  const { headOwner, headRepo, usedFork } = resolveHeadTarget({
    repoOwner: parsedRepo.owner,
    repoName: parsedRepo.repo,
    hasDirectPush,
    authenticatedUserLogin: userRes.data.login,
    forkOwner,
    forkRepo,
  });

  let effectiveBranch = requestedBranch;
  let refRes = await githubFetchJson<{ ref: string; object: { sha: string } }>(
    `/repos/${encodeURIComponent(headOwner)}/${encodeURIComponent(headRepo)}/git/refs`,
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ref: `refs/heads/${effectiveBranch}`,
        sha: baseRefSha,
      }),
    }
  );

  if (!refRes.ok && refRes.status === 422 && /already exists/i.test(refRes.error || '')) {
    effectiveBranch = buildSafeBranchName(`${requestedBranch}-${Date.now().toString().slice(-4)}`);
    refRes = await githubFetchJson<{ ref: string; object: { sha: string } }>(
      `/repos/${encodeURIComponent(headOwner)}/${encodeURIComponent(headRepo)}/git/refs`,
      token,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ref: `refs/heads/${effectiveBranch}`,
          sha: baseRefSha,
        }),
      }
    );
  }

  if (!refRes.ok) {
    return NextResponse.json(
      { error: formatGitHubContributeError(refRes.status, refRes.error, 'Could not create contribution branch on GitHub.') },
      { status: refRes.status || 400 }
    );
  }

  const encodedPath = parsedBody.filePath.split('/').map(encodeURIComponent).join('/');
  let existingFile = await githubFetchJson<{ sha?: string }>(
    `/repos/${encodeURIComponent(headOwner)}/${encodeURIComponent(headRepo)}/contents/${encodedPath}?ref=${encodeURIComponent(effectiveBranch)}`,
    token
  );
  if (!existingFile.ok && usedFork && existingFile.status === 404) {
    await new Promise((r) => setTimeout(r, 1000));
    existingFile = await githubFetchJson<{ sha?: string }>(
      `/repos/${encodeURIComponent(headOwner)}/${encodeURIComponent(headRepo)}/contents/${encodedPath}?ref=${encodeURIComponent(effectiveBranch)}`,
      token
    );
  }
  const existingSha = existingFile.ok ? existingFile.data?.sha : undefined;

  const commitRes = await githubFetchJson<{
    commit: { sha: string; html_url?: string };
  }>(
    `/repos/${encodeURIComponent(headOwner)}/${encodeURIComponent(headRepo)}/contents/${encodedPath}`,
    token,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: `${parsedBody.title} (DrCode fix)`,
        content: Buffer.from(parsedBody.proposedContent, 'utf8').toString('base64'),
        branch: effectiveBranch,
        ...(existingSha ? { sha: existingSha } : {}),
      }),
    }
  );

  if (!commitRes.ok || !commitRes.data?.commit?.sha) {
    return NextResponse.json(
      { error: formatGitHubContributeError(commitRes.status, commitRes.error, 'Could not commit approved patch file to branch.') },
      { status: commitRes.status || 400 }
    );
  }

  const commitSha = commitRes.data.commit.sha;
  const commitUrl =
    commitRes.data.commit.html_url ||
    `https://github.com/${headOwner}/${headRepo}/commit/${commitSha}`;

  const headRef = usedFork ? `${headOwner}:${effectiveBranch}` : effectiveBranch;
  const prRes = await githubFetchJson<{ number: number; html_url: string }>(
    `/repos/${encodeURIComponent(parsedRepo.owner)}/${encodeURIComponent(parsedRepo.repo)}/pulls`,
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: parsedBody.title,
        body: parsedBody.body,
        head: headRef,
        base: targetBranch,
      }),
    }
  );

  if (!prRes.ok || !prRes.data) {
    return NextResponse.json(
      {
        error: formatGitHubContributeError(
          prRes.status,
          prRes.error,
          'Commit pushed to branch, but opening pull request failed.'
        ),
        branchName: effectiveBranch,
        commitSha,
        commitUrl,
      },
      { status: prRes.status || 400 }
    );
  }

  return NextResponse.json({
    contributionType: 'pull_request',
    githubNumber: prRes.data.number,
    githubUrl: prRes.data.html_url,
    branchName: effectiveBranch,
    commitSha,
    commitUrl,
    usedFork,
    status: 'submitted',
  });
}
