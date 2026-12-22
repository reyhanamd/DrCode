'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Markdown from 'react-markdown';
import { Bookmark, BookmarkCheck, CheckCircle2, FileCode2, Search, Sparkles } from 'lucide-react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { DiffViewer } from '@/components/common/diff-viewer';
import { useApp } from '@/components/providers/app-providers';
import { computeUnifiedDiff } from '@/lib/diff';
import { logActivity, saveDiscoveredRepository } from '@/lib/firestore-data';
import { parseGitHubUrl } from '@/lib/github-parse';
import { getVaultHeaders } from '@/lib/github-vault-client';
import type { RepoTreeItem } from '@/lib/types';

function WorkspaceContent() {
  const searchParams = useSearchParams();
  const { user, repositories, activeRepoId, setActiveRepoId, refreshRepositories } = useApp();

  const repoParam = searchParams.get('repo');
  const urlParam = searchParams.get('url');
  const fileParam = searchParams.get('file');
  const currentRepoId = repoParam || activeRepoId || repositories[0]?.id || null;
  const savedRepo = repositories.find((r) => r.id === currentRepoId) || null;
  const [urlInput, setUrlInput] = useState(urlParam || '');
  const [directRepoUrl, setDirectRepoUrl] = useState(() => {
    const parsed = urlParam ? parseGitHubUrl(urlParam) : null;
    return parsed ? parsed.htmlUrl : '';
  });
  const [directRepoMeta, setDirectRepoMeta] = useState<{
    fullName: string;
    htmlUrl: string;
    defaultBranch: string;
    commitSha: string;
  } | null>(null);

  const [tree, setTree] = useState<RepoTreeItem[]>([]);
  const [filter, setFilter] = useState('');
  const [activeFile, setActiveFile] = useState<string | null>(fileParam);
  const [originalContent, setOriginalContent] = useState('');
  const [workingContent, setWorkingContent] = useState('');
  const [mode, setMode] = useState<'edit' | 'diff'>('edit');
  const [loadingTree, setLoadingTree] = useState(false);
  const [loadingFile, setLoadingFile] = useState(false);
  const [explaining, setExplaining] = useState(false);
  const [explanation, setExplanation] = useState('');
  const [savingRepo, setSavingRepo] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (repoParam) setActiveRepoId(repoParam);
  }, [repoParam, setActiveRepoId]);

  const activeDirectMeta =
    directRepoUrl && directRepoMeta && directRepoMeta.htmlUrl === directRepoUrl
      ? directRepoMeta
      : null;
  const repo = directRepoUrl
    ? activeDirectMeta || {
        fullName: parseGitHubUrl(directRepoUrl)?.fullName || directRepoUrl,
        htmlUrl: directRepoUrl,
        defaultBranch: 'HEAD',
        commitSha: 'HEAD',
      }
    : savedRepo;

  const repoHtmlUrl = directRepoUrl || savedRepo?.htmlUrl || '';
  const repoDefaultBranch = directRepoUrl ? '' : savedRepo?.defaultBranch || '';
  const repoCommitSha = directRepoUrl
    ? activeDirectMeta?.commitSha || 'HEAD'
    : savedRepo?.commitSha || 'HEAD';

  useEffect(() => {
    if (!repoHtmlUrl) return;
    let active = true;
    const branchQuery = repoDefaultBranch ? `&branch=${encodeURIComponent(repoDefaultBranch)}` : '';
    fetch(`/api/github/repo?url=${encodeURIComponent(repoHtmlUrl)}${branchQuery}`, {
      credentials: 'include',
      headers: getVaultHeaders(),
    })
      .then((r) => r.json())
      .then((d) => {
        if (!active) return;
        if (d.repository && directRepoUrl) {
          setDirectRepoMeta({
            fullName: d.repository.fullName,
            htmlUrl: d.repository.htmlUrl,
            defaultBranch: d.repository.defaultBranch,
            commitSha: d.repository.commitSha,
          });
        }
        const blobs = (d.tree || []).filter((i: RepoTreeItem) => i.type === 'blob');
        setTree(blobs);
        if (blobs.length > 0) {
          setActiveFile((prev) => {
            if (prev && blobs.some((b: RepoTreeItem) => b.path === prev)) return prev;
            const readme = blobs.find((b: RepoTreeItem) => b.path.toLowerCase() === 'readme.md');
            return (readme || blobs[0]).path;
          });
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load file tree.');
      })
      .finally(() => {
        if (active) setLoadingTree(false);
      });
    return () => {
      active = false;
    };
  }, [repoHtmlUrl, repoDefaultBranch, directRepoUrl]);

  useEffect(() => {
    if (!repoHtmlUrl || !activeFile) return;
    let active = true;
    fetch(
      `/api/github/file?repo=${encodeURIComponent(repoHtmlUrl)}&path=${encodeURIComponent(activeFile)}&ref=${encodeURIComponent(repoCommitSha || repoDefaultBranch)}`,
      { credentials: 'include', headers: getVaultHeaders() }
    )
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Could not load file.');
        return d;
      })
      .then((d) => {
        if (!active) return;
        setError(null);
        setOriginalContent(d.content || '');
        setWorkingContent(d.content || '');
        setMode('edit');
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Could not fetch file.');
      })
      .finally(() => {
        if (active) setLoadingFile(false);
      });
    return () => {
      active = false;
    };
  }, [repoHtmlUrl, repoCommitSha, repoDefaultBranch, activeFile]);

  const handleExplain = async () => {
    if (!activeFile || !workingContent) return;
    setExplaining(true);
    setError(null);
    try {
      const res = await fetch('/api/ai/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filePath: activeFile, content: workingContent }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not explain file.');
        return;
      }
      setExplanation(data.explanation);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI explanation failed.');
    } finally {
      setExplaining(false);
    }
  };

  const hasEdits = workingContent !== originalContent;
  const diff = activeFile && hasEdits ? computeUnifiedDiff(activeFile, originalContent, workingContent) : null;
  const visibleTree = repo ? tree : [];
  const filteredFiles = visibleTree.filter((f) => f.path.toLowerCase().includes(filter.trim().toLowerCase()));

  const handleLoadPublicRepo = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseGitHubUrl(urlInput.trim());
    if (!parsed) {
      setError('Enter a valid GitHub URL or owner/repo shorthand.');
      return;
    }
    setError(null);
    setActiveFile(null);
    setTree([]);
    setDirectRepoMeta(null);
    setDirectRepoUrl(parsed.htmlUrl);
  };

  const savedRepoMatch = repo
    ? repositories.find((r) => r.fullName.toLowerCase() === repo.fullName.toLowerCase()) || null
    : null;

  const handleSaveCurrentRepo = async () => {
    if (!user || !repo) return;
    const parsed = parseGitHubUrl(repo.htmlUrl || repo.fullName);
    if (!parsed) return;
    setSavingRepo(true);
    setError(null);
    setSaveNotice(null);
    try {
      const { id, created } = await saveDiscoveredRepository(user.uid, {
        owner: parsed.owner,
        name: parsed.repo,
        fullName: parsed.fullName,
        htmlUrl: parsed.htmlUrl,
        defaultBranch: repo.defaultBranch || 'main',
        commitSha: repo.commitSha || 'HEAD',
      });
      await logActivity(user.uid, {
        action: created ? 'repository.saved' : 'repository.updated',
        resourceType: 'repository',
        resourceId: id,
        summary: `${created ? 'Saved' : 'Refreshed'} ${parsed.fullName} from Code Workspace`,
      });
      await refreshRepositories();
      setSaveNotice(`Saved ${parsed.fullName} to your workspace database.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save repository.');
    } finally {
      setSavingRepo(false);
    }
  };

  return (
    <WorkspaceShell
      title="Code Workspace"
      breadcrumb="Workspace"
      requireAuth={true}
      actions={
        (repo || activeFile) && (
          <div className="flex items-center gap-2">
            {repo && (
              <button
                type="button"
                disabled={savingRepo}
                onClick={() => void handleSaveCurrentRepo()}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-[12.5px] font-semibold whitespace-nowrap transition-colors ${
                  savedRepoMatch
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-white border-[#d5dbf2] text-[#17153b] hover:border-[#6338f5]'
                }`}
              >
                {savedRepoMatch ? (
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
            )}
            {activeFile && (
              <button
                type="button"
                disabled={explaining || !workingContent}
                onClick={() => void handleExplain()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-[13px] font-semibold text-white dc-btn-primary rounded-xl whitespace-nowrap disabled:opacity-60"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{explaining ? 'Analyzing...' : 'Explain File'}</span>
              </button>
            )}
          </div>
        )
      }
    >
      {error && <div className="mb-4 pb-3 border-b border-red-200 text-[13.5px] text-red-700">{error}</div>}
      {saveNotice && (
        <div className="mb-4 px-4 py-3 rounded-xl bg-emerald-50/90 border border-emerald-200 text-[13.5px] text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{saveNotice}</span>
        </div>
      )}

      <form onSubmit={handleLoadPublicRepo} className="mb-6 pb-5 border-b border-[#d5dbf2] flex flex-col sm:flex-row gap-3 max-w-2xl">
        <label htmlFor="ws-repo-url" className="sr-only">
          GitHub repository URL
        </label>
        <input
          id="ws-repo-url"
          type="text"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          placeholder="Open any public repo (e.g., octocat/Hello-World)"
          className="flex-1 h-9 px-1 text-[13.5px] font-mono bg-transparent border-b border-[#c9d0ec] focus:border-[#6338f5] focus:outline-none text-[#17153b]"
        />
        <button
          type="submit"
          className="h-9 px-4 text-[13px] font-semibold text-white bg-[#17153b] hover:bg-[#27235d] rounded-xl whitespace-nowrap"
        >
          Open Repo
        </button>
      </form>

      {!repo ? (
        <p className="py-10 text-[14.5px] text-[#565878]">
          Enter any public GitHub repository above to browse its files, inspect source code, and compare local working edits with zero token required.
        </p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* File Tree */}
          <aside className="lg:col-span-3 lg:border-r lg:border-[#d5dbf2] lg:pr-5">
            <div className="text-[12.5px] text-[#6f7296] mb-2 truncate">{repo.fullName}</div>
            <div className="relative mb-3">
              <Search className="w-3.5 h-3.5 text-[#8386a6] absolute left-0 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Search files..."
                className="w-full h-8 pl-6 pr-2 text-[12.5px] font-mono bg-transparent border-b border-[#d5dbf2] focus:border-[#6338f5] focus:outline-none text-[#17153b]"
              />
            </div>
            {loadingTree ? (
              <p className="py-4 text-[13px] text-[#6f7296]">Loading tree...</p>
            ) : (
              <div className="max-h-[620px] overflow-y-auto divide-y divide-[#eaedf9]">
                {filteredFiles.slice(0, 180).map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    onClick={() => {
                      if (f.path === activeFile) return;
                      setActiveFile(f.path);
                      setLoadingFile(true);
                      setError(null);
                      setExplanation('');
                    }}
                    className={`w-full text-left px-2 py-1.5 text-[12.5px] font-mono flex items-center gap-2 transition-colors ${
                      f.path === activeFile
                        ? 'bg-[#6338f5]/[0.08] text-[#4f46e5] font-semibold'
                        : 'text-[#454768] hover:bg-white/50'
                    }`}
                  >
                    <FileCode2 className="w-3.5 h-3.5 shrink-0 opacity-70" />
                    <span className="truncate">{f.path}</span>
                  </button>
                ))}
              </div>
            )}
          </aside>

          {/* Editor / Diff Panel */}
          <section className="lg:col-span-9 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#d5dbf2] mb-4">
              <div className="min-w-0">
                <div className="font-mono text-[13.5px] font-semibold text-[#17153b] truncate">
                  {activeFile || 'Select a file'}
                </div>
                <div className="text-[12px] text-[#6f7296]">
                  {hasEdits
                    ? 'Modified working copy (original snapshot preserved read-only)'
                    : `Original read-only snapshot · ${repo.commitSha.slice(0, 7)}`}
                </div>
              </div>
              <div className="flex items-center gap-5 text-[13px]">
                <button
                  type="button"
                  onClick={() => setMode('edit')}
                  className={mode === 'edit' ? 'font-semibold text-[#4f46e5]' : 'text-[#565878] hover:text-[#17153b]'}
                >
                  Working copy
                </button>
                <button
                  type="button"
                  onClick={() => setMode('diff')}
                  disabled={!hasEdits}
                  className={`${mode === 'diff' ? 'font-semibold text-[#4f46e5]' : 'text-[#565878] hover:text-[#17153b]'} disabled:opacity-40`}
                >
                  Diff{diff ? ` (+${diff.additions}/-${diff.deletions})` : ''}
                </button>
                {hasEdits && (
                  <button
                    type="button"
                    onClick={() => {
                      setWorkingContent(originalContent);
                      setMode('edit');
                    }}
                    className="text-red-700 hover:underline font-medium"
                  >
                    Revert
                  </button>
                )}
              </div>
            </div>

            {loadingFile ? (
              <p className="py-10 text-[13.5px] text-[#6f7296]">Loading source file from GitHub...</p>
            ) : mode === 'diff' && diff ? (
              <DiffViewer unifiedDiff={diff.unifiedDiff} />
            ) : (
              <textarea
                aria-label="Working copy source editor"
                value={workingContent}
                onChange={(e) => setWorkingContent(e.target.value)}
                spellCheck={false}
                className="w-full h-[520px] p-4 font-mono text-[12.5px] leading-[1.6] bg-white/75 text-[#17153b] border-t border-b border-[#d5dbf2] focus:outline-none focus:bg-white resize-y"
              />
            )}

            {explanation && (
              <div className="mt-8 pt-6 border-t border-[#d5dbf2]">
                <h3 className="text-[15.5px] font-bold text-[#17153b] mb-3">AI File Explanation</h3>
                <div className="drcode-prose">
                  <Markdown>{explanation}</Markdown>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </WorkspaceShell>
  );
}

export default function WorkspacePage() {
  return (
    <Suspense fallback={<div className="p-8 text-[14px] text-[#6f7296]">Loading workspace...</div>}>
      <WorkspaceContent />
    </Suspense>
  );
}
