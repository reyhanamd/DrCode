'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, ExternalLink, Send, X } from 'lucide-react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { ConnectGitHubButton } from '@/components/github/connect-github-button';
import { useApp } from '@/components/providers/app-providers';
import {
  formatRelativeTime,
  listContributions,
  listRepairs,
  logActivity,
  updateContribution,
  updateRepairStatus,
} from '@/lib/firestore-data';
import { computeContributionHash } from '@/lib/diff';
import type { ContributionRecord, RepairRecord } from '@/lib/types';

export default function ContributionsPage() {
  const { user, githubConnected, githubUser, refreshGitHubStatus } = useApp();
  const [items, setItems] = useState<ContributionRecord[]>([]);
  const [repairs, setRepairs] = useState<RepairRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [confirmItem, setConfirmItem] = useState<ContributionRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    let active = true;
    Promise.all([listContributions(uid), listRepairs(uid)])
      .then(([c, r]) => {
        if (!active) return;
        setItems(c);
        setRepairs(r);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load contributions.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [uid]);

  const handleReject = async (item: ContributionRecord) => {
    if (!user) return;
    try {
      await updateContribution(item.id, { status: 'rejected' });
      setItems((prev) => prev.map((c) => (c.id === item.id ? { ...c, status: 'rejected' } : c)));
      await logActivity(user.uid, {
        action: 'contribution.rejected',
        resourceType: 'contribution',
        resourceId: item.id,
        summary: `Rejected ${item.contributionType.replace('_', ' ')} draft: ${item.title}`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update contribution.');
    }
  };

  const handleSubmitApproved = async (item: ContributionRecord) => {
    if (!user || !githubConnected) {
      setError('Connect your GitHub account before submitting to GitHub.');
      setConfirmItem(null);
      return;
    }
    setSubmittingId(item.id);
    setError(null);
    setNotice(null);
    try {
      const linkedRepair = item.repairId ? repairs.find((r) => r.id === item.repairId) : null;
      const hash = await computeContributionHash({
        repoFullName: item.repoFullName,
        contributionType: item.contributionType,
        title: item.title,
        body: item.body,
        targetBranch: item.targetBranch,
        baseCommitSha: item.baseCommitSha,
        filePath: linkedRepair?.filePath,
        proposedContent: linkedRepair?.proposedContent,
      });

      const res = await fetch('/api/github/contribute', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          repoFullName: item.repoFullName,
          contributionType: item.contributionType,
          title: item.title,
          body: item.body,
          targetBranch: item.targetBranch,
          baseCommitSha: item.baseCommitSha,
          branchName: item.branchName,
          filePath: linkedRepair?.filePath,
          proposedContent: linkedRepair?.proposedContent,
          approved: true,
          approvedPayloadHash: hash,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        await updateContribution(item.id, { status: 'failed' });
        setItems((prev) => prev.map((c) => (c.id === item.id ? { ...c, status: 'failed' } : c)));
        setError(data.error || 'GitHub submission failed.');
        return;
      }

      await updateContribution(item.id, {
        status: 'submitted',
        githubNumber: data.githubNumber,
        githubUrl: data.githubUrl,
        commitSha: data.commitSha || item.commitSha,
        branchName: data.branchName || item.branchName,
        payloadHash: hash,
      });
      if (linkedRepair) {
        await updateRepairStatus(linkedRepair.id, 'submitted');
      }
      await logActivity(user.uid, {
        action: `github.${item.contributionType}_submitted`,
        resourceType: 'contribution',
        resourceId: item.id,
        summary: `Submitted ${item.contributionType.replace('_', ' ')} #${data.githubNumber} to ${item.repoFullName}`,
      });
      setItems((prev) =>
        prev.map((c) =>
          c.id === item.id
            ? {
                ...c,
                status: 'submitted',
                githubNumber: data.githubNumber,
                githubUrl: data.githubUrl,
              }
            : c
        )
      );
      setNotice(`Submitted to GitHub: ${data.githubUrl}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GitHub submission error.');
    } finally {
      setSubmittingId(null);
      setConfirmItem(null);
    }
  };

  return (
    <WorkspaceShell title="Contributions" breadcrumb="Delivery">
      {!githubConnected && (
        <div className="mb-6 pb-5 border-b border-[#e6e8ec] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <p className="text-[13.5px] text-[#5a6270]">
            Connect your GitHub account once to submit approved issues and pull requests directly on repositories.
          </p>
          <ConnectGitHubButton
            onConnected={async () => {
              await refreshGitHubStatus();
              setError(null);
              setNotice('GitHub account connected.');
            }}
            label={githubUser ? `Reconnect @${githubUser.login}` : 'Connect GitHub'}
          />
        </div>
      )}

      {error && <div className="mb-5 pb-3 border-b border-[#fecaca] text-[13.5px] text-[#b91c1c]">{error}</div>}
      {notice && <div className="mb-5 pb-3 border-b border-[#bbf7d0] text-[13.5px] text-[#15803d]">{notice}</div>}

      {/* Inline confirmation banner before any GitHub write */}
      {confirmItem && (
        <section className="mb-8 p-5 bg-[#fafbfc] border border-[#d2d6dd]">
          <h2 className="text-[16px] font-semibold text-[#111318] mb-2">
            Confirm GitHub write action
          </h2>
          <p className="text-[13.5px] text-[#444c58] mb-3">
            You are about to publish a real{' '}
            <strong>{confirmItem.contributionType === 'pull_request' ? 'pull request' : 'issue'}</strong> to{' '}
            <span className="font-mono">{confirmItem.repoFullName}</span> (target branch{' '}
            <span className="font-mono">{confirmItem.targetBranch}</span>, base commit{' '}
            <span className="font-mono">{confirmItem.baseCommitSha.slice(0, 7)}</span>).
          </p>
          <div className="font-medium text-[14px] text-[#111318] mb-1">{confirmItem.title}</div>
          <div className="font-mono text-[11.5px] text-[#7c8594] break-all mb-4">
            Payload SHA-256: {confirmItem.payloadHash}
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={submittingId === confirmItem.id}
              onClick={() => void handleSubmitApproved(confirmItem)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-[13px] font-medium text-white bg-[#1d4ed8] hover:bg-[#1e40af] rounded-md disabled:opacity-60"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{submittingId === confirmItem.id ? 'Submitting to GitHub...' : 'Confirm & Submit'}</span>
            </button>
            <button
              type="button"
              onClick={() => setConfirmItem(null)}
              className="px-3.5 py-2 text-[13px] text-[#5a6270] hover:text-[#111318]"
            >
              Cancel
            </button>
          </div>
        </section>
      )}

      {loading ? (
        <p className="py-10 text-[14px] text-[#7c8594]">Loading contributions...</p>
      ) : items.length === 0 ? (
        <div className="py-14 max-w-lg">
          <h2 className="text-[19px] font-semibold text-[#111318] mb-2">No contributions prepared yet</h2>
          <p className="text-[14.5px] text-[#5a6270] mb-5">
            Prepare an issue draft from any Finding detail page or prepare a Pull Request from an approved AI Repair.
          </p>
          <Link href="/findings" className="inline-block px-4 py-2 text-[13.5px] font-medium text-white bg-[#1d4ed8] rounded-md">
            View Findings
          </Link>
        </div>
      ) : (
        <div className="divide-y divide-[#e6e8ec] border-t border-b border-[#e6e8ec]">
          {items.map((item) => (
            <div key={item.id} className="py-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 text-[12.5px] text-[#7c8594] mb-1">
                  <span className="capitalize font-medium text-[#111318]">
                    {item.contributionType.replace('_', ' ')}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{item.repoFullName}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{item.targetBranch}</span>
                  <span aria-hidden="true">·</span>
                  <span className={
                    item.status === 'submitted'
                      ? 'text-[#15803d] font-medium'
                      : item.status === 'failed'
                      ? 'text-[#b91c1c] font-medium'
                      : 'text-[#5a6270]'
                  }>
                    {item.status}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{formatRelativeTime(item.createdAt)}</span>
                </div>
                <div className="text-[15.5px] font-medium text-[#111318]">{item.title}</div>
                <div className="text-[12px] font-mono text-[#7c8594] mt-1 truncate max-w-xl">
                  SHA-256: {item.payloadHash}
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                {item.githubUrl && item.status === 'submitted' ? (
                  <a
                    href={item.githubUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#1d4ed8] hover:underline whitespace-nowrap"
                  >
                    <span>GitHub #{item.githubNumber}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                ) : item.status !== 'rejected' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setConfirmItem(item)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[13px] font-medium text-white bg-[#1d4ed8] hover:bg-[#1e40af] rounded-md whitespace-nowrap"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Review & Submit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleReject(item)}
                      aria-label={`Reject ${item.title}`}
                      className="p-1.5 text-[#7c8594] hover:text-[#b91c1c]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </WorkspaceShell>
  );
}
