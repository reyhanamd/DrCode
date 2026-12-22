'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Markdown from 'react-markdown';
import {
  Bookmark,
  BookmarkCheck,
  CheckCircle2,
  Eye,
  FileCode2,
  FolderGit2,
  Loader2,
  Maximize2,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { WorkspaceShell, useBodyScrollLock } from '@/components/shell/workspace-shell';
import { CodeBlock } from '@/components/common/code-block';
import { useApp } from '@/components/providers/app-providers';
import { logActivity, saveDiscoveredRepository } from '@/lib/firestore-data';
import { getVaultHeaders } from '@/lib/github-vault-client';
import type { RepoTreeItem } from '@/lib/types';

interface LoadedRepoState {
  repository: {
    owner: string;
    name: string;
    fullName: string;
    htmlUrl: string;
    defaultBranch: string;
    activeBranch: string;
    commitSha: string;
    primaryLanguage: string;
    fileCount: number;
  };
  branches: Array<{ name: string; sha: string }>;
  tree: RepoTreeItem[];
  detectedTech: string[];
  previewSupport: {
    supported: boolean;
    mode: 'static-html' | 'unsupported';
    entryFile: string | null;
    reason: string;
    detectedRuntime: string;
    suggestedCommand: string;
  };
}

function PreviewPageContent() {
  const searchParams = useSearchParams();
  const { user, repositories, activeRepoId, refreshRepositories } = useApp();

  const initialUrl =
    searchParams.get('url') ||
    repositories.find((r) => r.id === activeRepoId)?.htmlUrl ||
    repositories[0]?.htmlUrl ||
    '';

  const [repoInput, setRepoInput] = useState(initialUrl);
  const [loadingRepo, setLoadingRepo] = useState(false);
  const [repoData, setRepoData] = useState<LoadedRepoState | null>(null);
  const [selectedBranch, setSelectedBranch] = useState('');
  const [treeFilter, setTreeFilter] = useState('');

  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState('');
  const [loadingFile, setLoadingFile] = useState(false);

  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [focusOpen, setFocusOpen] = useState(false);
  useBodyScrollLock(focusOpen);

  const [explaining, setExplaining] = useState(false);
  const [explanation, setExplanation] = useState('');
  const [savingRepo, setSavingRepo] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadFile = useCallback(
    async (fullName: string, filePath: string, ref: string, alsoPreviewHtml = false) => {
      setSelectedFile(filePath);
      setLoadingFile(true);
      setExplanation('');
      try {
        const res = await fetch(
          `/api/github/file?repo=${encodeURIComponent(fullName)}&path=${encodeURIComponent(
            filePath
          )}&ref=${encodeURIComponent(ref)}`,
          { credentials: 'include', headers: getVaultHeaders() }
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Could not load file contents.');
        }
        const content = typeof data.content === 'string' ? data.content : '';
        setFileContent(content);
        if (alsoPreviewHtml || filePath.toLowerCase().endsWith('.html')) {
          setPreviewHtml(content);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to fetch file.');
      } finally {
        setLoadingFile(false);
      }
    },
    []
  );

  const loadRepository = useCallback(
    async (rawUrl: string, branchOverride?: string) => {
      const trimmed = rawUrl.trim();
      if (!trimmed) return;
      setLoadingRepo(true);
      setError(null);
      setPreviewHtml(null);
      setExplanation('');
      try {
        const query = new URLSearchParams({ url: trimmed });
        if (branchOverride) query.set('branch', branchOverride);
        const res = await fetch(`/api/github/repo?${query.toString()}`, {
          credentials: 'include',
          headers: getVaultHeaders(),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Could not browse repository.');
        }
        const loaded = data as LoadedRepoState;
        setRepoData(loaded);
        setSelectedBranch(loaded.repository.activeBranch || loaded.repository.defaultBranch);

        const entry =
          loaded.previewSupport.entryFile ||
          loaded.tree.find((t) => t.type === 'blob')?.path ||
          null;
        if (entry) {
          await loadFile(
            loaded.repository.fullName,
            entry,
            loaded.repository.commitSha || loaded.repository.activeBranch,
            loaded.previewSupport.supported && entry === loaded.previewSupport.entryFile
          );
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load repository.');
      } finally {
        setLoadingRepo(false);
      }
    },
    [loadFile]
  );

  useEffect(() => {
    const paramUrl = searchParams.get('url');
    if (!paramUrl) return;
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      setRepoInput(paramUrl);
      void loadRepository(paramUrl);
    });
    return () => {
      active = false;
    };
  }, [searchParams, loadRepository]);

  const filteredTree = useMemo(() => {
    if (!repoData) return [];
    const q = treeFilter.trim().toLowerCase();
    return repoData.tree
      .filter((item) => item.type === 'blob')
      .filter((item) => !q || item.path.toLowerCase().includes(q))
      .slice(0, 200);
  }, [repoData, treeFilter]);

  const handleExplainFile = async () => {
    if (!selectedFile || !fileContent) return;
    setExplaining(true);
    setError(null);
    try {
      const res = await fetch('/api/ai/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          filePath: selectedFile,
          content: fileContent.slice(0, 38000),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Could not explain file.');
      }
      setExplanation(data.explanation || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Explanation request failed.');
    } finally {
      setExplaining(false);
    }
  };

  const isPreviewRepoSaved = repoData
    ? repositories.some(
        (r) => r.fullName.toLowerCase() === repoData.repository.fullName.toLowerCase()
      )
    : false;

  const handleSavePreviewRepo = async () => {
    if (!user || !repoData) return;
    setSavingRepo(true);
    setError(null);
    setSaveNotice(null);
    try {
      const { id, created } = await saveDiscoveredRepository(user.uid, {
        owner: repoData.repository.owner,
        name: repoData.repository.name,
        fullName: repoData.repository.fullName,
        htmlUrl: repoData.repository.htmlUrl,
        defaultBranch: repoData.repository.defaultBranch,
        commitSha: repoData.repository.commitSha,
        primaryLanguage: repoData.repository.primaryLanguage,
      });
      await logActivity(user.uid, {
        action: created ? 'repository.saved' : 'repository.updated',
        resourceType: 'repository',
        resourceId: id,
        summary: `${created ? 'Saved' : 'Refreshed'} ${repoData.repository.fullName} from Live Preview`,
      });
      await refreshRepositories();
      setSaveNotice(`Saved ${repoData.repository.fullName} to your workspace database.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save repository.');
    } finally {
      setSavingRepo(false);
    }
  };

  return (
    <WorkspaceShell
      title="Live Preview"
      breadcrumb="DrCode Workspace"
      requireAuth={true}
      actions={
        repoData ? (
          <button
            type="button"
            disabled={savingRepo}
            onClick={() => void handleSavePreviewRepo()}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border text-[12.5px] font-semibold whitespace-nowrap transition-colors ${
              isPreviewRepoSaved
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : 'bg-white border-[#d5dbf2] text-[#17153b] hover:border-[#6338f5]'
            }`}
          >
            {isPreviewRepoSaved ? (
              <>
                <BookmarkCheck className="w-3.5 h-3.5" />
                <span>Saved</span>
              </>
            ) : (
              <>
                <Bookmark className="w-3.5 h-3.5" />
                <span>{savingRepo ? 'Saving...' : 'Save Repo'}</span>
              </>
            )}
          </button>
        ) : undefined
      }
    >
      <div className="space-y-8">
        {/* Repo Browser Form */}
        <section className="pb-6 border-b border-[#d5dbf2]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadRepository(repoInput);
            }}
            className="flex flex-col sm:flex-row gap-3 max-w-3xl"
          >
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#8386a6] absolute left-0 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={repoInput}
                onChange={(e) => setRepoInput(e.target.value)}
                placeholder="https://github.com/owner/repo or owner/repo"
                className="w-full h-10 pl-7 pr-2 bg-transparent border-b border-[#c9d0ec] text-[14px] text-[#17153b] focus:outline-none focus:border-[#6338f5]"
              />
            </div>
            <button
              type="submit"
              disabled={loadingRepo}
              className="h-10 px-5 rounded-xl dc-btn-primary text-white text-[13px] font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60 shrink-0"
            >
              {loadingRepo ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading...</span>
                </>
              ) : (
                <>
                  <Eye className="w-4 h-4" />
                  <span>Browse &amp; Preview</span>
                </>
              )}
            </button>
          </form>

          {repositories.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12.5px]">
              <span className="text-[#6f7296] font-medium">Saved repos:</span>
              {repositories.slice(0, 6).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setRepoInput(r.htmlUrl);
                    void loadRepository(r.htmlUrl);
                  }}
                  className="text-[#4f46e5] hover:underline font-medium"
                >
                  {r.fullName}
                </button>
              ))}
            </div>
          )}
        </section>

        {error && (
          <div
            role="alert"
            className="px-4 py-3 rounded-xl bg-red-50/90 border border-red-200/80 text-[13.5px] text-red-800"
          >
            {error}
          </div>
        )}
        {saveNotice && (
          <div className="px-4 py-3 rounded-xl bg-emerald-50/90 border border-emerald-200 text-[13.5px] text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{saveNotice}</span>
          </div>
        )}

        {repoData && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            {/* File Explorer */}
            <aside className="lg:col-span-4 lg:border-r lg:border-[#d5dbf2] lg:pr-6 flex flex-col max-h-[720px]">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#d5dbf2]">
                <div className="flex items-center gap-2 min-w-0">
                  <FolderGit2 className="w-4 h-4 text-[#6338f5] shrink-0" />
                  <span className="text-[14px] font-bold text-[#17153b] truncate">
                    {repoData.repository.fullName}
                  </span>
                </div>
                {repoData.branches.length > 0 && (
                  <select
                    aria-label="Select branch"
                    value={selectedBranch}
                    onChange={(e) => {
                      const next = e.target.value;
                      setSelectedBranch(next);
                      void loadRepository(repoData.repository.htmlUrl, next);
                    }}
                    className="h-7 px-2 rounded-lg bg-white/75 border border-[#d5dbf2] text-[12px] text-[#17153b]"
                  >
                    {repoData.branches.map((b) => (
                      <option key={b.name} value={b.name}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="py-2.5 border-b border-[#e2e6f7]">
                <input
                  type="search"
                  value={treeFilter}
                  onChange={(e) => setTreeFilter(e.target.value)}
                  placeholder="Filter repository files..."
                  className="w-full h-8 px-1 bg-transparent text-[13px] text-[#17153b] placeholder:text-[#8386a6] focus:outline-none"
                />
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-[#e7eaf8]">
                {filteredTree.map((item) => (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() =>
                      void loadFile(
                        repoData.repository.fullName,
                        item.path,
                        repoData.repository.commitSha || selectedBranch
                      )
                    }
                    className={`w-full text-left px-2 py-2 text-[12.5px] font-mono truncate flex items-center gap-2 transition-colors ${
                      selectedFile === item.path
                        ? 'bg-[#6338f5]/[0.08] text-[#4f46e5] font-semibold'
                        : 'text-[#454768] hover:bg-white/50'
                    }`}
                  >
                    <FileCode2 className="w-3.5 h-3.5 shrink-0 opacity-70" />
                    <span className="truncate">{item.path}</span>
                  </button>
                ))}
              </div>
            </aside>

            {/* Right Column: Sandboxed HTML Preview + Source Viewer */}
            <div className="lg:col-span-8 space-y-8">
              {/* Static Preview Support Section */}
              <section className="space-y-3 pb-7 border-b border-[#d5dbf2]">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-[15px] font-bold text-[#17153b]">
                      Sandboxed Preview ({repoData.previewSupport.detectedRuntime})
                    </h2>
                    <p className="text-[13px] text-[#565878]">
                      {repoData.previewSupport.reason}
                    </p>
                  </div>
                  {previewHtml && (
                    <button
                      type="button"
                      onClick={() => setFocusOpen(true)}
                      className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#4f46e5] hover:underline shrink-0"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                      <span>Focus View</span>
                    </button>
                  )}
                </div>

                {previewHtml ? (
                  <iframe
                    title="Repository static HTML preview"
                    sandbox="allow-scripts"
                    srcDoc={previewHtml}
                    className="w-full h-[360px] bg-white border border-[#d5dbf2] rounded-xl"
                  />
                ) : (
                  <div className="py-2.5 border-y border-[#e2e6f7] text-[13px] text-[#565878]">
                    <strong>Recommended local run:</strong>{' '}
                    <code className="px-2 py-0.5 rounded bg-[#eef0fb] font-mono text-[#17153b]">
                      {repoData.previewSupport.suggestedCommand}
                    </code>
                  </div>
                )}
              </section>

              {/* Selected File Code & AI Explain */}
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-mono text-[13.5px] font-semibold text-[#17153b] truncate">
                    {selectedFile || 'Select a file from the left tree'}
                  </span>
                  {selectedFile && fileContent && (
                    <button
                      type="button"
                      disabled={explaining}
                      onClick={() => void handleExplainFile()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl dc-btn-primary text-white text-[12px] font-semibold disabled:opacity-60 shrink-0"
                    >
                      {explaining ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>{explaining ? 'Analyzing...' : 'Explain File'}</span>
                    </button>
                  )}
                </div>

                {explanation && (
                  <div className="py-4 border-y border-[#e2e6f7] drcode-prose text-[13.5px]">
                    <Markdown>{explanation}</Markdown>
                  </div>
                )}

                {loadingFile ? (
                  <div className="py-12 text-center text-[13px] text-[#6f7296] flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Loading file contents...</span>
                  </div>
                ) : selectedFile ? (
                  <CodeBlock code={fileContent} filePath={selectedFile} />
                ) : null}
              </section>
            </div>
          </div>
        )}
      </div>

      {/* Focus View Modal with body scroll lock */}
      {focusOpen && previewHtml && (
        <div className="fixed inset-0 z-50 bg-[#0e0d22]/65 backdrop-blur-sm flex items-center justify-center p-4 sm:p-8">
          <div className="w-full max-w-6xl h-[86vh] bg-white rounded-2xl overflow-hidden shadow-2xl flex flex-col border border-[#dfe2f7]">
            <div className="px-5 py-3.5 border-b border-[#e4e6f6] flex items-center justify-between">
              <span className="font-mono text-[13px] font-semibold text-[#17153b] truncate">
                {repoData?.repository.fullName} — {selectedFile || 'Preview'}
              </span>
              <button
                type="button"
                onClick={() => setFocusOpen(false)}
                aria-label="Close focus view"
                className="p-1.5 rounded-lg text-[#565878] hover:text-[#17153b] hover:bg-[#eef0fb]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <iframe
              title="Focus preview"
              sandbox="allow-scripts"
              srcDoc={previewHtml}
              className="w-full flex-1 bg-white border-0"
            />
          </div>
        </div>
      )}
    </WorkspaceShell>
  );
}

export default function PreviewPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-[14px] text-[#6f7296]">Loading preview workspace...</div>
      }
    >
      <PreviewPageContent />
    </Suspense>
  );
}
