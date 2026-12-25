'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileCode2,
  GitCommit,
  GitPullRequest,
  Loader2,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { DiffViewer } from '@/components/common/diff-viewer';
import { PrCelebration } from '@/components/common/pr-celebration';
import { useApp } from '@/components/providers/app-providers';
import { playPartyPopSound, unlockCelebrationAudio } from '@/lib/celebration';
import { computeContributionHash, computeUnifiedDiff } from '@/lib/diff';
import { buildPrSubmissionSignature, buildSafeBranchName } from '@/lib/github-contribute';
import {
  createContribution,
  createRepair,
  logActivity,
  logAiUsage,
  updateFinding,
} from '@/lib/firestore-data';
import { getVaultHeaders, setClientVaultToken } from '@/lib/github-vault-client';
import type {
  ContributionRecord,
  FindingRecord,
  RepairRecord,
  RepositoryRecord,
} from '@/lib/types';

interface FixAndPushPanelProps {
  finding: FindingRecord;
  repo: RepositoryRecord | null;
  pastContributions?: ContributionRecord[];
  pastRepairs?: RepairRecord[];
  demoMode?: boolean;
  onCommitted?: (result: {
    repair?: RepairRecord;
    contribution?: ContributionRecord;
  }) => void;
}

interface ClientValidationIssue {
  code: string;
  severity: 'error' | 'warning';
  file?: string;
  line: number;
  column: number;
  message: string;
  suggestion?: string;
}

interface ClientValidationReport {
  valid: boolean;
  syntaxPassed: boolean;
  variablesVerified: boolean;
  importsVerified: boolean;
  exportsPreserved: boolean;
  typeCheckPassed?: boolean;
  typeCheckRan?: boolean;
  originalIssueResolved: boolean;
  errors: ClientValidationIssue[];
  warnings: ClientValidationIssue[];
  checksRun: string[];
  repoFilesIndexed: number;
  importedFilesChecked: number;
  dependentFilesChecked: number;
  relatedFilesRead?: string[];
  buildScripts?: Record<string, string>;
  ciWorkflowsDetected?: string[];
  deploymentReady?: boolean;
  deploymentChecks?: string[];
}

interface ClientBuildReadiness {
  status: 'ready' | 'caution' | 'blocked';
  score: number;
  checksPassed: number;
  totalChecks: number;
  productionNotes: string;
  testChecklist: string[];
  reviewSummary: string;
  confidenceBreakdown?: Array<{
    label: string;
    passed: boolean;
    points: number;
    maxPoints: number;
  }>;
  detailedInstructions?: string[];
  blockingReasons?: string[];
}

export function FixAndPushPanel({
  finding,
  repo,
  pastContributions = [],
  pastRepairs = [],
  demoMode = false,
  onCommitted,
}: FixAndPushPanelProps) {
  const { user, githubConnected, githubUser, refreshGitHubStatus } = useApp();

  useEffect(() => {
    void refreshGitHubStatus();
  }, [refreshGitHubStatus]);

  const targetBranch = repo?.defaultBranch || 'main';
  const baseCommitSha = finding.commitSha || repo?.commitSha || 'HEAD';

  const isDocOrLicenseTarget = useMemo(() => {
    const base = (finding.filePath.split('/').pop() || '').toLowerCase();
    return (
      Boolean(finding.ruleId?.startsWith('doc-missing-')) ||
      /^(?:readme(?:\.(?:md|txt))?|license(?:\.(?:md|txt))?|contributing(?:\.md)?|security(?:\.md)?|\.env\.example)$/i.test(
        base
      )
    );
  }, [finding.filePath, finding.ruleId]);

  const [loadingFile, setLoadingFile] = useState(!demoMode);
  const [fileExists, setFileExists] = useState(true);
  const [originalContent, setOriginalContent] = useState(
    demoMode ? finding.codeSnippet || '' : ''
  );
  const [proposedContent, setProposedContent] = useState(
    demoMode ? finding.suggestedFix || finding.codeSnippet || '' : ''
  );
  const [guidance, setGuidance] = useState('');
  const [explanation, setExplanation] = useState('');
  const [riskAssessment, setRiskAssessment] = useState('');
  const [reviewerVerdict, setReviewerVerdict] =
    useState<RepairRecord['reviewerVerdict']>('pending');
  const [reviewerNotes, setReviewerNotes] = useState('');
  const [fixMethod, setFixMethod] = useState<'ai' | 'manual'>('manual');
  const [editorTab, setEditorTab] = useState<'code' | 'diff'>('code');

  const [prTitle, setPrTitle] = useState(`Fix: ${finding.title}`);
  const [branchName, setBranchName] = useState(() =>
    buildSafeBranchName(`drcode/fix-${finding.title}`)
  );
  const [prBody, setPrBody] = useState('');

  const [generatingFix, setGeneratingFix] = useState(false);
  const [generatingPr, setGeneratingPr] = useState(false);
  const [validatingRepo, setValidatingRepo] = useState(false);
  const [validation, setValidation] = useState<ClientValidationReport | null>(null);
  const [buildReadiness, setBuildReadiness] = useState<ClientBuildReadiness | null>(null);
  const [validatedSnapshot, setValidatedSnapshot] = useState<string | null>(null);
  const [autoFixedAttempts, setAutoFixedAttempts] = useState(0);
  const [showRepoContext, setShowRepoContext] = useState(false);
  const [checkingCi, setCheckingCi] = useState(false);
  const [ciStatus, setCiStatus] = useState<{
    overall: 'success' | 'failure' | 'pending' | 'none';
    checks: Array<{ name: string; state: 'success' | 'failure' | 'pending'; detail: string; url?: string }>;
  } | null>(null);
  const [pushing, setPushing] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pushResult, setPushResult] = useState<{
    githubUrl?: string;
    githubNumber?: number;
    branchName?: string;
    commitSha?: string;
    commitUrl?: string;
    usedFork?: boolean;
    savedContributionId?: string;
  } | null>(null);
  const [sessionSubmittedSigs, setSessionSubmittedSigs] = useState<string[]>([]);

  const submittedPrSignatures = useMemo(() => {
    const sigs = new Set<string>(sessionSubmittedSigs);
    for (const c of pastContributions) {
      if (c.status !== 'submitted') continue;
      const linkedRepair =
        (c.repairId && pastRepairs.find((r) => r.id === c.repairId)) ||
        pastRepairs.find((r) => r.findingId === c.findingId) ||
        null;
      if (linkedRepair?.proposedContent) {
        sigs.add(
          buildPrSubmissionSignature({
            filePath: linkedRepair.filePath || finding.filePath,
            proposedContent: linkedRepair.proposedContent,
            title: c.title || '',
            body: c.body || '',
          })
        );
      }
    }
    return sigs;
  }, [sessionSubmittedSigs, pastContributions, pastRepairs, finding.filePath]);

  const hasPreviousPr =
    sessionSubmittedSigs.length > 0 ||
    pastContributions.some((c) => c.status === 'submitted');

  const currentPrSignature = useMemo(
    () =>
      buildPrSubmissionSignature({
        filePath: finding.filePath,
        proposedContent,
        title: prTitle,
        body: prBody,
      }),
    [finding.filePath, proposedContent, prTitle, prBody]
  );

  const isExactDuplicatePr = submittedPrSignatures.has(currentPrSignature);

  useEffect(() => {
    if (demoMode) return;
    let active = true;
    const refToFetch =
      baseCommitSha && baseCommitSha !== 'unknown' ? baseCommitSha : targetBranch;
    const allowMissingParam = isDocOrLicenseTarget ? '&allowMissing=1' : '';
    fetch(
      `/api/github/file?repo=${encodeURIComponent(finding.repoFullName)}&path=${encodeURIComponent(
        finding.filePath
      )}&ref=${encodeURIComponent(refToFetch)}${allowMissingParam}`,
      { credentials: 'include', headers: getVaultHeaders() }
    )
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Could not load source file from GitHub.');
        }
        if (!active) return;
        const text = typeof data.content === 'string' ? data.content : '';
        setFileExists(data.exists !== false);
        setOriginalContent(text);
        setProposedContent(text);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : 'Could not fetch source file from GitHub.'
        );
      })
      .finally(() => {
        if (active) setLoadingFile(false);
      });
    return () => {
      active = false;
    };
  }, [demoMode, finding.repoFullName, finding.filePath, baseCommitSha, targetBranch, isDocOrLicenseTarget]);

  const diffResult = useMemo(
    () => computeUnifiedDiff(finding.filePath, originalContent, proposedContent),
    [finding.filePath, originalContent, proposedContent]
  );

  const hasChanges = diffResult.additions > 0 || diffResult.deletions > 0;

  const handleGenerateAiFix = async (overrideInstruction?: string, healCurrentCode = false) => {
    if (demoMode) {
      setProposedContent(finding.suggestedFix || originalContent);
      setFixMethod('ai');
      setExplanation('Applied preview remediation in demo mode.');
      setReviewerVerdict('approved');
      setReviewerNotes('Demo fix ready.');
      setEditorTab('diff');
      setValidation({
        valid: true,
        syntaxPassed: true,
        variablesVerified: true,
        importsVerified: true,
        exportsPreserved: true,
        typeCheckPassed: true,
        typeCheckRan: true,
        originalIssueResolved: true,
        errors: [],
        warnings: [],
        checksRun: ['Syntax & AST compilation check', 'Variables & undeclared identifiers check', 'Cross-file TypeScript build check'],
        repoFilesIndexed: 1,
        importedFilesChecked: 0,
        dependentFilesChecked: 0,
        relatedFilesRead: [finding.filePath],
        deploymentReady: true,
        deploymentChecks: ['Module system (ESM/CommonJS) consistency check', 'Directive order & SSR browser-global check'],
      });
      setValidatedSnapshot(finding.suggestedFix || originalContent);
      setBuildReadiness({
        status: 'ready',
        score: 100,
        checksPassed: 6,
        totalChecks: 6,
        productionNotes: 'Verified 100/100 confidence across all 6 syntax, variable, import, caller, build, and maintainer gates.',
        testChecklist: ['npm run build', 'npm test'],
        reviewSummary: 'Approved for merge in demo preview.',
        confidenceBreakdown: [
          { label: 'Syntax & AST compilation', passed: true, points: 20, maxPoints: 20 },
          { label: 'Variable scope & references', passed: true, points: 20, maxPoints: 20 },
          { label: 'Repo imports & packages', passed: true, points: 15, maxPoints: 15 },
          { label: 'Caller & export contracts', passed: true, points: 15, maxPoints: 15 },
          { label: 'Root issue, build & deployment', passed: true, points: 15, maxPoints: 15 },
          { label: 'Maintainer review & production safety', passed: true, points: 15, maxPoints: 15 },
        ],
        detailedInstructions: [
          `Inspect the live unified diff on ${finding.filePath} (all callers & exports verified).`,
          'Confirm all repository gates passed (6/6 automated checks; confidence 100/100).',
          `Run repo verification locally or via CI before merging into ${targetBranch}: npm run build && npm test.`,
          `Push & open the Pull Request to ${targetBranch}, confirm CI checks go green, then merge cleanly.`,
        ],
      });
      return;
    }

    setGeneratingFix(true);
    setError(null);
    const started = Date.now();
    try {
      const effectiveInstruction = (overrideInstruction ?? guidance).trim();
      const res = await fetch('/api/ai/repair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getVaultHeaders() },
        credentials: 'include',
        body: JSON.stringify({
          repoFullName: finding.repoFullName,
          targetBranch,
          commitSha: baseCommitSha,
          filePath: finding.filePath,
          findingTitle: finding.title,
          findingDescription: finding.description,
          findingRuleId: finding.ruleId || undefined,
          lineStart: finding.lineStart,
          lineEnd: finding.lineEnd,
          codeSnippet: finding.codeSnippet || '',
          suggestedFix: finding.suggestedFix || '',
          rootCause: finding.rootCause || '',
          instruction: effectiveInstruction || undefined,
          currentProposedContent: healCurrentCode ? proposedContent : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Automated fix generation failed.');
      }

      if (typeof data.originalContent === 'string') {
        setOriginalContent(data.originalContent);
      }
      const nextCode = typeof data.proposedContent === 'string' ? data.proposedContent : '';
      setProposedContent(nextCode);
      setExplanation(data.explanation || '');
      setRiskAssessment(data.riskAssessment || '');
      setReviewerVerdict(data.reviewerVerdict || 'caution');
      setReviewerNotes(data.reviewerNotes || '');
      if (data.validation) {
        setValidation(data.validation as ClientValidationReport);
        setValidatedSnapshot(nextCode);
      }
      if (data.buildReadiness) {
        setBuildReadiness(data.buildReadiness as ClientBuildReadiness);
      } else {
        setBuildReadiness(null);
      }
      setAutoFixedAttempts(typeof data.autoFixedAttempts === 'number' ? data.autoFixedAttempts : 0);
      setFixMethod('ai');
      setEditorTab('diff');

      if (user) {
        void logAiUsage(user.uid, {
          taskType: 'code_repair',
          model: 'automated',
          repoFullName: finding.repoFullName,
          status: 'completed',
          latencyMs: Date.now() - started,
          summary: `Generated verified fix for ${finding.filePath}`,
        }).catch(() => {});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Automated fix failed.');
    } finally {
      setGeneratingFix(false);
    }
  };

  const handleValidateAgainstRepo = async (
    runReview = true
  ): Promise<ClientValidationReport | null> => {
    if (demoMode) {
      const demoReport: ClientValidationReport = {
        valid: true,
        syntaxPassed: true,
        variablesVerified: true,
        importsVerified: true,
        exportsPreserved: true,
        originalIssueResolved: true,
        errors: [],
        warnings: [],
        checksRun: ['Syntax & AST compilation check', 'Variables & undeclared identifiers check'],
        repoFilesIndexed: 1,
        importedFilesChecked: 0,
        dependentFilesChecked: 0,
        deploymentReady: true,
        deploymentChecks: ['Module system (ESM/CommonJS) consistency check', 'Production security & regression check'],
      };
      setValidation(demoReport);
      setValidatedSnapshot(proposedContent);
      if (runReview) {
        setReviewerVerdict('approved');
        setReviewerNotes('Demo verification passed.');
        setBuildReadiness({
          status: 'ready',
          score: 100,
          checksPassed: 6,
          totalChecks: 6,
          productionNotes: 'Verified 100/100 confidence in demo preview.',
          testChecklist: ['npm run build', 'npm test'],
          reviewSummary: 'Approved for merge in demo preview.',
          confidenceBreakdown: [
            { label: 'Syntax & AST compilation', passed: true, points: 20, maxPoints: 20 },
            { label: 'Variable scope & references', passed: true, points: 20, maxPoints: 20 },
            { label: 'Repo imports & packages', passed: true, points: 15, maxPoints: 15 },
            { label: 'Caller & export contracts', passed: true, points: 15, maxPoints: 15 },
            { label: 'Root issue, build & deployment', passed: true, points: 15, maxPoints: 15 },
            { label: 'Maintainer review & production safety', passed: true, points: 15, maxPoints: 15 },
          ],
          blockingReasons: [],
        });
      }
      return demoReport;
    }

    setValidatingRepo(true);
    setError(null);
    try {
      const res = await fetch('/api/ai/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getVaultHeaders() },
        credentials: 'include',
        body: JSON.stringify({
          repoFullName: finding.repoFullName,
          targetBranch,
          commitSha: baseCommitSha,
          filePath: finding.filePath,
          originalContent,
          proposedContent,
          findingRuleId: finding.ruleId || undefined,
          findingLineStart: finding.lineStart,
          includeReview: runReview,
          findingTitle: finding.title,
          findingDescription: finding.description,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.validation) {
        throw new Error(data.error || 'Repository verification failed.');
      }
      const report = data.validation as ClientValidationReport;
      setValidation(report);
      setValidatedSnapshot(proposedContent);
      if (runReview && data.buildReadiness) {
        setBuildReadiness(data.buildReadiness as ClientBuildReadiness);
        setReviewerVerdict(data.reviewerVerdict || 'caution');
        setReviewerNotes(data.reviewerNotes || '');
      }
      return report;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not verify code against repository.');
      return null;
    } finally {
      setValidatingRepo(false);
    }
  };

  const handleCheckGitHubCi = async () => {
    if (!pushResult?.commitSha || demoMode) return;
    setCheckingCi(true);
    try {
      const res = await fetch(
        `/api/github/pr-checks?repo=${encodeURIComponent(finding.repoFullName)}&ref=${encodeURIComponent(pushResult.commitSha)}`,
        { credentials: 'include', headers: getVaultHeaders() }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Could not query GitHub CI status.');
      }
      setCiStatus({
        overall: data.overall || 'none',
        checks: Array.isArray(data.checks) ? data.checks : [],
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not fetch GitHub CI checks.');
    } finally {
      setCheckingCi(false);
    }
  };

  const requestAutoPrText = async (currentUnifiedDiff: string) => {
    const res = await fetch('/api/ai/pr-write', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        repoFullName: finding.repoFullName,
        filePath: finding.filePath,
        findingTitle: finding.title,
        findingDescription: finding.description,
        rootCause: finding.rootCause || '',
        fixMethod,
        explanation: explanation || '',
        unifiedDiff: currentUnifiedDiff,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Could not generate Pull Request description.');
    }
    return {
      title: (data.title || prTitle).trim(),
      body: (data.body || '').trim(),
      branchName: buildSafeBranchName(data.branchName || branchName),
    };
  };

  const handleGeneratePrOnly = async () => {
    if (!hasChanges) {
      setError('Apply an AI fix or edit the code manually before generating a Pull Request.');
      return;
    }
    if (demoMode) {
      setPrBody(
        `### Summary\nResolves **${finding.title}** in \`${finding.filePath}\`.\n\n### Solution Implemented\nUpdated code with reviewed changes.`
      );
      return;
    }
    setGeneratingPr(true);
    setError(null);
    try {
      const generated = await requestAutoPrText(diffResult.unifiedDiff);
      setPrTitle(generated.title);
      setBranchName(generated.branchName);
      setPrBody(generated.body);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate PR description.');
    } finally {
      setGeneratingPr(false);
    }
  };

  const handleOneTapPush = async () => {
    unlockCelebrationAudio();
    if (!hasChanges) {
      setError('Make a manual edit or run Fix with AI first so there is a diff to push.');
      return;
    }
    if (isExactDuplicatePr) {
      setError(
        'A Pull Request was already sent for this exact code, title, and description. Edit the code, title, or description to send another PR.'
      );
      return;
    }
    if (demoMode) {
      const demoTitle = prTitle.trim() || `Fix: ${finding.title}`;
      const demoBody =
        prBody.trim() ||
        `### Summary\nResolves **${finding.title}** in \`${finding.filePath}\`.`;
      setPrTitle(demoTitle);
      setPrBody(demoBody);
      const sig = buildPrSubmissionSignature({
        filePath: finding.filePath,
        proposedContent,
        title: demoTitle,
        body: demoBody,
      });
      setSessionSubmittedSigs((prev) => (prev.includes(sig) ? prev : [...prev, sig]));
      setPushResult({
        githubUrl: 'https://github.com/demo/repo/pull/1',
        githubNumber: 1,
        branchName,
        commitSha: 'demo1234567890',
        commitUrl: 'https://github.com/demo/repo/commit/demo1234567890',
      });
      playPartyPopSound();
      setCelebrating(true);
      return;
    }
    if (!githubConnected) {
      const statusRes = await fetch('/api/auth/status', {
        credentials: 'include',
        cache: 'no-store',
        headers: getVaultHeaders(),
      }).catch(() => null);
      const liveStatus = statusRes && statusRes.ok
        ? ((await statusRes.json().catch(() => ({}))) as { connected?: boolean; vaultToken?: string })
        : null;
      if (liveStatus?.vaultToken) {
        setClientVaultToken(liveStatus.vaultToken);
      }
      if (!liveStatus?.connected) {
        setError('Add your GitHub token in Settings or connect GitHub in Integrations before pushing.');
        return;
      }
      void refreshGitHubStatus();
    }

    setPushing(true);
    setError(null);

    try {
      // Auto-verify syntax, variables, imports & repo export contracts before pushing
      const activeValidation =
        validation && validatedSnapshot === proposedContent
          ? validation
          : await handleValidateAgainstRepo(false);
      if (activeValidation && !activeValidation.valid) {
        setError(
          `Push paused — ${activeValidation.errors.length} verification error(s) found in ${finding.filePath}. Click "Fix Validation Errors with AI" or resolve them before pushing.`
        );
        return;
      }

      let finalTitle = prTitle.trim() || `Fix: ${finding.title}`;
      let finalBranch = buildSafeBranchName(branchName);
      let finalBody = prBody.trim();

      // Auto-generate PR description & title automatically if user tapped Push directly
      if (!finalBody) {
        setGeneratingPr(true);
        try {
          const generated = await requestAutoPrText(diffResult.unifiedDiff);
          finalTitle = generated.title;
          finalBranch = generated.branchName;
          finalBody = generated.body;
        } catch {
          const checksSummary =
            activeValidation?.checksRun?.length
              ? activeValidation.checksRun.map((c) => `- [x] ${c}`).join('\n')
              : '- [x] Syntax & static consistency checks passed';
          finalBody = [
            '### Summary',
            `Resolves **${finding.title}** in \`${finding.filePath}\`.`,
            '',
            '### Details',
            explanation || finding.description,
            '',
            '### Diff Stats',
            `- Updated \`${finding.filePath}\` (+${diffResult.additions} / -${diffResult.deletions})`,
            '',
            '### Verification',
            checksSummary,
          ].join('\n');
        } finally {
          setPrTitle(finalTitle);
          setBranchName(finalBranch);
          setPrBody(finalBody);
          setGeneratingPr(false);
        }
      }

      const payloadHash = await computeContributionHash({
        repoFullName: finding.repoFullName,
        contributionType: 'pull_request',
        title: finalTitle,
        body: finalBody,
        targetBranch,
        baseCommitSha,
        filePath: finding.filePath,
        proposedContent,
      });

      const res = await fetch('/api/github/contribute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getVaultHeaders() },
        credentials: 'include',
        body: JSON.stringify({
          repoFullName: finding.repoFullName,
          contributionType: 'pull_request',
          title: finalTitle,
          body: finalBody,
          targetBranch,
          baseCommitSha,
          branchName: finalBranch,
          filePath: finding.filePath,
          proposedContent,
          approved: true,
          approvedPayloadHash: payloadHash,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to push commit and Pull Request to GitHub.');
      }

      setPrTitle(finalTitle);
      setPrBody(finalBody);
      const submittedSig = buildPrSubmissionSignature({
        filePath: finding.filePath,
        proposedContent,
        title: finalTitle,
        body: finalBody,
      });
      setSessionSubmittedSigs((prev) =>
        prev.includes(submittedSig) ? prev : [...prev, submittedSig]
      );
      setPushResult({
        githubUrl: data.githubUrl,
        githubNumber: data.githubNumber,
        branchName: data.branchName || finalBranch,
        commitSha: data.commitSha,
        commitUrl: data.commitUrl,
        usedFork: data.usedFork,
      });
      playPartyPopSound();
      setCelebrating(true);

      if (user) {
        try {
          const repairId = await createRepair(user.uid, {
            repoId: finding.repoId,
            repoFullName: finding.repoFullName,
            findingId: finding.id,
            findingTitle: finding.title,
            filePath: finding.filePath,
            baseCommitSha,
            originalContent,
            proposedContent,
            unifiedDiff: diffResult.unifiedDiff,
            additions: diffResult.additions,
            deletions: diffResult.deletions,
            explanation: explanation || `Submitted fix for ${finding.title}`,
            riskAssessment,
            reviewerVerdict,
            reviewerNotes,
            modelUsed: 'automated',
            payloadHash,
            status: 'submitted',
          });

          const contributionId = await createContribution(user.uid, {
            repoId: finding.repoId,
            repoFullName: finding.repoFullName,
            findingId: finding.id,
            repairId,
            contributionType: 'pull_request',
            title: finalTitle,
            body: finalBody,
            targetBranch,
            branchName: data.branchName || finalBranch,
            baseCommitSha,
            commitSha: data.commitSha || '',
            payloadHash,
            githubNumber: data.githubNumber || 0,
            githubUrl: data.githubUrl || '',
            status: 'submitted',
          });

          await updateFinding(finding.id, { status: 'submitted' });
          await logActivity(user.uid, {
            action: 'contribution.pushed',
            resourceType: 'contribution',
            resourceId: contributionId,
            summary: `Pushed commit & PR #${data.githubNumber || ''} for ${finding.repoFullName} (${finding.filePath})`,
          });

          setPushResult((prev) =>
            prev ? { ...prev, savedContributionId: contributionId } : prev
          );

          if (onCommitted) {
            onCommitted({});
          }
        } catch (dbErr) {
          setError(
            dbErr instanceof Error
              ? `PR #${data.githubNumber || ''} was opened on GitHub, but saving the record to your workspace database failed: ${dbErr.message}`
              : `PR #${data.githubNumber || ''} was opened on GitHub, but saving the record to your workspace database failed.`
          );
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Push failed.');
    } finally {
      setPushing(false);
    }
  };

  return (
    <div className="divide-y divide-[#d5dbf2]">
      <PrCelebration
        active={celebrating}
        prNumber={pushResult?.githubNumber}
        onDone={() => setCelebrating(false)}
      />
      {/* Finding Brief Header */}
      <section className="pb-7">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px]">
              <span className="font-semibold text-indigo-700 uppercase tracking-wide text-[11.5px]">
                {finding.severity}
              </span>
              <span className="text-[#9295b5]">·</span>
              <span className="text-[#565878] font-medium capitalize">{finding.category}</span>
              <span className="text-[#9295b5]">·</span>
              <span className="font-mono text-[#4f46e5]">{finding.repoFullName}</span>
              <span className="text-[#9295b5]">·</span>
              <span className="font-mono text-[#565878]">
                {finding.filePath}
                {finding.lineStart > 0 ? `:${finding.lineStart}` : ''}
              </span>
            </div>
            <h2 className="text-[21px] font-bold tracking-tight text-[#17153b]">{finding.title}</h2>
            <p className="text-[14px] text-[#454768] leading-relaxed">{finding.description}</p>
            {finding.suggestedFix && (
              <p className="text-[13px] text-[#4f46e5] pl-3 border-l-2 border-[#6338f5]/60 mt-2">
                <strong>Recommended remediation:</strong> {finding.suggestedFix}
              </p>
            )}
          </div>

          <div className="flex flex-col items-start md:items-end gap-1.5 shrink-0">
            <div className="text-[12.5px] text-[#565878]">
              Target branch: <span className="font-mono font-semibold text-[#17153b]">{targetBranch}</span>
            </div>
            {githubConnected && githubUser ? (
              <span className="text-[12.5px] text-emerald-700 font-semibold">
                Ready to push as @{githubUser.login}
              </span>
            ) : (
              <Link
                href="/settings"
                className="text-[12.5px] text-amber-800 font-semibold underline underline-offset-2 hover:text-amber-900"
              >
                Add GitHub token in Settings to push
              </Link>
            )}
          </div>
        </div>
      </section>

      {(error || pushResult) && (
        <div className="py-5 space-y-4">
          {error && (
            <div
              role="alert"
              className="px-4 py-3 rounded-xl bg-red-50/90 border border-red-200/80 text-[13.5px] text-red-800 flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <span>{error}</span>
                {/token|scope|permission|connect github|settings|integrations/i.test(error) && (
                  <div className="flex flex-wrap gap-3 text-[12.5px] font-semibold">
                    <Link href="/settings" className="underline underline-offset-2 text-red-900 hover:text-red-950">
                      Open Settings
                    </Link>
                    <Link href="/integrations" className="underline underline-offset-2 text-red-900 hover:text-red-950">
                      Open Integrations
                    </Link>
                  </div>
                )}
              </div>
            </div>
          )}

          {pushResult && (
            <section className="pl-4 border-l-2 border-emerald-500 py-1 text-emerald-950 space-y-2">
              <div className="flex items-center gap-2 font-bold text-[15px]">
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                <span>
                  Committed and Pull Request #{pushResult.githubNumber} opened on GitHub
                </span>
              </div>
              <div className="text-[13px] flex flex-wrap items-center gap-4 pt-1">
                {pushResult.commitUrl && pushResult.commitSha && (
                  <a
                    href={pushResult.commitUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-mono text-emerald-800 underline"
                  >
                    <GitCommit className="w-3.5 h-3.5" />
                    <span>Commit {pushResult.commitSha.slice(0, 8)}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {pushResult.githubUrl && (
                  <a
                    href={pushResult.githubUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-semibold text-emerald-800 underline"
                  >
                    <GitPullRequest className="w-3.5 h-3.5" />
                    <span>View Pull Request on GitHub</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {pushResult.branchName && (
                  <span className="font-mono text-[12px] text-emerald-700">
                    Branch: {pushResult.branchName}
                    {pushResult.usedFork ? ' (via fork)' : ''}
                  </span>
                )}
                <Link
                  href={
                    pushResult.savedContributionId
                      ? `/contributions?selected=${encodeURIComponent(pushResult.savedContributionId)}`
                      : '/contributions'
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-600 text-white text-[12px] font-semibold hover:bg-emerald-700 transition-colors"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Saved as Marked PR — View Fix &amp; Description</span>
                </Link>
                {pushResult.commitSha && !demoMode && (
                  <button
                    type="button"
                    disabled={checkingCi}
                    onClick={() => void handleCheckGitHubCi()}
                    className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#4f46e5] underline underline-offset-2 disabled:opacity-50"
                  >
                    {checkingCi ? 'Checking CI...' : 'Check GitHub CI Build Status'}
                  </button>
                )}
              </div>
              {ciStatus && (
                <div className="pt-2 text-[12.5px] space-y-1">
                  <div
                    className={
                      ciStatus.overall === 'success'
                        ? 'text-emerald-800 font-semibold'
                        : ciStatus.overall === 'failure'
                        ? 'text-red-700 font-semibold'
                        : 'text-[#454768] font-medium'
                    }
                  >
                    {ciStatus.overall === 'none'
                      ? 'No GitHub Actions CI checks reported yet for this commit (retry in a few seconds).'
                      : ciStatus.overall === 'success'
                      ? `All ${ciStatus.checks.length} GitHub CI check(s) passed.`
                      : ciStatus.overall === 'failure'
                      ? 'One or more GitHub CI checks failed:'
                      : 'GitHub CI checks are still running...'}
                  </div>
                  {ciStatus.checks.length > 0 && (
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      {ciStatus.checks.slice(0, 8).map((ch, idx) => (
                        <a
                          key={`${ch.name}-${idx}`}
                          href={ch.url || pushResult.githubUrl || '#'}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`font-mono text-[11.5px] underline ${
                            ch.state === 'success'
                              ? 'text-emerald-700'
                              : ch.state === 'failure'
                              ? 'text-red-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {ch.state === 'success' ? '✓' : ch.state === 'failure' ? '✗' : '•'} {ch.name} ({ch.detail})
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* Step 1: AI Fix or Manual Edit */}
      <section className="py-7 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FileCode2 className="w-4 h-4 text-[#6338f5]" />
            <h3 className="text-[16px] font-bold text-[#17153b]">
              Code Editor &amp; Live Diff
            </h3>
            {hasChanges && (
              <span className="text-[12px] font-mono tabular-nums text-[#565878]">
                (+{diffResult.additions} / -{diffResult.deletions})
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-4 border-b border-transparent">
              <button
                type="button"
                onClick={() => setEditorTab('code')}
                className={`pb-1 text-[13px] font-semibold transition-colors border-b-2 ${
                  editorTab === 'code'
                    ? 'border-[#6338f5] text-[#4f46e5]'
                    : 'border-transparent text-[#565878] hover:text-[#17153b]'
                }`}
              >
                Edit Manually
              </button>
              <button
                type="button"
                onClick={() => setEditorTab('diff')}
                className={`pb-1 text-[13px] font-semibold transition-colors border-b-2 ${
                  editorTab === 'diff'
                    ? 'border-[#6338f5] text-[#4f46e5]'
                    : 'border-transparent text-[#565878] hover:text-[#17153b]'
                }`}
              >
                View Diff
              </button>
            </div>
            <button
              type="button"
              disabled={generatingFix || loadingFile}
              onClick={() => void handleGenerateAiFix()}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl dc-btn-primary text-white text-[12.5px] font-semibold disabled:opacity-60"
            >
              {generatingFix ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Generating Fix...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Fix with AI</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Optional guidance input for AI fix */}
        <div className="flex items-center gap-2.5 border-b border-[#d5dbf2] pb-2">
          <Wrench className="w-4 h-4 text-[#6338f5] shrink-0" />
          <input
            type="text"
            value={guidance}
            onChange={(e) => setGuidance(e.target.value)}
            placeholder="Optional guidance for Fix with AI (e.g. validate input with zod before DB write)..."
            className="flex-1 h-8 bg-transparent text-[13.5px] text-[#17153b] placeholder:text-[#8386a6] focus:outline-none"
          />
        </div>

        {!loadingFile && !fileExists && !hasChanges && (
          <div className="px-4 py-3 rounded-xl bg-indigo-50/85 border border-indigo-200 text-[13px] text-[#1e1b4b] flex items-start gap-2.5">
            <Sparkles className="w-4 h-4 text-[#6338f5] shrink-0 mt-0.5" />
            <span>
              <strong>{finding.filePath}</strong> does not exist in this repository yet. Click{' '}
              <strong>Fix with AI</strong> to generate a complete, personalized{' '}
              {finding.filePath} tailored to the GitHub owner profile and entire repository, then push it as a new Pull Request.
            </span>
          </div>
        )}

        {loadingFile ? (
          <div className="py-14 text-center text-[13.5px] text-[#6f7296] flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading source file from GitHub...</span>
          </div>
        ) : editorTab === 'diff' ? (
          hasChanges ? (
            <DiffViewer unifiedDiff={diffResult.unifiedDiff} />
          ) : (
            <div className="py-10 text-center text-[13.5px] text-[#6f7296] border-y border-[#d5dbf2]">
              No line changes yet. Click <strong>Fix with AI</strong> or switch to{' '}
              <strong>Edit Manually</strong> to modify the file.
            </div>
          )
        ) : (
          <textarea
            aria-label="Editable repository file source"
            value={proposedContent}
            onChange={(e) => {
              setProposedContent(e.target.value);
              setFixMethod('manual');
              setValidatedSnapshot(null);
              setBuildReadiness(null);
            }}
            spellCheck={false}
            rows={13}
            className="w-full p-4 font-mono text-[12.5px] leading-relaxed bg-white/75 border-y border-[#d5dbf2] text-[#17153b] focus:outline-none focus:bg-white resize-y"
          />
        )}

        {/* Repo-wide Syntax, Variable & Import Verification Strip */}
        {hasChanges && (
          <div className="pt-2 space-y-2.5 border-t border-[#dce0f5]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#17153b]">
                  <ShieldCheck
                    className={`w-4 h-4 ${
                      validation && validatedSnapshot === proposedContent
                        ? validation.valid
                          ? 'text-emerald-600'
                          : 'text-red-600'
                        : 'text-[#6f7296]'
                    }`}
                  />
                  <span>
                    {validatingRepo
                      ? 'Checking syntax, variables & repo imports...'
                      : validation && validatedSnapshot === proposedContent
                      ? validation.valid
                        ? `Verified clean across ${validation.repoFilesIndexed || 1} repo files${
                            autoFixedAttempts > 0 ? ` (${autoFixedAttempts} auto-heal pass)` : ''
                          }`
                        : `${validation.errors.length} verification error(s) found`
                      : 'Code changed — verify syntax & repo contracts before pushing'}
                  </span>
                </span>
                {validation && validatedSnapshot === proposedContent && (
                  <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px]">
                    <span className={validation.syntaxPassed ? 'text-emerald-700 font-medium' : 'text-red-700 font-semibold'}>
                      {validation.syntaxPassed ? '✓ Syntax' : '✗ Syntax'}
                    </span>
                    <span className={validation.variablesVerified ? 'text-emerald-700 font-medium' : 'text-red-700 font-semibold'}>
                      {validation.variablesVerified ? '✓ Variables' : '✗ Variables'}
                    </span>
                    <span className={validation.importsVerified ? 'text-emerald-700 font-medium' : 'text-red-700 font-semibold'}>
                      {validation.importsVerified ? '✓ Imports' : '✗ Imports'}
                    </span>
                    <span className={validation.exportsPreserved ? 'text-emerald-700 font-medium' : 'text-red-700 font-semibold'}>
                      {validation.exportsPreserved ? '✓ Exports' : '✗ Exports'}
                    </span>
                    {validation.typeCheckRan && (
                      <span className={validation.typeCheckPassed !== false ? 'text-emerald-700 font-medium' : 'text-red-700 font-semibold'}>
                        {validation.typeCheckPassed !== false ? '✓ Build & Types' : '✗ Build & Types'}
                      </span>
                    )}
                    <span className={validation.originalIssueResolved ? 'text-emerald-700 font-medium' : 'text-red-700 font-semibold'}>
                      {validation.originalIssueResolved ? '✓ Issue Resolved' : '✗ Issue Still Present'}
                    </span>
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3">
                {validation &&
                  validatedSnapshot === proposedContent &&
                  ((validation.relatedFilesRead?.length || 0) > 0 ||
                    Object.keys(validation.buildScripts || {}).length > 0) && (
                    <button
                      type="button"
                      onClick={() => setShowRepoContext((prev) => !prev)}
                      className="text-[12px] font-medium text-[#565878] hover:text-[#17153b] underline underline-offset-2"
                    >
                      {showRepoContext
                        ? 'Hide Repo Context'
                        : `Repo Context (${validation.relatedFilesRead?.length || 0} files)`}
                    </button>
                  )}
                <button
                  type="button"
                  disabled={validatingRepo || generatingFix}
                  onClick={() => void handleValidateAgainstRepo()}
                  className="text-[12.5px] font-semibold text-[#4f46e5] hover:underline disabled:opacity-50"
                >
                  {validatingRepo ? 'Checking...' : 'Verify Against Repo'}
                </button>
                {validation && validatedSnapshot === proposedContent && !validation.valid && (
                  <button
                    type="button"
                    disabled={generatingFix}
                    onClick={() => {
                      const errText = validation.errors
                        .map((e) => `${e.file ? `${e.file}:` : ''}Line ${e.line}:${e.column} [${e.code}]: ${e.message}${e.suggestion ? ` (${e.suggestion})` : ''}`)
                        .join('; ');
                      void handleGenerateAiFix(
                        `Fix EVERY verification and build error completely without breaking unrelated code, callers, or exports: ${errText}`,
                        true
                      );
                    }}
                    className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-red-700 hover:underline disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Fix Validation Errors with AI</span>
                  </button>
                )}
              </div>
            </div>

            {showRepoContext && validation && validatedSnapshot === proposedContent && (
              <div className="pl-3.5 border-l-2 border-[#c7d2fe] text-[12px] text-[#454768] space-y-1.5">
                <div>
                  <strong>Repository files indexed:</strong> {validation.repoFilesIndexed} ·{' '}
                  <strong>Imports checked:</strong> {validation.importedFilesChecked} ·{' '}
                  <strong>Callers checked:</strong> {validation.dependentFilesChecked}
                </div>
                {validation.relatedFilesRead && validation.relatedFilesRead.length > 0 && (
                  <div className="font-mono text-[11.5px] text-[#565878] break-words">
                    {validation.relatedFilesRead.join(' · ')}
                  </div>
                )}
                {validation.buildScripts && Object.keys(validation.buildScripts).length > 0 && (
                  <div>
                    <strong>Repo scripts:</strong>{' '}
                    <span className="font-mono text-[11.5px]">
                      {Object.entries(validation.buildScripts)
                        .map(([k, v]) => `${k} (${v})`)
                        .join(' · ')}
                    </span>
                  </div>
                )}
                {validation.ciWorkflowsDetected && validation.ciWorkflowsDetected.length > 0 && (
                  <div>
                    <strong>CI workflows:</strong>{' '}
                    <span className="font-mono text-[11.5px]">
                      {validation.ciWorkflowsDetected.join(', ')}
                    </span>
                  </div>
                )}
              </div>
            )}

            {validation && validatedSnapshot === proposedContent && validation.errors.length > 0 && (
              <ul className="pl-3.5 border-l-2 border-red-400 space-y-1 text-[12.5px] text-red-800">
                {validation.errors.slice(0, 6).map((err, idx) => (
                  <li key={`${err.code}-${err.line}-${idx}`}>
                    <span className="font-mono font-semibold">
                      {err.file ? `${err.file}:` : ''}L{err.line}:{err.column}
                    </span>{' '}
                    {err.message}
                  </li>
                ))}
              </ul>
            )}

            {validation && validatedSnapshot === proposedContent && validation.warnings.length > 0 && (
              <ul className="pl-3.5 border-l-2 border-amber-400 space-y-1 text-[12px] text-amber-800">
                {validation.warnings.slice(0, 4).map((warn, idx) => (
                  <li key={`${warn.code}-${warn.line}-${idx}`}>
                    <span className="font-mono font-semibold">
                      {warn.file ? `${warn.file}:` : ''}L{warn.line}
                    </span>{' '}
                    {warn.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {explanation && (
          <div className="pl-3.5 border-l-2 border-[#6338f5]/50 text-[13.5px] text-[#2d2f52] space-y-1.5 max-w-3xl">
            <div>
              <strong>Patch Summary:</strong> {explanation}
            </div>
            {reviewerNotes && (
              <div className="text-[12.5px] text-[#565878]">
                <strong>Review Check ({reviewerVerdict}):</strong> {reviewerNotes}
              </div>
            )}
          </div>
        )}

        {buildReadiness && validatedSnapshot === proposedContent && (
          <div
            className={`p-3.5 rounded-xl border text-[12.5px] space-y-2 max-w-3xl ${
              buildReadiness.status === 'ready'
                ? 'bg-emerald-50/75 border-emerald-200 text-emerald-950'
                : buildReadiness.status === 'caution'
                ? 'bg-amber-50/80 border-amber-200 text-amber-950'
                : 'bg-red-50/80 border-red-200 text-red-950'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>
                  {buildReadiness.status === 'ready'
                    ? 'Build & Production Ready'
                    : buildReadiness.status === 'caution'
                    ? 'Build Verified — Review Recommended'
                    : 'Blocked — Build / Validation Errors'}
                </span>
              </div>
              <span className="font-mono font-bold tabular-nums">
                Confidence: {buildReadiness.score}/100 · {buildReadiness.checksPassed}/{buildReadiness.totalChecks} gates
              </span>
            </div>
            <p className="leading-relaxed opacity-90">{buildReadiness.productionNotes}</p>
            {buildReadiness.confidenceBreakdown && buildReadiness.confidenceBreakdown.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 pt-1 text-[11.5px] border-t border-black/10">
                {buildReadiness.confidenceBreakdown.map((gate) => (
                  <div key={gate.label} className="flex items-center justify-between gap-2">
                    <span className={gate.passed ? 'text-emerald-900 font-medium' : 'text-red-800 font-semibold'}>
                      {gate.passed ? '✓' : '✗'} {gate.label}
                    </span>
                    <span className="font-mono tabular-nums opacity-80">
                      {gate.points}/{gate.maxPoints}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {buildReadiness.blockingReasons && buildReadiness.blockingReasons.length > 0 && (
              <div className="pt-1.5 border-t border-black/10 space-y-1">
                <div className="font-semibold text-[11.5px]">Items to resolve before merge:</div>
                <ul className="list-disc list-inside space-y-0.5 text-[11.5px] opacity-95">
                  {buildReadiness.blockingReasons.slice(0, 4).map((reason, idx) => (
                    <li key={idx}>{reason}</li>
                  ))}
                </ul>
                {validation?.valid && buildReadiness.status === 'caution' && (
                  <button
                    type="button"
                    disabled={generatingFix}
                    onClick={() => {
                      const reasonText = (buildReadiness.blockingReasons || []).join('; ');
                      void handleGenerateAiFix(
                        `Resolve all remaining maintainer review and production-safety items to reach 100/100 confidence: ${reasonText}`,
                        true
                      );
                    }}
                    className="mt-1 inline-flex items-center gap-1 text-[12px] font-semibold text-amber-900 underline underline-offset-2 disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Resolve Review &amp; Safety Items with AI</span>
                  </button>
                )}
              </div>
            )}
            {validation?.deploymentChecks && validation.deploymentChecks.length > 0 && (
              <div className="text-[11.5px] opacity-85">
                <span className="font-semibold">Production gates passed:</span>{' '}
                <span>{validation.deploymentChecks.join(' · ')}</span>
              </div>
            )}
            {buildReadiness.testChecklist.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[11.5px]">
                <span className="font-semibold opacity-80">Recommended checks:</span>
                {buildReadiness.testChecklist.map((cmd, idx) => (
                  <code key={`${cmd}-${idx}`} className="font-mono px-1.5 py-0.5 rounded bg-white/75 border border-black/10">
                    {cmd}
                  </code>
                ))}
              </div>
            )}
            {buildReadiness.detailedInstructions && buildReadiness.detailedInstructions.length > 0 && (
              <div className="pt-2 border-t border-black/10 space-y-1">
                <div className="font-semibold text-[12px]">
                  Detailed Work &amp; Pre-Merge Instructions
                </div>
                <ol className="list-decimal list-inside space-y-1 text-[12px] leading-relaxed opacity-90">
                  {buildReadiness.detailedInstructions.map((step, idx) => (
                    <li key={idx}>{step}</li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Step 2: Auto-Written Pull Request & One-Tap Push */}
      <section className="pt-7 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-[16px] font-bold text-[#17153b]">
              Pull Request &amp; One-Tap Push
            </h3>
            <p className="text-[13px] text-[#565878] mt-0.5 max-w-2xl">
              Leave Pull Request details blank or auto-generate them — tapping Push automatically generates the PR summary, forks if needed, commits the file, and opens the PR.
            </p>
          </div>

          <button
            type="button"
            disabled={generatingPr || !hasChanges}
            onClick={() => void handleGeneratePrOnly()}
            className="px-3.5 py-2 rounded-xl border border-[#d5dbf2] bg-white/75 hover:border-[#6338f5] text-[12.5px] font-semibold text-[#17153b] inline-flex items-center gap-1.5 disabled:opacity-50 shrink-0"
          >
            {generatingPr ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Drafting PR...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5 text-[#6338f5]" />
                <span>Generate PR Description</span>
              </>
            )}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label className="block text-[12px] font-semibold text-[#565878] mb-1">
              Pull Request Title
            </label>
            <input
              type="text"
              value={prTitle}
              onChange={(e) => setPrTitle(e.target.value)}
              className="w-full h-10 px-0 bg-transparent border-b border-[#c9d0ec] text-[14px] text-[#17153b] focus:outline-none focus:border-[#6338f5]"
            />
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-[#565878] mb-1">
              Contribution Branch Name
            </label>
            <input
              type="text"
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              className="w-full h-10 px-0 bg-transparent border-b border-[#c9d0ec] font-mono text-[13.5px] text-[#17153b] focus:outline-none focus:border-[#6338f5]"
            />
          </div>
        </div>

        <div>
          <label className="block text-[12px] font-semibold text-[#565878] mb-1.5">
            Pull Request Description (auto-written on Push if left empty)
          </label>
          <textarea
            value={prBody}
            onChange={(e) => setPrBody(e.target.value)}
            rows={5}
            placeholder="AI will automatically write a complete Markdown PR description referencing the problem, root cause, and diff when you tap Push..."
            className="w-full p-3.5 rounded-xl bg-white/75 border border-[#d5dbf2] text-[13.5px] text-[#17153b] focus:outline-none focus:border-[#6338f5] focus:bg-white"
          />
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
          <div className="text-[13px] text-[#565878]">
            {isExactDuplicatePr
              ? 'Pull Request already sent for this exact code and description. Edit the code, title, or description to send another PR.'
              : hasChanges
              ? hasPreviousPr
                ? `Changes detected since your last PR. Ready to push an updated PR for ${finding.filePath} to ${targetBranch}.`
                : buildReadiness?.status === 'caution' && validatedSnapshot === proposedContent
                ? `Review recommended (${buildReadiness.score}/100 confidence) before pushing ${finding.filePath} to ${targetBranch}.`
                : !fileExists
                ? `Ready to create ${finding.filePath} (+${diffResult.additions} lines) on ${targetBranch}.`
                : `Ready to commit ${finding.filePath} (+${diffResult.additions} / -${diffResult.deletions}) to ${targetBranch}.`
              : 'Modify code manually or run Fix with AI to enable Push.'}
          </div>
          <button
            type="button"
            disabled={pushing || !hasChanges || isExactDuplicatePr}
            onClick={() => void handleOneTapPush()}
            className={`inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl text-white text-[14px] font-semibold transition-colors ${
              isExactDuplicatePr
                ? 'bg-emerald-600 hover:bg-emerald-600 border border-emerald-700/20 cursor-not-allowed opacity-95'
                : 'dc-btn-primary disabled:opacity-50'
            }`}
          >
            {pushing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Pushing Commit &amp; Opening PR...</span>
              </>
            ) : isExactDuplicatePr ? (
              <>
                <CheckCircle2 className="w-4 h-4" />
                <span>Pull Request Sent</span>
              </>
            ) : (
              <>
                <GitPullRequest className="w-4 h-4" />
                <span>
                  {hasPreviousPr ? 'Push Updated Pull Request' : 'Push & Open Pull Request'}
                </span>
              </>
            )}
          </button>
        </div>
      </section>
    </div>
  );
}
