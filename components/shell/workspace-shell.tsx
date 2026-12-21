'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  AlertCircle,
  Bell,
  ChevronDown,
  Code2,
  Cpu,
  Crown,
  FolderGit2,
  GitPullRequest,
  Github,
  Home,
  LogOut,
  Menu,
  Monitor,
  Plug,
  Search,
  Settings,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react';
import { useApp } from '@/components/providers/app-providers';
import { cn } from '@/lib/utils';

export const DR_NAV_ITEMS = [
  { href: '/', match: ['/', '/dashboard'], label: 'Overview', icon: Home },
  { href: '/repositories', match: ['/repositories'], label: 'Repositories', icon: FolderGit2 },
  { href: '/repositories', match: ['/scanner'], label: 'Scanner', icon: Search, keyId: 'scanner' },
  { href: '/findings', match: ['/findings'], label: 'Findings', icon: AlertCircle, showBadge: true },
  { href: '/repairs', match: ['/repairs'], label: 'AI Repairs', icon: Wrench },
  { href: '/workspace', match: ['/workspace'], label: 'Code Workspace', icon: Code2 },
  { href: '/preview', match: ['/preview'], label: 'Browser Preview', icon: Monitor },
  { href: '/contributions', match: ['/contributions'], label: 'Contributions', icon: UserCheck },
  { href: '/contributions?type=pull_request', match: ['/pulls'], label: 'Pull Requests', icon: GitPullRequest, keyId: 'prs' },
  { href: '/activity', match: ['/activity'], label: 'Activity', icon: Activity },
  { href: '/models', match: ['/models'], label: 'AI Models', icon: Cpu },
  { href: '/integrations', match: ['/integrations'], label: 'Integrations', icon: Plug },
  { href: '/settings', match: ['/settings'], label: 'Settings', icon: Settings },
];

export function DrCodeSidebar({
  findingsCount = 0,
  mobileOpen,
  onCloseMobile,
}: {
  findingsCount?: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  const pathname = usePathname();

  const renderInner = (isMobile = false) => (
    <div className="flex flex-col h-full dc-sidebar-bg text-[#c8caeb] select-none">
      {/* Brand Header */}
      <div className="px-4 pt-5 pb-4 flex items-center justify-between gap-2 border-b border-white/[0.08]">
        <Link
          href="/"
          onClick={() => isMobile && onCloseMobile()}
          className="flex items-center gap-2.5 min-w-0"
        >
          <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0">
            <Code2 className="w-6 h-6 text-[#8b5cf6]" strokeWidth={2.4} />
          </div>
          <div className="min-w-0 leading-tight">
            <div className="text-[19px] font-bold tracking-tight text-white">DrCode</div>
            <div className="text-[10.5px] text-[#a5a8cf] tracking-wide whitespace-nowrap">
              Find · Fix · Contribute
            </div>
          </div>
        </Link>
        {isMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="p-1.5 text-[#a5a8cf] hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Nav List */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3.5 space-y-0.5" aria-label="Primary navigation">
        {DR_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isOverview = item.href === '/';
          const active = isOverview
            ? pathname === '/' || pathname === '/dashboard'
            : !item.keyId && (pathname === item.href || pathname?.startsWith(`${item.href}/`));
          return (
            <Link
              key={item.keyId || item.label}
              href={item.href}
              onClick={() => isMobile && onCloseMobile()}
              className={cn(
                'flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-[13px] transition-all whitespace-nowrap',
                active
                  ? 'dc-nav-active text-white font-semibold'
                  : 'text-[#c2c5e6] hover:text-white hover:bg-white/[0.06] font-medium'
              )}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className={cn('w-4 h-4 shrink-0', active ? 'text-white' : 'text-[#9ea2cf]')}
                  strokeWidth={1.9}
                />
                <span className="truncate">{item.label}</span>
              </span>
              {item.showBadge && findingsCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10.5px] font-semibold bg-[#4d42a6] text-white tabular-nums leading-none">
                  {findingsCount}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {/* Bottom Workspace Status Card + Sleeping Cat */}
      <div className="px-3 pt-2 pb-3 space-y-2.5">
        <div className="rounded-xl bg-[#1a173d]/90 border border-[#3a326f] px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[12px] font-semibold text-white">
              <Crown className="w-3.5 h-3.5 text-[#facc15]" />
              <span>Workspace</span>
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#16a34a]/20 text-[#4ade80]">
              Active
            </span>
          </div>
          <div className="mt-1 text-[10.5px] text-[#9ea2cf]">
            Live Scans · Gemini AI
          </div>
        </div>

        <div className="flex flex-col items-center pt-0.5">
          <div className="w-full h-[80px] relative rounded-xl overflow-hidden">
            <Image
              src="/assets/drcode/sleeping-cat.png"
              alt="Sleeping cat mascot"
              fill
              priority
              sizes="200px"
              className="object-contain object-bottom"
              referrerPolicy="no-referrer"
            />
          </div>
          <div className="text-[11px] text-[#9ea2cf] mt-1 tracking-wide">
            Keep coding <span className="text-[#a855f7]">♥</span>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-[220px] shrink-0 sticky top-0 h-screen z-30">
        {renderInner(false)}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-[#0e0d23]/60 backdrop-blur-[2px]" onClick={onCloseMobile} />
          <div className="relative w-[240px] max-w-[82vw] h-full shadow-2xl">{renderInner(true)}</div>
        </div>
      )}
    </>
  );
}

export function DrCodeTopControls({
  onOpenMobile,
  pendingCount = 0,
  searchPlaceholder = 'Search anything... (⌘ + K)',
  variant = 'hero',
}: {
  onOpenMobile: () => void;
  pendingCount?: number;
  searchPlaceholder?: string;
  variant?: 'hero' | 'standard';
}) {
  const router = useRouter();
  const { user, signIn, logOut, githubUser, githubConnected } = useApp();
  const [searchValue, setSearchValue] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchValue.trim();
    if (!q) return;
    if (q.includes('github.com/') || /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(q)) {
      router.push(`/repositories?url=${encodeURIComponent(q)}`);
      return;
    }
    router.push(`/findings?q=${encodeURIComponent(q)}`);
  };

  const isHero = variant === 'hero';
  const avatarSrc = user?.photoURL || '/assets/drcode/dev-avatar.png';
  const displayName = user?.displayName || (githubUser ? githubUser.name || githubUser.login : 'Guest');

  return (
    <div className="flex items-center justify-between gap-3 w-full">
      <div className="flex items-center gap-2.5 flex-1 min-w-0 max-w-[440px]">
        <button
          type="button"
          onClick={onOpenMobile}
          aria-label="Open navigation menu"
          className={cn(
            'lg:hidden p-2 rounded-xl shrink-0',
            isHero
              ? 'bg-white/80 text-[#17153b] backdrop-blur-md'
              : 'bg-white text-[#17153b] border border-[#e4e6f6]'
          )}
        >
          <Menu className="w-5 h-5" />
        </button>

        <form onSubmit={handleSearch} className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-[#6d7091] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchValue}
            onChange={(e) => setSearchValue(e.target.value)}
            placeholder={searchPlaceholder}
            className="w-full h-10 pl-10 pr-4 rounded-xl text-[13px] bg-white/88 backdrop-blur-md border border-white/90 text-[#17153b] placeholder:text-[#7c80a2] shadow-[0_3px_14px_-6px_rgba(72,62,150,0.22)] focus:outline-none focus:ring-2 focus:ring-[#6338f5]/40"
          />
        </form>
      </div>

      {/* Top-right action icons */}
      <div
        className={cn(
          'flex items-center gap-2.5 sm:gap-3.5 shrink-0 px-2.5 py-1.5 rounded-full',
          isHero ? 'bg-[#363175]/45 backdrop-blur-md text-white' : 'bg-white/80 border border-[#e4e6f6] text-[#2a2755]'
        )}
      >
        <Link
          href="/activity"
          aria-label="Notifications and activity"
          className="relative p-1.5 rounded-full hover:bg-white/15 transition-colors"
        >
          <Bell className="w-[18px] h-[18px]" strokeWidth={2} />
          {pendingCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#ef4444] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
              {pendingCount > 9 ? '9+' : pendingCount}
            </span>
          )}
        </Link>

        <Link
          href="/integrations"
          aria-label={
            githubConnected && githubUser
              ? `GitHub connected as @${githubUser.login}`
              : 'Connect GitHub'
          }
          title={
            githubConnected && githubUser
              ? `GitHub connected (@${githubUser.login})`
              : 'Connect GitHub for contributions'
          }
          className="relative p-1.5 rounded-full hover:bg-white/15 transition-colors hidden sm:inline-flex"
        >
          <Github className="w-[18px] h-[18px]" strokeWidth={2} />
          {githubConnected && (
            <span className="absolute top-0.5 right-0.5 w-2 h-2 rounded-full bg-[#4ade80] ring-1 ring-white" />
          )}
        </Link>

        <div className="relative">
          <button
            type="button"
            onClick={() => (user ? setMenuOpen((o) => !o) : void signIn().catch(() => {}))}
            className="flex items-center gap-2 pl-1 pr-2 py-0.5 rounded-full hover:bg-white/15 transition-colors"
          >
            <div className="w-7 h-7 rounded-full overflow-hidden ring-2 ring-white/70 relative shrink-0">
              <Image
                src={avatarSrc}
                alt={displayName}
                fill
                sizes="28px"
                className="object-cover"
                referrerPolicy="no-referrer"
              />
            </div>
            <span className="hidden sm:inline text-[12.5px] font-medium max-w-[120px] truncate">
              {user ? displayName : 'Sign in'}
            </span>
            <ChevronDown className="w-3.5 h-3.5 opacity-80 hidden sm:inline" />
          </button>

          {menuOpen && user && (
            <div className="absolute right-0 mt-2 w-48 rounded-xl bg-white border border-[#e4e6f6] shadow-xl py-1.5 text-[#17153b] z-50">
              <div className="px-3.5 py-2 border-b border-[#eef0fb]">
                <div className="text-[12.5px] font-semibold truncate">{displayName}</div>
                <div className="text-[11px] text-[#7c80a2] truncate">{user.email}</div>
              </div>
              <Link
                href="/settings"
                onClick={() => setMenuOpen(false)}
                className="block px-3.5 py-2 text-[12.5px] hover:bg-[#f4f5fc]"
              >
                Account settings
              </Link>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void logOut();
                }}
                className="w-full text-left px-3.5 py-2 text-[12.5px] text-[#dc2626] hover:bg-[#fef2f2] flex items-center gap-2"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign out</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function WorkspaceShell({
  title,
  breadcrumb,
  actions,
  requireAuth = true,
  children,
}: {
  title: string;
  breadcrumb?: string;
  actions?: React.ReactNode;
  requireAuth?: boolean;
  children: React.ReactNode;
}) {
  const { user, authReady, authError, signIn, repositories, activeRepoId, setActiveRepoId } = useApp();
  const router = useRouter();
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const handleSignIn = async () => {
    setSigningIn(true);
    try {
      await signIn();
    } catch {
      // handled in context
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen flex">
      <DrCodeSidebar mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 px-4 md:px-7 py-3 bg-[#f1f3ff]/85 backdrop-blur-md border-b border-[#dfe2f5]">
          <div className="max-w-[1380px] mx-auto flex flex-col gap-3">
            <DrCodeTopControls onOpenMobile={() => setMobileOpen(true)} variant="standard" />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0 text-[13.5px]">
                <span className="text-[#7c80a2] hidden sm:inline whitespace-nowrap shrink-0">
                  {breadcrumb || 'DrCode'}
                </span>
                <span className="text-[#c8cbe6] hidden sm:inline">/</span>
                <h1 className="font-semibold text-[#17153b] text-[16px] truncate">{title}</h1>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                {repositories.length > 0 && (
                  <select
                    aria-label="Active repository"
                    value={activeRepoId || ''}
                    onChange={(e) => {
                      const id = e.target.value || null;
                      setActiveRepoId(id);
                      if (id && pathname?.startsWith('/repositories/')) {
                        router.push(`/repositories/${id}`);
                      }
                    }}
                    className="hidden md:block max-w-[210px] truncate text-[12.5px] text-[#2a2755] bg-white border border-[#dfe2f5] rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-[#6338f5]"
                  >
                    {repositories.map((repo) => (
                      <option key={repo.id} value={repo.id}>
                        {repo.fullName}
                      </option>
                    ))}
                  </select>
                )}
                {actions}
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1380px] mx-auto px-4 md:px-7 py-6">
          {!requireAuth ? (
            <div className="dc-card rounded-2xl p-5 md:p-7">{children}</div>
          ) : !authReady ? (
            <div className="py-20 text-[14px] text-[#6d7091]">Loading workspace...</div>
          ) : !user ? (
            <div className="dc-card rounded-2xl max-w-xl p-8 md:p-10 mt-4">
              <p className="text-[12.5px] font-semibold text-[#6338f5] mb-2">Account required</p>
              <h2 className="text-[26px] font-bold tracking-tight text-[#17153b] mb-3">
                Sign in to open your DrCode workspace
              </h2>
              <p className="text-[14.5px] leading-relaxed text-[#565878] mb-6">
                DrCode saves your imported GitHub repositories, scan history, evidence-based findings, generated patches, and contribution approvals privately to your account.
              </p>
              {authError && <p className="text-[13px] text-[#dc2626] mb-4">{authError}</p>}
              <button
                type="button"
                onClick={handleSignIn}
                disabled={signingIn}
                className="dc-btn-primary px-5 py-2.5 text-[14px] font-semibold text-white rounded-full transition-all whitespace-nowrap"
              >
                {signingIn ? 'Opening Google Sign-In...' : 'Sign in with Google'}
              </button>
            </div>
          ) : (
            <div className="dc-card rounded-2xl p-5 md:p-7">{children}</div>
          )}
        </main>
      </div>
    </div>
  );
}
