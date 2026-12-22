'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import Markdown from 'react-markdown';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FileCode2,
  GitBranch,
  GitCommit,
  GitMerge,
  GitPullRequest,
  Loader2,
  RefreshCw,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { ConnectGitHubButton } from '@/components/github/connect-github-button';
import { CodeBlock } from '@/components/common/code-block';
import { ConfirmDeleteModal } from '@/components/common/confirm-delete-modal';
import { DiffViewer } from '@/components/common/diff-viewer';
import { useApp } from '@/components/providers/app-providers';
import {
  deleteContributionRecord,
  deleteRepairRecord,
  formatRelativeTime,
  listContributions,
  listRepairs,
  logActivity,
  updateContribution,
  updateFinding,
  updateRepairStatus,
} from '@/lib/firestore-data';
import { computeContributionHash } from '@/lib/diff';
import { getVaultHeaders, setClientVaultToken } from '@/lib/github-vault-client';
import type { ContributionRecord, RepairRecord } from '@/lib/types';

type CodeTab = 'diff' | 'fixed' | 'original';
type ViewTab = 'saved' | 'github';

interface LiveGitHubPull {
  id: number;
  number: number;
  title: string;
  body: string;
  state: 'open' | 'closed';
  merged: boolean;
  repoFullName: string;
  htmlUrl: string;
  authorLogin: string;
  authorAvatar: string;
  createdAt: string;
  updatedAt: string;
  source: 'authored' | 'repo';
}

function statusBadgeMeta(status: ContributionRecord['status']): {
  label: string;
  classes: string;
  marked: boolean;
} {
  switch (status) {
    case 'submitted':
      return {
        label: 'PR Sent · Marked',
        classes: 'bg-emerald-50 border-emerald-200 text-emerald-700',
        marked: true,
      };
    case 'approved':
      return {
        label: 'Approved',
        classes: 'bg-amber-50 border-amber-200 text-amber-800',
        marked: false,
      };
    case 'prepared':
      return {
        label: 'Prepared Draft',
        classes: 'bg-indigo-50 border-indigo-200 text-indigo-700',
        marked: false,
      };
    case 'failed':
      return {
        label: 'Failed',
        classes: 'bg-red-50 border-red-200 text-red-700',
        marked: false,
      };
    case 'rejected':
    default:
      return {
        label: 'Rejected',
        classes: 'bg-slate-100 border-slate-200 text-slate-600',
        marked: false,
      };
  }
}

function ContributionsContent() {
  const searchParams = useSearchParams();
  const selectedParam = searchParams.get('selected');
  const { user, repositories, githubConnected, githubUser, refreshGitHubStatus } = useApp();

  const [viewTab, setViewTab] = useState<ViewTab>('saved');
  const [items, setItems] = useState<ContributionRecord[]>([]);
  const [repairs, setRepairs] = useState<RepairRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [githubPulls, setGithubPulls] = useState<LiveGitHubPull[]>([]);
  const [loadingGhPulls, setLoadingGhPulls] = useState(false);
  const [ghPullsLoaded, setGhPullsLoaded] = useState(false);
  const [ghPullsError, setGhPullsError] = useState<string | null>(null);
  const [ghStateFilter, setGhStateFilter] = useState<'all' | 'open' | 'merged' | 'closed'>('all');

  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<
    | { type: 'delete_contribution'; item: ContributionRecord }
    | { type: 'delete_repair'; repair: RepairRecord }
    | { type: 'reject_contribution'; item: ContributionRecord }
    | null
  >(null);
  const [confirmItem, setConfirmItem] = useState<ContributionRecord | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [codeTabs, setCodeTabs] = useState<Record<string, CodeTab>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'all' | 'submitted' | 'prepared' | 'other'>('all');
  const [queryText, setQueryText] = useState('');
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
        if (selectedParam && c.some((item) => item.id === selectedParam)) {
          setExpandedIds({ [selectedParam]: true });
        } else if (c.length > 0) {
          const firstSubmitted = c.find((item) => item.status === 'submitted') || c[0];
          setExpandedIds({ [firstSubmitted.id]: true });
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load pull requests.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [uid, selectedParam]);

  const loadGitHubPulls = useCallback(async () => {
    setLoadingGhPulls(true);
    setGhPullsError(null);
    try {
      const repoParam = repositories
        .slice(0, 6)
        .map((r) => r.fullName)
        .filter(Boolean)
        .join(',');
      const url = repoParam
        ? `/api/github/pulls?repos=${encodeURIComponent(repoParam)}`
        : '/api/github/pulls';
      const res = await fetch(url, {
        credentials: 'include',
        cache: 'no-store',
        headers: getVaultHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Could not load pull requests from GitHub.');
      }
      setGithubPulls(Array.isArray(data.pulls) ? data.pulls : []);
    } catch (err) {
      setGhPullsError(err instanceof Error ? err.message : 'Could not fetch GitHub PRs.');
    } finally {
      setGhPullsLoaded(true);
      setLoadingGhPulls(false);
    }
  }, [repositories]);

  useEffect(() => {
    if (viewTab === 'github' && !ghPullsLoaded && !loadingGhPulls) {
      void loadGitHubPulls();
    }
  }, [viewTab, ghPullsLoaded, loadingGhPulls, loadGitHubPulls]);

  // Also load live GitHub PR count silently if connected so the tab badge shows the full count
  useEffect(() => {
    if (githubConnected && !ghPullsLoaded && !loadingGhPulls) {
      void loadGitHubPulls();
    }
  }, [githubConnected, ghPullsLoaded, loadingGhPulls, loadGitHubPulls]);

  const findLinkedRepair = (item: ContributionRecord): RepairRecord | null => {
    if (item.repairId) {
      const exact = repairs.find((r) => r.id === item.repairId);
      if (exact) return exact;
    }
    if (item.findingId) {
      return repairs.find((r) => r.findingId === item.findingId) || null;
    }
    return null;
  };

  // Include any submitted repairs that don't have a matching contribution record so every PR in the app appears
  const orphanSubmittedRepairs = useMemo(() => {
    const linkedRepairIds = new Set(items.map((c) => c.repairId).filter(Boolean));
    const linkedFindingIds = new Set(items.map((c) => c.findingId).filter(Boolean));
    return repairs.filter(
      (r) =>
        r.status === 'submitted' &&
        !linkedRepairIds.has(r.id) &&
        !linkedFindingIds.has(r.findingId)
    );
  }, [items, repairs]);

  const totalAppPrCount = items.length + orphanSubmittedRepairs.length;

  const submittedCount = useMemo(
    () =>
      items.filter((i) => i.status === 'submitted').length + orphanSubmittedRepairs.length,
    [items, orphanSubmittedRepairs]
  );
  const preparedCount = useMemo(
    () => items.filter((i) => i.status === 'prepared' || i.status === 'approved').length,
    [items]
  );

  const filteredItems = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter === 'submitted' && item.status !== 'submitted') return false;
      if (
        statusFilter === 'prepared' &&
        item.status !== 'prepared' &&
        item.status !== 'approved'
      ) {
        return false;
      }
      if (
        statusFilter === 'other' &&
        item.status !== 'failed' &&
        item.status !== 'rejected'
      ) {
        return false;
      }
      if (q) {
        const repair = repairs.find(
          (r) =>
            (item.repairId && r.id === item.repairId) ||
            (item.findingId && r.findingId === item.findingId)
        );
        const hay = `${item.title} ${item.body} ${item.repoFullName} ${item.branchName || ''} ${
          item.targetBranch
        } ${repair?.filePath || ''} ${repair?.explanation || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, repairs, statusFilter, queryText]);

  const filteredOrphans = useMemo(() => {
    if (statusFilter === 'prepared' || statusFilter === 'other') return [];
    const q = queryText.trim().toLowerCase();
    if (!q) return orphanSubmittedRepairs;
    return orphanSubmittedRepairs.filter((r) =>
      `${r.findingTitle} ${r.repoFullName} ${r.filePath} ${r.explanation}`.toLowerCase().includes(q)
    );
  }, [orphanSubmittedRepairs, statusFilter, queryText]);

  const filteredGhPulls = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return githubPulls.filter((pr) => {
      if (ghStateFilter === 'open' && pr.state !== 'open') return false;
      if (ghStateFilter === 'merged' && !pr.merged) return false;
      if (ghStateFilter === 'closed' && (pr.state !== 'closed' || pr.merged)) return false;
      if (q) {
        const hay = `${pr.title} ${pr.repoFullName} ${pr.authorLogin} #${pr.number} ${pr.body}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [githubPulls, ghStateFilter, queryText]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1600);
    } catch {
      // clipboard unavailable
    }
  };

  const handleReject = async (item: ContributionRecord) => {
    if (!user) return;
    setDeletingId(item.id);
    try {
      await updateContribution(item.id, { status: 'rejected' });
      setItems((prev) => prev.map((c) => (c.id === item.id ? { ...c, status: 'rejected' } : c)));
      setConfirmAction(null);
      await logActivity(user.uid, {
        action: 'contribution.rejected',
        resourceType: 'contribution',
        resourceId: item.id,
        summary: `Rejected ${item.contributionType.replace('_', ' ')} draft: ${item.title}`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update contribution.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleDelete = async (item: ContributionRecord) => {
    if (!user) return;
    setDeletingId(item.id);
    setError(null);
    setNotice(null);
    try {
      await deleteContributionRecord(item.id);
      const remaining = items.filter((c) => c.id !== item.id);
      if (
        item.repairId &&
        !remaining.some((c) => c.repairId === item.repairId)
      ) {
        await deleteRepairRecord(item.repairId).catch(() => {});
        setRepairs((prev) => prev.filter((r) => r.id !== item.repairId));
      }
      setItems(remaining);
      setConfirmAction(null);
      await logActivity(user.uid, {
        action: 'contribution.deleted',
        resourceType: 'contribution',
        resourceId: item.id,
        summary: `Deleted saved PR record "${item.title}" from database`,
      });
      setNotice('Pull Request record and linked patch permanently deleted from your database.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete contribution record.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleDeleteOrphanRepair = async (repair: RepairRecord) => {
    if (!user) return;
    setDeletingId(repair.id);
    setError(null);
    setNotice(null);
    try {
      await deleteRepairRecord(repair.id);
      setRepairs((prev) => prev.filter((r) => r.id !== repair.id));
      setConfirmAction(null);
      setNotice('Saved repair PR permanently deleted from your database.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete saved repair.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleSubmitApproved = async (item: ContributionRecord) => {
    if (!user) {
      setError('Sign in before submitting to GitHub.');
      setConfirmItem(null);
      return;
    }
    if (!githubConnected) {
      const statusRes = await fetch('/api/auth/status', {
        credentials: 'include',
        cache: 'no-store',
        headers: getVaultHeaders(),
      }).catch(() => null);
      const liveStatus =
        statusRes && statusRes.ok
          ? ((await statusRes.json().catch(() => ({}))) as {
              connected?: boolean;
              vaultToken?: string;
            })
          : null;
      if (liveStatus?.vaultToken) {
        setClientVaultToken(liveStatus.vaultToken);
      }
      if (!liveStatus?.connected) {
        setError('Add your GitHub token in Settings or connect GitHub in Integrations before pushing.');
        setConfirmItem(null);
        return;
      }
      void refreshGitHubStatus();
    }

    setSubmittingId(item.id);
    setError(null);
    setNotice(null);
    try {
      const linkedRepair = findLinkedRepair(item);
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
          ...getVaultHeaders(),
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
        setRepairs((prev) =>
          prev.map((r) => (r.id === linkedRepair.id ? { ...r, status: 'submitted' } : r))
        );
      }
      if (item.findingId) {
        await updateFinding(item.findingId, { status: 'submitted' }).catch(() => {});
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
                commitSha: data.commitSha || c.commitSha,
                branchName: data.branchName || c.branchName,
              }
            : c
        )
      );
      setExpandedIds((prev) => ({ ...prev, [item.id]: true }));
      setGhPullsLoaded(false);
      setNotice(`Marked as PR Sent and saved with fix code & description: ${data.githubUrl}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GitHub submission error.');
    } finally {
      setSubmittingId(null);
      setConfirmItem(null);
    }
  };

  return (
    <WorkspaceShell title="Pull Requests" breadcrumb="All App & GitHub PRs">
      <div className="space-y-6">
        {/* Top Metrics */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="dc-card rounded-2xl p-4">
            <div className="flex items-center justify-between text-[12px] font-medium text-[#6f7296]">
              <span>Saved App PRs</span>
              <GitPullRequest className="w-4 h-4 text-[#6338f5]" />
            </div>
            <div className="text-[24px] font-bold text-[#17153b] mt-1 tabular-nums">
              {totalAppPrCount}
            </div>
          </div>
          <div className="dc-card rounded-2xl p-4">
            <div className="flex items-center justify-between text-[12px] font-medium text-[#6f7296]">
              <span>Marked PRs Sent</span>
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="text-[24px] font-bold text-[#17153b] mt-1 tabular-nums">
              {submittedCount}
            </div>
          </div>
          <div className="dc-card rounded-2xl p-4">
            <div className="flex items-center justify-between text-[12px] font-medium text-[#6f7296]">
              <span>GitHub PRs Found</span>
              <GitMerge className="w-4 h-4 text-[#6338f5]" />
            </div>
            <div className="text-[24px] font-bold text-[#17153b] mt-1 tabular-nums">
              {githubPulls.length}
            </div>
          </div>
        </section>

        {/* Primary View Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex p-1 rounded-2xl bg-white/80 border border-[#dfe2f7] shadow-sm">
            <button
              type="button"
              onClick={() => setViewTab('saved')}
              className={`px-4 py-2 rounded-xl text-[13px] font-semibold transition-all inline-flex items-center gap-2 ${
                viewTab === 'saved'
                  ? 'dc-btn-primary text-white shadow'
                  : 'text-[#454768] hover:text-[#17153b]'
              }`}
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Saved App PRs ({totalAppPrCount})</span>
            </button>
            <button
              type="button"
              onClick={() => setViewTab('github')}
              className={`px-4 py-2 rounded-xl text-[13px] font-semibold transition-all inline-flex items-center gap-2 ${
                viewTab === 'github'
                  ? 'dc-btn-primary text-white shadow'
                  : 'text-[#454768] hover:text-[#17153b]'
              }`}
            >
              <GitPullRequest className="w-4 h-4" />
              <span>All GitHub PRs ({githubPulls.length})</span>
            </button>
          </div>

          {viewTab === 'github' && githubConnected && (
            <button
              type="button"
              disabled={loadingGhPulls}
              onClick={() => void loadGitHubPulls()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#dfe2f7] text-[12.5px] font-semibold text-[#17153b] hover:border-[#6338f5] disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingGhPulls ? 'animate-spin' : ''}`} />
              <span>Refresh from GitHub</span>
            </button>
          )}
        </div>

        {!githubConnected && (
          <div className="dc-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-[14.5px] font-bold text-[#17153b]">
                Connect GitHub to sync live PRs and push drafts
              </h2>
              <p className="text-[13px] text-[#565878] mt-0.5">
                Your GitHub token stays saved even if you log out. Add it once in Settings or connect OAuth to view every PR from GitHub and push new fixes.
              </p>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <Link
                href="/settings"
                className="px-3.5 py-2 rounded-xl bg-white border border-[#dfe2f7] text-[13px] font-semibold text-[#17153b] hover:border-[#6338f5]"
              >
                Add Token in Settings
              </Link>
              <ConnectGitHubButton
                onConnected={async () => {
                  await refreshGitHubStatus();
                  setError(null);
                  setNotice('GitHub account connected.');
                  void loadGitHubPulls();
                }}
                label={githubUser ? `Reconnect @${githubUser.login}` : 'Connect GitHub'}
              />
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-[13.5px] text-red-800"
          >
            {error}
          </div>
        )}
        {notice && (
          <div className="px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-[13.5px] text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {/* Inline confirmation banner before any GitHub write */}
        {confirmItem && (
          <section className="dc-card rounded-2xl p-5 border-[#6338f5]/40 bg-[#f6f5ff]">
            <h2 className="text-[15.5px] font-bold text-[#17153b] mb-1.5">
              Confirm GitHub Pull Request Submission
            </h2>
            <p className="text-[13px] text-[#454768] mb-3">
              Publishing{' '}
              <strong>{confirmItem.contributionType === 'pull_request' ? 'pull request' : 'issue'}</strong>{' '}
              to <span className="font-mono text-[#17153b]">{confirmItem.repoFullName}</span> (target{' '}
              <span className="font-mono text-[#17153b]">{confirmItem.targetBranch}</span>, base{' '}
              <span className="font-mono text-[#17153b]">{confirmItem.baseCommitSha.slice(0, 7)}</span>).
            </p>
            <div className="font-semibold text-[14px] text-[#17153b] mb-1">{confirmItem.title}</div>
            <div className="font-mono text-[11.5px] text-[#6f7296] break-all mb-4">
              SHA-256: {confirmItem.payloadHash}
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={submittingId === confirmItem.id}
                onClick={() => void handleSubmitApproved(confirmItem)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-[13px] font-semibold text-white dc-btn-primary rounded-xl disabled:opacity-60"
              >
                {submittingId === confirmItem.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>
                  {submittingId === confirmItem.id ? 'Submitting to GitHub...' : 'Confirm & Submit'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmItem(null)}
                className="px-3.5 py-2 rounded-xl bg-white border border-[#dfe2f7] text-[13px] font-medium text-[#454768] hover:text-[#17153b]"
              >
                Cancel
              </button>
            </div>
          </section>
        )}

        {/* Filter & Search Bar */}
        <section className="dc-card rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          {viewTab === 'saved' ? (
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'all', label: `All (${totalAppPrCount})` },
                  { id: 'submitted', label: `Marked / PR Sent (${submittedCount})` },
                  { id: 'prepared', label: `Drafts (${preparedCount})` },
                  {
                    id: 'other',
                    label: `Failed / Rejected (${
                      items.filter((i) => i.status === 'failed' || i.status === 'rejected').length
                    })`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-xl text-[12.5px] font-semibold transition-colors ${
                    statusFilter === tab.id
                      ? 'bg-[#6338f5] text-white'
                      : 'bg-[#f5f6ff] text-[#454768] border border-[#dfe2f7] hover:border-[#6338f5]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'all', label: `All (${githubPulls.length})` },
                  {
                    id: 'open',
                    label: `Open (${githubPulls.filter((p) => p.state === 'open').length})`,
                  },
                  {
                    id: 'merged',
                    label: `Merged (${githubPulls.filter((p) => p.merged).length})`,
                  },
                  {
                    id: 'closed',
                    label: `Closed (${
                      githubPulls.filter((p) => p.state === 'closed' && !p.merged).length
                    })`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setGhStateFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-xl text-[12.5px] font-semibold transition-colors ${
                    ghStateFilter === tab.id
                      ? 'bg-[#6338f5] text-white'
                      : 'bg-[#f5f6ff] text-[#454768] border border-[#dfe2f7] hover:border-[#6338f5]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}

          <div className="relative md:w-72">
            <Search className="w-3.5 h-3.5 text-[#8386a6] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Search PR title, repo, description..."
              className="w-full h-9 pl-8 pr-3 rounded-xl bg-[#f7f8fe] border border-[#dfe2f7] text-[13px] text-[#17153b] focus:outline-none focus:border-[#6338f5]"
            />
          </div>
        </section>

        {/* SAVED APP PRs TAB */}
        {viewTab === 'saved' && (
          <>
            {loading ? (
              <div className="dc-card rounded-2xl p-12 text-center text-[13.5px] text-[#6f7296] flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Loading all saved pull requests &amp; fix code...</span>
              </div>
            ) : filteredItems.length === 0 && filteredOrphans.length === 0 ? (
              <section className="dc-card rounded-2xl p-10 text-center">
                <GitPullRequest className="w-8 h-8 text-[#6338f5] mx-auto mb-3 opacity-80" />
                <h2 className="text-[17px] font-bold text-[#17153b]">
                  {totalAppPrCount === 0
                    ? 'No saved pull requests yet'
                    : 'No pull requests match your filter'}
                </h2>
                <p className="text-[13.5px] text-[#565878] mt-1 max-w-md mx-auto">
                  {totalAppPrCount === 0
                    ? 'Every PR you push from DrCode is permanently saved here as marked along with its generated fix code and description until you delete it.'
                    : 'Try switching status tabs or clearing your search query.'}
                </p>
                {githubPulls.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setViewTab('github')}
                    className="inline-block mt-4 px-5 py-2.5 rounded-xl dc-btn-primary text-white text-[13px] font-semibold"
                  >
                    View {githubPulls.length} Live GitHub PRs
                  </button>
                )}
              </section>
            ) : (
              <div className="space-y-4">
                {filteredItems.map((item) => {
                  const badge = statusBadgeMeta(item.status);
                  const linkedRepair = findLinkedRepair(item);
                  const isExpanded = Boolean(expandedIds[item.id]);
                  const hasDiff = Boolean(linkedRepair?.unifiedDiff?.trim());
                  const hasFixed = Boolean(linkedRepair?.proposedContent?.trim());
                  const hasOriginal = Boolean(linkedRepair?.originalContent?.trim());
                  const activeCodeTab: CodeTab =
                    codeTabs[item.id] || (hasDiff ? 'diff' : hasFixed ? 'fixed' : 'original');

                  return (
                    <article
                      key={item.id}
                      className={`dc-card rounded-2xl overflow-hidden transition-all ${
                        badge.marked ? 'border-emerald-200/90' : ''
                      } ${selectedParam === item.id ? 'ring-2 ring-[#6338f5]/40' : ''}`}
                    >
                      <div className="p-5 flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="flex flex-wrap items-center gap-2 text-[12px]">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md border font-semibold uppercase tracking-wide text-[11px] ${badge.classes}`}
                            >
                              {badge.marked && <CheckCircle2 className="w-3 h-3" />}
                              <span>{badge.label}</span>
                            </span>
                            <span className="font-mono font-semibold text-[#4f46e5]">
                              {item.repoFullName}
                            </span>
                            {item.githubNumber ? (
                              <span className="font-mono text-[#565878]">PR #{item.githubNumber}</span>
                            ) : null}
                            <span className="text-[#8386a6]">·</span>
                            <span className="text-[#6f7296]">{formatRelativeTime(item.createdAt)}</span>
                          </div>

                          <h2 className="text-[16.5px] font-bold text-[#17153b] leading-snug">
                            {item.title}
                          </h2>

                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] font-mono text-[#565878]">
                            <span className="inline-flex items-center gap-1">
                              <GitBranch className="w-3.5 h-3.5 text-[#6338f5]" />
                              {item.branchName || item.targetBranch} → {item.targetBranch}
                            </span>
                            {item.commitSha && (
                              <span className="inline-flex items-center gap-1">
                                <GitCommit className="w-3.5 h-3.5 text-[#6338f5]" />
                                {item.commitSha.slice(0, 8)}
                              </span>
                            )}
                            {linkedRepair?.filePath && (
                              <span className="inline-flex items-center gap-1 text-[#17153b]">
                                <FileCode2 className="w-3.5 h-3.5 text-[#6338f5]" />
                                {linkedRepair.filePath}
                                <span className="text-emerald-700 font-semibold ml-1">
                                  +{linkedRepair.additions}
                                </span>
                                <span className="text-red-700 font-semibold">
                                  -{linkedRepair.deletions}
                                </span>
                              </span>
                            )}
                          </div>

                          {!isExpanded && item.body && (
                            <p className="text-[13px] text-[#565878] line-clamp-2 pt-0.5">
                              {item.body.replace(/[#*`>_]/g, '')}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedIds((prev) => ({ ...prev, [item.id]: !isExpanded }))
                            }
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#f5f6ff] border border-[#dfe2f7] text-[12.5px] font-semibold text-[#17153b] hover:border-[#6338f5] whitespace-nowrap"
                          >
                            <span>
                              {isExpanded ? 'Hide Fix & Description' : 'View Fix & Description'}
                            </span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>

                          {item.githubUrl && item.status === 'submitted' ? (
                            <a
                              href={item.githubUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl dc-btn-primary text-white text-[12.5px] font-semibold whitespace-nowrap"
                            >
                              <span>GitHub PR #{item.githubNumber}</span>
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          ) : item.status !== 'rejected' ? (
                            <>
                              <button
                                type="button"
                                onClick={() => setConfirmItem(item)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl dc-btn-primary text-white text-[12.5px] font-semibold whitespace-nowrap"
                              >
                                <Send className="w-3.5 h-3.5" />
                                <span>Review &amp; Submit</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmAction({ type: 'reject_contribution', item })
                                }
                                aria-label={`Reject ${item.title}`}
                                className="p-2 rounded-xl border border-[#e4e6f6] text-[#8386a6] hover:text-red-600 hover:border-red-200 hover:bg-red-50"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </>
                          ) : null}

                          <button
                            type="button"
                            onClick={() =>
                              setConfirmAction({ type: 'delete_contribution', item })
                            }
                            aria-label={`Delete saved PR ${item.title}`}
                            title="Delete permanently from database"
                            className="p-2 rounded-xl border border-[#e4e6f6] text-[#8386a6] hover:text-red-600 hover:border-red-200 hover:bg-red-50"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="border-t border-[#e4e6f6] bg-[#fafbff] p-5 space-y-5">
                          <section className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <h3 className="text-[13px] font-bold uppercase tracking-wide text-[#4f46e5]">
                                Saved PR Description
                              </h3>
                              <button
                                type="button"
                                onClick={() => void copyText(`body-${item.id}`, item.body || '')}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-[#dfe2f7] text-[12px] font-medium text-[#454768] hover:border-[#6338f5]"
                              >
                                {copiedKey === `body-${item.id}` ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                                <span>
                                  {copiedKey === `body-${item.id}` ? 'Copied' : 'Copy Description'}
                                </span>
                              </button>
                            </div>
                            <div className="rounded-xl bg-white border border-[#e4e6f6] p-4 drcode-prose text-[13.5px]">
                              <Markdown>{item.body || 'No PR description saved.'}</Markdown>
                            </div>
                          </section>

                          {linkedRepair &&
                            (linkedRepair.explanation ||
                              linkedRepair.riskAssessment ||
                              linkedRepair.reviewerNotes) && (
                              <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                {linkedRepair.explanation && (
                                  <div className="rounded-xl bg-white border border-[#e4e6f6] p-4">
                                    <h4 className="text-[12px] font-bold uppercase tracking-wide text-[#565878] mb-1">
                                      Fix Explanation
                                    </h4>
                                    <p className="text-[13px] text-[#353759] leading-relaxed">
                                      {linkedRepair.explanation}
                                    </p>
                                  </div>
                                )}
                                {(linkedRepair.reviewerNotes || linkedRepair.riskAssessment) && (
                                  <div className="rounded-xl bg-white border border-[#e4e6f6] p-4 space-y-2">
                                    <div className="flex items-center justify-between">
                                      <h4 className="text-[12px] font-bold uppercase tracking-wide text-[#565878]">
                                        Review Check
                                      </h4>
                                      <span
                                        className={`text-[11px] font-semibold uppercase px-2 py-0.5 rounded-md border ${
                                          linkedRepair.reviewerVerdict === 'approved'
                                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                            : linkedRepair.reviewerVerdict === 'reject'
                                            ? 'bg-red-50 border-red-200 text-red-700'
                                            : 'bg-amber-50 border-amber-200 text-amber-800'
                                        }`}
                                      >
                                        {linkedRepair.reviewerVerdict}
                                      </span>
                                    </div>
                                    {linkedRepair.reviewerNotes && (
                                      <p className="text-[13px] text-[#353759] leading-relaxed">
                                        {linkedRepair.reviewerNotes}
                                      </p>
                                    )}
                                    {linkedRepair.riskAssessment && (
                                      <p className="text-[12.5px] text-[#565878]">
                                        <strong className="text-[#17153b]">Risk:</strong>{' '}
                                        {linkedRepair.riskAssessment}
                                      </p>
                                    )}
                                  </div>
                                )}
                              </section>
                            )}

                          <section className="space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <h3 className="text-[13px] font-bold uppercase tracking-wide text-[#4f46e5]">
                                Generated Fix Code
                              </h3>
                              {linkedRepair && (hasDiff || hasFixed || hasOriginal) && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {hasDiff && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setCodeTabs((prev) => ({ ...prev, [item.id]: 'diff' }))
                                      }
                                      className={`px-3 py-1 rounded-lg text-[12px] font-semibold ${
                                        activeCodeTab === 'diff'
                                          ? 'bg-[#6338f5] text-white'
                                          : 'bg-white border border-[#dfe2f7] text-[#454768]'
                                      }`}
                                    >
                                      Unified Diff
                                    </button>
                                  )}
                                  {hasFixed && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setCodeTabs((prev) => ({ ...prev, [item.id]: 'fixed' }))
                                      }
                                      className={`px-3 py-1 rounded-lg text-[12px] font-semibold ${
                                        activeCodeTab === 'fixed'
                                          ? 'bg-[#6338f5] text-white'
                                          : 'bg-white border border-[#dfe2f7] text-[#454768]'
                                      }`}
                                    >
                                      Fixed Code
                                    </button>
                                  )}
                                  {hasOriginal && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setCodeTabs((prev) => ({ ...prev, [item.id]: 'original' }))
                                      }
                                      className={`px-3 py-1 rounded-lg text-[12px] font-semibold ${
                                        activeCodeTab === 'original'
                                          ? 'bg-[#6338f5] text-white'
                                          : 'bg-white border border-[#dfe2f7] text-[#454768]'
                                      }`}
                                    >
                                      Original Code
                                    </button>
                                  )}
                                  {activeCodeTab === 'diff' && linkedRepair.unifiedDiff && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void copyText(`diff-${item.id}`, linkedRepair.unifiedDiff)
                                      }
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-[#dfe2f7] text-[12px] font-medium text-[#454768] hover:border-[#6338f5]"
                                    >
                                      {copiedKey === `diff-${item.id}` ? (
                                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                                      ) : (
                                        <Copy className="w-3.5 h-3.5" />
                                      )}
                                      <span>
                                        {copiedKey === `diff-${item.id}` ? 'Copied' : 'Copy Diff'}
                                      </span>
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>

                            {linkedRepair && (hasDiff || hasFixed || hasOriginal) ? (
                              <div className="rounded-xl overflow-hidden border border-[#e4e6f6] bg-white max-h-[460px] overflow-y-auto">
                                {activeCodeTab === 'diff' && hasDiff ? (
                                  <DiffViewer unifiedDiff={linkedRepair.unifiedDiff} />
                                ) : activeCodeTab === 'fixed' && hasFixed ? (
                                  <CodeBlock
                                    code={linkedRepair.proposedContent || ''}
                                    filePath={linkedRepair.filePath}
                                  />
                                ) : (
                                  <CodeBlock
                                    code={linkedRepair.originalContent || ''}
                                    filePath={linkedRepair.filePath}
                                  />
                                )}
                              </div>
                            ) : (
                              <div className="rounded-xl bg-white border border-[#e4e6f6] p-4 text-[13px] text-[#6f7296]">
                                No linked patch code was found for this contribution record.
                              </div>
                            )}
                          </section>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11.5px] font-mono text-[#6f7296]">
                            <span className="break-all">SHA-256: {item.payloadHash}</span>
                            {item.findingId && (
                              <Link
                                href={`/fix/${item.findingId}`}
                                className="font-sans text-[12.5px] font-semibold text-[#4f46e5] hover:underline"
                              >
                                Open Finding Workspace →
                              </Link>
                            )}
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}

                {/* Also surface any submitted repairs without a linked contribution record */}
                {filteredOrphans.map((repair) => {
                  const isExpanded = Boolean(expandedIds[repair.id]);
                  return (
                    <article
                      key={repair.id}
                      className="dc-card rounded-2xl overflow-hidden border-emerald-200/90"
                    >
                      <div className="p-5 flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2 text-[12px]">
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md border bg-emerald-50 border-emerald-200 text-emerald-700 font-semibold uppercase text-[11px]">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>PR Sent · Marked</span>
                            </span>
                            <span className="font-mono font-semibold text-[#4f46e5]">
                              {repair.repoFullName}
                            </span>
                            <span className="font-mono text-[#565878]">{repair.filePath}</span>
                          </div>
                          <h2 className="text-[16px] font-bold text-[#17153b]">
                            Fix: {repair.findingTitle}
                          </h2>
                          <p className="text-[13px] text-[#565878] line-clamp-2">
                            {repair.explanation}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedIds((prev) => ({ ...prev, [repair.id]: !isExpanded }))
                            }
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#f5f6ff] border border-[#dfe2f7] text-[12.5px] font-semibold text-[#17153b]"
                          >
                            <span>{isExpanded ? 'Hide Code' : 'View Fix Code'}</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmAction({ type: 'delete_repair', repair })}
                            aria-label={`Delete saved repair ${repair.findingTitle}`}
                            title="Delete permanently from database"
                            className="p-2 rounded-xl border border-[#e4e6f6] text-[#8386a6] hover:text-red-600 hover:bg-red-50"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="border-t border-[#e4e6f6] bg-[#fafbff] p-5 space-y-4">
                          {repair.unifiedDiff && (
                            <div className="rounded-xl overflow-hidden border border-[#e4e6f6] bg-white max-h-[420px] overflow-y-auto">
                              <DiffViewer unifiedDiff={repair.unifiedDiff} />
                            </div>
                          )}
                          {repair.proposedContent && (
                            <div className="rounded-xl overflow-hidden border border-[#e4e6f6] bg-white max-h-[420px] overflow-y-auto">
                              <CodeBlock code={repair.proposedContent} filePath={repair.filePath} />
                            </div>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* LIVE ALL GITHUB PRs TAB */}
        {viewTab === 'github' && (
          <>
            {ghPullsError && (
              <div
                role="alert"
                className="px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-[13.5px] text-red-800"
              >
                {ghPullsError}
              </div>
            )}

            {loadingGhPulls ? (
              <div className="dc-card rounded-2xl p-12 text-center text-[13.5px] text-[#6f7296] flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Loading all Pull Requests from GitHub...</span>
              </div>
            ) : !githubConnected ? (
              <section className="dc-card rounded-2xl p-10 text-center">
                <GitPullRequest className="w-8 h-8 text-[#6338f5] mx-auto mb-3 opacity-80" />
                <h2 className="text-[17px] font-bold text-[#17153b]">
                  Connect GitHub to list all your Pull Requests
                </h2>
                <p className="text-[13.5px] text-[#565878] mt-1 max-w-md mx-auto">
                  Add your GitHub token once in Settings so DrCode can display every Pull Request across your GitHub account and scanned repositories.
                </p>
                <Link
                  href="/settings"
                  className="inline-block mt-4 px-5 py-2.5 rounded-xl dc-btn-primary text-white text-[13px] font-semibold"
                >
                  Open Settings
                </Link>
              </section>
            ) : filteredGhPulls.length === 0 ? (
              <section className="dc-card rounded-2xl p-10 text-center">
                <GitPullRequest className="w-8 h-8 text-[#6338f5] mx-auto mb-3 opacity-80" />
                <h2 className="text-[17px] font-bold text-[#17153b]">
                  No matching GitHub Pull Requests found
                </h2>
                <p className="text-[13.5px] text-[#565878] mt-1">
                  Try clearing filters or push a new fix from your scanned repositories.
                </p>
              </section>
            ) : (
              <div className="space-y-3">
                {filteredGhPulls.map((pr) => {
                  const stateStyle = pr.merged
                    ? 'bg-purple-50 border-purple-200 text-purple-700'
                    : pr.state === 'open'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-slate-100 border-slate-200 text-slate-600';
                  const stateLabel = pr.merged ? 'Merged' : pr.state === 'open' ? 'Open' : 'Closed';
                  const matchingSaved = items.find((c) => c.githubUrl === pr.htmlUrl);
                  return (
                    <article key={pr.htmlUrl} className="dc-card rounded-2xl p-5">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-semibold uppercase tracking-wide ${stateStyle}`}
                            >
                              {pr.merged ? (
                                <GitMerge className="w-3 h-3" />
                              ) : (
                                <GitPullRequest className="w-3 h-3" />
                              )}
                              <span>{stateLabel}</span>
                            </span>
                            {matchingSaved && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border bg-emerald-50 border-emerald-200 text-emerald-700 font-semibold">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Saved in DrCode</span>
                              </span>
                            )}
                            <span className="font-mono font-semibold text-[#4f46e5]">
                              {pr.repoFullName}
                            </span>
                            <span className="font-mono text-[#565878]">#{pr.number}</span>
                            <span className="text-[#8386a6]">·</span>
                            <span className="text-[#6f7296]">@{pr.authorLogin}</span>
                            <span className="text-[#8386a6]">·</span>
                            <span className="text-[#6f7296]">
                              {formatRelativeTime(pr.updatedAt || pr.createdAt)}
                            </span>
                          </div>
                          <h3 className="text-[15.5px] font-bold text-[#17153b] leading-snug">
                            {pr.title}
                          </h3>
                          {pr.body && (
                            <p className="text-[13px] text-[#565878] line-clamp-2">
                              {pr.body.replace(/[#*`>_]/g, '')}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {matchingSaved && (
                            <button
                              type="button"
                              onClick={() => {
                                setViewTab('saved');
                                setExpandedIds((prev) => ({ ...prev, [matchingSaved.id]: true }));
                              }}
                              className="px-3 py-2 rounded-xl bg-[#f5f6ff] border border-[#dfe2f7] text-[12px] font-semibold text-[#17153b] hover:border-[#6338f5]"
                            >
                              Saved Fix Code
                            </button>
                          )}
                          <a
                            href={pr.htmlUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl dc-btn-primary text-white text-[12.5px] font-semibold whitespace-nowrap"
                          >
                            <span>Open on GitHub</span>
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      <ConfirmDeleteModal
        open={Boolean(confirmAction)}
        title={
          confirmAction?.type === 'reject_contribution'
            ? 'Mark this PR draft as rejected?'
            : confirmAction?.type === 'delete_repair'
            ? 'Delete this saved repair PR permanently?'
            : 'Delete this Pull Request record permanently?'
        }
        description={
          confirmAction?.type === 'reject_contribution'
            ? 'This marks the draft PR as rejected in your saved Pull Requests list.'
            : 'This permanently deletes the saved record and its unreferenced fix code from your database. This action cannot be undone.'
        }
        itemName={
          confirmAction?.type === 'delete_repair'
            ? `${confirmAction.repair.findingTitle} (${confirmAction.repair.filePath})`
            : confirmAction
            ? `${confirmAction.item.title} (${confirmAction.item.repoFullName})`
            : undefined
        }
        confirmLabel={
          confirmAction?.type === 'reject_contribution'
            ? 'Yes, Reject Draft'
            : 'Yes, Delete Permanently'
        }
        busy={Boolean(deletingId)}
        onConfirm={() => {
          if (!confirmAction) return;
          if (confirmAction.type === 'delete_contribution') {
            return handleDelete(confirmAction.item);
          }
          if (confirmAction.type === 'delete_repair') {
            return handleDeleteOrphanRepair(confirmAction.repair);
          }
          return handleReject(confirmAction.item);
        }}
        onCancel={() => setConfirmAction(null)}
      />
    </WorkspaceShell>
  );
}

export default function ContributionsPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-[14px] text-[#6f7296]">Loading pull requests...</div>
      }
    >
      <ContributionsContent />
    </Suspense>
  );
}
