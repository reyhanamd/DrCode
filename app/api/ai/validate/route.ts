import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { parseGitHubUrl, isSafeRepoPath } from '@/lib/github-parse';
import { getGitHubTokenFromRequest } from '@/lib/github-api-server';
import { validateRepoConsistency } from '@/lib/code-validator';
import { loadRepoValidationContext } from '@/lib/repo-context-server';

const validateSchema = z.object({
  repoFullName: z.string().min(3).max(240),
  targetBranch: z.string().min(1).max(120).default('main'),
  commitSha: z.string().max(64).optional(),
  filePath: z.string().min(1).max(400),
  originalContent: z.string().max(400000),
  proposedContent: z.string().max(400000),
  findingRuleId: z.string().max(120).optional(),
  findingLineStart: z.number().int().min(0).max(1000000).optional(),
});

export async function POST(req: NextRequest) {
  let input: z.infer<typeof validateSchema>;
  try {
    input = validateSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: 'Invalid validation request payload.' }, { status: 400 });
  }

  const parsedRepo = parseGitHubUrl(input.repoFullName);
  if (!parsedRepo) {
    return NextResponse.json({ error: 'Invalid GitHub repository.' }, { status: 400 });
  }
  if (!isSafeRepoPath(input.filePath)) {
    return NextResponse.json({ error: 'Invalid repository file path.' }, { status: 400 });
  }

  const token = getGitHubTokenFromRequest(req);
  const preferredRef =
    input.commitSha && input.commitSha !== 'HEAD' && input.commitSha !== 'unknown'
      ? input.commitSha
      : input.targetBranch;

  try {
    const repoCtx = await loadRepoValidationContext({
      owner: parsedRepo.owner,
      repo: parsedRepo.repo,
      ref: preferredRef,
      filePath: input.filePath,
      fileContent: input.originalContent,
      token,
    });

    const validation = validateRepoConsistency({
      filePath: input.filePath,
      originalContent: input.originalContent,
      proposedContent: input.proposedContent,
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
      findingRuleId: input.findingRuleId,
      findingLineStart: input.findingLineStart,
    });

    return NextResponse.json({ validation });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Repository validation failed.' },
      { status: 500 }
    );
  }
}
