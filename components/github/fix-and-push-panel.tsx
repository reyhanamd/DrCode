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
  Sparkles,
  Wrench,
} from 'lucide-react';
import { DiffViewer } from '@/components/common/diff-viewer';
import { useApp } from '@/components/providers/app-providers';
import { computeContributionHash, computeUnifiedDiff } from '@/lib/diff';
import { buildSafeBranchName } from '@/lib/github-contribute';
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
  demoMode?: boolean;
  onCommitted?: (result: {
    repair?: RepairRecord;
    contribution?: ContributionRecord;
  }) => void;
}

export function FixAndPushPanel({
  finding,
  repo,
  demoMode = false,
  onCommitted,
}: FixAndPushPanelProps) {
  const { user, githubConnected, githubUser, refreshGitHubStatus } = useApp();

  useEffect(() => {
    void refreshGitHubStatus();
  }, [refreshGitHubStatus]);

  const targetBranch = repo?.defaultBranch || 'main';
  const baseCommitSha = finding.commitSha || repo?.commitSha || 'HEAD';

  const [loadingFile, setLoadingFile] = useState(!demoMode);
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
  const [pushing, setPushing] = useState(false);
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

  useEffect(() => {
    if (demoMode) return;
    let active = true;
    const refToFetch =
      baseCommitSha && baseCommitSha !== 'unknown' ? baseCommitSha : targetBranch;
    fetch(
      `/api/github/file?repo=${encodeURIComponent(finding.repoFullName)}&path=${encodeURIComponent(
        finding.filePath
      )}&ref=${encodeURIComponent(refToFetch)}`,
      { credentials: 'include', headers: getVaultHeaders() }
    )
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Could not load source file from GitHub.');
        }
        if (!active) return;
        const text = typeof data.content === 'string' ? data.content : '';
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
  }, [demoMode, finding.repoFullName, finding.filePath, baseCommitSha, targetBranch]);

  const diffResult = useMemo(
    () => computeUnifiedDiff(finding.filePath, originalContent, proposedContent),
    [finding.filePath, originalContent, proposedContent]
  );

  const hasChanges = diffResult.additions > 0 || diffResult.deletions > 0;

  const handleGenerateAiFix = async () => {
    if (demoMode) {
      setProposedContent(finding.suggestedFix || originalContent);
      setFixMethod('ai');
      setExplanation('Applied preview remediation in demo mode.');
      setReviewerVerdict('approved');
      setReviewerNotes('Demo fix ready.');
      setEditorTab('diff');
      return;
    }

    setGeneratingFix(true);
    setError(null);
    const started = Date.now();
    try {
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
          lineStart: finding.lineStart,
          lineEnd: finding.lineEnd,
          codeSnippet: finding.codeSnippet || '',
          suggestedFix: finding.suggestedFix || '',
          rootCause: finding.rootCause || '',
          instruction: guidance.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Automated fix generation failed.');
      }

      if (typeof data.originalContent === 'string') {
        setOriginalContent(data.originalContent);
      }
      setProposedContent(data.proposedContent || '');
      setExplanation(data.explanation || '');
      setRiskAssessment(data.riskAssessment || '');
      setReviewerVerdict(data.reviewerVerdict || 'approved');
      setReviewerNotes(data.reviewerNotes || '');
      setFixMethod('ai');
      setEditorTab('diff');

      if (user) {
        void logAiUsage(user.uid, {
          taskType: 'code_repair',
          model: 'drcode-ai',
          repoFullName: finding.repoFullName,
          status: 'completed',
          latencyMs: Date.now() - started,
          summary: `Generated fix for ${finding.filePath}`,
        }).catch(() => {});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Automated fix failed.');
    } finally {
      setGeneratingFix(false);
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
    if (!hasChanges) {
      setError('Make a manual edit or run Fix with AI first so there is a diff to push.');
      return;
    }
    if (demoMode) {
      setPushResult({
        githubUrl: 'https://github.com/demo/repo/pull/1',
        githubNumber: 1,
        branchName,
        commitSha: 'demo1234567890',
        commitUrl: 'https://github.com/demo/repo/commit/demo1234567890',
      });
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
          setPrTitle(finalTitle);
          setBranchName(finalBranch);
          setPrBody(finalBody);
        } finally {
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

      setPushResult({
        githubUrl: data.githubUrl,
        githubNumber: data.githubNumber,
        branchName: data.branchName || finalBranch,
        commitSha: data.commitSha,
        commitUrl: data.commitUrl,
        usedFork: data.usedFork,
      });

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
            reviewerVerdict: reviewerVerdict === 'pending' ? 'approved' : reviewerVerdict,
            reviewerNotes,
            modelUsed: 'drcode-ai',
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
    <div className="space-y-6">
      {/* Finding Brief Card */}
      <section className="dc-card rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="px-2.5 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 font-semibold text-indigo-700 uppercase">
                {finding.severity}
              </span>
              <span className="text-[#565878] font-medium capitalize">{finding.category}</span>
              <span className="text-[#8386a6]">·</span>
              <span className="font-mono text-[#4f46e5]">{finding.repoFullName}</span>
              <span className="text-[#8386a6]">·</span>
              <span className="font-mono text-[#565878]">
                {finding.filePath}
                {finding.lineStart > 0 ? `:${finding.lineStart}` : ''}
              </span>
            </div>
            <h2 className="text-[19px] font-bold text-[#17153b]">{finding.title}</h2>
            <p className="text-[13.5px] text-[#454768] leading-relaxed">{finding.description}</p>
            {finding.suggestedFix && (
              <p className="text-[12.5px] text-[#4f46e5] bg-[#f5f6ff] border border-[#dfe2f7] rounded-xl px-3 py-2 mt-2">
                <strong>Recommended remediation:</strong> {finding.suggestedFix}
              </p>
            )}
          </div>

          <div className="flex flex-col items-start md:items-end gap-2 shrink-0">
            <div className="text-[12px] text-[#565878]">
              Target branch: <span className="font-mono font-semibold text-[#17153b]">{targetBranch}</span>
            </div>
            {githubConnected && githubUser ? (
              <span className="text-[12px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg font-medium">
                Ready to push as @{githubUser.login}
              </span>
            ) : (
              <Link
                href="/settings"
                className="text-[12px] text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg font-medium hover:bg-amber-100"
              >
                Add GitHub token in Settings to push
              </Link>
            )}
          </div>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-[13.5px] text-red-800 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {pushResult && (
        <section className="p-5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 space-y-2">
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
          </div>
        </section>
      )}

      {/* Step 1: AI Fix or Manual Edit */}
      <section className="dc-card rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#e4e6f6] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FileCode2 className="w-4 h-4 text-[#6338f5]" />
            <h3 className="text-[15px] font-bold text-[#17153b]">
              Code Editor &amp; Live Diff
            </h3>
            {hasChanges && (
              <span className="text-[12px] font-mono tabular-nums text-[#565878]">
                (+{diffResult.additions} / -{diffResult.deletions})
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setEditorTab('code')}
              className={`px-3 py-1.5 rounded-lg text-[12.5px] font-semibold transition-colors ${
                editorTab === 'code'
                  ? 'bg-[#eef0ff] text-[#4f46e5]'
                  : 'text-[#565878] hover:bg-[#f5f6ff]'
              }`}
            >
              Edit Manually
            </button>
            <button
              type="button"
              onClick={() => setEditorTab('diff')}
              className={`px-3 py-1.5 rounded-lg text-[12.5px] font-semibold transition-colors ${
                editorTab === 'diff'
                  ? 'bg-[#eef0ff] text-[#4f46e5]'
                  : 'text-[#565878] hover:bg-[#f5f6ff]'
              }`}
            >
              View Diff
            </button>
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
        <div className="px-5 py-3 bg-[#f8f9ff] border-b border-[#eceefa] flex flex-col sm:flex-row sm:items-center gap-2.5">
          <Wrench className="w-4 h-4 text-[#6338f5] shrink-0 hidden sm:block" />
          <input
            type="text"
            value={guidance}
            onChange={(e) => setGuidance(e.target.value)}
            placeholder="Optional guidance for Fix with AI (e.g. validate input with zod before DB write)..."
            className="flex-1 h-9 px-3 rounded-xl bg-white border border-[#dce0f7] text-[13px] text-[#17153b] focus:outline-none focus:border-[#6338f5]"
          />
        </div>

        {loadingFile ? (
          <div className="py-16 text-center text-[13.5px] text-[#6f7296] flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading source file from GitHub...</span>
          </div>
        ) : editorTab === 'diff' ? (
          hasChanges ? (
            <DiffViewer unifiedDiff={diffResult.unifiedDiff} />
          ) : (
            <div className="p-8 text-center text-[13.5px] text-[#6f7296]">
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
            }}
            spellCheck={false}
            rows={18}
            className="w-full p-4 font-mono text-[12.5px] leading-relaxed bg-[#fcfdff] text-[#17153b] focus:outline-none resize-y"
          />
        )}

        {explanation && (
          <div className="px-5 py-3.5 bg-[#f6f7ff] border-t border-[#e4e6f6] text-[13px] text-[#2d2f52] space-y-1">
            <div>
              <strong>Patch Summary:</strong> {explanation}
            </div>
            {reviewerNotes && (
              <div className="text-[12px] text-[#565878]">
                <strong>Review Check ({reviewerVerdict}):</strong> {reviewerNotes}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Step 2: Auto-Written Pull Request & One-Tap Push */}
      <section className="dc-card rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-[16px] font-bold text-[#17153b]">
              Pull Request &amp; One-Tap Push
            </h3>
            <p className="text-[12.5px] text-[#565878] mt-0.5">
              Leave Pull Request details blank or auto-generate them — tapping Push automatically generates the PR summary, forks if needed, commits the file, and opens the PR.
            </p>
          </div>

          <button
            type="button"
            disabled={generatingPr || !hasChanges}
            onClick={() => void handleGeneratePrOnly()}
            className="px-3.5 py-2 rounded-xl border border-[#d7dbf2] bg-white hover:border-[#6338f5] text-[12.5px] font-semibold text-[#17153b] inline-flex items-center gap-1.5 disabled:opacity-50 shrink-0"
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

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-[12px] font-semibold text-[#565878] mb-1">
              Pull Request Title
            </label>
            <input
              type="text"
              value={prTitle}
              onChange={(e) => setPrTitle(e.target.value)}
              className="w-full h-10 px-3 rounded-xl bg-white border border-[#d7dbf2] text-[13.5px] text-[#17153b] focus:outline-none focus:border-[#6338f5]"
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
              className="w-full h-10 px-3 rounded-xl bg-white border border-[#d7dbf2] font-mono text-[13px] text-[#17153b] focus:outline-none focus:border-[#6338f5]"
            />
          </div>
        </div>

        <div>
          <label className="block text-[12px] font-semibold text-[#565878] mb-1">
            Pull Request Description (auto-written on Push if left empty)
          </label>
          <textarea
            value={prBody}
            onChange={(e) => setPrBody(e.target.value)}
            rows={5}
            placeholder="AI will automatically write a complete Markdown PR description referencing the problem, root cause, and diff when you tap Push..."
            className="w-full p-3 rounded-xl bg-white border border-[#d7dbf2] text-[13px] text-[#17153b] focus:outline-none focus:border-[#6338f5]"
          />
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[#e4e6f6]">
          <div className="text-[12.5px] text-[#565878]">
            {hasChanges
              ? `Ready to commit ${finding.filePath} (+${diffResult.additions} / -${diffResult.deletions}) to ${targetBranch}.`
              : 'Modify code manually or run Fix with AI to enable Push.'}
          </div>
          <button
            type="button"
            disabled={pushing || !hasChanges}
            onClick={() => void handleOneTapPush()}
            className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl dc-btn-primary text-white text-[14px] font-semibold disabled:opacity-50"
          >
            {pushing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Pushing Commit &amp; Opening PR...</span>
              </>
            ) : (
              <>
                <GitPullRequest className="w-4 h-4" />
                <span>Push &amp; Open Pull Request</span>
              </>
            )}
          </button>
        </div>
      </section>
    </div>
  );
}
