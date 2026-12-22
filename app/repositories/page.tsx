'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  Flame,
  FolderGit2,
  GitFork,
  HeartHandshake,
  Loader2,
  LogIn,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import { WorkspaceShell, useBodyScrollLock } from '@/components/shell/workspace-shell';
import { ConfirmDeleteModal } from '@/components/common/confirm-delete-modal';
import { useApp } from '@/components/providers/app-providers';
import {
  deleteRepositoryCascade,
  formatRelativeTime,
  logActivity,
  saveDiscoveredRepository,
} from '@/lib/firestore-data';
import { parseGitHubUrl } from '@/lib/github-parse';
import { getVaultHeaders } from '@/lib/github-vault-client';
import {
  CURATED_TOPICS,
  SUPPORTED_LANGUAGES,
  formatCompactNumber,
  sanitizeTopicSlug,
  type DiscoveryMode,
  type DiscoveredRepo,
  type TrendingPeriod,
} from '@/lib/github-trending';
import type { RepositoryRecord } from '@/lib/types';

type RepositoriesTab = DiscoveryMode | 'saved';

type PendingAuthAction =
  | { type: 'save'; repo: DiscoveredRepo }
  | { type: 'navigate'; href: string; label: string }
  | { type: 'open_saved' };

interface TrendingApiResponse {
  mode: DiscoveryMode;
  period: TrendingPeriod;
  effectivePeriod?: TrendingPeriod;
  topic: string;
  language: string;
  query: string;
  totalCount: number;
  repos: DiscoveredRepo[];
  availableTopics: string[];
  refreshedAt: string;
  authenticated: boolean;
  error?: string;
}

const AUTHENTICATED_REFRESH_MS = 60 * 1000;
const PUBLIC_REFRESH_MS = 90 * 1000;
const FOCUS_STALE_THRESHOLD_MS = 30 * 1000;

function formatTopicLabel(slug: string): string {
  const known = CURATED_TOPICS.find((t) => t.slug === slug);
  if (known) return known.label;
  return slug
    .split('-')
    .map((part) => (part.length <= 2 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1)))
    .join(' ');
}

function RepositoriesContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, authReady, signIn, repositories, refreshRepositories, githubConnected } = useApp();

  const initialTab = (searchParams.get('tab') || 'trending').toLowerCase();
  const validInitialTab: RepositoriesTab =
    initialTab === 'top' || initialTab === 'contribute' || initialTab === 'saved'
      ? initialTab
      : 'trending';

  const [tab, setTab] = useState<RepositoriesTab>(validInitialTab);
  const [period, setPeriod] = useState<TrendingPeriod>('week');
  const [effectivePeriod, setEffectivePeriod] = useState<TrendingPeriod>('week');
  const [topic, setTopic] = useState<string>(sanitizeTopicSlug(searchParams.get('topic')));
  const [language, setLanguage] = useState<string>('All Languages');
  const [searchInput, setSearchInput] = useState<string>('');
  const [appliedQuery, setAppliedQuery] = useState<string>('');

  const [repos, setRepos] = useState<DiscoveredRepo[]>([]);
  const [dynamicTopics, setDynamicTopics] = useState<string[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [refreshedAt, setRefreshedAt] = useState<string>('');
  const [autoRefresh, setAutoRefresh] = useState<boolean>(true);
  const [serverAuthed, setServerAuthed] = useState<boolean>(false);
  const [, setClockTick] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [savingFullName, setSavingFullName] = useState<string | null>(null);
  const [manualRepoUrl, setManualRepoUrl] = useState<string>('');
  const [savingManualUrl, setSavingManualUrl] = useState<boolean>(false);

  const [confirmDeleteRepo, setConfirmDeleteRepo] = useState<RepositoryRecord | null>(null);
  const [deletingRepoId, setDeletingRepoId] = useState<string | null>(null);

  const [pendingAuthAction, setPendingAuthAction] = useState<PendingAuthAction | null>(null);
  const [signingInModal, setSigningInModal] = useState<boolean>(false);

  useBodyScrollLock(Boolean(pendingAuthAction));

  const requestSeqRef = useRef(0);
  const lastRefreshedMsRef = useRef<number>(0);

  const savedByFullName = useMemo(() => {
    const map = new Map<string, RepositoryRecord>();
    for (const r of repositories) {
      map.set(r.fullName.toLowerCase(), r);
    }
    return map;
  }, [repositories]);

  const fetchDiscoveryRepos = useCallback(
    async (opts?: { silent?: boolean; forceTab?: DiscoveryMode }) => {
      const targetMode: DiscoveryMode =
        opts?.forceTab || (tab === 'saved' ? 'trending' : tab);
      const seq = ++requestSeqRef.current;

      if (opts?.silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
        setError(null);
      }

      try {
        const params = new URLSearchParams({
          mode: targetMode,
          period,
          topic,
          language: language === 'All Languages' ? '' : language,
          q: appliedQuery,
          _t: String(Date.now()),
        });
        const res = await fetch(`/api/github/trending?${params.toString()}`, {
          cache: 'no-store',
          credentials: 'include',
          headers: getVaultHeaders(),
        });
        const data = (await res.json().catch(() => ({}))) as Partial<TrendingApiResponse>;
        if (seq !== requestSeqRef.current) return;

        if (!res.ok) {
          if (!opts?.silent) {
            setError(data.error || 'Could not load repositories from GitHub.');
            setRepos([]);
            setTotalCount(0);
          }
          return;
        }

        setError(null);
        const nowIso = data.refreshedAt || new Date().toISOString();
        setRepos(Array.isArray(data.repos) ? data.repos : []);
        setDynamicTopics(Array.isArray(data.availableTopics) ? data.availableTopics : []);
        setTotalCount(typeof data.totalCount === 'number' ? data.totalCount : 0);
        setEffectivePeriod(data.effectivePeriod || period);
        setServerAuthed(Boolean(data.authenticated));
        setRefreshedAt(nowIso);
        lastRefreshedMsRef.current = Date.now();
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        if (!opts?.silent) {
          setError(err instanceof Error ? err.message : 'Network error loading repositories.');
          setRepos([]);
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [tab, period, topic, language, appliedQuery]
  );

  useEffect(() => {
    if (tab === 'saved') return;
    void fetchDiscoveryRepos();
  }, [tab, period, topic, language, appliedQuery, fetchDiscoveryRepos]);

  const refreshIntervalMs =
    githubConnected || serverAuthed ? AUTHENTICATED_REFRESH_MS : PUBLIC_REFRESH_MS;

  useEffect(() => {
    if (tab === 'saved' || !autoRefresh) return;

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchDiscoveryRepos({ silent: true });
      }
    }, refreshIntervalMs);

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState !== 'visible') return;
      const elapsed = Date.now() - lastRefreshedMsRef.current;
      if (elapsed >= FOCUS_STALE_THRESHOLD_MS) {
        void fetchDiscoveryRepos({ silent: true });
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [tab, autoRefresh, refreshIntervalMs, fetchDiscoveryRepos]);

  useEffect(() => {
    if (tab === 'saved') return;
    const ticker = window.setInterval(() => {
      setClockTick((t) => (t + 1) % 10000);
    }, 15_000);
    return () => window.clearInterval(ticker);
  }, [tab]);

  const mergedTopics = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ slug: string; label: string }> = [];
    for (const curated of CURATED_TOPICS) {
      if (!seen.has(curated.slug)) {
        seen.add(curated.slug);
        list.push({ slug: curated.slug, label: curated.label });
      }
    }
    for (const slug of dynamicTopics) {
      if (!seen.has(slug)) {
        seen.add(slug);
        list.push({ slug, label: formatTopicLabel(slug) });
      }
    }
    if (topic !== 'all' && !seen.has(topic)) {
      list.splice(1, 0, { slug: topic, label: formatTopicLabel(topic) });
    }
    return list;
  }, [dynamicTopics, topic]);

  const executeSaveDiscoveredRepo = useCallback(
    async (uid: string, repo: DiscoveredRepo) => {
      setSavingFullName(repo.fullName);
      setSaveError(null);
      setSaveNotice(null);
      try {
        const { id, created } = await saveDiscoveredRepository(uid, {
          owner: repo.ownerLogin,
          name: repo.name,
          fullName: repo.fullName,
          htmlUrl: repo.htmlUrl,
          description: repo.description,
          defaultBranch: repo.defaultBranch,
          commitSha: 'HEAD',
          primaryLanguage: repo.language || '',
          languages: repo.language ? [repo.language] : [],
          stars: repo.stars,
          visibility: 'public',
        });
        await logActivity(uid, {
          action: created ? 'repository.saved' : 'repository.updated',
          resourceType: 'repository',
          resourceId: id,
          summary: `${created ? 'Saved' : 'Updated saved metadata for'} ${repo.fullName}`,
        });
        await refreshRepositories();
        setSaveNotice(
          created
            ? `Saved ${repo.fullName} to your Saved Repos.`
            : `${repo.fullName} is already saved and refreshed in Saved Repos.`
        );
      } catch (err) {
        setSaveError(err instanceof Error ? err.message : 'Could not save repository.');
      } finally {
        setSavingFullName(null);
      }
    },
    [refreshRepositories]
  );

  const handleSaveOrToggleRepo = async (repo: DiscoveredRepo) => {
    setSaveError(null);
    setSaveNotice(null);
    if (!user) {
      setPendingAuthAction({ type: 'save', repo });
      return;
    }

    const existing = savedByFullName.get(repo.fullName.toLowerCase());
    if (existing) {
      setConfirmDeleteRepo(existing);
      return;
    }
    await executeSaveDiscoveredRepo(user.uid, repo);
  };

  const handleManualSaveByUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    setSaveNotice(null);
    if (!user) {
      setPendingAuthAction({ type: 'open_saved' });
      return;
    }

    const parsed = parseGitHubUrl(manualRepoUrl.trim());
    if (!parsed) {
      setSaveError('Enter a valid GitHub repository URL or owner/repo shorthand.');
      return;
    }

    setSavingManualUrl(true);
    try {
      let description = '';
      let defaultBranch = 'main';
      let commitSha = 'HEAD';
      let primaryLanguage = '';

      const res = await fetch(
        `/api/github/repo?url=${encodeURIComponent(parsed.htmlUrl)}`,
        { credentials: 'include', headers: getVaultHeaders() }
      );
      if (res.ok) {
        const meta = (await res.json().catch(() => null)) as {
          repository?: {
            description?: string;
            defaultBranch?: string;
            commitSha?: string;
            primaryLanguage?: string;
          };
        } | null;
        if (meta?.repository) {
          description = meta.repository.description || '';
          defaultBranch = meta.repository.defaultBranch || 'main';
          commitSha = meta.repository.commitSha || 'HEAD';
          primaryLanguage = meta.repository.primaryLanguage || '';
        }
      }

      const { id, created } = await saveDiscoveredRepository(user.uid, {
        owner: parsed.owner,
        name: parsed.repo,
        fullName: parsed.fullName,
        htmlUrl: parsed.htmlUrl,
        description,
        defaultBranch,
        commitSha,
        primaryLanguage,
        languages: primaryLanguage ? [primaryLanguage] : [],
      });

      await logActivity(user.uid, {
        action: created ? 'repository.saved' : 'repository.updated',
        resourceType: 'repository',
        resourceId: id,
        summary: `${created ? 'Saved' : 'Updated'} ${parsed.fullName} in workspace`,
      });
      await refreshRepositories();
      setManualRepoUrl('');
      setSaveNotice(
        created
          ? `Saved ${parsed.fullName} to your Saved Repos.`
          : `${parsed.fullName} was already saved and has been refreshed.`
      );
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save repository.');
    } finally {
      setSavingManualUrl(false);
    }
  };

  const handleConfirmDeleteRepo = async () => {
    if (!user || !confirmDeleteRepo) return;
    setDeletingRepoId(confirmDeleteRepo.id);
    setSaveError(null);
    setSaveNotice(null);
    try {
      await deleteRepositoryCascade(user.uid, confirmDeleteRepo.id);
      await logActivity(user.uid, {
        action: 'repository.deleted',
        resourceType: 'repository',
        resourceId: confirmDeleteRepo.id,
        summary: `Removed ${confirmDeleteRepo.fullName} and linked scans from database`,
      });
      await refreshRepositories();
      setSaveNotice(`Deleted ${confirmDeleteRepo.fullName} from your Saved Repos.`);
      setConfirmDeleteRepo(null);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to delete saved repository.');
    } finally {
      setDeletingRepoId(null);
    }
  };

  const handleProtectedRouteClick = (href: string, label: string) => {
    if (!user) {
      setPendingAuthAction({ type: 'navigate', href, label });
      return;
    }
    router.push(href);
  };

  const handleSignInAndContinue = async () => {
    setSigningInModal(true);
    setSaveError(null);
    try {
      const signedUser = await signIn();
      const action = pendingAuthAction;
      setPendingAuthAction(null);
      if (!signedUser || !action) return;

      if (action.type === 'save') {
        await executeSaveDiscoveredRepo(signedUser.uid, action.repo);
      } else if (action.type === 'navigate') {
        router.push(action.href);
      } else if (action.type === 'open_saved') {
        setTab('saved');
      }
    } catch {
      // Auth error displayed in WorkspaceShell alert
    } finally {
      setSigningInModal(false);
    }
  };

  const handleCopyRepoLink = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1800);
    } catch {
      try {
        const input = document.createElement('textarea');
        input.value = url;
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.focus();
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
        setCopiedId(id);
        window.setTimeout(() => {
          setCopiedId((prev) => (prev === id ? null : prev));
        }, 1800);
      } catch {
        // Clipboard completely unavailable
      }
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setAppliedQuery(searchInput.trim());
  };

  const clearFilters = () => {
    setTopic('all');
    setLanguage('All Languages');
    setSearchInput('');
    setAppliedQuery('');
    setPeriod('week');
  };

  const filteredSavedRepos = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    if (!q) return repositories;
    return repositories.filter(
      (r) =>
        r.fullName.toLowerCase().includes(q) ||
        (r.description || '').toLowerCase().includes(q) ||
        (r.primaryLanguage || '').toLowerCase().includes(q)
    );
  }, [repositories, searchInput]);

  const hasActiveFilters =
    topic !== 'all' || language !== 'All Languages' || Boolean(appliedQuery);

  return (
    <WorkspaceShell
      title="Repositories"
      breadcrumb="Discover & Save"
      requireAuth={false}
      actions={
        tab !== 'saved' ? (
          <div className="flex items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              title="Automatically refreshes trending and top repositories for your selected category"
              className={`hidden sm:inline-block text-[12.5px] font-semibold transition-colors whitespace-nowrap ${
                autoRefresh ? 'text-emerald-700' : 'text-[#6f7296] hover:text-[#17153b]'
              }`}
            >
              {autoRefresh
                ? `Auto-Update: On (${Math.round(refreshIntervalMs / 1000)}s)`
                : 'Auto-Update: Paused'}
            </button>
            <button
              type="button"
              disabled={loading || refreshing}
              onClick={() => void fetchDiscoveryRepos({ silent: true })}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white/85 border border-[#d5dbf2] text-[12.5px] font-semibold text-[#17153b] hover:border-[#6338f5] transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? 'Syncing...' : 'Refresh'}</span>
            </button>
          </div>
        ) : undefined
      }
    >
      <div className="space-y-6">
        {/* Open Editorial Intro */}
        <section className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-[#d5dbf2]">
          <div className="max-w-2xl">
            <h2 className="text-[22px] sm:text-[26px] font-bold tracking-[-0.02em] text-[#17153b]">
              Trending &amp; top open-source repositories
            </h2>
            <p className="text-[14px] text-[#565878] mt-1 leading-relaxed">
              Automatically synced across categories and topics. Browse repositories freely, copy links, or sign in to save repos, browse code, and push clean Pull Requests.
            </p>
          </div>
          {tab !== 'saved' && refreshedAt && (
            <div className="text-[12px] text-[#6f7296] shrink-0 tabular-nums">
              {tab === 'trending' ? 'Trending' : tab === 'top' ? 'Top' : 'Contribute'} feed · Updated{' '}
              {formatRelativeTime(refreshedAt)}
              {tab === 'trending' && effectivePeriod !== period && (
                <span className="ml-1 text-[#4f46e5]">
                  (expanded to this {effectivePeriod})
                </span>
              )}
            </div>
          )}
        </section>

        {/* Primary Underline Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 border-b border-[#d5dbf2]">
          <div className="w-full sm:w-auto flex items-center gap-4 sm:gap-6 overflow-x-auto">
            <button
              type="button"
              onClick={() => setTab('trending')}
              className={`pb-3 text-[13px] sm:text-[13.5px] font-semibold inline-flex items-center gap-1.5 sm:gap-2 border-b-2 -mb-px transition-colors whitespace-nowrap shrink-0 ${
                tab === 'trending'
                  ? 'border-[#6338f5] text-[#4f46e5]'
                  : 'border-transparent text-[#565878] hover:text-[#17153b]'
              }`}
            >
              <Flame className="w-4 h-4" />
              <span>Trending</span>
            </button>

            <button
              type="button"
              onClick={() => setTab('top')}
              className={`pb-3 text-[13px] sm:text-[13.5px] font-semibold inline-flex items-center gap-1.5 sm:gap-2 border-b-2 -mb-px transition-colors whitespace-nowrap shrink-0 ${
                tab === 'top'
                  ? 'border-[#6338f5] text-[#4f46e5]'
                  : 'border-transparent text-[#565878] hover:text-[#17153b]'
              }`}
            >
              <Trophy className="w-4 h-4" />
              <span>Top Repositories</span>
            </button>

            <button
              type="button"
              onClick={() => setTab('contribute')}
              className={`pb-3 text-[13px] sm:text-[13.5px] font-semibold inline-flex items-center gap-1.5 sm:gap-2 border-b-2 -mb-px transition-colors whitespace-nowrap shrink-0 ${
                tab === 'contribute'
                  ? 'border-[#6338f5] text-[#4f46e5]'
                  : 'border-transparent text-[#565878] hover:text-[#17153b]'
              }`}
            >
              <HeartHandshake className="w-4 h-4" />
              <span>Contribute</span>
            </button>

            <button
              type="button"
              onClick={() => setTab('saved')}
              className={`pb-3 text-[13px] sm:text-[13.5px] font-semibold inline-flex items-center gap-1.5 sm:gap-2 border-b-2 -mb-px transition-colors whitespace-nowrap shrink-0 ${
                tab === 'saved'
                  ? 'border-[#6338f5] text-[#4f46e5]'
                  : 'border-transparent text-[#565878] hover:text-[#17153b]'
              }`}
            >
              <Bookmark className="w-4 h-4" />
              <span className="tabular-nums">Saved Repos ({user ? repositories.length : 0})</span>
            </button>
          </div>

          {tab === 'trending' && (
            <div className="flex items-center gap-4 pb-2.5 text-[12.5px]">
              {(
                [
                  { id: 'today', label: 'Today' },
                  { id: 'week', label: 'This Week' },
                  { id: 'month', label: 'This Month' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPeriod(p.id)}
                  className={
                    period === p.id
                      ? 'font-semibold text-[#4f46e5] underline underline-offset-4 whitespace-nowrap'
                      : 'text-[#6f7296] hover:text-[#17153b] whitespace-nowrap'
                  }
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Save Notice / Error Alerts */}
        {saveError && (
          <div
            role="alert"
            className="px-4 py-3 rounded-xl bg-red-50/90 border border-red-200 text-[13.5px] text-red-800 flex items-center justify-between gap-3"
          >
            <span>{saveError}</span>
            <button
              type="button"
              onClick={() => setSaveError(null)}
              aria-label="Dismiss error"
              className="text-red-700 hover:text-red-900 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {saveNotice && (
          <div className="px-4 py-3 rounded-xl bg-emerald-50/90 border border-emerald-200 text-[13.5px] text-emerald-800 flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{saveNotice}</span>
            </span>
            <button
              type="button"
              onClick={() => setTab('saved')}
              className="text-[12.5px] font-semibold text-emerald-900 hover:underline whitespace-nowrap shrink-0"
            >
              View Saved Repos →
            </button>
          </div>
        )}

        {/* Search, Language & Topics Ribbon */}
        {(tab !== 'saved' || user) && (
          <div className="space-y-3 sm:space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 border-b border-[#d5dbf2] pb-3">
              <form onSubmit={handleSearchSubmit} className="relative flex-1 flex items-center gap-2">
                <Search className="w-4 h-4 text-[#8386a6] shrink-0" />
                <input
                  type="search"
                  value={searchInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSearchInput(val);
                    if (!val.trim() && appliedQuery) {
                      setAppliedQuery('');
                    }
                  }}
                  placeholder={
                    tab === 'saved'
                      ? 'Filter your saved repositories...'
                      : 'Search by keyword, framework, or owner/repo...'
                  }
                  className="flex-1 h-8 bg-transparent text-[13.5px] text-[#17153b] placeholder:text-[#8386a6] focus:outline-none min-w-0"
                />
                {tab !== 'saved' && (
                  <button
                    type="submit"
                    className="text-[12.5px] font-semibold text-[#4f46e5] hover:underline whitespace-nowrap shrink-0"
                  >
                    Search
                  </button>
                )}
              </form>

              {tab !== 'saved' && (
                <div className="flex items-center gap-4 shrink-0">
                  <select
                    aria-label="Filter by programming language"
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    className="h-8 bg-transparent text-[13px] font-medium text-[#17153b] focus:outline-none cursor-pointer"
                  >
                    {SUPPORTED_LANGUAGES.map((lang) => (
                      <option key={lang} value={lang}>
                        {lang}
                      </option>
                    ))}
                  </select>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="text-[12.5px] font-semibold text-[#6f7296] hover:text-[#17153b] whitespace-nowrap"
                    >
                      Clear filters
                    </button>
                  )}
                </div>
              )}
            </div>

            {tab !== 'saved' && (
              <div
                className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0"
                role="group"
                aria-label="Repository topics"
              >
                {mergedTopics.map((item) => {
                  const active = topic === item.slug;
                  return (
                    <button
                      key={item.slug}
                      type="button"
                      onClick={() => setTopic(item.slug)}
                      className={`px-2.5 py-1 rounded-lg text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-[#6338f5]/[0.1] text-[#4f46e5] font-semibold'
                          : 'text-[#565878] hover:text-[#17153b] hover:bg-white/55'
                      }`}
                    >
                      {item.slug === 'all' ? item.label : `#${item.label}`}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Discovery Error Notice */}
        {error && tab !== 'saved' && (
          <div
            role="alert"
            className="px-4 py-3 rounded-xl bg-amber-50/90 border border-amber-200 text-[13.5px] text-amber-900 space-y-1"
          >
            <p>{error}</p>
            {user && !githubConnected && (
              <Link
                href="/settings"
                className="inline-block text-[12.5px] font-semibold text-[#4f46e5] underline underline-offset-2"
              >
                Connect GitHub token in Settings for higher limits →
              </Link>
            )}
          </div>
        )}

        {/* DISCOVERY FEEDS (Trending / Top / Contribute) */}
        {tab !== 'saved' && (
          <>
            {loading ? (
              <div className="py-20 text-center text-[14px] text-[#6f7296] flex items-center justify-center gap-2.5">
                <Loader2 className="w-4 h-4 animate-spin text-[#6338f5]" />
                <span>
                  Fetching live{' '}
                  {tab === 'trending'
                    ? 'trending'
                    : tab === 'contribute'
                    ? 'contributor-friendly'
                    : 'top'}{' '}
                  repositories from GitHub...
                </span>
              </div>
            ) : repos.length === 0 ? (
              <div className="py-16 text-center max-w-md mx-auto space-y-2">
                <FolderGit2 className="w-8 h-8 text-[#6338f5] mx-auto opacity-75" />
                <h3 className="text-[17px] font-bold text-[#17153b]">
                  No matching repositories found
                </h3>
                <p className="text-[13.5px] text-[#565878]">
                  Try picking another topic, widening the time window, or clearing your search query.
                </p>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="mt-3 text-[13px] font-semibold text-[#4f46e5] hover:underline"
                  >
                    Reset all filters
                  </button>
                )}
              </div>
            ) : (
              <div>
                <div className="text-[12.5px] text-[#6f7296] pb-2 flex items-center justify-between">
                  <span>
                    Showing <strong className="text-[#17153b] tabular-nums">{repos.length}</strong>{' '}
                    {tab === 'trending'
                      ? 'trending repositories'
                      : tab === 'contribute'
                      ? 'open-source repositories welcoming contributions'
                      : 'top repositories'}
                    {topic !== 'all' ? ` in #${formatTopicLabel(topic)}` : ''}
                    {totalCount > repos.length
                      ? ` (${formatCompactNumber(totalCount)} total on GitHub)`
                      : ''}
                  </span>
                </div>

                <div className="divide-y divide-[#d5dbf2] border-t border-b border-[#d5dbf2]">
                  {repos.map((repo) => {
                    const isCopied = copiedId === String(repo.id);
                    const isSaved = Boolean(savedByFullName.get(repo.fullName.toLowerCase()));
                    const isSaving = savingFullName === repo.fullName;
                    return (
                      <article
                        key={repo.id}
                        className="py-5 hover:bg-white/40 px-2.5 -mx-2.5 rounded-xl transition-colors"
                      >
                        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                          <div className="min-w-0 flex-1 space-y-2">
                            <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                              {repo.ownerAvatar && (
                                <Image
                                  src={repo.ownerAvatar}
                                  alt={repo.ownerLogin}
                                  width={24}
                                  height={24}
                                  className="rounded-md object-cover shrink-0"
                                  referrerPolicy="no-referrer"
                                />
                              )}
                              <a
                                href={repo.htmlUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[16px] font-bold text-[#17153b] hover:text-[#4f46e5] transition-colors inline-flex items-center gap-1.5 min-w-0"
                              >
                                <span className="font-normal text-[#565878]">{repo.ownerLogin}/</span>
                                <span className="truncate">{repo.name}</span>
                                <ExternalLink className="w-3.5 h-3.5 opacity-55 shrink-0" />
                              </a>
                              {repo.license && (
                                <span className="text-[11.5px] font-medium text-[#6f7296]">
                                  · {repo.license}
                                </span>
                              )}
                            </div>

                            <p className="text-[14px] text-[#454768] leading-relaxed max-w-3xl">
                              {repo.description}
                            </p>

                            {repo.topics.length > 0 && (
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
                                {repo.topics.map((t) => (
                                  <button
                                    key={t}
                                    type="button"
                                    onClick={() => setTopic(sanitizeTopicSlug(t))}
                                    className="text-[#4f46e5]/90 hover:text-[#4f46e5] hover:underline font-medium"
                                  >
                                    #{t}
                                  </button>
                                ))}
                              </div>
                            )}

                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-[#6f7296] tabular-nums pt-0.5">
                              <span className="inline-flex items-center gap-1 font-semibold text-[#17153b]">
                                <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400" />
                                <span>{formatCompactNumber(repo.stars)}</span>
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <GitFork className="w-3.5 h-3.5" />
                                <span>{formatCompactNumber(repo.forks)}</span>
                              </span>
                              <span>{formatCompactNumber(repo.openIssues)} open issues</span>
                              {repo.language && (
                                <span className="font-medium text-[#454768]">{repo.language}</span>
                              )}
                              {repo.pushedAt && (
                                <span>Updated {formatRelativeTime(repo.pushedAt)}</span>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-3 shrink-0 lg:pt-0.5">
                            <button
                              type="button"
                              onClick={() => void handleCopyRepoLink(String(repo.id), repo.htmlUrl)}
                              className={`inline-flex items-center gap-1.5 text-[12.5px] font-semibold transition-colors whitespace-nowrap ${
                                isCopied
                                  ? 'text-emerald-700'
                                  : 'text-[#565878] hover:text-[#17153b]'
                              }`}
                            >
                              {isCopied ? (
                                <>
                                  <Check className="w-3.5 h-3.5" />
                                  <span>Copied!</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>Copy link</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => void handleSaveOrToggleRepo(repo)}
                              title={
                                isSaved
                                  ? 'Saved in workspace — click to remove with confirmation'
                                  : 'Save repository into your workspace database'
                              }
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-[12.5px] font-semibold transition-colors whitespace-nowrap disabled:opacity-60 ${
                                isSaved
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100/70'
                                  : 'bg-white/85 border-[#d5dbf2] text-[#17153b] hover:border-[#6338f5] hover:text-[#4f46e5]'
                              }`}
                            >
                              {isSaving ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : isSaved ? (
                                <BookmarkCheck className="w-3.5 h-3.5" />
                              ) : (
                                <Bookmark className="w-3.5 h-3.5" />
                              )}
                              <span>{isSaving ? 'Saving...' : isSaved ? 'Saved' : 'Save Repo'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                handleProtectedRouteClick(
                                  `/workspace?url=${encodeURIComponent(repo.htmlUrl)}`,
                                  `browse ${repo.fullName}`
                                )
                              }
                              className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#565878] hover:text-[#17153b] whitespace-nowrap"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Browse</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                handleProtectedRouteClick(
                                  `/?url=${encodeURIComponent(repo.htmlUrl)}`,
                                  `scan & fix ${repo.fullName}`
                                )
                              }
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl dc-btn-primary text-white text-[12.5px] font-semibold whitespace-nowrap"
                            >
                              <span>Scan &amp; Fix</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}

        {/* SAVED WORKSPACE REPOSITORIES TAB */}
        {tab === 'saved' && (
          <div className="space-y-6">
            {authReady && !user ? (
              <section className="py-10 sm:py-16 flex items-center justify-center">
                <div className="w-full max-w-md bg-white/95 rounded-2xl border border-[#dfe2f7] shadow-[0_14px_40px_-16px_rgba(23,21,59,0.12)] px-6 py-8 sm:px-8 text-center">
                  <div className="w-14 h-14 rounded-2xl bg-[#0e0d22] flex items-center justify-center overflow-hidden mx-auto shadow-md shadow-purple-500/20 mb-4">
                    <Image
                      src="/assets/drcode/drcode-logo.png"
                      alt="DrCode"
                      width={56}
                      height={56}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                  <h3 className="text-[19px] font-bold text-[#17153b]">
                    Sign in to save &amp; manage repositories
                  </h3>
                  <p className="text-[13.5px] text-[#565878] mt-2 leading-relaxed">
                    Google Sign-In saves your bookmarked repositories, scans, fixes, and Pull Request history in your private database.
                  </p>
                  <button
                    type="button"
                    onClick={() => void signIn()}
                    className="mt-6 inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl dc-btn-primary text-white text-[13.5px] font-semibold"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>Sign in with Google</span>
                  </button>
                </div>
              </section>
            ) : (
              <>
                <form
                  onSubmit={(e) => void handleManualSaveByUrl(e)}
                  className="pb-5 border-b border-[#d5dbf2] flex flex-col sm:flex-row gap-3 items-stretch sm:items-center"
                >
                  <div className="relative flex-1">
                    <Plus className="w-4 h-4 text-[#7c80a6] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={manualRepoUrl}
                      onChange={(e) => setManualRepoUrl(e.target.value)}
                      placeholder="Save any GitHub repo by URL or owner/repo (e.g. vercel/next.js)"
                      disabled={savingManualUrl}
                      className="w-full h-10 pl-10 pr-3 rounded-xl bg-white/90 border border-[#d5dbf2] text-[13.5px] text-[#17153b] placeholder:text-[#8386a6] focus:outline-none focus:border-[#6338f5]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={savingManualUrl || !manualRepoUrl.trim()}
                    className="h-10 px-4 rounded-xl dc-btn-primary text-white text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    {savingManualUrl ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Bookmark className="w-4 h-4" />
                    )}
                    <span>{savingManualUrl ? 'Saving...' : 'Save Repository'}</span>
                  </button>
                </form>

                {filteredSavedRepos.length === 0 ? (
                  <div className="py-14 text-center max-w-md mx-auto space-y-2">
                    <FolderGit2 className="w-8 h-8 text-[#6338f5] mx-auto opacity-75" />
                    <h3 className="text-[17px] font-bold text-[#17153b]">
                      {repositories.length === 0
                        ? 'No saved repositories yet'
                        : 'No saved repositories match your filter'}
                    </h3>
                    <p className="text-[13.5px] text-[#565878]">
                      Save any trending or top repository with one click, or paste a GitHub URL above.
                    </p>
                    <button
                      type="button"
                      onClick={() => setTab('trending')}
                      className="mt-3 text-[13px] font-semibold text-[#4f46e5] hover:underline"
                    >
                      Browse Trending Repositories →
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-[#d5dbf2] border-t border-b border-[#d5dbf2]">
                    {filteredSavedRepos.map((repo) => {
                      const isCopied = copiedId === `saved-${repo.id}`;
                      return (
                        <article
                          key={repo.id}
                          className="py-5 hover:bg-white/40 px-2.5 -mx-2.5 rounded-xl transition-colors flex flex-col lg:flex-row lg:items-start justify-between gap-4"
                        >
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex items-center gap-2 flex-wrap">
                              <Link
                                href={`/repositories/${repo.id}`}
                                prefetch={false}
                                className="text-[16px] font-bold text-[#17153b] hover:text-[#4f46e5] transition-colors inline-flex items-center gap-1.5"
                              >
                                <span className="truncate">{repo.fullName}</span>
                              </Link>
                              <a
                                href={repo.htmlUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Open ${repo.fullName} on GitHub`}
                                className="text-[#6f7296] hover:text-[#17153b]"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            </div>
                            <p className="text-[14px] text-[#454768] leading-relaxed max-w-3xl">
                              {repo.description || 'No description provided on GitHub.'}
                            </p>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-[#6f7296] tabular-nums">
                              <span className="font-mono">{repo.defaultBranch}</span>
                              <span>·</span>
                              <span>{repo.fileCount} files</span>
                              {repo.primaryLanguage && (
                                <>
                                  <span>·</span>
                                  <span className="font-medium text-[#454768]">{repo.primaryLanguage}</span>
                                </>
                              )}
                              {repo.lastScanAt && (
                                <>
                                  <span>·</span>
                                  <span>Scanned {formatRelativeTime(repo.lastScanAt)}</span>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-3 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyRepoLink(`saved-${repo.id}`, repo.htmlUrl)
                              }
                              className={`inline-flex items-center gap-1.5 text-[12.5px] font-semibold whitespace-nowrap ${
                                isCopied
                                  ? 'text-emerald-700'
                                  : 'text-[#565878] hover:text-[#17153b]'
                              }`}
                            >
                              {isCopied ? (
                                <>
                                  <Check className="w-3.5 h-3.5" />
                                  <span>Copied!</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>Copy link</span>
                                </>
                              )}
                            </button>

                            <Link
                              href={`/workspace?repo=${repo.id}`}
                              prefetch={false}
                              className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#565878] hover:text-[#17153b] whitespace-nowrap"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Browse</span>
                            </Link>

                            <Link
                              href={`/?url=${encodeURIComponent(repo.htmlUrl)}`}
                              prefetch={false}
                              className="text-[12.5px] font-semibold text-[#4f46e5] hover:underline whitespace-nowrap"
                            >
                              Scan &amp; Fix
                            </Link>

                            <Link
                              href={`/repositories/${repo.id}`}
                              prefetch={false}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl dc-btn-primary text-white text-[12.5px] font-semibold whitespace-nowrap"
                            >
                              <span>Details</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </Link>

                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRepo(repo)}
                              aria-label={`Delete ${repo.fullName}`}
                              title="Remove saved repository from database"
                              className="p-1.5 rounded-lg text-[#8386a6] hover:text-red-600 hover:bg-red-50/70 transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Sign-In Prompt Modal for gated actions while browsing public repositories */}
      {pendingAuthAction && (
        <div
          className="fixed inset-0 z-50 bg-[#0e0d22]/55 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="repo-signin-title"
        >
          <div className="w-full max-w-md bg-white rounded-2xl border border-[#dfe2f7] shadow-2xl p-6 sm:p-7 text-center relative">
            <button
              type="button"
              onClick={() => setPendingAuthAction(null)}
              aria-label="Close sign in dialog"
              className="absolute right-4 top-4 p-1.5 rounded-lg text-[#8386a6] hover:text-[#17153b] hover:bg-[#eef0fb]"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="w-14 h-14 rounded-2xl bg-[#0e0d22] flex items-center justify-center overflow-hidden mx-auto shadow-md shadow-purple-500/20 mb-4">
              <Image
                src="/assets/drcode/drcode-logo.png"
                alt="DrCode"
                width={56}
                height={56}
                className="w-full h-full object-cover"
                referrerPolicy="no-referrer"
              />
            </div>
            <h3 id="repo-signin-title" className="text-[19px] font-bold text-[#17153b]">
              Sign in to access your DrCode Workspace
            </h3>
            <p className="text-[13.5px] text-[#565878] mt-2 leading-relaxed">
              {pendingAuthAction.type === 'save'
                ? `Sign in with Google to save ${pendingAuthAction.repo.fullName} into your private workspace database.`
                : pendingAuthAction.type === 'navigate'
                ? `Sign in with Google to ${pendingAuthAction.label}.`
                : 'Sign in with Google to manage your saved repositories.'}
            </p>
            <div className="mt-6 flex flex-col gap-2.5">
              <button
                type="button"
                disabled={signingInModal}
                onClick={() => void handleSignInAndContinue()}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl dc-btn-primary text-white text-[13.5px] font-semibold disabled:opacity-60"
              >
                {signingInModal ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <LogIn className="w-4 h-4" />
                )}
                <span>{signingInModal ? 'Signing in...' : 'Sign in with Google'}</span>
              </button>
              <button
                type="button"
                onClick={() => setPendingAuthAction(null)}
                className="w-full py-2 text-[12.5px] font-medium text-[#6f7296] hover:text-[#17153b]"
              >
                Continue browsing public repos
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Two-Step Confirmation Before Removing Saved Repo */}
      <ConfirmDeleteModal
        open={Boolean(confirmDeleteRepo)}
        title="Remove saved repository permanently?"
        description="This deletes the repository record and any linked scans, findings, repairs, and PR drafts for this repo from your database."
        itemName={confirmDeleteRepo?.fullName}
        confirmLabel="Yes, Delete Permanently"
        busy={Boolean(deletingRepoId)}
        onConfirm={handleConfirmDeleteRepo}
        onCancel={() => setConfirmDeleteRepo(null)}
      />
    </WorkspaceShell>
  );
}

export default function RepositoriesPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen p-8 text-[14px] text-[#6f7296]">
          Loading repositories...
        </div>
      }
    >
      <RepositoriesContent />
    </Suspense>
  );
}
