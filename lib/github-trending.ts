export type DiscoveryMode = 'trending' | 'top' | 'contribute';
export type TrendingPeriod = 'today' | 'week' | 'month';

export interface CuratedTopic {
  slug: string;
  label: string;
}

export const CURATED_TOPICS: readonly CuratedTopic[] = [
  { slug: 'all', label: 'All Topics' },
  { slug: 'ai', label: 'AI' },
  { slug: 'typescript', label: 'TypeScript' },
  { slug: 'react', label: 'React' },
  { slug: 'nextjs', label: 'Next.js' },
  { slug: 'python', label: 'Python' },
  { slug: 'rust', label: 'Rust' },
  { slug: 'go', label: 'Go' },
  { slug: 'devtools', label: 'DevTools' },
  { slug: 'cli', label: 'CLI' },
  { slug: 'security', label: 'Security' },
  { slug: 'open-source', label: 'Open Source' },
  { slug: 'machine-learning', label: 'Machine Learning' },
  { slug: 'database', label: 'Database' },
  { slug: 'docker', label: 'Docker' },
  { slug: 'api', label: 'API' },
  { slug: 'web', label: 'Web' },
] as const;

export const SUPPORTED_LANGUAGES = [
  'All Languages',
  'TypeScript',
  'JavaScript',
  'Python',
  'Rust',
  'Go',
  'Java',
  'C++',
  'C#',
  'Shell',
] as const;

export interface DiscoveredRepo {
  id: number;
  name: string;
  fullName: string;
  ownerLogin: string;
  ownerAvatar: string;
  description: string;
  htmlUrl: string;
  cloneUrl: string;
  homepage: string | null;
  language: string | null;
  stars: number;
  forks: number;
  openIssues: number;
  topics: string[];
  license: string | null;
  defaultBranch: string;
  pushedAt: string;
  createdAt: string;
}

export interface GitHubSearchRepoRaw {
  id?: number;
  name?: string;
  full_name?: string;
  description?: string | null;
  html_url?: string;
  clone_url?: string;
  homepage?: string | null;
  language?: string | null;
  stargazers_count?: number;
  forks_count?: number;
  open_issues_count?: number;
  topics?: string[];
  default_branch?: string;
  pushed_at?: string;
  created_at?: string;
  archived?: boolean;
  owner?: {
    login?: string;
    avatar_url?: string;
  };
  license?: {
    spdx_id?: string | null;
    name?: string | null;
  } | null;
}

export function sanitizeTopicSlug(raw: string | null | undefined): string {
  const cleaned = (raw || '').trim().toLowerCase();
  if (!cleaned || cleaned === 'all') return 'all';
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(cleaned)) return 'all';
  return cleaned;
}

export function sanitizeLanguageFilter(raw: string | null | undefined): string {
  const cleaned = (raw || '').trim();
  if (!cleaned || cleaned.toLowerCase() === 'all' || cleaned.toLowerCase() === 'all languages') {
    return '';
  }
  if (!/^[a-zA-Z0-9#+.\- ]{1,30}$/.test(cleaned)) return '';
  return cleaned;
}

export function sanitizeSearchQuery(raw: string | null | undefined): string {
  return (raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[<>`"'\\]/g, '')
    .trim()
    .slice(0, 80);
}

export function isoDaysAgo(days: number, now: Date = new Date()): string {
  const d = new Date(now.getTime() - Math.max(0, days) * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

export function buildDiscoverySearchQuery(params: {
  mode: DiscoveryMode;
  period: TrendingPeriod;
  topic: string;
  language: string;
  query: string;
  now?: Date;
  widenDaysOverride?: number;
}): { q: string; sort: 'stars' | 'updated' } {
  const parts: string[] = ['archived:false', 'is:public'];
  const safeQuery = sanitizeSearchQuery(params.query);
  const safeTopic = sanitizeTopicSlug(params.topic);
  const safeLang = sanitizeLanguageFilter(params.language);

  if (safeQuery) {
    parts.push(safeQuery);
  }
  if (safeTopic !== 'all') {
    parts.push(`topic:${safeTopic}`);
  }
  if (safeLang) {
    parts.push(`language:"${safeLang}"`);
  }

  if (params.mode === 'trending') {
    const days =
      params.widenDaysOverride ??
      (params.period === 'today' ? 1 : params.period === 'week' ? 7 : 30);
    const minStars = params.period === 'today' && !params.widenDaysOverride ? 10 : 30;
    parts.push(`pushed:>=${isoDaysAgo(Math.min(days, 30), params.now)}`);
    parts.push(`created:>=${isoDaysAgo(days, params.now)}`);
    parts.push(`stars:>=${minStars}`);
    return { q: parts.join(' '), sort: 'stars' };
  }

  if (params.mode === 'contribute') {
    parts.push('good-first-issues:>1');
    parts.push(`pushed:>=${isoDaysAgo(45, params.now)}`);
    parts.push('stars:>=50');
    return { q: parts.join(' '), sort: 'stars' };
  }

  // 'top' — all-time highest-starred active repos
  const topMinStars = safeTopic === 'all' && !safeLang && !safeQuery ? 10000 : 100;
  parts.push(`stars:>=${topMinStars}`);
  parts.push(`pushed:>=${isoDaysAgo(365, params.now)}`);
  return { q: parts.join(' '), sort: 'stars' };
}

const BLOCKED_CONTENT_TERMS = [
  'nsfw',
  'porn',
  'hentai',
  'futa',
  'futanari',
  'xxx',
  'sex-bot',
  'nude',
  'nudify',
  'undress',
  'deepnude',
  'onlyfans',
  'erotic',
  'adult-game',
  'crack-tool',
  'keygen',
];

export function isCleanSoftwareRepo(repo: {
  fullName: string;
  description: string;
  topics: string[];
}): boolean {
  const haystack = `${repo.fullName} ${repo.description} ${repo.topics.join(' ')}`.toLowerCase();
  return !BLOCKED_CONTENT_TERMS.some((term) => haystack.includes(term));
}

export function normalizeGitHubRepo(raw: GitHubSearchRepoRaw): DiscoveredRepo | null {
  if (!raw.id || !raw.full_name || !raw.html_url) return null;
  if (!/^https:\/\/github\.com\/[^/]+\/[^/]+/i.test(raw.html_url)) return null;

  const spdx = raw.license?.spdx_id;
  const license = spdx && spdx !== 'NOASSERTION' ? spdx : raw.license?.name || null;

  const rawTopics = Array.isArray(raw.topics)
    ? raw.topics.filter((t) => typeof t === 'string' && t.length > 0)
    : [];

  const description = (raw.description || '').trim() || 'No description provided on GitHub.';

  if (!isCleanSoftwareRepo({ fullName: raw.full_name, description, topics: rawTopics })) {
    return null;
  }

  const topics = rawTopics.slice(0, 8);

  return {
    id: raw.id,
    name: raw.name || raw.full_name.split('/')[1] || raw.full_name,
    fullName: raw.full_name,
    ownerLogin: raw.owner?.login || raw.full_name.split('/')[0] || 'unknown',
    ownerAvatar: raw.owner?.avatar_url || '',
    description,
    htmlUrl: raw.html_url,
    cloneUrl: raw.clone_url || `${raw.html_url}.git`,
    homepage: raw.homepage && /^https?:\/\//i.test(raw.homepage) ? raw.homepage : null,
    language: raw.language || null,
    stars: typeof raw.stargazers_count === 'number' ? raw.stargazers_count : 0,
    forks: typeof raw.forks_count === 'number' ? raw.forks_count : 0,
    openIssues: typeof raw.open_issues_count === 'number' ? raw.open_issues_count : 0,
    topics,
    license,
    defaultBranch: raw.default_branch || 'main',
    pushedAt: raw.pushed_at || '',
    createdAt: raw.created_at || '',
  };
}

export function extractTopTopics(repos: DiscoveredRepo[], limit = 14): string[] {
  const counts = new Map<string, number>();
  for (const repo of repos) {
    for (const topic of repo.topics) {
      const slug = sanitizeTopicSlug(topic);
      if (slug !== 'all') {
        counts.set(slug, (counts.get(slug) || 0) + 1);
      }
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([slug]) => slug);
}

export function formatCompactNumber(num: number): string {
  if (!Number.isFinite(num) || num <= 0) return '0';
  if (num >= 1_000_000) {
    return `${(num / 1_000_000).toFixed(num >= 10_000_000 ? 0 : 1)}m`;
  }
  if (num >= 1_000) {
    return `${(num / 1_000).toFixed(num >= 100_000 ? 0 : 1)}k`;
  }
  return String(num);
}
