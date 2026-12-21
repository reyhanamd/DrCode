import { createTwoFilesPatch } from 'diff';

export interface DiffResult {
  unifiedDiff: string;
  additions: number;
  deletions: number;
}

/**
 * Computes a real unified diff and line addition/deletion counts.
 */
export function computeUnifiedDiff(
  filePath: string,
  originalContent: string,
  proposedContent: string
): DiffResult {
  const unifiedDiff = createTwoFilesPatch(
    `a/${filePath}`,
    `b/${filePath}`,
    originalContent,
    proposedContent,
    'original',
    'proposed'
  );

  let additions = 0;
  let deletions = 0;
  for (const line of unifiedDiff.split(/\r?\n/)) {
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) additions++;
    else if (line.startsWith('-')) deletions++;
  }

  return { unifiedDiff, additions, deletions };
}

/**
 * Computes a SHA-256 hex digest using the standard Web Crypto API (works in browser and Node 20+).
 */
export async function sha256Hex(payload: string): Promise<string> {
  const data = new TextEncoder().encode(payload);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Canonicalizes a contribution payload for approval hash binding.
 */
export async function computeContributionHash(input: {
  repoFullName: string;
  contributionType: 'issue' | 'pull_request';
  title: string;
  body: string;
  targetBranch: string;
  baseCommitSha: string;
  filePath?: string;
  proposedContent?: string;
}): Promise<string> {
  const canonical = JSON.stringify({
    repoFullName: input.repoFullName,
    contributionType: input.contributionType,
    title: input.title,
    body: input.body,
    targetBranch: input.targetBranch,
    baseCommitSha: input.baseCommitSha,
    filePath: input.filePath || '',
    proposedContent: input.proposedContent || '',
  });
  return sha256Hex(canonical);
}
