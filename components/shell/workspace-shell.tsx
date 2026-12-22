'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Eye,
  FolderGit2,
  GitPullRequest,
  LayoutDashboard,
  Link2,
  Loader2,
  LogIn,
  LogOut,
  Menu,
  Settings,
  Wrench,
  X,
} from 'lucide-react';
import { useApp } from '@/components/providers/app-providers';
import { cn } from '@/lib/utils';

export function useBodyScrollLock(locked: boolean) {
  useEffect(() => {
    if (!locked) return;
    const scrollY = window.scrollY;
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    const prevBodyPosition = body.style.position;
    const prevBodyTop = body.style.top;
    const prevBodyWidth = body.style.width;

    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    body.style.position = 'fixed';
    body.style.top = `-${scrollY}px`;
    body.style.width = '100%';

    return () => {
      html.style.overflow = prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow;
      body.style.position = prevBodyPosition;
      body.style.top = prevBodyTop;
      body.style.width = prevBodyWidth;
      window.scrollTo(0, scrollY);
    };
  }, [locked]);
}

const NAV_ITEMS = [
  { href: '/', label: 'Overview', icon: LayoutDashboard, matchExact: true },
  { href: '/repositories', label: 'Repositories', icon: FolderGit2 },
  { href: '/findings', label: 'Findings', icon: AlertTriangle },
  { href: '/repairs', label: 'Repairs', icon: Wrench },
  { href: '/preview', label: 'Live Preview', icon: Eye },
  { href: '/contributions', label: 'Pull Requests', icon: GitPullRequest },
  { href: '/activity', label: 'Activity', icon: Activity },
  { href: '/integrations', label: 'Integrations', icon: Link2 },
  { href: '/settings', label: 'Settings', icon: Settings },
] as const;

export interface WorkspaceShellProps {
  title: string;
  breadcrumb?: string;
  requireAuth?: boolean;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

export function WorkspaceShell({
  title,
  breadcrumb,
  requireAuth = true,
  actions,
  children,
}: WorkspaceShellProps) {
  const pathname = usePathname();
  const { user, authReady, authError, signIn, logOut, githubConnected, githubUser } = useApp();
  const [mobileOpen, setMobileOpen] = useState(false);

  useBodyScrollLock(mobileOpen);

  const isNavActive = (item: (typeof NAV_ITEMS)[number]) => {
    if ('matchExact' in item && item.matchExact) {
      return pathname === '/' || pathname === '/dashboard';
    }
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  };

  const renderSidebarBody = (onNavigate?: () => void) => (
    <div className="flex flex-col h-full text-white">
      <div className="px-4 py-5 border-b border-white/10 flex items-center justify-between gap-2">
        <Link
          href="/"
          prefetch={false}
          onClick={onNavigate}
          className="flex items-center gap-2.5 min-w-0 group"
        >
          <div className="w-9 h-9 rounded-xl bg-[#0e0d22] border border-purple-400/30 flex items-center justify-center overflow-hidden shrink-0 shadow-md shadow-purple-500/20">
            <Image
              src="/assets/drcode/drcode-logo.png"
              alt="DrCode"
              width={36}
              height={36}
              className="w-full h-full object-cover"
              referrerPolicy="no-referrer"
            />
          </div>
          <div className="min-w-0">
            <div className="text-[15px] font-bold tracking-tight text-white truncate">
              DrCode
            </div>
            <div className="text-[11px] text-[#b4b7e5] truncate">Code Audit &amp; Fix</div>
          </div>
        </Link>
        {onNavigate && (
          <button
            type="button"
            onClick={onNavigate}
            aria-label="Close navigation"
            className="lg:hidden p-1.5 rounded-lg text-white/70 hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = isNavActive(item);
          return (
            <Link
              key={item.href}
              href={item.href}
              prefetch={false}
              onClick={onNavigate}
              className={cn(
                'flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-[13.5px] font-medium transition-all',
                active
                  ? 'dc-nav-active text-white'
                  : 'text-[#c5c7ee] hover:text-white hover:bg-white/8'
              )}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="p-3 border-t border-white/10 space-y-2.5">
        {(!requireAuth || user) && (
          <Link
            href="/settings"
            prefetch={false}
            onClick={onNavigate}
            className="block px-3 py-2.5 rounded-xl bg-white/6 hover:bg-white/10 border border-white/10 transition-colors"
          >
            <div className="flex items-center justify-between gap-2 text-[11.5px] text-[#b6b9e6]">
              <span>GitHub Push Auth</span>
              <span
                className={cn(
                  'w-2 h-2 rounded-full shrink-0',
                  githubConnected ? 'bg-emerald-400' : 'bg-amber-400'
                )}
              />
            </div>
            <div className="text-[12.5px] font-medium text-white truncate mt-0.5">
              {githubConnected && githubUser
                ? `@${githubUser.login}`
                : 'Configure GitHub token'}
            </div>
          </Link>
        )}

        {user ? (
          <div className="flex items-center justify-between gap-2 px-2 py-1.5">
            <div className="flex items-center gap-2 min-w-0">
              {user.photoURL ? (
                <Image
                  src={user.photoURL}
                  alt={user.displayName || 'Developer'}
                  width={28}
                  height={28}
                  className="rounded-full object-cover shrink-0 border border-white/20"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-7 h-7 rounded-full bg-indigo-500/40 flex items-center justify-center text-[12px] font-semibold shrink-0">
                  {(user.displayName || user.email || 'D')[0]?.toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-white truncate">
                  {user.displayName || user.email?.split('@')[0] || 'Developer'}
                </div>
                <div className="text-[10.5px] text-[#a7aae0] truncate">{user.email}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void logOut()}
              title="Sign out"
              aria-label="Sign out"
              className="p-1.5 rounded-lg text-[#c5c7ee] hover:text-white hover:bg-white/10 shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void signIn()}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-white text-[#17153b] text-[13px] font-semibold hover:bg-[#eef0ff] transition-colors"
          >
            <LogIn className="w-4 h-4" />
            <span>Sign in with Google</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col lg:block">
      {/* Desktop fixed frosted glass sidebar — locked in place */}
      <aside className="hidden lg:block fixed inset-y-0 left-0 w-[220px] z-30 dc-sidebar-bg">
        {renderSidebarBody()}
      </aside>

      {/* Mobile slide-over sidebar */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <button
            type="button"
            aria-label="Close menu backdrop"
            onClick={() => setMobileOpen(false)}
            className="fixed inset-0 bg-[#0e0d22]/55 backdrop-blur-sm"
          />
          <aside className="relative w-[240px] max-w-[82vw] h-full dc-sidebar-bg z-10 shadow-2xl">
            {renderSidebarBody(() => setMobileOpen(false))}
          </aside>
        </div>
      )}

      {/* Main workspace column */}
      <div className="lg:pl-[220px] min-h-screen flex flex-col">
        <header className="sticky top-0 z-20 bg-[#f2f4ff]/75 backdrop-blur-md border-b border-[#d9def4]/75">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden p-2 rounded-xl text-[#17153b] hover:bg-[#eef0fb] transition-colors"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                {breadcrumb && (
                  <div className="text-[11px] sm:text-[11.5px] font-medium text-[#6f7296] truncate">
                    {breadcrumb}
                  </div>
                )}
                <h1 className="text-[17px] sm:text-[20px] font-bold tracking-tight text-[#17153b] truncate">
                  {title}
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
              {(!requireAuth || user) && actions}
              {authReady && !user && (
                <button
                  type="button"
                  onClick={() => void signIn()}
                  className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-3.5 py-1.5 sm:py-2 rounded-xl dc-btn-primary text-white text-[12.5px] sm:text-[13px] font-semibold whitespace-nowrap transition-opacity"
                >
                  <LogIn className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  <span>Sign in</span>
                </button>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {authError && (
            <div
              role="alert"
              className="mb-5 px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-[13.5px] text-red-800"
            >
              {authError}
            </div>
          )}

          {requireAuth && !authReady ? (
            <div className="py-24 flex items-center justify-center gap-2.5 text-[14px] text-[#565878]">
              <Loader2 className="w-4 h-4 animate-spin text-[#6338f5]" />
              <span>Checking workspace session...</span>
            </div>
          ) : requireAuth && !user ? (
            <section className="py-10 sm:py-16 flex items-center justify-center">
              <div className="w-full max-w-md bg-white/95 rounded-2xl border border-[#dfe2f7] shadow-[0_14px_40px_-16px_rgba(23,21,59,0.12)] px-6 py-8 sm:px-8 sm:py-9 text-center">
                <div className="w-16 h-16 rounded-2xl bg-[#0e0d22] flex items-center justify-center overflow-hidden mx-auto shadow-md shadow-purple-500/20 mb-5">
                  <Image
                    src="/assets/drcode/drcode-logo.png"
                    alt="DrCode"
                    width={64}
                    height={64}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                </div>
                <h2 className="text-[20px] sm:text-[22px] font-bold tracking-tight text-[#17153b] text-balance">
                  Sign in to access your DrCode Workspace
                </h2>
                <p className="text-[13.5px] text-[#565878] mt-2.5 leading-relaxed">
                  Google Sign-In secures your saved repositories, findings, code repairs, and pull request history in your private database.
                </p>
                <div className="mt-6">
                  <button
                    type="button"
                    onClick={() => void signIn()}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl dc-btn-primary text-white text-[13.5px] font-semibold"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>Sign in with Google</span>
                  </button>
                </div>
                <div className="mt-5 pt-4 border-t border-[#eceefa]">
                  <Link
                    href="/repositories"
                    prefetch={false}
                    className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#4f46e5] hover:underline"
                  >
                    <span>Browse Trending &amp; Top Repositories</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            </section>
          ) : (
            children
          )}
        </main>
      </div>
    </div>
  );
}
