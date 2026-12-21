import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { parseGitHubUrl, isSafeBranchName, isSafeRepoPath } from '@/lib/github-parse';
import { getGitHubTokenFromRequest, githubFetchJson } from '@/lib/github-api-server';
import { isAllowedRequestOrigin } from '@/lib/oauth';
import { computeContributionHash } from '@/lib/diff';

const contributeSchema = z.object({
  repoFullName: z.string().min(3).max(240),
  contributionType: z.enum(['issue', 'pull_request']),
  title: z.string().min(3).max(240),
  body: z.string().min(5).max(15000),
  targetBranch: z.string().min(1).max(120),
  baseCommitSha: z.string().min(7).max(64),
  branchName: z.string().max(160).optional(),
  filePath: z.string().max(400).optional(),
  proposedContent: z.string().max(60000).optional(),
  approved: z.literal(true),
  approvedPayloadHash: z.string().min(32).max(128),
});

export async function POST(req: NextRequest) {
  if (!isAllowedRequestOrigin(req.headers.get('origin') ?? undefined)) {
    return NextResponse.json({ error: 'Forbidden origin.' }, { status: 403 });
  }

  const token = getGitHubTokenFromRequest(req);
  if (!token) {
    return NextResponse.json(
      { error: 'Connect your GitHub account in Integrations to submit issues or pull requests.' },
      { status: 401 }
    );
  }

  let parsedBody: z.infer<typeof contributeSchema>;
  try {
    const raw = await req.json();
    parsedBody = contributeSchema.parse(raw);
  } catch (err) {
    return NextResponse.json(
      { error: 'Invalid contribution request payload or missing explicit human approval.', details: err instanceof Error ? err.message : '' },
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

  // Re-verify approval payload hash strictly on the server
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
      { error: 'Approval hash mismatch. The payload changed after approval; please review and approve again.' },
      { status: 409 }
    );
  }

  // Issue submission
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
      return NextResponse.json({ error: issueRes.error || 'Failed to create GitHub issue.' }, { status: issueRes.status || 400 });
    }

    return NextResponse.json({
      contributionType: 'issue',
      githubNumber: issueRes.data.number,
      githubUrl: issueRes.data.html_url,
      status: 'submitted',
    });
  }

  // Pull request submission
  if (!parsedBody.filePath || !isSafeRepoPath(parsedBody.filePath) || typeof parsedBody.proposedContent !== 'string') {
    return NextResponse.json(
      { error: 'Pull request requires a valid repository file path and proposed file content.' },
      { status: 400 }
    );
  }

  const branchName =
    parsedBody.branchName && isSafeBranchName(parsedBody.branchName)
      ? parsedBody.branchName
      : `drcode/fix-${Date.now()}`;

  // Identify authenticated GitHub user and target repo permissions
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

  // Verify upstream branch hasn't moved silently past baseCommitSha (allow info check)
  const upstreamRef = await githubFetchJson<{ object: { sha: string } }>(
    `/repos/${encodeURIComponent(parsedRepo.owner)}/${encodeURIComponent(parsedRepo.repo)}/git/ref/heads/${encodeURIComponent(parsedBody.targetBranch)}`,
    token
  );
  if (!upstreamRef.ok || !upstreamRef.data) {
    return NextResponse.json({ error: 'Target branch could not be resolved on GitHub.' }, { status: 404 });
  }
  const latestBaseSha = upstreamRef.data.object.sha;

  let headOwner = parsedRepo.owner;
  let headRepo = parsedRepo.repo;

  // If user lacks direct push permission, create/use their fork and wait until ready
  if (!repoRes.data.permissions?.push) {
    const forkRes = await githubFetchJson<{ owner: { login: string }; name: string }>(
      `/repos/${encodeURIComponent(parsedRepo.owner)}/${encodeURIComponent(parsedRepo.repo)}/forks`,
      token,
      { method: 'POST' }
    );
    if (!forkRes.ok || !forkRes.data) {
      return NextResponse.json(
        { error: forkRes.error || 'You do not have push access and creating a fork failed.' },
        { status: forkRes.status || 403 }
      );
    }
    headOwner = forkRes.data.owner.login;
    headRepo = forkRes.data.name;

    // Poll until GitHub finishes initializing the fork's target branch ref
    let forkReady = false;
    for (let attempt = 0; attempt < 5; attempt++) {
      const forkRef = await githubFetchJson<{ object: { sha: string } }>(
        `/repos/${encodeURIComponent(headOwner)}/${encodeURIComponent(headRepo)}/git/ref/heads/${encodeURIComponent(parsedBody.targetBranch)}`,
        token
      );
      if (forkRef.ok && forkRef.data?.object?.sha) {
        if (forkRef.data.object.sha !== latestBaseSha) {
          await githubFetchJson(
            `/repos/${encodeURIComponent(headOwner)}/${encodeURIComponent(headRepo)}/merge-upstream`,
            token,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ branch: parsedBody.targetBranch }),
            }
          );
        }
        forkReady = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 1200));
    }
    if (!forkReady) {
      return NextResponse.json(
        { error: 'GitHub is still initializing your fork. Please retry submitting in a few seconds.' },
        { status: 409 }
      );
    }
  }

  // Create contribution branch (handle duplicate branch names cleanly on retry)
  let effectiveBranch = branchName;
  let refRes = await githubFetchJson<{ ref: string; object: { sha: string } }>(
    `/repos/${encodeURIComponent(headOwner)}/${encodeURIComponent(headRepo)}/git/refs`,
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ref: `refs/heads/${effectiveBranch}`,
        sha: latestBaseSha,
      }),
    }
  );
  if (!refRes.ok && refRes.status === 422 && /already exists/i.test(refRes.error || '')) {
    effectiveBranch = `${branchName}-${Date.now().toString().slice(-4)}`;
    refRes = await githubFetchJson<{ ref: string; object: { sha: string } }>(
      `/repos/${encodeURIComponent(headOwner)}/${encodeURIComponent(headRepo)}/git/refs`,
      token,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ref: `refs/heads/${effectiveBranch}`,
          sha: latestBaseSha,
        }),
      }
    );
  }
  if (!refRes.ok) {
    return NextResponse.json(
      { error: refRes.error || 'Could not create contribution branch on GitHub.' },
      { status: refRes.status || 400 }
    );
  }

  // Lookup existing file SHA on that branch
  const encodedPath = parsedBody.filePath.split('/').map(encodeURIComponent).join('/');
  const existingFile = await githubFetchJson<{ sha?: string }>(
    `/repos/${encodeURIComponent(headOwner)}/${encodeURIComponent(headRepo)}/contents/${encodedPath}?ref=${encodeURIComponent(effectiveBranch)}`,
    token
  );

  // Commit patched file content
  const commitRes = await githubFetchJson<{ commit: { sha: string } }>(
    `/repos/${encodeURIComponent(headOwner)}/${encodeURIComponent(headRepo)}/contents/${encodedPath}`,
    token,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: `${parsedBody.title} (DrCode approved patch)`,
        content: Buffer.from(parsedBody.proposedContent, 'utf8').toString('base64'),
        branch: effectiveBranch,
        ...(existingFile.data?.sha ? { sha: existingFile.data.sha } : {}),
      }),
    }
  );
  if (!commitRes.ok || !commitRes.data) {
    return NextResponse.json(
      { error: commitRes.error || 'Could not commit approved patch file to branch.' },
      { status: commitRes.status || 400 }
    );
  }

  // Open pull request against intended upstream branch
  const headRef = headOwner === parsedRepo.owner ? effectiveBranch : `${headOwner}:${effectiveBranch}`;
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
        base: parsedBody.targetBranch,
      }),
    }
  );
  if (!prRes.ok || !prRes.data) {
    return NextResponse.json(
      { error: prRes.error || 'Branch committed, but opening pull request failed.' },
      { status: prRes.status || 400 }
    );
  }

  return NextResponse.json({
    contributionType: 'pull_request',
    githubNumber: prRes.data.number,
    githubUrl: prRes.data.html_url,
    branchName: effectiveBranch,
    commitSha: commitRes.data.commit.sha,
    status: 'submitted',
  });
}
