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

/**
 * Applies targeted search/replace hunks sequentially to file content.
 * Matches exact substrings first, then falls back to normalized LF matching.
 */
export function applyTargetedEdits(
  originalContent: string,
  edits: Array<{ search: string; replace: string }>
): { content: string; appliedCount: number } {
  let content = originalContent;
  let appliedCount = 0;

  for (const rawEdit of edits) {
    const rawSearch = (rawEdit as { search?: unknown }).search;
    const rawReplace = (rawEdit as { replace?: unknown }).replace;
    const search = Array.isArray(rawSearch)
      ? rawSearch.filter((v): v is string => typeof v === 'string').join('\n')
      : typeof rawSearch === 'string'
      ? rawSearch
      : '';
    const replace = Array.isArray(rawReplace)
      ? rawReplace.filter((v): v is string => typeof v === 'string').join('\n')
      : typeof rawReplace === 'string'
      ? rawReplace
      : '';
    if (!search || search === replace) continue;
    const idx = content.indexOf(search);
    if (idx !== -1) {
      content =
        content.slice(0, idx) +
        replace +
        content.slice(idx + search.length);
      appliedCount++;
      continue;
    }

    // Normalized LF fallback in case the file uses CRLF or model omitted \r
    const lfContent = content.replace(/\r\n/g, '\n');
    const lfSearch = search.replace(/\r\n/g, '\n');
    const lfReplace = replace.replace(/\r\n/g, '\n');
    const lfIdx = lfContent.indexOf(lfSearch);
    if (lfIdx !== -1 && lfSearch !== lfReplace) {
      const updatedLf =
        lfContent.slice(0, lfIdx) +
        lfReplace +
        lfContent.slice(lfIdx + lfSearch.length);
      content = originalContent.includes('\r\n')
        ? updatedLf.replace(/\n/g, '\r\n')
        : updatedLf;
      appliedCount++;
      continue;
    }

    // Line-trimmed block match fallback for minor leading-whitespace differences
    const contentLines = lfContent.split('\n');
    const searchLines = lfSearch.split('\n');
    while (searchLines.length > 1 && searchLines[0].trim() === '') searchLines.shift();
    while (searchLines.length > 1 && searchLines[searchLines.length - 1].trim() === '') searchLines.pop();
    if (searchLines.length >= 1 && searchLines.some((l) => l.trim().length > 0)) {
      let matchedAt = -1;
      for (let i = 0; i <= contentLines.length - searchLines.length; i++) {
        let allMatch = true;
        for (let j = 0; j < searchLines.length; j++) {
          if (contentLines[i + j].trim() !== searchLines[j].trim()) {
            allMatch = false;
            break;
          }
        }
        if (allMatch) {
          matchedAt = i;
          break;
        }
      }
      if (matchedAt !== -1) {
        const replacementLines = lfReplace.split('\n');
        contentLines.splice(matchedAt, searchLines.length, ...replacementLines);
        const updatedLf = contentLines.join('\n');
        content = originalContent.includes('\r\n')
          ? updatedLf.replace(/\n/g, '\r\n')
          : updatedLf;
        appliedCount++;
      }
    }
  }

  return { content, appliedCount };
}

