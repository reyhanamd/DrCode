'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Loader2,
  Sparkles,
  Trash2,
  Wrench,
} from 'lucide-react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { CodeBlock } from '@/components/common/code-block';
import { ConfirmDeleteModal } from '@/components/common/confirm-delete-modal';
import { useApp } from '@/components/providers/app-providers';
import {
  deleteFindingCascade,
  getFinding,
  logActivity,
  updateFinding,
} from '@/lib/firestore-data';
import type { FindingRecord, FindingStatus } from '@/lib/types';

export default function FindingDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const findingId = params?.id || '';
  const { user } = useApp();

  const [finding, setFinding] = useState<FindingRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [investigating, setInvestigating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const uid = user?.uid;
  useEffect(() => {
    if (!uid || !findingId) return;
    let active = true;
    getFinding(findingId)
      .then((f) => {
        if (!active) return;
        if (!f) setError('Finding not found.');
        setFinding(f);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load finding.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [uid, findingId]);

  const handleInvestigate = async () => {
    if (!finding || !user) return;
    setInvestigating(true);
    setError(null);
    try {
      const res = await fetch('/api/ai/investigate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          repoFullName: finding.repoFullName,
          commitSha: finding.commitSha,
          filePath: finding.filePath,
          lineStart: finding.lineStart,
          title: finding.title,
          description: finding.description,
          codeSnippet: finding.codeSnippet,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Investigation failed.');
      }
      const inv = data.investigation || {};
      const nextStatus: FindingStatus =
        inv.verdict === 'verified' || inv.verdict === 'false_positive'
          ? inv.verdict
          : 'needs_verification';

      await updateFinding(finding.id, {
        status: nextStatus,
        confidence: typeof inv.confidence === 'number' ? inv.confidence : finding.confidence,
        rootCause: inv.rootCause || finding.rootCause,
        evidence: inv.evidence || finding.evidence,
        reproductionSteps: inv.reproductionSteps || finding.reproductionSteps,
        potentialImpact: inv.potentialImpact || finding.potentialImpact,
        suggestedFix: inv.suggestedFix || finding.suggestedFix,
      });

      await logActivity(user.uid, {
        action: 'finding.investigated',
        resourceType: 'finding',
        resourceId: finding.id,
        summary: `Investigated "${finding.title}" (${nextStatus})`,
      });

      setFinding((prev) =>
        prev
          ? {
              ...prev,
              status: nextStatus,
              confidence:
                typeof inv.confidence === 'number' ? inv.confidence : prev.confidence,
              rootCause: inv.rootCause || prev.rootCause,
              evidence: inv.evidence || prev.evidence,
              reproductionSteps: inv.reproductionSteps || prev.reproductionSteps,
              potentialImpact: inv.potentialImpact || prev.potentialImpact,
              suggestedFix: inv.suggestedFix || prev.suggestedFix,
            }
          : prev
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Investigation failed.');
    } finally {
      setInvestigating(false);
    }
  };

  const handleDelete = async () => {
    if (!user || !finding) return;
    setDeleting(true);
    try {
      await deleteFindingCascade(user.uid, finding.id);
      router.push('/findings');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete finding.');
      setDeleting(false);
    }
  };

  return (
    <WorkspaceShell
      title={finding?.title || 'Finding Detail'}
      breadcrumb={finding ? finding.repoFullName : 'Findings'}
      actions={
        <div className="flex items-center gap-2">
          <Link
            href="/findings"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#dfe2f7] text-[12.5px] font-medium text-[#17153b]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>All Findings</span>
          </Link>
          {finding && (
            <Link
              href={`/fix/${finding.id}`}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl dc-btn-primary text-white text-[12.5px] font-semibold"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>Open Fix &amp; Push</span>
            </Link>
          )}
        </div>
      }
    >
      {loading ? (
        <div className="py-16 text-center text-[13.5px] text-[#6f7296] flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Loading finding...</span>
        </div>
      ) : error || !finding ? (
        <div className="py-16 text-center">
          <p className="text-[15px] font-semibold text-[#17153b]">
            {error || 'Finding not found.'}
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          <section className="pb-6 border-b border-[#d5dbf2] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                <span
                  className={`font-semibold capitalize ${
                    finding.severity === 'critical'
                      ? 'text-red-700'
                      : finding.severity === 'high'
                      ? 'text-orange-700'
                      : finding.severity === 'medium'
                      ? 'text-amber-700'
                      : 'text-[#4f46e5]'
                  }`}
                >
                  {finding.severity}
                </span>
                <span className="text-[#9ea3c4]">·</span>
                <span className="capitalize text-[#565878]">{finding.category}</span>
                <span className="text-[#9ea3c4]">·</span>
                <span className="font-mono text-[#4f46e5]">
                  {finding.filePath}
                  {finding.lineStart > 0 ? `:${finding.lineStart}` : ''}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={investigating}
                  onClick={() => void handleInvestigate()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white/75 border border-[#d5dbf2] text-[12.5px] font-semibold text-[#17153b] hover:border-[#6338f5] disabled:opacity-50"
                >
                  {investigating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-[#6338f5]" />
                  )}
                  <span>{investigating ? 'Investigating...' : 'Analyze Root Cause'}</span>
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDeleteOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[12.5px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </div>
            </div>

            <p className="text-[14.5px] text-[#353759] leading-relaxed max-w-4xl">
              {finding.description}
            </p>

            {finding.rootCause && (
              <div className="pt-4 border-t border-[#dce0f5] space-y-2.5 text-[13.5px] max-w-4xl">
                <div>
                  <strong className="text-[#17153b]">Root Cause:</strong>{' '}
                  <span className="text-[#454768]">{finding.rootCause}</span>
                </div>
                {finding.potentialImpact && (
                  <div>
                    <strong className="text-[#17153b]">Potential Impact:</strong>{' '}
                    <span className="text-[#454768]">{finding.potentialImpact}</span>
                  </div>
                )}
                {finding.suggestedFix && (
                  <div>
                    <strong className="text-[#17153b]">Suggested Fix:</strong>{' '}
                    <span className="text-[#4f46e5]">{finding.suggestedFix}</span>
                  </div>
                )}
              </div>
            )}
          </section>

          {finding.codeSnippet && (
            <section className="rounded-2xl overflow-hidden border border-[#d5dbf2]">
              <CodeBlock
                code={finding.codeSnippet}
                filePath={`${finding.filePath}${finding.lineStart > 0 ? `:${finding.lineStart}` : ''}`}
              />
            </section>
          )}
        </div>
      )}

      <ConfirmDeleteModal
        open={confirmDeleteOpen && Boolean(finding)}
        title="Delete this finding permanently?"
        description="This removes the finding and any linked repair history from your database. This action cannot be undone."
        itemName={finding ? `${finding.title} (${finding.filePath})` : undefined}
        confirmLabel="Yes, Delete Finding"
        busy={deleting}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
    </WorkspaceShell>
  );
}
