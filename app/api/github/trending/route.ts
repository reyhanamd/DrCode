import { NextRequest, NextResponse } from 'next/server';
import { getGitHubTokenFromRequest, githubFetchJson } from '@/lib/github-api-server';
import {
  buildDiscoverySearchQuery,
  extractTopTopics,
  normalizeGitHubRepo,
  sanitizeLanguageFilter,
  sanitizeSearchQuery,
  sanitizeTopicSlug,
  type DiscoveryMode,
  type GitHubSearchRepoRaw,
  type TrendingPeriod,
} from '@/lib/github-trending';

export const dynamic = 'force-dynamic';

interface GitHubSearchResponse {
  total_count?: number;
  items?: GitHubSearchRepoRaw[];
}

interface CachedDiscoveryPayload {
  payload: {
    mode: DiscoveryMode;
    period: TrendingPeriod;
    effectivePeriod: TrendingPeriod;
    topic: string;
    language: string;
    query: string;
    totalCount: number;
    repos: NonNullable<ReturnType<typeof normalizeGitHubRepo>>[];
    availableTopics: string[];
    refreshedAt: string;
    authenticated: boolean;
  };
  storedAtMs: number;
}

const CACHE_FRESH_TTL_MS = 60 * 1000;
const CACHE_STALE_MAX_MS = 15 * 60 * 1000;
const discoveryCache = new Map<string, CachedDiscoveryPayload>();

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const rawMode = (sp.get('mode') || 'trending').toLowerCase();
  const mode: DiscoveryMode =
    rawMode === 'top' || rawMode === 'contribute' ? rawMode : 'trending';

  const rawPeriod = (sp.get('period') || 'week').toLowerCase();
  const period: TrendingPeriod =
    rawPeriod === 'today' || rawPeriod === 'month' ? rawPeriod : 'week';

  const topic = sanitizeTopicSlug(sp.get('topic'));
  const language = sanitizeLanguageFilter(sp.get('language'));
  const query = sanitizeSearchQuery(sp.get('q'));

  const token = getGitHubTokenFromRequest(req);
  const forceRefresh = sp.get('force') === '1';
  const cacheKey = JSON.stringify([mode, period, topic, language, query, Boolean(token)]);
  const cachedEntry = discoveryCache.get(cacheKey);
  const nowMs = Date.now();

  if (!forceRefresh && cachedEntry && nowMs - cachedEntry.storedAtMs < CACHE_FRESH_TTL_MS) {
    return NextResponse.json(
      { ...cachedEntry.payload, cached: true },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const runSearch = async (widenDaysOverride?: number) => {
    const built = buildDiscoverySearchQuery({
      mode,
      period,
      topic,
      language,
      query,
      widenDaysOverride,
    });
    const path = `/search/repositories?q=${encodeURIComponent(built.q)}&sort=${built.sort}&order=desc&per_page=30`;
    return githubFetchJson<GitHubSearchResponse>(path, token);
  };

  let effectivePeriod = period;
  let res = await runSearch();

  // If "today" has very few matching repos (e.g. narrow topic/language on a quiet UTC hour), widen cleanly to 7 days
  if (
    res.ok &&
    mode === 'trending' &&
    period === 'today' &&
    (res.data?.items?.length || 0) < 6
  ) {
    const widened = await runSearch(7);
    if (widened.ok && (widened.data?.items?.length || 0) > (res.data?.items?.length || 0)) {
      res = widened;
      effectivePeriod = 'week';
    }
  }

  // If a narrow topic/week combination still returns few trending repos, widen once to 30 days
  if (
    res.ok &&
    mode === 'trending' &&
    effectivePeriod === 'week' &&
    (res.data?.items?.length || 0) < 6
  ) {
    const widenedMonth = await runSearch(30);
    if (widenedMonth.ok && (widenedMonth.data?.items?.length || 0) > (res.data?.items?.length || 0)) {
      res = widenedMonth;
      effectivePeriod = 'month';
    }
  }

  // Final fallback to 90 days for ultra-niche topic + language filters
  if (
    res.ok &&
    mode === 'trending' &&
    effectivePeriod === 'month' &&
    (res.data?.items?.length || 0) < 4
  ) {
    const widenedQuarter = await runSearch(90);
    if (widenedQuarter.ok && (widenedQuarter.data?.items?.length || 0) > (res.data?.items?.length || 0)) {
      res = widenedQuarter;
    }
  }

  if (!res.ok || !res.data) {
    const isRateLimited = res.status === 403 || res.status === 429;
    if (isRateLimited && cachedEntry && nowMs - cachedEntry.storedAtMs < CACHE_STALE_MAX_MS) {
      return NextResponse.json(
        { ...cachedEntry.payload, cached: true, stale: true },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const status = isRateLimited ? 429 : 502;
    return NextResponse.json(
      {
        repos: [],
        availableTopics: [],
        error:
          status === 429
            ? 'GitHub search rate limit reached temporarily. Connect your GitHub token in Settings for higher limits, or refresh in a moment.'
            : res.error || 'Could not load repositories from GitHub.',
        refreshedAt: new Date().toISOString(),
      },
      { status, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const rawItems = Array.isArray(res.data.items) ? res.data.items : [];
  const repos = rawItems
    .map(normalizeGitHubRepo)
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const payload = {
    mode,
    period,
    effectivePeriod,
    topic,
    language: language || 'All Languages',
    query,
    totalCount: typeof res.data.total_count === 'number' ? res.data.total_count : repos.length,
    repos,
    availableTopics: extractTopTopics(repos, 16),
    refreshedAt: new Date().toISOString(),
    authenticated: Boolean(token),
  };

  discoveryCache.set(cacheKey, { payload, storedAtMs: Date.now() });
  if (discoveryCache.size > 80) {
    const firstKey = discoveryCache.keys().next().value;
    if (firstKey) discoveryCache.delete(firstKey);
  }

  return NextResponse.json(payload, { headers: { 'Cache-Control': 'no-store' } });
}
