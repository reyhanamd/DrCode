import type { RepoValidationReport } from './code-validator';

export interface ConfidenceReviewInput {
  verdict?: string;
  reviewSummary?: string;
  criticalIssues?: string[];
  buildReadiness?: string;
  productionNotes?: string;
  testChecklist?: string[];
}

export interface RepairConfidenceResult {
  score: number;
  status: 'ready' | 'caution' | 'blocked';
  checksPassed: number;
  totalChecks: number;
  reviewApproved: boolean;
  blockingReasons: string[];
  breakdown: Array<{ label: string; passed: boolean; points: number; maxPoints: number }>;
}

/**
 * Computes an honest 0-100 confidence score across deterministic build/repo gates
 * plus independent maintainer code review. Only reaches 100 when every single gate
 * passes with zero new warnings, zero review blockers, and full deployment readiness.
 */
const NON_ISSUE_SENTINEL_RE =
  /^(?:none|n\/?a|nil|null|nothing|pass(?:ed)?|ok|approved|lgtm|no\s+(?:critical\s+|blocking\s+|major\s+|new\s+)?(?:issues?|bugs?|defects?|problems?|concerns?|regressions?|errors?)(?:\s+(?:found|detected|identified|present|remain(?:ing)?))?)[.!]*$/i;

export function computeRepairConfidence(params: {
  validation: RepoValidationReport;
  reviewData: ConfidenceReviewInput | null;
  reviewRan?: boolean;
}): RepairConfidenceResult {
  const { validation, reviewData, reviewRan = true } = params;
  const criticalIssues = (reviewData?.criticalIssues || [])
    .map((s) => s.trim())
    .filter((s) => Boolean(s) && !NON_ISSUE_SENTINEL_RE.test(s));
  const normalizedVerdict = (reviewData?.verdict || '').trim().toLowerCase();
  const normalizedReadiness = (reviewData?.buildReadiness || '').trim().toLowerCase();
  const hasStructuredReview = Boolean(
    reviewData &&
      (normalizedVerdict === 'approved' || normalizedVerdict === 'needs_fix') &&
      (normalizedReadiness === 'ready' || normalizedReadiness === 'risk')
  );

  // Fail closed: maintainer review only passes when a valid structured review ran and
  // explicitly returned approved + ready with zero critical issues.
  const reviewCompleted = reviewRan ? hasStructuredReview : false;
  const reviewApproved =
    reviewCompleted && normalizedVerdict === 'approved' && criticalIssues.length === 0;
  const reviewSafe = reviewCompleted && normalizedReadiness === 'ready';
  const blockingReasons: string[] = [];
  const seenReasons = new Set<string>();
  const pushReason = (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seenReasons.has(key)) return;
    seenReasons.add(key);
    blockingReasons.push(clean);
  };

  if (!validation.syntaxPassed) {
    pushReason('Syntax or AST compilation errors remain.');
  }
  if (!validation.variablesVerified) {
    pushReason('Undeclared variable or scope errors remain.');
  }
  if (!validation.importsVerified) {
    pushReason('Unresolved import paths, missing named exports, or missing dependencies remain.');
  }
  if (!validation.exportsPreserved) {
    pushReason('Breaking export changes affect other repository files.');
  }
  if (!validation.originalIssueResolved) {
    pushReason('The original finding rule is still triggered.');
  }
  if (validation.typeCheckRan && validation.typeCheckPassed === false) {
    pushReason('Cross-file TypeScript build errors detected.');
  }
  if (validation.deploymentReady === false) {
    pushReason('Deployment or framework runtime checks failed.');
  }

  const securityRegressionErrors = validation.errors.filter(
    (e) => e.code === 'new_security_regression'
  );
  if (securityRegressionErrors.length > 0) {
    pushReason(
      `New production-safety defect introduced: ${securityRegressionErrors
        .slice(0, 2)
        .map((e) => e.message)
        .join('; ')}`
    );
  }

  if (reviewRan && !hasStructuredReview) {
    pushReason(
      'Independent maintainer review did not complete with a structured verdict — re-run verification or inspect the diff before merging.'
    );
  } else if (!reviewRan) {
    pushReason('Independent maintainer review has not run for this patch yet.');
  } else {
    if (!reviewApproved) {
      pushReason(
        criticalIssues.length > 0
          ? `Maintainer review flagged: ${criticalIssues.slice(0, 2).join('; ')}`
          : 'Maintainer review requested further improvements.'
      );
    }
    if (!reviewSafe) {
      pushReason(
        reviewData?.productionNotes?.trim() || 'Maintainer review flagged production risk.'
      );
    }
  }

  // Warnings about new code quality, type, placeholder, or production-safety issues prevent 100/100
  const significantWarnings = validation.warnings.filter(
    (w) =>
      w.code === 'placeholder_code' ||
      w.code === 'type_error' ||
      w.code === 'style_mismatch' ||
      w.code === 'new_security_regression' ||
      w.code === 'ssr_browser_global' ||
      w.code === 'directive_misplaced' ||
      w.code === 'module_mismatch'
  );
  if (significantWarnings.length > 0) {
    pushReason(
      significantWarnings
        .slice(0, 2)
        .map((w) => w.message)
        .join('; ')
    );
  }

  const productionSafetyClean =
    securityRegressionErrors.length === 0 &&
    validation.deploymentReady !== false &&
    significantWarnings.length === 0;

  const gates: Array<{ label: string; passed: boolean; maxPoints: number }> = [
    { label: 'Syntax & AST compilation', passed: validation.syntaxPassed, maxPoints: 20 },
    { label: 'Variable scope & references', passed: validation.variablesVerified, maxPoints: 20 },
    { label: 'Repo imports & packages', passed: validation.importsVerified, maxPoints: 15 },
    { label: 'Caller & export contracts', passed: validation.exportsPreserved, maxPoints: 15 },
    {
      label: 'Root issue, build & deployment',
      passed:
        validation.originalIssueResolved &&
        validation.deploymentReady !== false &&
        (!validation.typeCheckRan || validation.typeCheckPassed !== false),
      maxPoints: 15,
    },
    {
      label: 'Maintainer review & production safety',
      passed:
        validation.valid &&
        reviewCompleted &&
        reviewApproved &&
        reviewSafe &&
        productionSafetyClean,
      maxPoints: 15,
    },
  ];

  const breakdown = gates.map((g) => ({
    label: g.label,
    passed: g.passed,
    points: g.passed ? g.maxPoints : 0,
    maxPoints: g.maxPoints,
  }));

  const rawScore = validation.valid
    ? breakdown.reduce((sum, item) => sum + item.points, 0)
    : Math.min(55, breakdown.slice(0, 5).reduce((sum, item) => sum + item.points, 0));

  const checksPassed = breakdown.filter((b) => b.passed).length;
  const totalChecks = breakdown.length;

  let status: RepairConfidenceResult['status'] = 'ready';
  if (!validation.valid) {
    status = 'blocked';
  } else if (rawScore < 100 || !reviewApproved || !reviewSafe || !productionSafetyClean) {
    status = 'caution';
  }

  return {
    score: rawScore,
    status,
    checksPassed,
    totalChecks,
    reviewApproved: reviewCompleted && reviewApproved && reviewSafe && productionSafetyClean,
    blockingReasons,
    breakdown,
  };
}

/**
 * Produces crystal-clear, repo-grounded operational instructions tailored to the
 * patched file, discovered scripts, CI workflows, and pre-PR deployment checks.
 */
export function buildDetailedInstructions(params: {
  filePath: string;
  targetBranch: string;
  isNewFile: boolean;
  buildScripts: Record<string, string>;
  ciWorkflowsDetected: string[];
  validation: RepoValidationReport;
  confidenceScore: number;
  testChecklist: string[];
}): string[] {
  const {
    filePath,
    targetBranch,
    isNewFile,
    buildScripts,
    ciWorkflowsDetected,
    validation,
    confidenceScore,
    testChecklist,
  } = params;

  const scriptCommands = Object.keys(buildScripts)
    .slice(0, 3)
    .map((name) => (name === 'test' ? 'npm test' : `npm run ${name}`));
  const cmdList =
    scriptCommands.length > 0 ? scriptCommands : testChecklist.slice(0, 3);

  const steps: string[] = [
    isNewFile
      ? `Review the generated ${filePath} diff to verify owner details, scripts, and links match your repository.`
      : `Inspect the live unified diff on ${filePath} (${validation.importedFilesChecked} imported module(s) and ${validation.dependentFilesChecked} caller(s) verified).`,
    `Confirm all repository gates passed (${validation.checksRun.length} automated checks run; confidence ${confidenceScore}/100).`,
    cmdList.length > 0
      ? `Run repo verification locally or via CI before merging into ${targetBranch}: ${cmdList.join(' && ')}.`
      : `Smoke-test the updated ${filePath} path against ${targetBranch} before merging.`,
    ciWorkflowsDetected.length > 0
      ? `After pushing PR, confirm GitHub Actions checks (${ciWorkflowsDetected.slice(0, 3).join(', ')}) complete green before clicking Merge.`
      : `Push & open the Pull Request to ${targetBranch}, verify deployment preview succeeds, then merge cleanly.`,
  ];

  return steps;
}
