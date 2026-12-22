'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Search } from 'lucide-react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { useApp } from '@/components/providers/app-providers';
import { listFindings, logActivity, updateFinding } from '@/lib/firestore-data';
import type { FindingRecord, FindingStatus } from '@/lib/types';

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
    listFindings(uid)
      .then((rows) => { if (active) setFindings(rows); })
      .catch((err) => { if (active) setError(err instanceof Error ? err.message : 'Failed to load findings.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [uid]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return findings
      .filter((f) => {
        if (severityFilter !== 'all' && f.severity !== severityFilter) return false;
        if (categoryFilter !== 'all' && f.category !== categoryFilter) return false;
        if (statusFilter !== 'all' && f.status !== statusFilter) return false;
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
        return 0; // already sorted by recent
      });
  }, [findings, search, severityFilter, categoryFilter, statusFilter, repoFilter, sortBy]);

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
    <WorkspaceShell title="Findings" breadcrumb="Workspace">
      {/* Compact filter bar — clean bottom hairline, zero nested boxes */}
      <section className="pb-5 border-b border-[#e6e8ec] flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-[#7c8594] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search title, file path, scanner..."
            className="w-full h-9 pl-8 pr-3 text-[13.5px] bg-[#fafbfc] border-b border-[#d2d6dd] focus:border-[#1d4ed8] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-[13px]">
          <select
            aria-label="Filter by repository"
            value={repoFilter}
            onChange={(e) => setRepoFilter(e.target.value)}
            className="h-9 px-2 bg-[#fafbfc] border-b border-[#d2d6dd] focus:outline-none focus:border-[#1d4ed8]"
          >
            <option value="all">All repos</option>
            {repositories.map((r) => (
              <option key={r.id} value={r.id}>{r.fullName}</option>
            ))}
          </select>

          <select
            aria-label="Filter by severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            className="h-9 px-2 bg-[#fafbfc] border-b border-[#d2d6dd] focus:outline-none focus:border-[#1d4ed8]"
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
            className="h-9 px-2 bg-[#fafbfc] border-b border-[#d2d6dd] focus:outline-none focus:border-[#1d4ed8]"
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
            className="h-9 px-2 bg-[#fafbfc] border-b border-[#d2d6dd] focus:outline-none focus:border-[#1d4ed8]"
          >
            <option value="all">All statuses</option>
            <option value="needs_verification">Needs verification</option>
            <option value="verified">Verified</option>
            <option value="fix_generated">Fix generated</option>
            <option value="submitted">PR Sent · Marked</option>
            <option value="false_positive">False positive</option>
            <option value="duplicate">Duplicate</option>
          </select>

          <select
            aria-label="Sort findings"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'severity' | 'confidence' | 'path' | 'recent')}
            className="h-9 px-2 bg-[#fafbfc] border-b border-[#d2d6dd] focus:outline-none focus:border-[#1d4ed8]"
          >
            <option value="severity">Sort: Severity</option>
            <option value="confidence">Sort: Confidence</option>
            <option value="recent">Sort: Most recent</option>
            <option value="path">Sort: File path</option>
          </select>
        </div>
      </section>

      {error && (
        <div className="py-3 text-[13.5px] text-[#b91c1c] border-b border-[#fecaca]">{error}</div>
      )}

      {/* Safe triage bar (no bulk publishing!) */}
      {selectedIds.length > 0 && (
        <div className="py-3 border-b border-[#e6e8ec] flex flex-wrap items-center justify-between gap-3 bg-[#eff4ff] px-3 -mx-3 text-[13px]">
          <span className="font-medium text-[#111318] tabular-nums">
            {selectedIds.length} selected (local triage only — never publishes to GitHub)
          </span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void applyBulkTriage('verified')}
              className="text-[#1d4ed8] font-medium hover:underline"
            >
              Mark verified
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void applyBulkTriage('false_positive')}
              className="text-[#5a6270] hover:text-[#111318]"
            >
              Mark false positive
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void applyBulkTriage('duplicate')}
              className="text-[#5a6270] hover:text-[#111318]"
            >
              Mark duplicate
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <p className="py-10 text-[14px] text-[#7c8594]">Loading findings...</p>
      ) : filtered.length === 0 ? (
        <div className="py-14 max-w-lg">
          <h2 className="text-[18px] font-semibold text-[#111318] mb-2">
            {findings.length === 0 ? 'No findings recorded yet' : 'No findings match your filters'}
          </h2>
          <p className="text-[14px] text-[#5a6270] mb-5">
            {findings.length === 0
              ? 'Run a repository scan to generate real evidence-backed findings from GitHub source files and OSV.dev.'
              : 'Adjust your search term or filter selections.'}
          </p>
          {findings.length === 0 && (
            <Link
              href="/repositories"
              className="inline-block px-4 py-2 text-[13.5px] font-medium text-white bg-[#1d4ed8] rounded-md"
            >
              Go to Repositories
            </Link>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#e6e8ec] text-[12px] font-medium text-[#7c8594]">
                <th className="py-3 pr-3 w-8">
                  <input
                    type="checkbox"
                    aria-label="Select all visible findings"
                    checked={selectedIds.length === filtered.length && filtered.length > 0}
                    onChange={(e) =>
                      setSelectedIds(e.target.checked ? filtered.map((f) => f.id) : [])
                    }
                  />
                </th>
                <th className="py-3 pr-4">Finding</th>
                <th className="py-3 pr-4">Severity</th>
                <th className="py-3 pr-4">Category</th>
                <th className="py-3 pr-4">Status</th>
                <th className="py-3 text-right">Confidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef0f3] text-[13.5px]">
              {filtered.map((f) => (
                <tr key={f.id} className="hover:bg-[#fafbfc] transition-colors">
                  <td className="py-3.5 pr-3 align-top">
                    <input
                      type="checkbox"
                      aria-label={`Select ${f.title}`}
                      checked={selectedIds.includes(f.id)}
                      onChange={() => toggleSelect(f.id)}
                    />
                  </td>
                  <td className="py-3.5 pr-4 align-top min-w-[260px]">
                    <Link
                      href={`/findings/${f.id}`}
                      className="font-medium text-[#111318] hover:text-[#1d4ed8] transition-colors block"
                    >
                      {f.title}
                    </Link>
                    <div className="text-[12px] text-[#7c8594] font-mono mt-0.5 truncate max-w-md">
                      {f.repoFullName} · {f.filePath}:{f.lineStart}
                    </div>
                  </td>
                  <td
                    className={`py-3.5 pr-4 align-top capitalize font-medium whitespace-nowrap ${
                      f.severity === 'critical'
                        ? 'text-[#b91c1c]'
                        : f.severity === 'high'
                        ? 'text-[#c2410c]'
                        : f.severity === 'medium'
                        ? 'text-[#a16207]'
                        : 'text-[#5a6270]'
                    }`}
                  >
                    {f.severity}
                  </td>
                  <td className="py-3.5 pr-4 align-top capitalize text-[#444c58] whitespace-nowrap">
                    {f.category}
                  </td>
                  <td className="py-3.5 pr-4 align-top text-[#5a6270] whitespace-nowrap">
                    {f.status === 'submitted' ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-[11.5px] font-semibold text-emerald-700">
                        PR Sent · Marked
                      </span>
                    ) : (
                      f.status.replaceAll('_', ' ')
                    )}
                  </td>
                  <td className="py-3.5 align-top text-right tabular-nums text-[#353b45] whitespace-nowrap">
                    {Math.round(f.confidence * 100)}%
                  </td>
                </tr>
              ))}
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
