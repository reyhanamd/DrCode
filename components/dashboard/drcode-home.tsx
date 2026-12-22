'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Eye,
  FolderGit2,
  GitBranch,
  GitPullRequest,
  Layers,
  Loader2,
  LogIn,
  Search,
  ShieldAlert,
  Trash2,
  Wrench,
} from 'lucide-react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { ConfirmDeleteModal } from '@/components/common/confirm-delete-modal';
import { useApp } from '@/components/providers/app-providers';
import {
  decodeSectionsFromScan,
  deleteFindingCascade,
  deleteRepositoryCascade,
  formatRelativeTime,
  getUserProfile,
  listContributions,
  listFindings,
  listScans,
  logActivity,
  saveScanSnapshotToFirestore,
  type SectionSummary,
} from '@/lib/firestore-data';
import { getVaultHeaders } from '@/lib/github-vault-client';
import type {
  ContributionRecord,
  FindingRecord,
  RepositoryRecord,
  ScanRecord,
} from '@/lib/types';

const SEVERITY_ORDER: Record<string, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  informational: 1,
};

function severityStyle(severity: string): string {
  switch (severity) {
    case 'critical':
      return 'bg-red-50 text-red-700 border-red-200';
    case 'high':
      return 'bg-orange-50 text-orange-700 border-orange-200';
    case 'medium':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'low':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    default:
      return 'bg-slate-50 text-slate-600 border-slate-200';
  }
}

export function DrCodeHome() {
  const {
    user,
    authReady,
    signIn,
    githubConnected,
    githubUser,
    repositories,
    refreshRepositories,
    activeRepoId,
    setActiveRepoId,
  } = useApp();

  const [repoUrl, setRepoUrl] = useState('');
  const [branchInput, setBranchInput] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanStage, setScanStage] = useState('');
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanNotice, setScanNotice] = useState<string | null>(null);

  const [scans, setScans] = useState<ScanRecord[]>([]);
  const [findings, setFindings] = useState<FindingRecord[]>([]);
  const [contributions, setContributions] = useState<ContributionRecord[]>([]);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [deletingRepoId, setDeletingRepoId] = useState<string | null>(null);
  const [deletingFindingId, setDeletingFindingId] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<
    | { type: 'repo'; repo: RepositoryRecord }
    | { type: 'finding'; finding: FindingRecord }
    | null
  >(null);

  const [severityFilter, setSeverityFilter] = useState('all');
  const [sectionFilter, setSectionFilter] = useState('all');
  const [queryText, setQueryText] = useState('');

  const loadWorkspaceData = useCallback(async (uid: string) => {
    setLoadingWorkspace(true);
    try {
      const [scanRows, findingRows, contribRows] = await Promise.all([
        listScans(uid),
        listFindings(uid),
        listContributions(uid),
      ]);
      setScans(scanRows);
      setFindings(findingRows);
      setContributions(contribRows);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Failed to load workspace data.');
    } finally {
      setLoadingWorkspace(false);
    }
  }, []);

  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    let active = true;
    Promise.all([listScans(uid), listFindings(uid), listContributions(uid)])
      .then(([scanRows, findingRows, contribRows]) => {
        if (!active) return;
        setScans(scanRows);
        setFindings(findingRows);
        setContributions(contribRows);
      })
      .catch((err) => {
        if (active) setScanError(err instanceof Error ? err.message : 'Failed to load workspace data.');
      })
      .finally(() => {
        if (active) setLoadingWorkspace(false);
      });
    return () => {
      active = false;
    };
  }, [uid]);

  const activeRepo: RepositoryRecord | null = useMemo(() => {
    if (repositories.length === 0) return null;
    return repositories.find((r) => r.id === activeRepoId) || repositories[0] || null;
  }, [repositories, activeRepoId]);

  const latestScanForActiveRepo: ScanRecord | null = useMemo(() => {
    if (!activeRepo) return scans[0] || null;
    return scans.find((s) => s.repoId === activeRepo.id) || scans[0] || null;
  }, [activeRepo, scans]);

  const activeSections: SectionSummary[] = useMemo(() => {
    return decodeSectionsFromScan(latestScanForActiveRepo);
  }, [latestScanForActiveRepo]);

  const visibleFindings = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return findings
      .filter((f) => {
        if (activeRepo && f.repoId !== activeRepo.id) return false;
        if (severityFilter !== 'all' && f.severity !== severityFilter) return false;
        if (sectionFilter !== 'all') {
          const topDir = f.filePath.includes('/') ? f.filePath.split('/')[0] : '(root)';
          if (topDir.toLowerCase() !== sectionFilter.toLowerCase() && !f.filePath.toLowerCase().startsWith(sectionFilter.toLowerCase())) {
            return false;
          }
        }
        if (q) {
          const hay = `${f.title} ${f.filePath} ${f.description} ${f.category}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => (SEVERITY_ORDER[b.severity] || 0) - (SEVERITY_ORDER[a.severity] || 0));
  }, [findings, activeRepo, severityFilter, sectionFilter, queryText]);

  const handleScan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      await signIn();
      return;
    }
    const trimmedUrl = repoUrl.trim();
    if (!trimmedUrl) {
      setScanError('Enter a GitHub repository URL or owner/repo shorthand.');
      return;
    }

    setScanning(true);
    setScanError(null);
    setScanNotice(null);
    setScanStage('Fetching repository tree & inspecting every code section...');

    try {
      const profile = await getUserProfile(user.uid).catch(() => null);
      const res = await fetch('/api/scan/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getVaultHeaders() },
        credentials: 'include',
        body: JSON.stringify({
          repoUrl: trimmedUrl,
          branch: branchInput.trim() || undefined,
          maxFiles: profile?.maxFilesPerScan || 35,
          enableOsvScan: profile?.enableOsvScan ?? true,
          enableDocCheck: profile?.enableDocCheck ?? true,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Repository scan failed.');
      }

      setScanStage('Saving scan diagnostics and findings to workspace database...');
      const saved = await saveScanSnapshotToFirestore(user.uid, {
        repoFullName: data.repoFullName,
        branch: data.branch,
        commitSha: data.commitSha,
        totalFiles: data.totalFiles || 0,
        filesAnalyzed: data.filesAnalyzed || 0,
        dependenciesChecked: data.dependenciesChecked || 0,
        detectedTech: data.detectedTech || [],
        unsupportedComponents: data.unsupportedComponents || [],
        sections: data.sections || [],
        scannerSummary: data.scannerSummary || '',
        logs: data.logs || [],
        findings: data.findings || [],
      });

      await logActivity(user.uid, {
        action: 'scan.completed',
        resourceType: 'repository',
        resourceId: saved.repoId,
        summary: `Scanned ${data.repoFullName} (${data.filesAnalyzed} files checked, ${saved.savedFindings.length} problems marked)`,
      });

      const updatedRepos = await refreshRepositories();
      const matched = updatedRepos.find((r) => r.id === saved.repoId);
      setActiveRepoId(matched?.id || saved.repoId);
      await loadWorkspaceData(user.uid);
      setScanNotice(
        `Scanned ${data.repoFullName} (${data.filesAnalyzed} code files checked across ${
          (data.sections || []).filter((s: SectionSummary) => s.filesTotal > 0).length
        } sections) — ${saved.savedFindings.length} problems marked.`
      );
      setRepoUrl('');
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Could not complete repository scan.');
    } finally {
      setScanning(false);
      setScanStage('');
    }
  };

  const handleDeleteRepo = async (repo: RepositoryRecord) => {
    if (!user) return;
    setDeletingRepoId(repo.id);
    setScanError(null);
    try {
      await deleteRepositoryCascade(user.uid, repo.id);
      await logActivity(user.uid, {
        action: 'repository.deleted',
        resourceType: 'repository',
        resourceId: repo.id,
        summary: `Deleted ${repo.fullName} and all linked scan records`,
      });
      await refreshRepositories();
      await loadWorkspaceData(user.uid);
      setConfirmTarget(null);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Failed to delete repository.');
    } finally {
      setDeletingRepoId(null);
    }
  };

  const handleDeleteFinding = async (finding: FindingRecord) => {
    if (!user) return;
    setDeletingFindingId(finding.id);
    setScanError(null);
    try {
      await deleteFindingCascade(user.uid, finding.id);
      setFindings((prev) => prev.filter((f) => f.id !== finding.id));
      setConfirmTarget(null);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Failed to delete finding.');
    } finally {
      setDeletingFindingId(null);
    }
  };

  return (
    <WorkspaceShell
      title="Overview"
      breadcrumb="DrCode Workspace"
      requireAuth={false}
      actions={
        githubConnected && githubUser ? (
          <Link
            href="/integrations"
            className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-[#dfe2f7] text-[12.5px] font-medium text-[#17153b] hover:border-[#6338f5] transition-colors"
          >
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            <span>GitHub: @{githubUser.login}</span>
          </Link>
        ) : (
          <Link
            href="/settings"
            className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-[#dfe2f7] text-[12.5px] font-medium text-[#4f46e5] hover:border-[#6338f5] transition-colors"
          >
            <span>Configure GitHub Auth</span>
          </Link>
        )
      }
    >
      {/* Hero Banner with smooth feathered anime illustration */}
      <section className="dc-card rounded-3xl relative overflow-hidden p-6 sm:p-8 mb-6">
        {/* Blended decorative hero artwork on the right with smooth transparency mask */}
        <div
          aria-hidden="true"
          className="pointer-events-none hidden md:block absolute inset-y-0 right-0 w-[340px] lg:w-[410px] select-none overflow-hidden"
          style={{
            WebkitMaskImage:
              'linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.32) 26%, rgba(0,0,0,0.78) 65%, rgba(0,0,0,0.45) 100%)',
            maskImage:
              'linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.32) 26%, rgba(0,0,0,0.78) 65%, rgba(0,0,0,0.45) 100%)',
          }}
        >
          <Image
            src="/assets/drcode/hero-art.png"
            alt=""
            fill
            sizes="(min-width: 1024px) 410px, 340px"
            priority
            className="object-cover object-top opacity-65 mix-blend-multiply"
            referrerPolicy="no-referrer"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-white/75 via-transparent to-white/40" />
        </div>

        <div className="relative z-10 max-w-2xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-[#eef0fb] border border-[#dce0f7] text-[12px] font-semibold text-[#4f46e5] mb-3">
            <span>Full-Repo Audit, Code Repair &amp; Automated Pull Requests</span>
          </div>
          <h2 className="text-[24px] sm:text-[30px] font-bold tracking-tight text-[#17153b] leading-tight">
            Scan every code section, fix manually or with AI, and push clean PRs
          </h2>
          <p className="text-[14.5px] text-[#565878] mt-2.5 leading-relaxed">
            Paste any public GitHub repository to audit files across your codebase without needing a token to browse. Sign in to save results, repair any issue on its dedicated Fix &amp; Push page, and let DrCode open the branch, commit, and Pull Request automatically.
          </p>

          {/* Authenticated Search/Scan Form */}
          {authReady && !user ? (
            <div className="mt-6 p-4 rounded-2xl bg-[#f5f6ff]/90 border border-[#dfe2f7] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="text-[14px] font-semibold text-[#17153b]">
                  Sign in required before scanning repositories
                </div>
                <p className="text-[12.5px] text-[#565878] mt-0.5">
                  Sign in with Google so every scanned repository, marked problem, and push record persists to your workspace.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void signIn()}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl dc-btn-primary text-white text-[13.5px] font-semibold shrink-0"
              >
                <LogIn className="w-4 h-4" />
                <span>Sign in with Google</span>
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => void handleScan(e)} className="mt-6 space-y-3">
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#7c80a6] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={repoUrl}
                    onChange={(e) => setRepoUrl(e.target.value)}
                    placeholder="https://github.com/owner/repo or owner/repo"
                    disabled={scanning}
                    className="w-full h-11 pl-10 pr-4 rounded-xl bg-white border border-[#d7dbf2] text-[14px] text-[#17153b] placeholder:text-[#8b8fb3] focus:outline-none focus:border-[#6338f5]"
                  />
                </div>
                <div className="sm:w-36 relative">
                  <GitBranch className="w-4 h-4 text-[#7c80a6] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={branchInput}
                    onChange={(e) => setBranchInput(e.target.value)}
                    placeholder="Branch (auto)"
                    disabled={scanning}
                    className="w-full h-11 pl-9 pr-3 rounded-xl bg-white border border-[#d7dbf2] text-[13.5px] text-[#17153b] placeholder:text-[#8b8fb3] focus:outline-none focus:border-[#6338f5]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={scanning}
                  className="h-11 px-5 rounded-xl dc-btn-primary text-white text-[13.5px] font-semibold inline-flex items-center justify-center gap-2 shrink-0 disabled:opacity-60"
                >
                  {scanning ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Scanning...</span>
                    </>
                  ) : (
                    <>
                      <span>Scan Repository</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
              {scanStage && (
                <p className="text-[12.5px] text-[#4f46e5] font-medium flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{scanStage}</span>
                </p>
              )}
            </form>
          )}
        </div>
      </section>

      {scanError && (
        <div
          role="alert"
          className="mb-5 px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-[13.5px] text-red-800"
        >
          {scanError}
        </div>
      )}

      {scanNotice && (
        <div className="mb-5 px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-[13.5px] text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{scanNotice}</span>
        </div>
      )}

      {user && (
        <>
          {/* Compact Workspace Metrics */}
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
            <div className="dc-card rounded-2xl p-4">
              <div className="flex items-center justify-between text-[12px] font-medium text-[#6f7296]">
                <span>Scanned Repositories</span>
                <FolderGit2 className="w-4 h-4 text-[#6338f5]" />
              </div>
              <div className="text-[24px] font-bold text-[#17153b] mt-1 tabular-nums">
                {repositories.length}
              </div>
            </div>
            <div className="dc-card rounded-2xl p-4">
              <div className="flex items-center justify-between text-[12px] font-medium text-[#6f7296]">
                <span>Marked Problems</span>
                <ShieldAlert className="w-4 h-4 text-[#6338f5]" />
              </div>
              <div className="text-[24px] font-bold text-[#17153b] mt-1 tabular-nums">
                {findings.length}
              </div>
            </div>
            <div className="dc-card rounded-2xl p-4">
              <div className="flex items-center justify-between text-[12px] font-medium text-[#6f7296]">
                <span>Active Repo Issues</span>
                <AlertTriangle className="w-4 h-4 text-[#6338f5]" />
              </div>
              <div className="text-[24px] font-bold text-[#17153b] mt-1 tabular-nums">
                {visibleFindings.length}
              </div>
            </div>
            <div className="dc-card rounded-2xl p-4">
              <div className="flex items-center justify-between text-[12px] font-medium text-[#6f7296]">
                <span>PRs Pushed</span>
                <GitPullRequest className="w-4 h-4 text-[#6338f5]" />
              </div>
              <div className="text-[24px] font-bold text-[#17153b] mt-1 tabular-nums">
                {contributions.filter((c) => c.status === 'submitted').length}
              </div>
            </div>
          </section>

          {/* Saved Repositories & Active Section Coverage */}
          {repositories.length === 0 && !loadingWorkspace ? (
            <section className="dc-card rounded-3xl p-8 text-center">
              <div className="w-28 h-28 mx-auto rounded-2xl overflow-hidden bg-[#f5f6ff] border border-[#e2e5f8] flex items-center justify-center mb-4">
                <Image
                  src="/assets/drcode/sleeping-cat.png"
                  alt="No repositories scanned yet"
                  width={104}
                  height={104}
                  className="object-cover"
                  referrerPolicy="no-referrer"
                />
              </div>
              <h3 className="text-[18px] font-bold text-[#17153b]">
                No repositories scanned yet
              </h3>
              <p className="text-[13.5px] text-[#565878] max-w-md mx-auto mt-1.5">
                Enter any GitHub URL above to strictly scan every section of its codebase and list actionable findings.
              </p>
            </section>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
              {/* Left Column: Saved Repositories & Section Breakdown */}
              <div className="xl:col-span-4 space-y-5">
                <div className="dc-card rounded-2xl p-5">
                  <div className="flex items-center justify-between mb-3.5">
                    <h3 className="text-[15px] font-bold text-[#17153b]">Saved Repositories</h3>
                    <Link
                      href="/repositories"
                      className="text-[12.5px] font-medium text-[#4f46e5] hover:underline"
                    >
                      View all
                    </Link>
                  </div>
                  <div className="space-y-2.5">
                    {repositories.map((repo) => {
                      const isSelected = activeRepo?.id === repo.id;
                      const repoFindingCount = findings.filter((f) => f.repoId === repo.id).length;
                      return (
                        <div
                          key={repo.id}
                          className={`p-3 rounded-xl border transition-all ${
                            isSelected
                              ? 'bg-[#f4f5ff] border-[#6338f5]'
                              : 'bg-white border-[#e4e6f6] hover:border-[#c9cef0]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setActiveRepoId(repo.id)}
                              className="text-left min-w-0 flex-1"
                            >
                              <div className="text-[13.5px] font-semibold text-[#17153b] truncate">
                                {repo.fullName}
                              </div>
                              <div className="text-[11.5px] text-[#6f7296] mt-0.5 flex flex-wrap items-center gap-x-2">
                                <span>{repo.defaultBranch}</span>
                                <span>·</span>
                                <span className="tabular-nums">{repoFindingCount} problems</span>
                                {repo.lastScanAt && (
                                  <>
                                    <span>·</span>
                                    <span>{formatRelativeTime(repo.lastScanAt)}</span>
                                  </>
                                )}
                              </div>
                            </button>
                            <div className="flex items-center gap-1 shrink-0">
                              <Link
                                href={`/preview?url=${encodeURIComponent(repo.htmlUrl)}`}
                                title="Browse & preview repository"
                                className="p-1.5 rounded-lg text-[#565878] hover:text-[#4f46e5] hover:bg-[#eef0fb]"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </Link>
                              <button
                                type="button"
                                disabled={deletingRepoId === repo.id}
                                onClick={() => setConfirmTarget({ type: 'repo', repo })}
                                title="Delete repository and all saved findings"
                                aria-label={`Delete ${repo.fullName}`}
                                className="p-1.5 rounded-lg text-[#8386a6] hover:text-red-600 hover:bg-red-50 disabled:opacity-50"
                              >
                                {deletingRepoId === repo.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Trash2 className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {activeSections.length > 0 && (
                  <div className="dc-card rounded-2xl p-5">
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-2">
                        <Layers className="w-4 h-4 text-[#6338f5]" />
                        <h3 className="text-[15px] font-bold text-[#17153b]">
                          Checked Sections
                        </h3>
                      </div>
                      {sectionFilter !== 'all' && (
                        <button
                          type="button"
                          onClick={() => setSectionFilter('all')}
                          className="text-[12px] font-medium text-[#4f46e5] hover:underline"
                        >
                          Clear filter
                        </button>
                      )}
                    </div>
                    <div className="space-y-2">
                      {activeSections.map((sec) => {
                        const selected = sectionFilter === sec.section;
                        return (
                          <button
                            key={sec.section}
                            type="button"
                            onClick={() =>
                              setSectionFilter((prev) => (prev === sec.section ? 'all' : sec.section))
                            }
                            className={`w-full flex items-center justify-between px-3 py-2 rounded-xl border text-left text-[12.5px] transition-colors ${
                              selected
                                ? 'bg-[#eef0ff] border-[#6338f5] text-[#17153b]'
                                : 'bg-[#fafbff] border-[#e6e8f8] text-[#454768] hover:border-[#c9cef0]'
                            }`}
                          >
                            <span className="font-mono truncate pr-2">{sec.section}</span>
                            <span className="tabular-nums shrink-0 text-[11.5px] text-[#6f7296]">
                              {sec.filesChecked}/{sec.filesTotal} files ·{' '}
                              <strong className="text-[#17153b]">{sec.issuesCount}</strong> issues
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Right Column: Marked Problems List with Fix & Push Entry */}
              <div className="xl:col-span-8">
                <div className="dc-card rounded-2xl p-5 sm:p-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#e4e6f6]">
                    <div>
                      <h3 className="text-[16px] font-bold text-[#17153b]">
                        {activeRepo
                          ? `Marked Problems · ${activeRepo.fullName}`
                          : 'All Marked Problems'}
                      </h3>
                      {latestScanForActiveRepo?.scannerSummary && (
                        <p className="text-[12.5px] text-[#565878] mt-1">
                          {latestScanForActiveRepo.scannerSummary}
                        </p>
                      )}
                    </div>
                    {activeRepo && (
                      <Link
                        href={`/repositories/${activeRepo.id}`}
                        className="text-[12.5px] font-semibold text-[#4f46e5] hover:underline shrink-0"
                      >
                        Full Repository Details →
                      </Link>
                    )}
                  </div>

                  {/* Filters */}
                  <div className="flex flex-col sm:flex-row gap-2.5 py-4 border-b border-[#eef0fb]">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-[#8386a6] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="search"
                        value={queryText}
                        onChange={(e) => setQueryText(e.target.value)}
                        placeholder="Filter problems by title, file path, or rule..."
                        className="w-full h-9 pl-8 pr-3 rounded-xl bg-[#f7f8fe] border border-[#e2e5f8] text-[13px] text-[#17153b] focus:outline-none focus:border-[#6338f5]"
                      />
                    </div>
                    <select
                      aria-label="Filter problems by severity"
                      value={severityFilter}
                      onChange={(e) => setSeverityFilter(e.target.value)}
                      className="h-9 px-3 rounded-xl bg-[#f7f8fe] border border-[#e2e5f8] text-[13px] text-[#17153b] focus:outline-none focus:border-[#6338f5]"
                    >
                      <option value="all">All Severities</option>
                      <option value="critical">Critical</option>
                      <option value="high">High</option>
                      <option value="medium">Medium</option>
                      <option value="low">Low</option>
                      <option value="informational">Informational</option>
                    </select>
                  </div>

                  {loadingWorkspace ? (
                    <div className="py-12 text-center text-[13.5px] text-[#6f7296] flex items-center justify-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Loading marked problems...</span>
                    </div>
                  ) : visibleFindings.length === 0 ? (
                    <div className="py-12 text-center">
                      <p className="text-[14px] font-medium text-[#17153b]">
                        No problems match your current view.
                      </p>
                      <p className="text-[12.5px] text-[#6f7296] mt-1">
                        Clear active filters or scan another branch/repository above.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-[#eef0fb]">
                      {visibleFindings.map((f) => {
                        const linkedPr = contributions.find(
                          (c) => c.findingId === f.id && c.status === 'submitted'
                        );
                        const isSent = f.status === 'submitted' || Boolean(linkedPr);
                        return (
                          <div
                            key={f.id}
                            className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2 mb-1">
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold uppercase tracking-wide ${severityStyle(
                                    f.severity
                                  )}`}
                                >
                                  {f.severity}
                                </span>
                                <span className="text-[11.5px] font-medium text-[#565878] capitalize">
                                  {f.category}
                                </span>
                                <span className="text-[11.5px] text-[#8386a6]">·</span>
                                {isSent ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-700">
                                    <CheckCircle2 className="w-3 h-3" />
                                    <span>
                                      PR Sent{linkedPr?.githubNumber ? ` #${linkedPr.githubNumber}` : ''}
                                    </span>
                                  </span>
                                ) : (
                                  <span className="text-[11.5px] text-[#6f7296] capitalize">
                                    {f.status.replaceAll('_', ' ')}
                                  </span>
                                )}
                              </div>

                              <Link
                                href={`/fix/${f.id}`}
                                className="text-[14.5px] font-semibold text-[#17153b] hover:text-[#4f46e5] transition-colors block"
                              >
                                {f.title}
                              </Link>
                              <div className="text-[12px] font-mono text-[#6f7296] mt-0.5 truncate">
                                {f.filePath}
                                {f.lineStart > 0 ? `:${f.lineStart}` : ''}
                              </div>
                              <p className="text-[13px] text-[#565878] mt-1.5 line-clamp-2">
                                {f.description}
                              </p>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {linkedPr && (
                                <Link
                                  href={`/contributions?selected=${encodeURIComponent(linkedPr.id)}`}
                                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-[12px] font-semibold whitespace-nowrap hover:bg-emerald-100"
                                >
                                  <span>Saved PR</span>
                                </Link>
                              )}
                              <Link
                                href={`/fix/${f.id}`}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl dc-btn-primary text-white text-[12.5px] font-semibold whitespace-nowrap"
                              >
                                <Wrench className="w-3.5 h-3.5" />
                                <span>{isSent ? 'Open Fix' : 'Fix & Push'}</span>
                              </Link>
                              <button
                                type="button"
                                disabled={deletingFindingId === f.id}
                                onClick={() => setConfirmTarget({ type: 'finding', finding: f })}
                                title="Delete finding"
                                aria-label={`Delete finding ${f.title}`}
                                className="p-2 rounded-xl border border-[#e4e6f6] text-[#8386a6] hover:text-red-600 hover:border-red-200 hover:bg-red-50 disabled:opacity-50"
                              >
                                {deletingFindingId === f.id ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  <Trash2 className="w-4 h-4" />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {contributions.length > 0 && (
                  <div className="dc-card rounded-2xl p-5 sm:p-6 mt-6">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 border-b border-[#e4e6f6]">
                      <div className="flex items-center gap-2">
                        <GitPullRequest className="w-4 h-4 text-emerald-600" />
                        <h3 className="text-[15.5px] font-bold text-[#17153b]">
                          Marked PR Contributions ({contributions.length})
                        </h3>
                      </div>
                      <Link
                        href="/contributions"
                        className="text-[12.5px] font-semibold text-[#4f46e5] hover:underline"
                      >
                        View All Fix Code &amp; Descriptions →
                      </Link>
                    </div>
                    <div className="divide-y divide-[#eef0fb]">
                      {contributions.slice(0, 5).map((c) => (
                        <div
                          key={c.id}
                          className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2 text-[11.5px] mb-1">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-semibold uppercase tracking-wide ${
                                  c.status === 'submitted'
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                    : 'bg-indigo-50 border-indigo-200 text-indigo-700'
                                }`}
                              >
                                {c.status === 'submitted' && <CheckCircle2 className="w-3 h-3" />}
                                <span>{c.status === 'submitted' ? 'PR Sent · Marked' : c.status}</span>
                              </span>
                              <span className="font-mono text-[#4f46e5]">{c.repoFullName}</span>
                              <span className="text-[#6f7296]">{formatRelativeTime(c.createdAt)}</span>
                            </div>
                            <Link
                              href={`/contributions?selected=${encodeURIComponent(c.id)}`}
                              className="text-[14px] font-semibold text-[#17153b] hover:text-[#4f46e5] block truncate"
                            >
                              {c.title}
                            </Link>
                            {c.body && (
                              <p className="text-[12.5px] text-[#565878] line-clamp-1 mt-0.5">
                                {c.body.replace(/[#*`>_]/g, '')}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Link
                              href={`/contributions?selected=${encodeURIComponent(c.id)}`}
                              className="px-3 py-1.5 rounded-lg bg-[#f5f6ff] border border-[#dfe2f7] text-[12px] font-semibold text-[#17153b] hover:border-[#6338f5]"
                            >
                              Fix Code &amp; Description
                            </Link>
                            {c.githubUrl && (
                              <a
                                href={c.githubUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[12px] font-semibold text-emerald-800 hover:bg-emerald-100"
                              >
                                <span>#{c.githubNumber || 'PR'}</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      <ConfirmDeleteModal
        open={Boolean(confirmTarget)}
        title={
          confirmTarget?.type === 'repo'
            ? 'Delete repository and all saved data?'
            : 'Delete this finding permanently?'
        }
        description={
          confirmTarget?.type === 'repo'
            ? 'This permanently removes the repository along with its scans, findings, and repair records from your database.'
            : 'This permanently removes the finding and any linked repair history from your database.'
        }
        itemName={
          confirmTarget?.type === 'repo'
            ? confirmTarget.repo.fullName
            : confirmTarget?.type === 'finding'
            ? `${confirmTarget.finding.title} (${confirmTarget.finding.filePath})`
            : undefined
        }
        confirmLabel={
          confirmTarget?.type === 'repo' ? 'Yes, Delete Repository' : 'Yes, Delete Finding'
        }
        busy={
          confirmTarget?.type === 'repo'
            ? deletingRepoId === confirmTarget.repo.id
            : confirmTarget?.type === 'finding'
            ? deletingFindingId === confirmTarget.finding.id
            : false
        }
        onConfirm={() => {
          if (!confirmTarget) return;
          if (confirmTarget.type === 'repo') {
            return handleDeleteRepo(confirmTarget.repo);
          }
          return handleDeleteFinding(confirmTarget.finding);
        }}
        onCancel={() => setConfirmTarget(null)}
      />
    </WorkspaceShell>
  );
}
