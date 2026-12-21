'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import {
  Activity,
  ArrowRight,
  BadgeCheck,
  Bug,
  CheckCircle2,
  ChevronRight,
  FolderGit2,
  GitPullRequest,
  Github,
  Monitor,
  Play,
  Rocket,
  Sparkles,
  Star,
  User,
  Zap,
} from 'lucide-react';
import { motion } from 'motion/react';
import { DrCodeSidebar, DrCodeTopControls } from '@/components/shell/workspace-shell';
import { useApp } from '@/components/providers/app-providers';
import {
  formatRelativeTime,
  listActivity,
  listContributions,
  listFindings,
  listRepairs,
  listScans,
} from '@/lib/firestore-data';
import { parseGitHubUrl } from '@/lib/github-parse';
import type {
  ActivityEvent,
  ContributionRecord,
  FindingRecord,
  RepairRecord,
  ScanRecord,
} from '@/lib/types';

interface LiveRepoSnapshot {
  fullName: string;
  description: string;
  htmlUrl: string;
  stars: number;
  openIssues: number;
  forks: number;
  languages: string[];
  commitSha: string;
  fileCount: number;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'scan_report';
  content: string;
  reportUrl?: string;
  repoName?: string;
  findingsCount?: number;
  securityCount?: number;
}

const LANG_COLORS: Record<string, string> = {
  TypeScript: '#2563eb',
  JavaScript: '#eab308',
  Python: '#3b82f6',
  Go: '#06b6d4',
  Rust: '#f97316',
  HTML: '#e11d48',
  CSS: '#8b5cf6',
};

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function DrCodeHome() {
  const { user, repositories, activeRepoId } = useApp();
  const [mobileOpen, setMobileOpen] = useState(false);

  const [scans, setScans] = useState<ScanRecord[]>([]);
  const [findings, setFindings] = useState<FindingRecord[]>([]);
  const [repairs, setRepairs] = useState<RepairRecord[]>([]);
  const [contributions, setContributions] = useState<ContributionRecord[]>([]);
  const [activity, setActivity] = useState<ActivityEvent[]>([]);

  const [liveRepo, setLiveRepo] = useState<LiveRepoSnapshot | null>(null);
  const [repoInput, setRepoInput] = useState('');
  const [repoError, setRepoError] = useState('');
  const [loadingRepo, setLoadingRepo] = useState(false);

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);

  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    let active = true;
    Promise.all([
      listScans(uid),
      listFindings(uid),
      listRepairs(uid),
      listContributions(uid),
      listActivity(uid),
    ])
      .then(([s, f, r, c, a]) => {
        if (!active) return;
        setScans(s);
        setFindings(f);
        setRepairs(r);
        setContributions(c);
        setActivity(a);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [uid]);

  const activeRepo = repositories.find((r) => r.id === activeRepoId) || repositories[0] || null;
  const activeRepoUrl = activeRepo?.htmlUrl || '';

  // Hydrate real GitHub metadata for the user's active imported repository
  useEffect(() => {
    if (!activeRepoUrl) return;
    let active = true;
    fetch(`/api/github/repo?url=${encodeURIComponent(activeRepoUrl)}`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!active || !d?.repository) return;
        setLiveRepo({
          fullName: d.repository.fullName,
          description: d.repository.description || '',
          htmlUrl: d.repository.htmlUrl,
          stars: d.repository.stars ?? 0,
          openIssues: d.repository.openIssues ?? 0,
          forks: d.repository.forks ?? 0,
          languages: d.repository.languages || [],
          commitSha: d.repository.commitSha || '',
          fileCount: d.repository.fileCount ?? 0,
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeRepoUrl]);

  const completedScans = scans.filter((s) => s.status === 'completed').length;
  const fixesApplied = repairs.filter((r) => r.status === 'approved' || r.status === 'submitted').length;
  const contribCount = contributions.length;

  const kpis = [
    {
      label: 'Repositories',
      value: user ? repositories.length : 0,
      icon: FolderGit2,
      iconBg: 'bg-[#ede9fe]',
      iconColor: 'text-[#6d28d9]',
      href: '/repositories',
    },
    {
      label: 'Scans Completed',
      value: user ? completedScans : 0,
      icon: Zap,
      iconBg: 'bg-[#f3e8ff]',
      iconColor: 'text-[#7c3aed]',
      href: '/repositories',
    },
    {
      label: 'Findings Found',
      value: user ? findings.length : 0,
      icon: Bug,
      iconBg: 'bg-[#ffe4e6]',
      iconColor: 'text-[#e11d48]',
      href: '/findings',
    },
    {
      label: 'Fixes Applied',
      value: user ? fixesApplied : 0,
      icon: CheckCircle2,
      iconBg: 'bg-[#dcfce7]',
      iconColor: 'text-[#16a34a]',
      href: '/repairs',
    },
    {
      label: 'Contributions',
      value: user ? contribCount : 0,
      icon: Star,
      iconBg: 'bg-[#fef3c7]',
      iconColor: 'text-[#d97706]',
      href: '/contributions',
    },
  ];

  const handleQuickInspect = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseGitHubUrl(repoInput.trim());
    if (!parsed) {
      setRepoError('Enter a valid GitHub URL or owner/repo.');
      return;
    }
    setRepoError('');
    setLoadingRepo(true);
    try {
      const res = await fetch(`/api/github/repo?url=${encodeURIComponent(parsed.htmlUrl)}`, {
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok || !data?.repository) {
        setRepoError(data?.error || 'Could not load repository from GitHub.');
        return;
      }
      setLiveRepo({
        fullName: data.repository.fullName,
        description: data.repository.description || '',
        htmlUrl: data.repository.htmlUrl,
        stars: data.repository.stars ?? 0,
        openIssues: data.repository.openIssues ?? 0,
        forks: data.repository.forks ?? 0,
        languages: data.repository.languages || [],
        commitSha: data.repository.commitSha || '',
        fileCount: data.repository.fileCount ?? 0,
      });
      setRepoInput('');
    } catch {
      setRepoError('Network error reaching GitHub.');
    } finally {
      setLoadingRepo(false);
    }
  };

  const handleChatSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text || chatBusy) return;
    setChatInput('');
    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: 'user', content: text };
    setChatMessages((prev) => [...prev, userMsg]);
    setChatBusy(true);

    // If the user pastes a GitHub URL, run a real live scan!
    const parsed = parseGitHubUrl(text);
    if (parsed) {
      try {
        const res = await fetch('/api/scan/run', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            repoUrl: parsed.htmlUrl,
            maxFiles: 18,
            enableOsvScan: true,
            enableDocCheck: true,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setChatMessages((prev) => [
            ...prev,
            { id: `a-${Date.now()}`, role: 'assistant', content: data.error || 'Could not scan that repository.' },
          ]);
        } else {
          const secCount = (data.findings || []).filter(
            (f: { category?: string }) => f.category === 'security' || f.category === 'dependency'
          ).length;
          setChatMessages((prev) => [
            ...prev,
            {
              id: `r-${Date.now()}`,
              role: 'scan_report',
              repoName: data.repoFullName,
              findingsCount: (data.findings || []).length,
              securityCount: secCount,
              content: `I scanned ${data.filesAnalyzed} of ${data.totalFiles} files and found ${(data.findings || []).length} findings (${secCount} security/dependency).`,
              reportUrl: `/repositories?url=${encodeURIComponent(parsed.htmlUrl)}`,
            },
          ]);
          // Update Repository Overview card too
          setLiveRepo((prev) => {
            const match = prev && prev.fullName === data.repoFullName ? prev : null;
            return {
              fullName: data.repoFullName,
              description: match ? match.description : `Scanned branch ${data.branch}`,
              htmlUrl: parsed.htmlUrl,
              stars: match ? match.stars : 0,
              openIssues: match ? match.openIssues : 0,
              forks: match ? match.forks : 0,
              languages: data.detectedTech?.slice(0, 3) || match?.languages || [],
              commitSha: data.commitSha || '',
              fileCount: data.totalFiles || 0,
            };
          });
        }
      } catch {
        setChatMessages((prev) => [
          ...prev,
          { id: `a-${Date.now()}`, role: 'assistant', content: 'Scan request failed due to a network error.' },
        ]);
      } finally {
        setChatBusy(false);
      }
      return;
    }

    // Otherwise call real Gemini assistant endpoint
    try {
      const history = [...chatMessages, userMsg]
        .slice(-8)
        .map((m) => ({ role: m.role === 'scan_report' ? 'assistant' : m.role, content: m.content }));
      const contextSummary = liveRepo
        ? `Active repo: ${liveRepo.fullName} (${liveRepo.fileCount} files, commit ${liveRepo.commitSha.slice(0, 7)}). Workspace has ${repositories.length} imported repos, ${findings.length} saved findings, ${repairs.length} patches.`
        : `Workspace has ${repositories.length} imported repos and ${findings.length} saved findings.`;
      const res = await fetch('/api/ai/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: history, contextSummary }),
      });
      const data = await res.json();
      setChatMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: res.ok ? data.reply : data.error || 'Assistant unavailable right now.',
        },
      ]);
    } catch {
      setChatMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: 'assistant', content: 'Network error reaching the assistant.' },
      ]);
    } finally {
      setChatBusy(false);
    }
  };

  // Real sparkline built from completed scans' findings counts (flat line when fewer than 2 scans)
  const sparkValues = scans.slice(0, 12).reverse().map((s) => s.findingsCount);
  const sparkPoints = (() => {
    if (sparkValues.length < 2) return null;
    const max = Math.max(...sparkValues, 1);
    return sparkValues.map((v, i) => {
      const x = (i / (sparkValues.length - 1)) * 300;
      const y = 38 - (v / max) * 30;
      return { x, y };
    });
  })();
  const sparkPath = sparkPoints
    ? sparkPoints.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
    : '';
  const sparkArea = sparkPath ? `${sparkPath} L300,44 L0,44 Z` : '';

  const firstName = user?.displayName?.split(' ')[0] || 'Developer';
  const avatarSrc = user?.photoURL || '/assets/drcode/dev-avatar.png';

  const displayedLanguages = liveRepo?.languages?.slice(0, 3) || [];
  const overviewRepo = liveRepo || (activeRepo
    ? {
        fullName: activeRepo.fullName,
        description: activeRepo.description || '',
        htmlUrl: activeRepo.htmlUrl,
        stars: activeRepo.stars ?? 0,
        openIssues: 0,
        forks: 0,
        languages: activeRepo.languages || (activeRepo.primaryLanguage ? [activeRepo.primaryLanguage] : []),
        commitSha: activeRepo.commitSha,
        fileCount: activeRepo.fileCount,
      }
    : null);

  return (
    <div className="min-h-screen flex">
      <DrCodeSidebar
        findingsCount={user ? findings.length : 0}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <main className="flex-1 min-w-0 flex flex-col">
        {/* Topbar + Hero Banner (integrated seamlessly over anime developer + cat artwork) */}
        <section className="relative overflow-hidden border-b border-[#dde0f4] bg-[#eef0ff]">
          {/* Right-anchored exact hero artwork (desktop/tablet only to keep mobile copy crisp) */}
          <div className="pointer-events-none select-none hidden md:block absolute inset-y-0 right-0 w-[68%] lg:w-[63%] overflow-hidden">
            <Image
              src="/assets/drcode/hero-art.png"
              alt="DrCode developer workspace illustration"
              fill
              priority
              sizes="(max-width: 1024px) 68vw, 63vw"
              className="object-cover object-right"
              referrerPolicy="no-referrer"
            />
            {/* Seamless left lavender fade so headline stays razor-sharp */}
            <div
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(90deg, #eef0ff 0%, rgba(238,240,255,0.92) 16%, rgba(238,240,255,0.34) 34%, rgba(238,240,255,0) 56%)',
              }}
            />
            {/* Feather the blurred top-right control zone smoothly */}
            <div
              className="absolute top-0 right-0 w-[340px] h-[74px]"
              style={{
                background:
                  'radial-gradient(ellipse at 92% 35%, rgba(76,72,150,0.45) 0%, rgba(112,110,192,0.18) 55%, rgba(238,240,255,0) 100%)',
              }}
            />
          </div>

          <div className="relative z-10 max-w-[1380px] mx-auto px-4 md:px-6 pt-3 pb-5 md:pb-6">
            <DrCodeTopControls
              onOpenMobile={() => setMobileOpen(true)}
              pendingCount={user ? contributions.filter((c) => c.status === 'prepared').length : 0}
              variant="hero"
            />

            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
              className="mt-5 md:mt-6 max-w-[540px]"
            >
              <div className="flex items-start gap-2">
                <h1 className="text-[clamp(2.5rem,4.5vw,3.5rem)] leading-[1.0] font-extrabold tracking-[-0.03em]">
                  <span className="text-[#17153b]">Dr</span>
                  <span className="bg-gradient-to-r from-[#5741ea] to-[#7c3aed] bg-clip-text text-transparent">
                    Code
                  </span>
                </h1>
                <Sparkles className="w-6 h-6 text-[#6d28d9] mt-0.5 shrink-0 fill-[#7c3aed]/20" />
              </div>

              <p className="mt-2 text-[19px] md:text-[21px] leading-[1.26] font-semibold italic text-[#17153b]">
                Your AI-Powered Open Source
                <br />
                Contribution Partner
              </p>

              <p className="mt-2 text-[13px] leading-[1.5] text-[#454769] max-w-[420px]">
                Find the problems. Understand the code.
                <br />
                Fix with intelligence. Contribute with confidence.
              </p>

              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                <Link
                  href="/repositories"
                  className="dc-btn-primary px-4.5 py-2 rounded-full text-[13px] font-semibold text-white inline-flex items-center gap-2 transition-all whitespace-nowrap"
                >
                  <span>Analyze a Repository</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
                <Link
                  href="/docs"
                  className="px-4.5 py-2 rounded-full text-[13px] font-semibold text-[#1f1c47] bg-white/90 hover:bg-white border border-white shadow-[0_4px_16px_-6px_rgba(72,62,150,0.22)] inline-flex items-center gap-2 transition-all whitespace-nowrap"
                >
                  <span className="w-4 h-4 rounded-full bg-[#17153b] text-white inline-flex items-center justify-center">
                    <Play className="w-2.5 h-2.5 fill-current ml-0.5" />
                  </span>
                  <span>Explore How It Works</span>
                </Link>
              </div>
            </motion.div>
          </div>
        </section>

        {/* Main Lavender Dashboard Grid */}
        <div className="flex-1 max-w-[1380px] w-full mx-auto px-4 md:px-6 py-3.5 space-y-3.5">
          {/* Row 1: 5 KPI Stat Cards */}
          <section className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3">
            {kpis.map((stat) => {
              const Icon = stat.icon;
              return (
                <Link
                  key={stat.label}
                  href={stat.href}
                  className="dc-card rounded-2xl px-3 sm:px-3.5 py-2.5 sm:py-3 flex items-center gap-2.5 sm:gap-3 hover:-translate-y-0.5 transition-transform"
                >
                  <div className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl ${stat.iconBg} ${stat.iconColor} flex items-center justify-center shrink-0`}>
                    <Icon className="w-4.5 h-4.5 sm:w-5 sm:h-5" strokeWidth={2.2} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[20px] font-bold leading-none text-[#17153b] tabular-nums">
                      {stat.value}
                    </div>
                    <div className="mt-1 text-[11px] font-medium text-[#5e6082] leading-tight">
                      {stat.label}
                    </div>
                  </div>
                </Link>
              );
            })}
          </section>

          {/* Row 2: 3-Column Bento Grid */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch">
            {/* Column 1: Recent Activity */}
            <div className="dc-card rounded-2xl p-4 sm:p-5 lg:col-span-4 flex flex-col">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#eceefd]">
                <h2 className="flex items-center gap-2 text-[15px] font-bold text-[#17153b]">
                  <Activity className="w-4 h-4 text-[#6338f5]" />
                  <span>Recent Activity</span>
                </h2>
                <Link
                  href="/activity"
                  className="px-2.5 py-1 rounded-full bg-[#f0eeff] text-[#5b3ee8] text-[11.5px] font-semibold inline-flex items-center gap-1 hover:bg-[#e5e1ff] transition-colors whitespace-nowrap"
                >
                  <span>View All</span>
                  <ArrowRight className="w-3 h-3" />
                </Link>
              </div>

              {activity.length === 0 ? (
                <div className="flex-1 flex flex-col justify-center py-8 text-center">
                  <p className="text-[13px] text-[#5e6082]">
                    {user
                      ? 'No workspace activity recorded yet. Import a repository or run a scan to populate live events.'
                      : 'Sign in with Google to persist scans, patches, and activity events.'}
                  </p>
                  <Link
                    href="/repositories"
                    className="mt-3 text-[12.5px] font-semibold text-[#6338f5] hover:underline"
                  >
                    Open Repositories →
                  </Link>
                </div>
              ) : (
                <div className="divide-y divide-[#f0f1fc] mt-1">
                  {activity.slice(0, 4).map((ev) => {
                    const isGood = ev.action.includes('completed') || ev.action.includes('approved') || ev.action.includes('submitted');
                    const isRepair = ev.action.includes('repair') || ev.action.includes('patch');
                    const badgeCls = isGood
                      ? 'bg-[#dcfce7] text-[#16a34a]'
                      : isRepair
                      ? 'bg-[#ede9fe] text-[#7c3aed]'
                      : 'bg-[#dbeafe] text-[#2563eb]';
                    return (
                      <div key={ev.id} className="py-3 flex items-start gap-3">
                        <div className={`w-7 h-7 rounded-full ${badgeCls} flex items-center justify-center shrink-0 mt-0.5`}>
                          {isGood ? (
                            <CheckCircle2 className="w-4 h-4" />
                          ) : isRepair ? (
                            <Sparkles className="w-3.5 h-3.5" />
                          ) : (
                            <FolderGit2 className="w-3.5 h-3.5" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-[13px] font-semibold text-[#17153b] leading-snug truncate">
                            {ev.summary}
                          </div>
                          <div className="mt-0.5 text-[11.5px] text-[#7b7ea1] truncate">
                            {ev.action} · {formatRelativeTime(ev.createdAt)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Column 2: Repository Overview */}
            <div className="dc-card rounded-2xl p-4 sm:p-5 lg:col-span-4 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#eceefd]">
                  <h2 className="text-[15px] font-bold text-[#17153b]">Repository Overview</h2>
                  <Link
                    href={activeRepo ? `/repositories/${activeRepo.id}` : '/repositories'}
                    className="px-2.5 py-1 rounded-full bg-[#f0eeff] text-[#5b3ee8] text-[11.5px] font-semibold inline-flex items-center gap-1 hover:bg-[#e5e1ff] transition-colors whitespace-nowrap"
                  >
                    <span>View Details</span>
                    <ArrowRight className="w-3 h-3" />
                  </Link>
                </div>

                {overviewRepo ? (
                  <>
                    <div className="mt-4 flex items-center gap-3.5">
                      <div className="w-12 h-12 rounded-full bg-[#17153b] text-white flex items-center justify-center shrink-0">
                        <Github className="w-7 h-7" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[16px] font-bold text-[#17153b] truncate">
                            {overviewRepo.fullName}
                          </span>
                          <BadgeCheck className="w-4 h-4 text-[#2563eb] shrink-0" />
                        </div>
                        <p className="text-[12.5px] text-[#5e6082] truncate">
                          {overviewRepo.description || `Commit ${overviewRepo.commitSha.slice(0, 7)}`}
                        </p>
                      </div>
                    </div>

                    {displayedLanguages.length > 0 && (
                      <div className="mt-3.5 flex flex-wrap items-center gap-4 text-[12px] text-[#454769]">
                        {displayedLanguages.map((lang) => (
                          <span key={lang} className="inline-flex items-center gap-1.5">
                            <span
                              className="w-2.5 h-2.5 rounded-full"
                              style={{ backgroundColor: LANG_COLORS[lang] || '#94a3b8' }}
                            />
                            <span>{lang}</span>
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Real Scan History Sparkline */}
                    <div className="mt-4 h-[52px] w-full">
                      {sparkPoints ? (
                        <svg viewBox="0 0 300 44" className="w-full h-full overflow-visible" aria-label="Findings trend across scans">
                          <defs>
                            <linearGradient id="dcSparkFill" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#10b981" stopOpacity="0.28" />
                              <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
                            </linearGradient>
                          </defs>
                          <path d={sparkArea} fill="url(#dcSparkFill)" />
                          <path d={sparkPath} fill="none" stroke="#10b981" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                          {sparkPoints.map((p, i) => (
                            <circle key={i} cx={p.x} cy={p.y} r="2.8" fill="#10b981" stroke="#ffffff" strokeWidth="1" />
                          ))}
                        </svg>
                      ) : (
                        <div className="h-full flex items-center border-t border-b border-dashed border-[#dde0f4] text-[11.5px] text-[#8386a6]">
                          Run 2+ scans to plot live findings trend
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="mt-4">
                    <div className="flex items-center gap-3 mb-3">
                      <div className="w-11 h-11 rounded-full bg-[#17153b] text-white flex items-center justify-center shrink-0">
                        <Github className="w-6 h-6" />
                      </div>
                      <div>
                        <div className="text-[14.5px] font-bold text-[#17153b]">Inspect any GitHub repo</div>
                        <div className="text-[12px] text-[#5e6082]">Live REST fetch — no token needed for public repos</div>
                      </div>
                    </div>
                    <form onSubmit={(e) => void handleQuickInspect(e)} className="flex gap-2">
                      <input
                        type="text"
                        value={repoInput}
                        onChange={(e) => setRepoInput(e.target.value)}
                        placeholder="owner/repo or GitHub URL"
                        className="flex-1 min-w-0 h-9 px-3 rounded-lg text-[12.5px] font-mono bg-[#f5f6ff] border border-[#dce0f5] focus:outline-none focus:border-[#6338f5]"
                      />
                      <button
                        type="submit"
                        disabled={loadingRepo}
                        className="h-9 px-3.5 rounded-lg text-[12.5px] font-semibold text-white dc-btn-primary whitespace-nowrap shrink-0 disabled:opacity-60"
                      >
                        {loadingRepo ? '...' : 'Inspect'}
                      </button>
                    </form>
                    {repoError && <p className="mt-1.5 text-[11.5px] text-[#dc2626]">{repoError}</p>}
                  </div>
                )}
              </div>

              <div className="mt-4 grid grid-cols-4 gap-2">
                <div className="rounded-xl bg-[#f5f6ff] py-2.5 px-2 text-center">
                  <div className="text-[14px] font-bold text-[#17153b] tabular-nums">
                    {overviewRepo ? formatCompact(overviewRepo.stars) : '—'}
                  </div>
                  <div className="text-[10.5px] text-[#7b7ea1]">Stars</div>
                </div>
                <div className="rounded-xl bg-[#f5f6ff] py-2.5 px-2 text-center">
                  <div className="text-[14px] font-bold text-[#17153b] tabular-nums">
                    {overviewRepo ? formatCompact(overviewRepo.openIssues) : '—'}
                  </div>
                  <div className="text-[10.5px] text-[#7b7ea1]">Issues</div>
                </div>
                <div className="rounded-xl bg-[#f5f6ff] py-2.5 px-2 text-center">
                  <div className="text-[14px] font-bold text-[#17153b] tabular-nums">
                    {overviewRepo ? formatCompact(overviewRepo.fileCount) : '—'}
                  </div>
                  <div className="text-[10.5px] text-[#7b7ea1]">Files</div>
                </div>
                <div className="rounded-xl bg-[#f5f6ff] py-2.5 px-2 text-center">
                  <div className="text-[13px] font-bold text-[#17153b] font-mono">
                    {overviewRepo?.commitSha ? overviewRepo.commitSha.slice(0, 7) : '—'}
                  </div>
                  <div className="text-[10.5px] text-[#7b7ea1]">Commit</div>
                </div>
              </div>
            </div>

            {/* Column 3: AI Assistant */}
            <div className="dc-card rounded-2xl p-4 lg:col-span-4 flex flex-col justify-between relative overflow-hidden min-h-[268px]">
              <div className="relative z-10 flex items-center justify-between gap-2 pb-3 border-b border-[#eceefd]">
                <h2 className="flex items-center gap-2 text-[15px] font-bold text-[#17153b]">
                  <Sparkles className="w-4 h-4 text-[#6338f5]" />
                  <span>AI Assistant</span>
                </h2>
                <span className="px-2.5 py-0.5 rounded-full bg-[#dcfce7] text-[#15803d] text-[11px] font-semibold inline-flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#16a34a]" />
                  Online
                </span>
              </div>

              {/* Message Thread */}
              <div className="relative z-10 flex-1 overflow-y-auto py-3 space-y-2.5 max-h-[210px] pr-1">
                <div className="flex items-start gap-2.5 max-w-[85%]">
                  <div className="w-7 h-7 rounded-full overflow-hidden shrink-0 ring-2 ring-[#e4e6f6] relative">
                    <Image
                      src={avatarSrc}
                      alt="DrCode"
                      fill
                      sizes="28px"
                      className="object-cover"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                  <div className="rounded-2xl rounded-tl-sm bg-[#f3f4ff] px-3.5 py-2 text-[12.5px] text-[#252647] leading-snug">
                    Hello {firstName}! 👋 Ready to analyze a repository? Paste any GitHub URL below or ask a question.
                  </div>
                </div>

                {chatMessages.map((msg) =>
                  msg.role === 'user' ? (
                    <div key={msg.id} className="flex items-start justify-end gap-2">
                      <div className="rounded-2xl rounded-tr-sm bg-[#e5dfff] text-[#352087] px-3.5 py-2 text-[12px] leading-snug max-w-[82%] break-words">
                        {msg.content}
                      </div>
                      <div className="w-6 h-6 rounded-full bg-[#ddd6fe] text-[#6d28d9] flex items-center justify-center shrink-0 mt-0.5">
                        <User className="w-3.5 h-3.5" />
                      </div>
                    </div>
                  ) : msg.role === 'scan_report' ? (
                    <div key={msg.id} className="flex items-start gap-2 max-w-[78%]">
                      <div className="w-6 h-6 rounded-full bg-[#dcfce7] text-[#16a34a] flex items-center justify-center shrink-0 mt-0.5">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      </div>
                      <div className="rounded-2xl bg-[#f5f6ff] border border-[#e2e5f8] p-3 text-[12px] text-[#252647]">
                        <div className="font-bold text-[#17153b] mb-0.5">Analysis Complete!</div>
                        <p className="leading-snug">{msg.content}</p>
                        {msg.reportUrl && (
                          <Link
                            href={msg.reportUrl}
                            className="mt-2 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-[#dcdff5] text-[#5b3ee8] text-[11px] font-semibold hover:bg-[#f0eeff]"
                          >
                            <span>View Report</span>
                            <ArrowRight className="w-3 h-3" />
                          </Link>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div key={msg.id} className="flex items-start gap-2 max-w-[78%]">
                      <div className="w-6 h-6 rounded-full bg-[#ede9fe] text-[#6d28d9] flex items-center justify-center shrink-0 mt-0.5">
                        <Sparkles className="w-3.5 h-3.5" />
                      </div>
                      <div className="rounded-2xl bg-[#f3f4ff] px-3 py-2 text-[12px] text-[#252647] leading-snug break-words">
                        {msg.content}
                      </div>
                    </div>
                  )
                )}

                {chatBusy && (
                  <div className="text-[11.5px] text-[#7c80a2] pl-9">Analyzing...</div>
                )}
              </div>

              {/* Cute floating robot mascot */}
              <div className="pointer-events-none select-none hidden sm:block absolute right-1 bottom-12 w-[96px] h-[98px] z-0 opacity-95">
                <Image
                  src="/assets/drcode/ai-robot.png"
                  alt="DrCode AI Robot"
                  fill
                  sizes="96px"
                  className="object-contain object-bottom mix-blend-multiply"
                  referrerPolicy="no-referrer"
                />
              </div>

              {/* Input bar */}
              <form onSubmit={(e) => void handleChatSubmit(e)} className="relative z-10 mt-2 flex items-center gap-2">
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Ask anything or paste a repo URL..."
                  className="flex-1 min-w-0 h-10 px-4 rounded-xl bg-white border border-[#dfe2f5] text-[12.5px] text-[#17153b] placeholder:text-[#8386a6] focus:outline-none focus:border-[#6338f5] shadow-sm"
                />
                <button
                  type="submit"
                  disabled={chatBusy}
                  aria-label="Send message"
                  className="w-10 h-10 rounded-xl dc-btn-primary text-white flex items-center justify-center shrink-0 transition-all disabled:opacity-60"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </form>
            </div>
          </section>

          {/* Row 3: Quick Actions + Dark Cosmic Promo Card */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch pb-2">
            {/* Quick Actions */}
            <div className="dc-card rounded-2xl p-4 lg:col-span-8">
              <div className="flex items-center gap-2 text-[14px] font-bold text-[#17153b] mb-2.5">
                <Zap className="w-4 h-4 text-[#f59e0b] fill-[#f59e0b]" />
                <span>Quick Actions</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                {[
                  { label: 'Run Scan', href: '/repositories', icon: Play, color: 'text-[#2563eb]' },
                  { label: 'Generate Fix', href: '/findings', icon: Sparkles, color: 'text-[#7c3aed]' },
                  { label: 'Preview App', href: '/preview', icon: Monitor, color: 'text-[#2563eb]' },
                  { label: 'Create Issue', href: '/contributions', icon: Github, color: 'text-[#17153b]' },
                  { label: 'Submit PR', href: '/repairs', icon: GitPullRequest, color: 'text-[#4f46e5]' },
                ].map((act) => {
                  const Icon = act.icon;
                  return (
                    <Link
                      key={act.label}
                      href={act.href}
                      className="rounded-xl bg-[#f1f3ff] hover:bg-[#e7eaff] border border-[#e0e3f8] py-2.5 px-2 flex flex-col items-center justify-center gap-1 transition-colors text-center"
                    >
                      <Icon className={`w-4.5 h-4.5 ${act.color}`} strokeWidth={2} />
                      <span className="text-[11.5px] font-semibold text-[#1e1b4b] whitespace-nowrap">
                        {act.label}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>

            {/* Dark Cosmic Promo Card */}
            <div
              className="lg:col-span-4 rounded-2xl relative overflow-hidden p-4 flex flex-col justify-between min-h-[120px] shadow-[0_10px_28px_-10px_rgba(32,20,86,0.55)]"
              style={{
                background: 'linear-gradient(125deg, #16143a 0%, #271b59 64%, #3d2478 100%)',
              }}
            >
              <div className="pointer-events-none select-none absolute inset-y-0 right-0 w-[150px] overflow-hidden">
                <Image
                  src="/assets/drcode/promo-art.png"
                  alt=""
                  fill
                  sizes="150px"
                  className="object-cover object-right"
                  referrerPolicy="no-referrer"
                />
                <div
                  className="absolute inset-0"
                  style={{
                    background: 'linear-gradient(90deg, #271b59 0%, rgba(39,27,89,0.25) 45%, rgba(39,27,89,0) 100%)',
                  }}
                />
              </div>

              <div className="relative z-10 max-w-[230px]">
                <div className="flex items-center gap-2 text-white font-bold text-[14.5px] leading-snug">
                  <Rocket className="w-4 h-4 text-[#f97316] shrink-0" />
                  <span>Become a better developer</span>
                </div>
                <p className="mt-1.5 text-[11.5px] leading-relaxed text-[#c9c6f0]">
                  Contribute to open source, build your skills, and be part of the global community.
                </p>
              </div>

              <div className="relative z-10 mt-3.5">
                <Link
                  href="/repositories"
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-[11.5px] font-semibold text-white bg-gradient-to-r from-[#7c3aed] to-[#5b21b6] hover:from-[#6d28d9] hover:to-[#4c1d95] shadow-md transition-all whitespace-nowrap"
                >
                  <span>Start Contributing</span>
                  <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
