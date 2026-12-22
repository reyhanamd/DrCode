'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2, ExternalLink, Search } from 'lucide-react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { useApp } from '@/components/providers/app-providers';
import {
  listContributions,
  listFindings,
  logActivity,
  updateFinding,
} from '@/lib/firestore-data';
import type { ContributionRecord, FindingRecord, FindingStatus } from '@/lib/types';

const SEVERITY_RANK: Record<string, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  informational: 1,
};

function FindingsContent() {
  const searchParams = useSearchParams();
  const { user, repositories } = useApp();

  const [findings, setFindings] = useState<FindingRecord[]>([]);
  const [contributions, setContributions] = useState<ContributionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [repoFilter, setRepoFilter] = useState(searchParams.get('repo') || 'all');
  const [sortBy, setSortBy] = useState<'severity' | 'confidence' | 'path' | 'recent'>('severity');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);

  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    let active = true;
    Promise.all([listFindings(uid), listContributions(uid)])
      .then(([findingRows, contribRows]) => {
        if (!active) return;
        setFindings(findingRows);
        setContributions(contribRows);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load findings.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [uid]);

  const submittedStats = useMemo(() => {
    const repoCountMap = new Map<string, number>();
    const repoNameCountMap = new Map<string, number>();
    const findingContribMap = new Map<string, ContributionRecord>();

    for (const c of contributions) {
      if (c.status !== 'submitted') continue;
      if (c.repoId) {
        repoCountMap.set(c.repoId, (repoCountMap.get(c.repoId) || 0) + 1);
      }
      if (c.repoFullName) {
        const key = c.repoFullName.toLowerCase();
        repoNameCountMap.set(key, (repoNameCountMap.get(key) || 0) + 1);
      }
      if (c.findingId && !findingContribMap.has(c.findingId)) {
        findingContribMap.set(c.findingId, c);
      }
    }

    for (const f of findings) {
      if (f.status !== 'submitted') continue;
      if (f.repoId && !repoCountMap.has(f.repoId)) {
        repoCountMap.set(f.repoId, 1);
      }
      if (f.repoFullName) {
        const key = f.repoFullName.toLowerCase();
        if (!repoNameCountMap.has(key)) {
          repoNameCountMap.set(key, 1);
        }
      }
    }

    return { repoCountMap, repoNameCountMap, findingContribMap };
  }, [contributions, findings]);

  const getSubmittedCountForRepo = useCallback(
    (repoId?: string, repoFullName?: string): number => {
      const byId = repoId ? submittedStats.repoCountMap.get(repoId) || 0 : 0;
      const byName = repoFullName
        ? submittedStats.repoNameCountMap.get(repoFullName.toLowerCase()) || 0
        : 0;
      return Math.max(byId, byName);
    },
    [submittedStats]
  );

  const repoSummaryRows = useMemo(() => {
    const map = new Map<string, { repoId: string; fullName: string; total: number; submittedPrs: number }>();
    for (const f of findings) {
      const existing = map.get(f.repoId) || {
        repoId: f.repoId,
        fullName: f.repoFullName,
        total: 0,
        submittedPrs: getSubmittedCountForRepo(f.repoId, f.repoFullName),
      };
      existing.total += 1;
      map.set(f.repoId, existing);
    }
    return Array.from(map.values()).sort((a, b) => b.submittedPrs - a.submittedPrs || b.total - a.total);
  }, [findings, getSubmittedCountForRepo]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return findings
      .filter((f) => {
        if (severityFilter !== 'all' && f.severity !== severityFilter) return false;
        if (categoryFilter !== 'all' && f.category !== categoryFilter) return false;
        if (statusFilter === 'repo_submitted') {
          if (getSubmittedCountForRepo(f.repoId, f.repoFullName) === 0) return false;
        } else if (statusFilter !== 'all' && f.status !== statusFilter) {
          return false;
        }
        if (repoFilter !== 'all' && f.repoId !== repoFilter) return false;
        if (q) {
          const hay = `${f.title} ${f.filePath} ${f.description} ${f.scanner} ${f.repoFullName}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'severity') {
          const diff = (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0);
          if (diff !== 0) return diff;
          return b.confidence - a.confidence;
        }
        if (sortBy === 'confidence') return b.confidence - a.confidence;
        if (sortBy === 'path') return a.filePath.localeCompare(b.filePath);
        return 0;
      });
  }, [findings, search, severityFilter, categoryFilter, statusFilter, repoFilter, sortBy, getSubmittedCountForRepo]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]));
  };

  const applyBulkTriage = async (nextStatus: FindingStatus) => {
    if (!user || selectedIds.length === 0) return;
    setBulkBusy(true);
    try {
      await Promise.all(selectedIds.map((id) => updateFinding(id, { status: nextStatus })));
      await logActivity(user.uid, {
        action: 'findings.triaged',
        resourceType: 'finding',
        summary: `Marked ${selectedIds.length} finding(s) as ${nextStatus.replaceAll('_', ' ')}`,
      });
      setFindings((prev) =>
        prev.map((f) => (selectedIds.includes(f.id) ? { ...f, status: nextStatus } : f))
      );
      setSelectedIds([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk triage failed.');
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <WorkspaceShell title="Findings" breadcrumb="DrCode Workspace">
      {/* Open filter bar along a single bottom hairline */}
      <section className="pb-4 border-b border-[#d5dbf2] flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-[#7c80a6] absolute left-2 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search title, file path, scanner..."
            className="w-full h-9 pl-8 pr-3 text-[13.5px] bg-transparent border-b border-[#c5cceb] text-[#17153b] placeholder:text-[#868ab0] focus:border-[#6338f5] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[13px] text-[#17153b]">
          <select
            aria-label="Filter by repository"
            value={repoFilter}
            onChange={(e) => setRepoFilter(e.target.value)}
            className="h-9 px-2 bg-transparent border-b border-[#c5cceb] focus:outline-none focus:border-[#6338f5]"
          >
            <option value="all">All repos</option>
            {repositories.map((r) => {
              const prCount = getSubmittedCountForRepo(r.id, r.fullName);
              return (
                <option key={r.id} value={r.id}>
                  {r.fullName}
                  {prCount > 0 ? ` · ✓ Submitted (${prCount})` : ''}
                </option>
              );
            })}
          </select>

          <select
            aria-label="Filter by severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            className="h-9 px-2 bg-transparent border-b border-[#c5cceb] focus:outline-none focus:border-[#6338f5]"
          >
            <option value="all">All severities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
            <option value="informational">Informational</option>
          </select>

          <select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="h-9 px-2 bg-transparent border-b border-[#c5cceb] focus:outline-none focus:border-[#6338f5]"
          >
            <option value="all">All categories</option>
            <option value="security">Security</option>
            <option value="bug">Bug</option>
            <option value="dependency">Dependency</option>
            <option value="frontend">Frontend</option>
            <option value="api">API</option>
            <option value="database">Database</option>
            <option value="config">Config</option>
            <option value="documentation">Documentation</option>
            <option value="testing">Testing</option>
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 px-2 bg-transparent border-b border-[#c5cceb] focus:outline-none focus:border-[#6338f5]"
          >
            <option value="all">All statuses</option>
            <option value="submitted">PR Sent · Marked</option>
            <option value="repo_submitted">Repo has submitted PR</option>
            <option value="needs_verification">Needs verification</option>
            <option value="verified">Verified</option>
            <option value="fix_generated">Fix generated</option>
            <option value="false_positive">False positive</option>
            <option value="duplicate">Duplicate</option>
          </select>

          <select
            aria-label="Sort findings"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'severity' | 'confidence' | 'path' | 'recent')}
            className="h-9 px-2 bg-transparent border-b border-[#c5cceb] focus:outline-none focus:border-[#6338f5]"
          >
            <option value="severity">Sort: Severity</option>
            <option value="confidence">Sort: Confidence</option>
            <option value="recent">Sort: Most recent</option>
            <option value="path">Sort: File path</option>
          </select>
        </div>
      </section>

      {/* Open Repo Submission Marker Strip */}
      {!loading && repoSummaryRows.length > 0 && (
        <section className="py-3 border-b border-[#dce0f5] flex items-center gap-4 overflow-x-auto text-[12.5px]">
          <span className="text-[#6f7296] font-semibold shrink-0">Repositories:</span>
          <button
            type="button"
            onClick={() => setRepoFilter('all')}
            className={`pb-0.5 border-b-2 transition-colors whitespace-nowrap ${
              repoFilter === 'all'
                ? 'border-[#6338f5] text-[#4f46e5] font-semibold'
                : 'border-transparent text-[#565878] hover:text-[#17153b]'
            }`}
          >
            All ({findings.length})
          </button>
          {repoSummaryRows.map((row) => {
            const active = repoFilter === row.repoId;
            return (
              <button
                key={row.repoId}
                type="button"
                onClick={() => setRepoFilter(active ? 'all' : row.repoId)}
                className={`inline-flex items-center gap-1.5 pb-0.5 border-b-2 transition-colors whitespace-nowrap ${
                  active
                    ? 'border-[#6338f5] text-[#4f46e5] font-semibold'
                    : 'border-transparent text-[#353759] hover:text-[#17153b]'
                }`}
              >
                <span className="font-mono">{row.fullName}</span>
                {row.submittedPrs > 0 && (
                  <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Submitted ({row.submittedPrs})</span>
                  </span>
                )}
              </button>
            );
          })}
        </section>
      )}

      {error && (
        <div className="py-3 text-[13.5px] text-red-700 border-b border-red-200">{error}</div>
      )}

      {/* Safe triage bar (no bulk publishing!) */}
      {selectedIds.length > 0 && (
        <div className="py-3 border-b border-[#d5dbf2] flex flex-wrap items-center justify-between gap-3 bg-[#6338f5]/[0.07] px-3 -mx-3 text-[13px]">
          <span className="font-medium text-[#17153b] tabular-nums">
            {selectedIds.length} selected (local triage only — never publishes to GitHub)
          </span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void applyBulkTriage('verified')}
              className="text-[#4f46e5] font-semibold hover:underline"
            >
              Mark verified
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void applyBulkTriage('false_positive')}
              className="text-[#565878] hover:text-[#17153b]"
            >
              Mark false positive
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void applyBulkTriage('duplicate')}
              className="text-[#565878] hover:text-[#17153b]"
            >
              Mark duplicate
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <p className="py-12 text-[14px] text-[#6f7296]">Loading findings...</p>
      ) : filtered.length === 0 ? (
        <div className="py-16 max-w-lg">
          <h2 className="text-[19px] font-bold text-[#17153b] mb-2">
            {findings.length === 0 ? 'No findings recorded yet' : 'No findings match your filters'}
          </h2>
          <p className="text-[14px] text-[#565878] mb-5 leading-relaxed">
            {findings.length === 0
              ? 'Run a repository scan to generate real evidence-backed findings from GitHub source files.'
              : 'Adjust your search term or filter selections.'}
          </p>
          {findings.length === 0 && (
            <Link
              href="/repositories"
              prefetch={false}
              className="inline-block px-5 py-2.5 text-[13.5px] font-semibold text-white dc-btn-primary rounded-xl"
            >
              Scan a Repository
            </Link>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#d5dbf2] text-[12px] font-semibold text-[#6f7296]">
                <th className="py-3.5 pr-3 w-8">
                  <input
                    type="checkbox"
                    aria-label="Select all visible findings"
                    checked={selectedIds.length === filtered.length && filtered.length > 0}
                    onChange={(e) =>
                      setSelectedIds(e.target.checked ? filtered.map((f) => f.id) : [])
                    }
                    className="accent-[#6338f5]"
                  />
                </th>
                <th className="py-3.5 pr-4">Finding</th>
                <th className="py-3.5 pr-4">Severity</th>
                <th className="py-3.5 pr-4">Category</th>
                <th className="py-3.5 pr-4">Status</th>
                <th className="py-3.5 text-right">Confidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#dce0f5] text-[13.5px]">
              {filtered.map((f) => {
                const repoPrCount = getSubmittedCountForRepo(f.repoId, f.repoFullName);
                const linkedPr = submittedStats.findingContribMap.get(f.id);
                const isFindingSubmitted = f.status === 'submitted' || Boolean(linkedPr);

                return (
                  <tr key={f.id} className="hover:bg-white/45 transition-colors">
                    <td className="py-4 pr-3 align-top">
                      <input
                        type="checkbox"
                        aria-label={`Select ${f.title}`}
                        checked={selectedIds.includes(f.id)}
                        onChange={() => toggleSelect(f.id)}
                        className="accent-[#6338f5]"
                      />
                    </td>
                    <td className="py-4 pr-4 align-top min-w-[260px]">
                      <Link
                        href={`/findings/${f.id}`}
                        prefetch={false}
                        className="font-semibold text-[#17153b] hover:text-[#4f46e5] transition-colors block"
                      >
                        {f.title}
                      </Link>
                      <div className="text-[12px] text-[#6f7296] font-mono mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="truncate max-w-md">
                          {f.repoFullName} · {f.filePath}:{f.lineStart}
                        </span>
                        {repoPrCount > 0 && (
                          <span className="inline-flex items-center gap-1 font-sans text-[11.5px] font-semibold text-emerald-700">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Repo Submitted ({repoPrCount} PR{repoPrCount === 1 ? '' : 's'})</span>
                          </span>
                        )}
                      </div>
                    </td>
                    <td
                      className={`py-4 pr-4 align-top capitalize font-semibold whitespace-nowrap ${
                        f.severity === 'critical'
                          ? 'text-red-700'
                          : f.severity === 'high'
                          ? 'text-orange-700'
                          : f.severity === 'medium'
                          ? 'text-amber-700'
                          : 'text-[#565878]'
                      }`}
                    >
                      {f.severity}
                    </td>
                    <td className="py-4 pr-4 align-top capitalize text-[#454768] whitespace-nowrap">
                      {f.category}
                    </td>
                    <td className="py-4 pr-4 align-top whitespace-nowrap">
                      {isFindingSubmitted ? (
                        <div className="flex flex-col items-start gap-0.5">
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>
                              PR Sent · Marked{linkedPr?.githubNumber ? ` #${linkedPr.githubNumber}` : ''}
                            </span>
                          </span>
                          {linkedPr && (
                            <div className="flex items-center gap-2 text-[11.5px]">
                              <Link
                                href={`/contributions?selected=${encodeURIComponent(linkedPr.id)}`}
                                prefetch={false}
                                className="text-[#4f46e5] font-medium hover:underline"
                              >
                                View Saved PR
                              </Link>
                              {linkedPr.githubUrl && (
                                <a
                                  href={linkedPr.githubUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-0.5 text-emerald-700 hover:underline"
                                >
                                  <span>GitHub</span>
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-[#565878] capitalize">
                          {f.status.replaceAll('_', ' ')}
                        </span>
                      )}
                    </td>
                    <td className="py-4 align-top text-right tabular-nums text-[#353759] whitespace-nowrap">
                      {Math.round(f.confidence * 100)}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </WorkspaceShell>
  );
}

export default function FindingsPage() {
  return (
    <Suspense fallback={<div className="p-8 text-[14px] text-[#7c8594]">Loading findings...</div>}>
      <FindingsContent />
    </Suspense>
  );
}
