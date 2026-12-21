'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowRight, ExternalLink, Search, Trash2 } from 'lucide-react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { useApp } from '@/components/providers/app-providers';
import { createRepository, deleteRepository, logActivity } from '@/lib/firestore-data';
import { parseGitHubUrl } from '@/lib/github-parse';

interface GitHubRepoPreview {
  repository: {
    owner: string;
    name: string;
    fullName: string;
    htmlUrl: string;
    description: string;
    defaultBranch: string;
    activeBranch: string;
    commitSha: string;
    commitMessage: string;
    primaryLanguage: string;
    languages: string[];
    stars: number;
    visibility: 'public' | 'private';
    fileCount: number;
    treeTruncated: boolean;
  };
  detectedTech: string[];
  unsupportedComponents: string[];
}

interface AuthorizedRepo {
  fullName: string;
  htmlUrl: string;
  description: string;
  defaultBranch: string;
  visibility: 'public' | 'private';
  primaryLanguage: string;
  stars: number;
}

function RepositoriesContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, githubConnected, githubUser, repositories, refreshRepositories, setActiveRepoId } = useApp();

  const [urlInput, setUrlInput] = useState(searchParams.get('url') || '');
  const [inspecting, setInspecting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<GitHubRepoPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [authRepos, setAuthRepos] = useState<AuthorizedRepo[]>([]);
  const [loadingAuthRepos, setLoadingAuthRepos] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    if (!githubConnected) return;
    let active = true;
    fetch('/api/github/user', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active && Array.isArray(d?.repositories)) setAuthRepos(d.repositories);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingAuthRepos(false);
      });
    return () => {
      active = false;
    };
  }, [githubConnected]);

  const handleInspect = async (e?: React.FormEvent, overrideUrl?: string) => {
    if (e) e.preventDefault();
    const target = (overrideUrl ?? urlInput).trim();
    const parsed = parseGitHubUrl(target);
    if (!parsed) {
      setError('Enter a valid GitHub URL (e.g., https://github.com/owner/repo) or owner/repo.');
      return;
    }
    setError(null);
    setInspecting(true);
    setPreview(null);
    try {
      const res = await fetch(`/api/github/repo?url=${encodeURIComponent(parsed.htmlUrl)}`, {
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Repository could not be fetched from GitHub.');
        return;
      }
      setPreview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error reaching GitHub.');
    } finally {
      setInspecting(false);
    }
  };

  const handleImport = async () => {
    if (!preview) return;
    if (!user) {
      setError('Sign in with Google (top right) to save scans and findings, or click Browse Code / Live Preview directly with zero sign-in.');
      return;
    }
    setImporting(true);
    setError(null);
    try {
      const existing = repositories.find(
        (r) => r.fullName.toLowerCase() === preview.repository.fullName.toLowerCase()
      );
      if (existing) {
        setActiveRepoId(existing.id);
        router.push(`/repositories/${existing.id}`);
        return;
      }
      const id = await createRepository(user.uid, {
        owner: preview.repository.owner,
        name: preview.repository.name,
        fullName: preview.repository.fullName,
        htmlUrl: preview.repository.htmlUrl,
        description: preview.repository.description,
        defaultBranch: preview.repository.defaultBranch,
        commitSha: preview.repository.commitSha,
        primaryLanguage: preview.repository.primaryLanguage,
        languages: preview.repository.languages,
        stars: preview.repository.stars,
        visibility: preview.repository.visibility,
        fileCount: preview.repository.fileCount,
      });
      await logActivity(user.uid, {
        action: 'repository.imported',
        resourceType: 'repository',
        resourceId: id,
        summary: `Imported ${preview.repository.fullName} (${preview.repository.defaultBranch} @ ${preview.repository.commitSha.slice(0, 7)})`,
      });
      await refreshRepositories();
      setActiveRepoId(id);
      router.push(`/repositories/${id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save repository.');
    } finally {
      setImporting(false);
    }
  };

  const handleDelete = async (id: string, fullName: string) => {
    if (!user) return;
    try {
      await deleteRepository(id);
      await logActivity(user.uid, {
        action: 'repository.removed',
        resourceType: 'repository',
        resourceId: id,
        summary: `Removed ${fullName} from workspace`,
      });
      await refreshRepositories();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove repository.');
    }
  };

  const filteredRepos = repositories.filter((r) =>
    r.fullName.toLowerCase().includes(searchTerm.trim().toLowerCase())
  );

  return (
    <WorkspaceShell title="Repositories" breadcrumb="Workspace" requireAuth={false}>
      {/* Add Repository Form — clean underline input, no box wrapper */}
      <section className="pb-10 border-b border-[#e6e8ec]">
        <h2 className="text-[20px] font-semibold tracking-tight text-[#111318] mb-1.5">
          Import a GitHub repository
        </h2>
        <p className="text-[14px] text-[#5a6270] mb-5">
          Enter any public GitHub URL to inspect, scan, and preview instantly with no token needed. Or{' '}
          <Link href="/integrations" className="text-[#1d4ed8] hover:underline">
            connect GitHub
          </Link>{' '}
          to access private repositories and submit contributions.
        </p>

        <form onSubmit={(e) => void handleInspect(e)} className="flex flex-col sm:flex-row gap-3 max-w-3xl">
          <label htmlFor="repo-url-input" className="sr-only">
            GitHub repository URL
          </label>
          <input
            id="repo-url-input"
            type="text"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://github.com/vercel/next.js or owner/repo"
            className="flex-1 h-10 px-3 text-[14px] font-mono bg-[#fafbfc] border-b-2 border-[#d2d6dd] focus:border-[#1d4ed8] focus:outline-none transition-colors"
          />
          <button
            type="submit"
            disabled={inspecting}
            className="h-10 px-5 text-[13.5px] font-medium text-white bg-[#111318] hover:bg-[#252b34] rounded-md transition-colors whitespace-nowrap disabled:opacity-60"
          >
            {inspecting ? 'Fetching from GitHub...' : 'Validate & Inspect'}
          </button>
        </form>

        {error && <p className="mt-3 text-[13.5px] text-[#b91c1c]">{error}</p>}

        {/* Live GitHub Preview Result */}
        {preview && (
          <div className="mt-7 pt-6 border-t border-[#e6e8ec] flex flex-col lg:flex-row lg:items-start justify-between gap-6">
            <div className="min-w-0 max-w-2xl">
              <div className="flex items-center gap-2 text-[12.5px] text-[#1d4ed8] font-medium mb-1">
                <span>Live GitHub snapshot verified</span>
              </div>
              <h3 className="text-[19px] font-semibold text-[#111318]">
                {preview.repository.fullName}
              </h3>
              {preview.repository.description && (
                <p className="text-[14px] text-[#5a6270] mt-1">{preview.repository.description}</p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-[#5a6270] tabular-nums">
                <span>Branch: {preview.repository.defaultBranch}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">Commit {preview.repository.commitSha.slice(0, 7)}</span>
                <span aria-hidden="true">·</span>
                <span>{preview.repository.fileCount} files</span>
                <span aria-hidden="true">·</span>
                <span>{preview.repository.visibility}</span>
                {preview.repository.primaryLanguage && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{preview.repository.primaryLanguage}</span>
                  </>
                )}
              </div>
              {preview.detectedTech.length > 0 && (
                <p className="mt-2 text-[12.5px] text-[#7c8594]">
                  Detected stack: {preview.detectedTech.join(', ')}
                </p>
              )}
              {preview.unsupportedComponents.length > 0 && (
                <p className="mt-1.5 text-[12.5px] text-[#9a3412]">
                  Static-only notice: {preview.unsupportedComponents.join('; ')}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <Link
                href={`/workspace?url=${encodeURIComponent(preview.repository.htmlUrl)}`}
                className="px-4 py-2.5 text-[13.5px] font-medium text-[#17153b] bg-[#f4f5fc] hover:bg-[#e8eaf8] border border-[#dfe2f5] rounded-md transition-colors whitespace-nowrap"
              >
                Browse Code
              </Link>
              <Link
                href={`/preview?url=${encodeURIComponent(preview.repository.htmlUrl)}`}
                className="px-4 py-2.5 text-[13.5px] font-medium text-[#17153b] bg-[#f4f5fc] hover:bg-[#e8eaf8] border border-[#dfe2f5] rounded-md transition-colors whitespace-nowrap"
              >
                Live Preview
              </Link>
              <button
                type="button"
                onClick={() => void handleImport()}
                disabled={importing}
                className="px-5 py-2.5 text-[13.5px] font-medium text-white bg-[#1d4ed8] hover:bg-[#1e40af] rounded-md transition-colors inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-60"
              >
                <span>{importing ? 'Importing...' : user ? 'Import & Open Scanner' : 'Sign in to Save'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Imported Repositories List */}
      <section className="py-10 border-b border-[#e6e8ec]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#e6e8ec]">
          <h2 className="text-[16px] font-semibold text-[#111318]">
            Imported repositories <span className="text-[#7c8594] font-normal tabular-nums">({repositories.length})</span>
          </h2>
          {repositories.length > 0 && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#7c8594] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Filter repositories..."
                className="h-8 pl-8 pr-3 text-[13px] bg-[#fafbfc] border-b border-[#d2d6dd] focus:border-[#1d4ed8] focus:outline-none w-56"
              />
            </div>
          )}
        </div>

        {filteredRepos.length === 0 ? (
          <p className="py-10 text-[14px] text-[#7c8594]">
            {repositories.length === 0
              ? 'No repositories imported yet. Validate a GitHub URL above to begin.'
              : 'No repositories match that filter.'}
          </p>
        ) : (
          <div className="divide-y divide-[#e6e8ec]">
            {filteredRepos.map((repo) => (
              <div key={repo.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5">
                    <Link
                      href={`/repositories/${repo.id}`}
                      className="text-[15px] font-medium text-[#111318] hover:text-[#1d4ed8] transition-colors truncate"
                    >
                      {repo.fullName}
                    </Link>
                    <a
                      href={repo.htmlUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open ${repo.fullName} on GitHub`}
                      className="text-[#7c8594] hover:text-[#111318]"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12.5px] text-[#7c8594] tabular-nums">
                    <span>{repo.defaultBranch}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{repo.commitSha.slice(0, 7)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{repo.fileCount} files</span>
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
                <div className="flex items-center gap-4 shrink-0">
                  <Link
                    href={`/repositories/${repo.id}`}
                    className="text-[13px] font-medium text-[#1d4ed8] hover:underline whitespace-nowrap"
                  >
                    Open scanner
                  </Link>
                  <button
                    type="button"
                    onClick={() => void handleDelete(repo.id, repo.fullName)}
                    aria-label={`Remove ${repo.fullName}`}
                    className="p-1.5 text-[#7c8594] hover:text-[#b91c1c] transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Authorized GitHub Repos (when session token is connected) */}
      {githubUser && (
        <section className="py-10">
          <h2 className="text-[16px] font-semibold text-[#111318] pb-3 border-b border-[#e6e8ec]">
            Your GitHub repositories (@{githubUser.login})
          </h2>
          {loadingAuthRepos ? (
            <p className="py-6 text-[13.5px] text-[#7c8594]">Loading repositories from GitHub...</p>
          ) : (
            <div className="divide-y divide-[#e6e8ec]">
              {(githubConnected ? authRepos : []).map((repo) => (
                <div key={repo.fullName} className="py-3.5 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-[14px] font-medium text-[#111318] truncate">{repo.fullName}</div>
                    <div className="text-[12px] text-[#7c8594]">
                      {repo.defaultBranch} · {repo.visibility}
                      {repo.primaryLanguage ? ` · ${repo.primaryLanguage}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setUrlInput(repo.htmlUrl);
                      void handleInspect(undefined, repo.htmlUrl);
                    }}
                    className="text-[13px] text-[#1d4ed8] hover:underline whitespace-nowrap shrink-0"
                  >
                    Inspect
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </WorkspaceShell>
  );
}

export default function RepositoriesPage() {
  return (
    <Suspense fallback={<div className="p-8 text-[14px] text-[#7c8594]">Loading repositories...</div>}>
      <RepositoriesContent />
    </Suspense>
  );
}
