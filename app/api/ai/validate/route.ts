import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { parseGitHubUrl, isSafeRepoPath } from '@/lib/github-parse';
import { getGitHubTokenFromRequest } from '@/lib/github-api-server';
import { validateRepoConsistency } from '@/lib/code-validator';
import { loadRepoValidationContext } from '@/lib/repo-context-server';
import { computeUnifiedDiff } from '@/lib/diff';
import { runMaintainerReview } from '@/lib/maintainer-review-server';
import {
  buildDetailedInstructions,
  computeRepairConfidence,
} from '@/lib/repair-confidence';

const validateSchema = z.object({
  repoFullName: z.string().min(3).max(240),
  targetBranch: z.string().min(1).max(120).default('main'),
  commitSha: z.string().max(64).optional(),
  filePath: z.string().min(1).max(400),
  originalContent: z.string().max(400000),
  proposedContent: z.string().max(400000),
  findingRuleId: z.string().max(120).optional(),
  findingLineStart: z.number().int().min(0).max(1000000).optional(),
  includeReview: z.boolean().optional(),
  findingTitle: z.string().max(240).optional(),
  findingDescription: z.string().max(4000).optional(),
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

    if (!input.includeReview) {
      return NextResponse.json({ validation });
    }

    const diff = computeUnifiedDiff(input.filePath, input.originalContent, input.proposedContent);
    const scriptsSummary =
      Object.entries(repoCtx.buildScripts)
        .map(([k, v]) => `${k}: ${v}`)
        .join(', ') || 'none detected';
    const callersList = Object.keys(repoCtx.dependentFiles).slice(0, 8);
    const testsList = Object.keys(repoCtx.testFiles).slice(0, 6);

    const reviewData = validation.valid
      ? await runMaintainerReview({
          repoFullName: parsedRepo.fullName,
          filePath: input.filePath,
          findingTitle: input.findingTitle || `Update ${input.filePath}`,
          findingDescription:
            input.findingDescription || 'Verify the proposed patch is complete and safe to merge.',
          moduleFormat: repoCtx.moduleFormat,
          scriptsSummary,
          callersList,
          testsList,
          unifiedDiff: diff.unifiedDiff,
          proposedContent: input.proposedContent,
          validation,
        })
      : null;

    const confidence = computeRepairConfidence({
      validation,
      reviewData,
      reviewRan: validation.valid,
    });

    const testChecklist =
      reviewData?.testChecklist && reviewData.testChecklist.length > 0
        ? reviewData.testChecklist.slice(0, 3)
        : Object.keys(repoCtx.buildScripts)
            .slice(0, 3)
            .map((k) => (k === 'test' ? 'npm test' : `npm run ${k}`));

    const reviewSummary = !validation.valid
      ? `${validation.errors.length} verification/build error(s) remain — resolve them before pushing.`
      : reviewData?.reviewSummary?.trim()
      ? reviewData.reviewSummary.trim()
      : 'Automated checks passed, but independent maintainer review did not complete — retry or inspect the diff before merging.';

    const detailedInstructions = buildDetailedInstructions({
      filePath: input.filePath,
      targetBranch: input.targetBranch,
      isNewFile: input.originalContent.length === 0 && input.proposedContent.length > 0,
      buildScripts: repoCtx.buildScripts,
      ciWorkflowsDetected: repoCtx.ciWorkflowsDetected,
      validation,
      confidenceScore: confidence.score,
      testChecklist,
    });

    const reviewerVerdict =
      !validation.valid ||
      !confidence.reviewApproved ||
      confidence.score < 100 ||
      validation.deploymentReady === false
        ? 'caution'
        : 'approved';

    const reviewerNotes =
      reviewerVerdict === 'approved'
        ? reviewSummary
        : confidence.blockingReasons[0] && !reviewSummary.includes(confidence.blockingReasons[0])
        ? `${reviewSummary} (${confidence.blockingReasons[0]})`
        : reviewSummary;

    return NextResponse.json({
      validation,
      reviewerVerdict,
      reviewerNotes,
      buildReadiness: {
        status: confidence.status,
        score: confidence.score,
        checksPassed: confidence.checksPassed,
        totalChecks: confidence.totalChecks,
        productionNotes: !validation.valid
          ? 'Blocked until all syntax, contract, security, or build errors are fixed.'
          : confidence.score === 100
          ? reviewData?.productionNotes?.trim() ||
            `Verified 100/100 confidence across all ${confidence.totalChecks} build, contract, and maintainer safety gates.`
          : confidence.blockingReasons[0] ||
            reviewData?.productionNotes?.trim() ||
            `Confidence ${confidence.score}/100 (${confidence.checksPassed}/${confidence.totalChecks} gates passed).`,
        testChecklist,
        reviewSummary,
        confidenceBreakdown: confidence.breakdown,
        detailedInstructions,
        blockingReasons: confidence.blockingReasons,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Repository validation failed.' },
      { status: 500 }
    );
  }
}
