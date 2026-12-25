import { isSafeBranchName } from './github-parse';

export function buildSafeBranchName(requested: string | undefined, fallbackSeed = Date.now()): string {
  const cleaned = (requested || '')
    .trim()
    .replace(/^refs\/heads\//i, '')
    .replace(/[^a-zA-Z0-9._/-]+/g, '-')
    .replace(/\/+/g, '/')
    .replace(/-+/g, '-')
    .replace(/^[-./]+|[-./]+$/g, '')
    .slice(0, 70);

  if (cleaned && isSafeBranchName(cleaned)) {
    return cleaned;
  }
  return `drcode/fix-${fallbackSeed}`;
}

export function buildPrSubmissionSignature(params: {
  filePath: string;
  proposedContent: string;
  title: string;
  body: string;
}): string {
  return JSON.stringify([
    params.filePath.trim(),
    params.proposedContent.replace(/\r\n/g, '\n').trim(),
    params.title.trim(),
    params.body.replace(/\r\n/g, '\n').trim(),
  ]);
}

export function contributePullRequest() {
  return {};
}

export function resolveHeadTarget(params: {
  repoOwner: string;
  repoName: string;
  hasDirectPush: boolean;
  authenticatedUserLogin: string;
  forkOwner?: string | null;
  forkRepo?: string | null;
}): {
  headOwner: string;
  headRepo: string;
  usedFork: boolean;
} {
  if (params.hasDirectPush) {
    return {
      headOwner: params.repoOwner,
      headRepo: params.repoName,
      usedFork: false,
    };
  }
  return {
    headOwner: params.forkOwner || params.authenticatedUserLogin,
    headRepo: params.forkRepo || params.repoName,
    usedFork: true,
  };
}
