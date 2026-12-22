'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, ExternalLink, FileCode2, Folder, Play } from 'lucide-react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { useApp } from '@/components/providers/app-providers';
import {
  createFinding,
  createScan,
  formatRelativeTime,
  getRepository,
  listFindings,
  listScans,
  logActivity,
  updateRepository,
  updateScan,
} from '@/lib/firestore-data';
import { getVaultHeaders } from '@/lib/github-vault-client';
import type { FindingRecord, RepoTreeItem, RepositoryRecord, ScanRecord } from '@/lib/types';

export default function RepositoryDetailPage() {
  const params = useParams<{ id: string }>();
  const repoId = params?.id || '';
  const { user, setActiveRepoId } = useApp();

  const [repo, setRepo] = useState<RepositoryRecord | null>(null);
  const [branches, setBranches] = useState<Array<{ name: string; sha: string }>>([]);
  const [selectedBranch, setSelectedBranch] = useState<string>('');
  const [tree, setTree] = useState<RepoTreeItem[]>([]);
  const [detectedTech, setDetectedTech] = useState<string[]>([]);
  const [unsupported, setUnsupported] = useState<string[]>([]);
  const [previewInfo, setPreviewInfo] = useState<{ supported: boolean; reason: string; detectedRuntime: string } | null>(null);
  const [scans, setScans] = useState<ScanRecord[]>([]);
  const [findings, setFindings] = useState<FindingRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [scanStage, setScanStage] = useState<string>('');
  const [liveLogs, setLiveLogs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [fileFilter, setFileFilter] = useState('');
  const [activeTab, setActiveTab] = useState<'overview' | 'architecture' | 'files' | 'scans'>('overview');
  const [architecture, setArchitecture] = useState<{
    uniqueImports: number;
    topImports: Array<{ name: string; count: number }>;
    apiRoutes: Array<{ method: string; path: string; filePath: string; line: number }>;
    databaseModels: Array<{ name: string; orm: string; filePath: string; line: number }>;
    testFiles: string[];
    symbolsSample: Array<{ name: string; kind: string; filePath: string; line: number }>;
  } | null>(null);

  const loadSnapshot = useCallback(
    async (branchOverride?: string) => {
      if (!user || !repoId) return;
      setLoading(true);
      setError(null);
      try {
        const record = await getRepository(repoId);
        if (!record) {
          setError('Repository not found in your workspace.');
          setLoading(false);
          return;
        }
        setRepo(record);
        setActiveRepoId(record.id);
        const branch = branchOverride || record.defaultBranch;
        setSelectedBranch(branch);

        const [ghRes, scanRows, findingRows] = await Promise.all([
          fetch(`/api/github/repo?url=${encodeURIComponent(record.htmlUrl)}&branch=${encodeURIComponent(branch)}`, {
            credentials: 'include',
            headers: getVaultHeaders(),
          }),
          listScans(user.uid, record.id),
          listFindings(user.uid, record.id),
        ]);

        if (ghRes.ok) {
          const data = await ghRes.json();
          setBranches(data.branches || []);
          setTree(data.tree || []);
          setDetectedTech(data.detectedTech || []);
          setUnsupported(data.unsupportedComponents || []);
          setPreviewInfo(data.previewSupport || null);
        } else {
          const errData = await ghRes.json().catch(() => ({}));
          setError(errData.error || 'Could not refresh live GitHub snapshot.');
        }

        setScans(scanRows);
        setFindings(findingRows);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load repository.');
      } finally {
        setLoading(false);
      }
    },
    [user, repoId, setActiveRepoId]
  );

  const uid = user?.uid;
  useEffect(() => {
    if (!uid || !repoId) return;
    let active = true;
    getRepository(repoId)
      .then(async (record) => {
        if (!active) return;
        if (!record) {
          setError('Repository not found in your workspace.');
          setLoading(false);
          return;
        }
        setRepo(record);
        setActiveRepoId(record.id);
        const branch = record.defaultBranch;
        setSelectedBranch(branch);

        const [ghRes, scanRows, findingRows] = await Promise.all([
          fetch(`/api/github/repo?url=${encodeURIComponent(record.htmlUrl)}&branch=${encodeURIComponent(branch)}`, {
            credentials: 'include',
            headers: getVaultHeaders(),
          }),
          listScans(uid, record.id),
          listFindings(uid, record.id),
        ]);
        if (!active) return;

        if (ghRes.ok) {
          const data = await ghRes.json();
          if (!active) return;
          setBranches(data.branches || []);
          setTree(data.tree || []);
          setDetectedTech(data.detectedTech || []);
          setUnsupported(data.unsupportedComponents || []);
          setPreviewInfo(data.previewSupport || null);
        } else {
          const errData = await ghRes.json().catch(() => ({}));
          if (!active) return;
          setError(errData.error || 'Could not refresh live GitHub snapshot.');
        }

        setScans(scanRows);
        setFindings(findingRows);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load repository.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [uid, repoId, setActiveRepoId]);

  const handleRunScan = async () => {
    if (!user || !repo) return;
    setScanning(true);
    setError(null);
    setScanStage('Creating scan snapshot...');
    setLiveLogs([`Starting real repository scan for ${repo.fullName}@${selectedBranch || repo.defaultBranch}`]);

    let scanId = '';
    try {
      scanId = await createScan(user.uid, {
        repoId: repo.id,
        repoFullName: repo.fullName,
        branch: selectedBranch || repo.defaultBranch,
        commitSha: repo.commitSha,
        status: 'running',
        filesAnalyzed: 0,
        totalFiles: repo.fileCount,
        findingsCount: 0,
        detectedTech,
        unsupportedComponents: unsupported,
        logs: ['Scan job initialized against GitHub snapshot.'],
      });

      setScanStage('Fetching prioritized files, running static rules & querying OSV.dev...');
      const res = await fetch('/api/scan/run', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...getVaultHeaders() },
        body: JSON.stringify({
          repoUrl: repo.htmlUrl,
          branch: selectedBranch || repo.defaultBranch,
          maxFiles: 120,
          enableOsvScan: true,
          enableDocCheck: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        await updateScan(scanId, {
          status: 'failed',
          scannerSummary: data.error || 'Scan failed.',
          logs: [...(liveLogs || []), `Error: ${data.error || 'Unknown error'}`],
        });
        setError(data.error || 'Scan failed.');
        return;
      }

      setLiveLogs(data.logs || []);
      if (data.architecture) setArchitecture(data.architecture);
      setScanStage(`Saving ${data.findings.length} evidence-backed findings...`);

      for (const draft of data.findings) {
        await createFinding(user.uid, {
          repoId: repo.id,
          repoFullName: repo.fullName,
          scanId,
          commitSha: data.commitSha,
          title: draft.title,
          category: draft.category,
          severity: draft.severity,
          confidence: draft.confidence,
          status: 'needs_verification',
          filePath: draft.filePath,
          lineStart: draft.lineStart,
          lineEnd: draft.lineEnd,
          description: draft.description,
          codeSnippet: draft.codeSnippet,
          rootCause: draft.rootCause,
          evidence: draft.evidence,
          reproductionSteps: draft.reproductionSteps,
          potentialImpact: draft.potentialImpact,
          suggestedFix: draft.suggestedFix,
          scanner: draft.scanner,
          ruleId: draft.ruleId,
        });
      }

      await updateScan(scanId, {
        status: 'completed',
        filesAnalyzed: data.filesAnalyzed,
        totalFiles: data.totalFiles,
        findingsCount: data.findings.length,
        dependenciesChecked: data.dependenciesChecked,
        detectedTech: data.detectedTech,
        unsupportedComponents: data.unsupportedComponents,
        scannerSummary: data.scannerSummary,
        logs: data.logs,
      });

      await updateRepository(repo.id, {
        commitSha: data.commitSha,
        fileCount: data.totalFiles,
        lastScanAt: new Date().toISOString(),
      });

      await logActivity(user.uid, {
        action: 'scan.completed',
        resourceType: 'scan',
        resourceId: scanId,
        summary: `Scanned ${repo.fullName}: ${data.filesAnalyzed} files, ${data.findings.length} findings`,
      });

      setScanStage('');
      await loadSnapshot(selectedBranch || repo.defaultBranch);
    } catch (err) {
      if (scanId) {
        await updateScan(scanId, {
          status: 'failed',
          scannerSummary: err instanceof Error ? err.message : 'Scan failed.',
        }).catch(() => {});
      }
      setError(err instanceof Error ? err.message : 'Scan execution failed.');
    } finally {
      setScanning(false);
    }
  };

  const filteredTree = tree.filter((item) =>
    item.path.toLowerCase().includes(fileFilter.trim().toLowerCase())
  );

  return (
    <WorkspaceShell
      title={repo?.fullName || 'Repository analysis'}
      breadcrumb="Repositories"
      actions={
        repo && (
          <button
            type="button"
            onClick={() => void handleRunScan()}
            disabled={scanning}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-[13px] font-semibold text-white dc-btn-primary rounded-xl transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{scanning ? 'Scanning...' : 'Run Full Scan'}</span>
          </button>
        )
      }
    >
      <div className="mb-5">
        <Link href="/repositories" prefetch={false} className="inline-flex items-center gap-1.5 text-[13px] text-[#565878] hover:text-[#17153b]">
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>All repositories</span>
        </Link>
      </div>

      {error && (
        <div className="mb-6 pb-4 border-b border-red-200 text-[13.5px] text-red-700">{error}</div>
      )}

      {loading && !repo ? (
        <p className="py-10 text-[14px] text-[#6f7296]">Fetching live repository metadata...</p>
      ) : repo ? (
        <>
          {/* Header Metadata — flat open layout */}
          <section className="pb-6 border-b border-[#d5dbf2] flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-[24px] font-bold tracking-tight text-[#17153b]">{repo.fullName}</h2>
                <a
                  href={repo.htmlUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#6f7296] hover:text-[#17153b]"
                  aria-label="Open on GitHub"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
              </div>
              {repo.description && (
                <p className="text-[14.5px] text-[#565878] mt-1.5 max-w-2xl">{repo.description}</p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-[#565878] tabular-nums">
                <span className="font-mono">{repo.commitSha.slice(0, 7)}</span>
                <span aria-hidden="true">·</span>
                <span>{repo.fileCount} files</span>
                <span aria-hidden="true">·</span>
                <span>{findings.length} recorded findings</span>
                <span aria-hidden="true">·</span>
                <span>{repo.visibility}</span>
                {repo.primaryLanguage && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{repo.primaryLanguage}</span>
                  </>
                )}
              </div>
            </div>

            {branches.length > 0 && (
              <div className="shrink-0">
                <label htmlFor="branch-select" className="block text-[11.5px] text-[#6f7296] mb-1">
                  Branch
                </label>
                <select
                  id="branch-select"
                  value={selectedBranch}
                  onChange={(e) => {
                    setSelectedBranch(e.target.value);
                    void loadSnapshot(e.target.value);
                  }}
                  className="text-[13px] font-mono bg-transparent border-b border-[#c9d0ec] py-1.5 pr-6 text-[#17153b] focus:outline-none focus:border-[#6338f5]"
                >
                  {branches.map((b) => (
                    <option key={b.name} value={b.name}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </section>

          {/* Active scan progress */}
          {(scanning || liveLogs.length > 0) && (
            <section className="py-5 border-b border-[#d5dbf2] bg-white/40 px-4 -mx-4">
              <div className="text-[13px] font-semibold text-[#17153b] mb-2">
                {scanning ? scanStage : 'Latest scan execution log'}
              </div>
              <div className="font-mono text-[12px] text-[#454768] space-y-1 max-h-48 overflow-y-auto">
                {liveLogs.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </div>
            </section>
          )}

          {/* Underline tabs */}
          <div className="flex items-center gap-6 border-b border-[#d5dbf2] mt-4 overflow-x-auto">
            {[
              { id: 'overview', label: 'Analysis summary' },
              { id: 'architecture', label: 'Architecture & tests' },
              { id: 'files', label: `File inventory (${tree.length})` },
              { id: 'scans', label: `Scan history (${scans.length})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id as 'overview' | 'architecture' | 'files' | 'scans')}
                className={`py-3 text-[13.5px] font-semibold border-b-2 -mb-px transition-colors whitespace-nowrap ${
                  activeTab === t.id
                    ? 'border-[#6338f5] text-[#4f46e5]'
                    : 'border-transparent text-[#565878] hover:text-[#17153b]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {activeTab === 'overview' && (
            <div className="py-8 grid grid-cols-1 lg:grid-cols-12 gap-12">
              <div className="lg:col-span-7">
                <div className="flex items-baseline justify-between pb-3 border-b border-[#d5dbf2]">
                  <h3 className="text-[16px] font-bold text-[#17153b]">Latest findings</h3>
                  <Link href={`/findings?repo=${repo.id}`} prefetch={false} className="text-[13px] font-semibold text-[#4f46e5] hover:underline">
                    Open all findings
                  </Link>
                </div>
                {findings.length === 0 ? (
                  <p className="py-8 text-[14px] text-[#6f7296]">
                    No findings recorded yet. Click Run Full Scan to analyze real files and dependencies.
                  </p>
                ) : (
                  <div className="divide-y divide-[#d5dbf2]">
                    {findings.slice(0, 12).map((f) => (
                      <Link
                        key={f.id}
                        href={`/findings/${f.id}`}
                        prefetch={false}
                        className="py-3.5 block hover:bg-white/45 -mx-2 px-2 rounded-lg transition-colors"
                      >
                        <div className="text-[14.5px] font-semibold text-[#17153b]">{f.title}</div>
                        <div className="mt-1 text-[12.5px] text-[#6f7296] flex flex-wrap gap-x-2">
                          <span className={
                            f.severity === 'critical'
                              ? 'text-red-700 font-semibold'
                              : f.severity === 'high'
                              ? 'text-amber-700 font-semibold'
                              : 'text-[#565878]'
                          }>
                            {f.severity}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{f.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{f.filePath}:{f.lineStart}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{Math.round(f.confidence * 100)}% confidence</span>
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </div>

              <div className="lg:col-span-5 space-y-8">
                <div>
                  <h3 className="text-[15px] font-bold text-[#17153b] pb-2 border-b border-[#d5dbf2]">
                    Detected technologies
                  </h3>
                  <p className="pt-3 text-[14px] text-[#454768]">
                    {detectedTech.length > 0 ? detectedTech.join(' · ') : 'No manifests detected yet.'}
                  </p>
                </div>

                <div>
                  <h3 className="text-[15px] font-bold text-[#17153b] pb-2 border-b border-[#d5dbf2]">
                    Preview runtime compatibility
                  </h3>
                  <p className="pt-3 text-[14px] text-[#454768] leading-relaxed">
                    {previewInfo
                      ? `${previewInfo.detectedRuntime} — ${previewInfo.reason}`
                      : 'Checking runtime files...'}
                  </p>
                  <div className="mt-3 flex gap-4 text-[13px] font-semibold">
                    <Link href={`/workspace?repo=${repo.id}`} prefetch={false} className="text-[#4f46e5] hover:underline">
                      Open Code Workspace
                    </Link>
                    <Link href={`/preview?repo=${repo.id}`} prefetch={false} className="text-[#4f46e5] hover:underline">
                      Open Browser Preview
                    </Link>
                  </div>
                </div>

                {unsupported.length > 0 && (
                  <div>
                    <h3 className="text-[15px] font-bold text-[#17153b] pb-2 border-b border-[#d5dbf2]">
                      Unsupported execution components
                    </h3>
                    <ul className="pt-3 space-y-2 text-[13.5px] text-amber-800">
                      {unsupported.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'architecture' && (
            <div className="py-8 space-y-10">
              {!architecture ? (
                <p className="text-[14px] text-[#6f7296]">
                  Run Full Scan in this session to extract real API routes, database models, module imports, symbols, and discovered test files.
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-12">
                    <div>
                      <h3 className="text-[15px] font-bold text-[#17153b] pb-2 border-b border-[#d5dbf2]">
                        API routes ({architecture.apiRoutes.length})
                      </h3>
                      {architecture.apiRoutes.length === 0 ? (
                        <p className="py-4 text-[13.5px] text-[#6f7296]">No API route handlers detected in scanned files.</p>
                      ) : (
                        <div className="divide-y divide-[#e4e7f7]">
                          {architecture.apiRoutes.map((route, i) => (
                            <div key={`${route.filePath}-${route.line}-${i}`} className="py-2.5 flex items-baseline justify-between gap-3 text-[13px]">
                              <div className="font-mono text-[#17153b] truncate">
                                <span className="text-[#4f46e5] font-semibold mr-2">{route.method}</span>
                                {route.path}
                              </div>
                              <span className="font-mono text-[12px] text-[#6f7296] truncate max-w-[45%]">
                                {route.filePath}:{route.line}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div>
                      <h3 className="text-[15px] font-bold text-[#17153b] pb-2 border-b border-[#d5dbf2]">
                        Database models ({architecture.databaseModels.length})
                      </h3>
                      {architecture.databaseModels.length === 0 ? (
                        <p className="py-4 text-[13.5px] text-[#6f7296]">No schema or ORM model declarations detected in scanned files.</p>
                      ) : (
                        <div className="divide-y divide-[#e4e7f7]">
                          {architecture.databaseModels.map((model, i) => (
                            <div key={`${model.filePath}-${model.line}-${i}`} className="py-2.5 flex items-baseline justify-between gap-3 text-[13px]">
                              <div className="text-[#17153b]">
                                <span className="font-mono font-semibold">{model.name}</span>
                                <span className="ml-2 text-[12px] text-[#6f7296]">{model.orm}</span>
                              </div>
                              <span className="font-mono text-[12px] text-[#6f7296] truncate max-w-[45%]">
                                {model.filePath}:{model.line}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-12">
                    <div>
                      <h3 className="text-[15px] font-bold text-[#17153b] pb-2 border-b border-[#d5dbf2]">
                        Top imports ({architecture.uniqueImports} unique)
                      </h3>
                      {architecture.topImports.length === 0 ? (
                        <p className="py-4 text-[13.5px] text-[#6f7296]">No JS/TS or Python imports detected.</p>
                      ) : (
                        <div className="divide-y divide-[#e4e7f7]">
                          {architecture.topImports.map((imp) => (
                            <div key={imp.name} className="py-2 flex items-baseline justify-between gap-4 text-[13px]">
                              <span className="font-mono text-[#353759] truncate">{imp.name}</span>
                              <span className="text-[12px] text-[#6f7296] tabular-nums shrink-0">{imp.count} files</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div>
                      <h3 className="text-[15px] font-bold text-[#17153b] pb-2 border-b border-[#d5dbf2]">
                        Discovered test files ({architecture.testFiles.length})
                      </h3>
                      {architecture.testFiles.length === 0 ? (
                        <p className="py-4 text-[13.5px] text-[#6f7296]">
                          No automated test files matching standard patterns were found in the repository tree.
                        </p>
                      ) : (
                        <div className="divide-y divide-[#e4e7f7]">
                          {architecture.testFiles.map((tf) => (
                            <Link
                              key={tf}
                              href={`/workspace?repo=${repo.id}&file=${encodeURIComponent(tf)}`}
                              prefetch={false}
                              className="py-2 block font-mono text-[13px] text-[#353759] hover:text-[#4f46e5] truncate"
                            >
                              {tf}
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {activeTab === 'files' && (
            <div className="py-6">
              <div className="mb-4">
                <input
                  type="search"
                  value={fileFilter}
                  onChange={(e) => setFileFilter(e.target.value)}
                  placeholder="Filter repository files..."
                  className="h-9 px-1 text-[13.5px] font-mono bg-transparent border-b border-[#c9d0ec] focus:border-[#6338f5] focus:outline-none w-full max-w-md text-[#17153b]"
                />
              </div>
              <div className="divide-y divide-[#e4e7f7]">
                {filteredTree.slice(0, 200).map((item) => (
                  <div key={item.path} className="py-2 flex items-center justify-between gap-4 text-[13px]">
                    <div className="flex items-center gap-2 min-w-0 font-mono text-[#353759]">
                      {item.type === 'tree' ? (
                        <Folder className="w-3.5 h-3.5 text-[#6f7296] shrink-0" />
                      ) : (
                        <FileCode2 className="w-3.5 h-3.5 text-[#6f7296] shrink-0" />
                      )}
                      {item.type === 'blob' ? (
                        <Link
                          href={`/workspace?repo=${repo.id}&file=${encodeURIComponent(item.path)}`}
                          prefetch={false}
                          className="truncate hover:text-[#4f46e5] transition-colors"
                        >
                          {item.path}
                        </Link>
                      ) : (
                        <span className="truncate text-[#565878]">{item.path}</span>
                      )}
                    </div>
                    {typeof item.size === 'number' && (
                      <span className="text-[12px] text-[#6f7296] tabular-nums shrink-0">
                        {item.size < 1024 ? `${item.size} B` : `${(item.size / 1024).toFixed(1)} KB`}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'scans' && (
            <div className="py-6 divide-y divide-[#d5dbf2]">
              {scans.length === 0 ? (
                <p className="py-6 text-[14px] text-[#6f7296]">No scans completed yet.</p>
              ) : (
                scans.map((scan) => (
                  <div key={scan.id} className="py-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="text-[14.5px] font-semibold text-[#17153b]">
                        {scan.branch} · <span className="font-mono text-[13px]">{scan.commitSha.slice(0, 7)}</span> ·{' '}
                        <span className={scan.status === 'failed' ? 'text-red-700' : 'text-[#565878]'}>
                          {scan.status}
                        </span>
                      </div>
                      <span className="text-[12.5px] text-[#6f7296] tabular-nums">
                        {formatRelativeTime(scan.createdAt)}
                      </span>
                    </div>
                    <p className="mt-1 text-[13.5px] text-[#565878]">
                      {scan.scannerSummary || `${scan.filesAnalyzed} files analyzed, ${scan.findingsCount} findings`}
                    </p>
                  </div>
                ))
              )}
            </div>
          )}
        </>
      ) : null}
    </WorkspaceShell>
  );
}
