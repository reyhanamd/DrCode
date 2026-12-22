'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Check, GitPullRequest, RotateCcw, X } from 'lucide-react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { ConfirmDeleteModal } from '@/components/common/confirm-delete-modal';
import { DiffViewer } from '@/components/common/diff-viewer';
import { useApp } from '@/components/providers/app-providers';
import {
  createContribution,
  formatRelativeTime,
  listRepairs,
  logActivity,
  updateRepairStatus,
} from '@/lib/firestore-data';
import { computeContributionHash } from '@/lib/diff';
import type { RepairRecord } from '@/lib/types';

function RepairsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, repositories } = useApp();

  const [repairs, setRepairs] = useState<RepairRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get('selected'));
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmRejectOpen, setConfirmRejectOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    let active = true;
    listRepairs(uid)
      .then((rows) => {
        if (!active) return;
        setRepairs(rows);
        setSelectedId((prev) => (prev && rows.some((r) => r.id === prev) ? prev : rows[0]?.id ?? null));
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load repairs.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [uid]);

  const active = repairs.find((r) => r.id === selectedId) || null;

  const handleStatus = async (status: RepairRecord['status']) => {
    if (!active || !user) return;
    setBusy(true);
    setError(null);
    try {
      await updateRepairStatus(active.id, status);
      setRepairs((prev) => prev.map((r) => (r.id === active.id ? { ...r, status } : r)));
      await logActivity(user.uid, {
        action: `repair.${status}`,
        resourceType: 'repair',
        resourceId: active.id,
        summary: `Marked patch for "${active.findingTitle}" as ${status}`,
      });
      setNotice(`Patch marked as ${status}.`);
      setConfirmRejectOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update patch status.');
    } finally {
      setBusy(false);
    }
  };

  const handlePreparePR = async () => {
    if (!active || !user) return;
    setBusy(true);
    setError(null);
    try {
      const repoRecord = repositories.find((r) => r.id === active.repoId);
      const targetBranch = repoRecord?.defaultBranch || 'main';

      // Ask AI to write the PR title, description, and branch name from the actual problem + diff
      const aiRes = await fetch('/api/ai/pr-write', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoFullName: active.repoFullName,
          filePath: active.filePath,
          findingTitle: active.findingTitle,
          explanation: active.explanation,
          fixMethod: 'ai',
          unifiedDiff: active.unifiedDiff,
        }),
      });
      const aiData = await aiRes.json();
      if (!aiRes.ok) {
        setError(aiData.error || 'AI could not generate the pull request description.');
        return;
      }

      const title: string = aiData.title;
      const body: string = aiData.body;
      const branchName: string = aiData.branchName || `drcode/fix-${active.id.slice(0, 8)}`;

      const hash = await computeContributionHash({
        repoFullName: active.repoFullName,
        contributionType: 'pull_request',
        title,
        body,
        targetBranch,
        baseCommitSha: active.baseCommitSha,
        filePath: active.filePath,
        proposedContent: active.proposedContent || '',
      });

      const contribId = await createContribution(user.uid, {
        repoId: active.repoId,
        repoFullName: active.repoFullName,
        findingId: active.findingId,
        repairId: active.id,
        contributionType: 'pull_request',
        title,
        body,
        targetBranch,
        branchName,
        baseCommitSha: active.baseCommitSha,
        payloadHash: hash,
        status: 'prepared',
      });
      await logActivity(user.uid, {
        action: 'contribution.prepared',
        resourceType: 'contribution',
        resourceId: contribId,
        summary: `AI prepared PR draft "${title}" for ${active.repoFullName}`,
      });
      router.push('/contributions');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to prepare pull request.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <WorkspaceShell title="Repairs" breadcrumb="DrCode Workspace">
      {error && (
        <div className="mb-4 pb-3 border-b border-red-200 text-[13.5px] text-red-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="mb-4 pb-3 border-b border-[#c5cceb] text-[13.5px] text-[#4f46e5]">
          {notice}
        </div>
      )}

      {loading ? (
        <p className="py-12 text-[14px] text-[#6f7296]">Loading generated patches...</p>
      ) : repairs.length === 0 ? (
        <div className="py-16 max-w-lg">
          <h2 className="text-[20px] font-bold text-[#17153b] mb-2">No patches generated yet</h2>
          <p className="text-[14.5px] text-[#565878] mb-5 leading-relaxed">
            Open any finding and click Fix with AI. DrCode fetches the actual GitHub source file, produces a minimal fix, computes its unified diff, and runs an independent review pass.
          </p>
          <Link
            href="/findings"
            className="inline-block px-5 py-2.5 text-[13.5px] font-semibold text-white dc-btn-primary rounded-xl"
          >
            Browse Findings
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
          {/* Open Repair List */}
          <aside className="lg:col-span-4 border-t border-[#d5dbf2] divide-y divide-[#dce0f5]">
            {repairs.map((r) => {
              const selected = r.id === active?.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedId(r.id)}
                  className={`w-full text-left py-4 px-2.5 -mx-2.5 rounded-lg transition-colors ${
                    selected ? 'bg-[#6338f5]/[0.08]' : 'hover:bg-white/45'
                  }`}
                >
                  <div
                    className={`text-[14px] leading-snug ${
                      selected ? 'font-bold text-[#4f46e5]' : 'font-semibold text-[#17153b]'
                    }`}
                  >
                    {r.findingTitle}
                  </div>
                  <div className="mt-1 text-[12px] text-[#6f7296] font-mono truncate">
                    {r.filePath}
                  </div>
                  <div className="mt-1.5 flex items-center gap-2 text-[12px] tabular-nums">
                    <span className="text-emerald-700 font-medium">+{r.additions}</span>
                    <span className="text-red-700 font-medium">-{r.deletions}</span>
                    <span className="text-[#9ea3c4]">·</span>
                    <span className="text-[#565878] capitalize">{r.status}</span>
                    <span className="text-[#9ea3c4]">·</span>
                    <span className="text-[#6f7296]">{formatRelativeTime(r.createdAt)}</span>
                  </div>
                </button>
              );
            })}
          </aside>

          {/* Active Patch Detail */}
          <section className="lg:col-span-8 space-y-6 min-w-0">
            {active && (
              <>
                <div className="pb-5 border-b border-[#d5dbf2] flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-[12.5px] text-[#565878] mb-1">
                      {active.repoFullName} ·{' '}
                      <span className="font-mono">{active.baseCommitSha.slice(0, 7)}</span>
                    </div>
                    <h2 className="text-[21px] font-bold tracking-tight text-[#17153b]">
                      {active.findingTitle}
                    </h2>
                    <div className="mt-1.5 text-[13px] font-mono text-[#565878]">
                      {active.filePath}{' '}
                      <span className="text-emerald-700 font-medium">+{active.additions}</span> /{' '}
                      <span className="text-red-700 font-medium">-{active.deletions}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {active.status !== 'approved' && active.status !== 'submitted' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleStatus('approved')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-semibold text-emerald-700 border border-emerald-200 bg-white/75 rounded-xl hover:bg-emerald-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Approve</span>
                      </button>
                    )}
                    {active.status !== 'rejected' && active.status !== 'submitted' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmRejectOpen(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium text-[#565878] rounded-xl hover:text-red-700 hover:bg-red-50"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                    )}
                    {active.status === 'rejected' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleStatus('draft')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] text-[#565878] border border-[#d5dbf2] rounded-xl bg-white/75"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Restore draft</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy || active.status === 'rejected'}
                      onClick={() => void handlePreparePR()}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 text-[13px] font-semibold text-white dc-btn-primary rounded-xl disabled:opacity-50"
                    >
                      <GitPullRequest className="w-3.5 h-3.5" />
                      <span>Prepare PR</span>
                    </button>
                  </div>
                </div>

                {/* Unified Diff */}
                <div>
                  <h3 className="text-[13px] font-bold text-[#17153b] mb-2">Unified diff</h3>
                  <div className="rounded-2xl overflow-hidden border border-[#d5dbf2]">
                    <DiffViewer unifiedDiff={active.unifiedDiff} />
                  </div>
                </div>

                {/* Explanations */}
                <div className="divide-y divide-[#dce0f5] border-t border-b border-[#dce0f5]">
                  <div className="py-4">
                    <h3 className="text-[13px] font-bold text-[#17153b] mb-1">Patch explanation</h3>
                    <p className="text-[14px] leading-relaxed text-[#454768]">
                      {active.explanation}
                    </p>
                  </div>
                  <div className="py-4">
                    <h3 className="text-[13px] font-bold text-[#17153b] mb-1">
                      Reviewer verdict:{' '}
                      <span
                        className={
                          active.reviewerVerdict === 'approved'
                            ? 'text-emerald-700'
                            : active.reviewerVerdict === 'reject'
                            ? 'text-red-700'
                            : 'text-amber-700'
                        }
                      >
                        {active.reviewerVerdict}
                      </span>
                    </h3>
                    <p className="text-[14px] leading-relaxed text-[#454768]">
                      {active.reviewerNotes}
                    </p>
                  </div>
                  {active.riskAssessment && (
                    <div className="py-4">
                      <h3 className="text-[13px] font-bold text-[#17153b] mb-1">
                        Risk assessment
                      </h3>
                      <p className="text-[14px] leading-relaxed text-[#454768]">
                        {active.riskAssessment}
                      </p>
                    </div>
                  )}
                  <div className="py-4">
                    <div className="text-[12px] text-[#6f7296]">Approval payload hash (SHA-256)</div>
                    <div className="font-mono text-[12px] text-[#353759] break-all mt-0.5">
                      {active.payloadHash}
                    </div>
                  </div>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      <ConfirmDeleteModal
        open={confirmRejectOpen && Boolean(active)}
        title="Reject this patch?"
        description="This marks the generated patch as rejected so it cannot be prepared for a Pull Request until restored."
        itemName={active ? `${active.findingTitle} (${active.filePath})` : undefined}
        confirmLabel="Yes, Reject Patch"
        busy={busy}
        onConfirm={() => handleStatus('rejected')}
        onCancel={() => setConfirmRejectOpen(false)}
      />
    </WorkspaceShell>
  );
}

export default function RepairsPage() {
  return (
    <Suspense fallback={<div className="p-8 text-[14px] text-[#7c8594]">Loading repairs...</div>}>
      <RepairsContent />
    </Suspense>
  );
}
