'use client';

import Link from 'next/link';
import Image from 'next/image';
import { ArrowRight } from 'lucide-react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';

const WORKFLOW = [
  'CONNECT',
  'ANALYZE',
  'DISCOVER',
  'INVESTIGATE',
  'REPAIR',
  'TEST',
  'PREVIEW',
  'REVIEW',
  'APPROVE',
  'CONTRIBUTE',
];

const CAPABILITY_STATUS = [
  {
    system: 'Authentication & Workspace Isolation',
    status: 'Live',
    detail: 'Firebase Google Sign-In with owner-scoped Firestore rules and server timestamps.',
  },
  {
    system: 'GitHub Repository Ingestion',
    status: 'Live',
    detail: 'Public repos via live GitHub REST API with zero login or token; private repos via one-click GitHub OAuth.',
  },
  {
    system: 'Repository Intelligence & Static Analysis',
    status: 'Live',
    detail: 'Commit SHA snapshots, tech detection, symbol/import/API/DB model extraction, hygiene rules, test discovery, and live OSV.dev CVE checks.',
  },
  {
    system: 'Automated Investigation, Repair & Independent Review',
    status: 'Live',
    detail: 'Managed server-side engine with prompt-injection fencing, full-file patch generation, unified diff computation, and separate reviewer critique.',
  },
  {
    system: 'Browser Preview',
    status: 'Static HTML only',
    detail: 'Sandboxed iframe with console bridge and responsive viewports for static HTML repos. Server/container runtimes report unsupported status plainly.',
  },
  {
    system: 'Approval-Gated GitHub Contributions',
    status: 'Live (GitHub OAuth)',
    detail: 'Duplicate issue search, SHA-256 payload hash re-verification on server, fork creation, branch creation, commit, and real PR/issue submission using your connected GitHub account.',
  },
  {
    system: 'Disposable Container Test Execution',
    status: 'Requires config',
    detail: 'Automated build/test execution for arbitrary server runtimes requires an external isolated runner (SANDBOX_RUNNER_URL).',
  },
  {
    system: 'GitHub App Webhooks & Multi-Provider Adapters',
    status: 'Requires config',
    detail: 'Webhook ingestion and external provider adapters (OpenAI-compatible, Hugging Face, self-hosted) require external app registration and credentials.',
  },
];

const SECURITY_BOUNDARIES = [
  {
    plane: 'Trusted Control Plane',
    items: 'Authentication, Firestore database, GitHub request validation, managed server-side code analysis, SHA-256 approval hash verification, and audit logging.',
  },
  {
    plane: 'Untrusted Execution Plane',
    items: 'Fetched repository source files, manifest dependencies, static HTML preview content inside sandboxed iframes, and any user-provided build scripts.',
  },
];

export default function DocsPage() {
  return (
    <WorkspaceShell title="Documentation" breadcrumb="DrCode Workspace" requireAuth={true}>
      <div className="max-w-5xl space-y-12 py-2">
        <section className="max-w-3xl pb-10 border-b border-[#d5dbf2]">
          <p className="text-[13px] font-semibold text-[#4f46e5] mb-3">Technical Documentation</p>
          <h1 className="text-[clamp(2rem,4vw,3rem)] font-bold tracking-[-0.03em] leading-[1.1] text-[#17153b] mb-4 text-balance">
            DrCode Architecture &amp; System Status
          </h1>
          <p className="text-[16px] leading-[1.65] text-[#565878]">
            Every capability in DrCode runs on real fetched repositories and explicit human approval. Features requiring external infrastructure are marked plainly rather than simulated.
          </p>
        </section>

        <section className="pb-12 border-b border-[#d5dbf2] space-y-6">
          <div>
            <h2 className="text-[22px] font-bold tracking-tight text-[#17153b] mb-2">
              DrCode Workspace Preview &amp; Page Walkthrough
            </h2>
            <p className="text-[14.5px] text-[#565878]">
              Find the problems. Fix with intelligence. Contribute with confidence.
            </p>
          </div>
          <div className="rounded-2xl overflow-hidden border border-[#d5dbf2] shadow-lg shadow-indigo-950/5 bg-[#f5f6ff]">
            <Image
              src="/assets/drcode/screenshot.png"
              alt="DrCode 100/100 repository verification and Pull Request workflow"
              width={1440}
              height={900}
              className="w-full h-auto block"
              referrerPolicy="no-referrer"
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {[
              {
                src: '/assets/drcode/screenshots/01-overview-home.png',
                title: '1. Overview & Workspace Sign-In (/)',
                alt: 'DrCode Overview and Google Sign-In workspace gate',
              },
              {
                src: '/assets/drcode/screenshots/02-repositories-trending.png',
                title: '2. Trending Repository Discovery (/repositories)',
                alt: 'DrCode Trending open-source repositories discovery feed',
              },
              {
                src: '/assets/drcode/screenshots/03-repositories-contribute.png',
                title: '3. Open-Source Contribute Queue (?tab=contribute)',
                alt: 'DrCode Contribute repository discovery feed',
              },
              {
                src: '/assets/drcode/screenshots/04-fix-diff-view.png',
                title: '4. Code Editor & Live Diff (/fix/[findingId])',
                alt: 'DrCode unified diff and guided repair editor',
              },
              {
                src: '/assets/drcode/screenshots/05-fix-verified-100.png',
                title: '5. 100/100 Confidence & 6-Gate Safety Check',
                alt: 'DrCode 100 out of 100 build and maintainer verification breakdown',
              },
              {
                src: '/assets/drcode/screenshots/06-pr-sent-locked.png',
                title: '6. PR Published & Duplicate PR Lock',
                alt: 'DrCode Pull Request shipped confirmation and emerald duplicate lock button',
              },
            ].map((shot) => (
              <figure
                key={shot.src}
                className="rounded-xl overflow-hidden border border-[#d5dbf2] bg-white/80 shadow-sm"
              >
                <Image
                  src={shot.src}
                  alt={shot.alt}
                  width={1440}
                  height={900}
                  className="w-full h-auto block"
                  referrerPolicy="no-referrer"
                />
                <figcaption className="px-3.5 py-2.5 text-[12.5px] font-semibold text-[#17153b] border-t border-[#eceefa]">
                  {shot.title}
                </figcaption>
              </figure>
            ))}
          </div>
        </section>

        <section className="pb-12 border-b border-[#d5dbf2]">
          <h2 className="text-[22px] font-bold tracking-tight text-[#17153b] mb-4">
            End-to-end engineering workflow
          </h2>
          <p className="font-mono text-[13px] leading-relaxed text-[#454768] break-words">
            {WORKFLOW.join('  →  ')}
          </p>
        </section>

        <section>
          <h2 className="text-[22px] font-bold tracking-tight text-[#17153b] mb-2">
            Live capabilities vs. external configuration
          </h2>
          <p className="text-[14.5px] text-[#565878] mb-6">
            Current implementation status across the nine DrCode engineering systems.
          </p>
          <div className="border-t border-b border-[#d5dbf2] divide-y divide-[#d5dbf2]">
            {CAPABILITY_STATUS.map((row) => (
              <div key={row.system} className="py-4 grid grid-cols-1 md:grid-cols-12 gap-2 md:gap-6 items-baseline">
                <div className="md:col-span-4 text-[14.5px] font-semibold text-[#17153b]">{row.system}</div>
                <div
                  className={`md:col-span-2 text-[13px] font-semibold ${
                    row.status.startsWith('Live')
                      ? 'text-emerald-700'
                      : row.status === 'Static HTML only'
                      ? 'text-amber-700'
                      : 'text-[#6f7296]'
                  }`}
                >
                  {row.status}
                </div>
                <div className="md:col-span-6 text-[14px] leading-relaxed text-[#565878]">{row.detail}</div>
              </div>
            ))}
          </div>
        </section>

        <section>
          <h2 className="text-[22px] font-bold tracking-tight text-[#17153b] mb-6">
            Security boundaries
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-10 border-t border-[#d5dbf2] pt-8">
            {SECURITY_BOUNDARIES.map((b) => (
              <div key={b.plane}>
                <h3 className="text-[16px] font-bold text-[#17153b] mb-2">{b.plane}</h3>
                <p className="text-[14.5px] leading-relaxed text-[#565878]">{b.items}</p>
              </div>
            ))}
          </div>
          <div className="mt-8 pt-6 border-t border-[#d5dbf2] text-[14px] text-[#565878] space-y-2 max-w-3xl">
            <p>
              All repository files passed to the managed analysis engine are wrapped inside explicit untrusted-data boundaries to resist prompt injection. Secret formats are redacted prior to storage or snippet display.
            </p>
            <p>
              GitHub access tokens are encrypted on the server and backed up to your owner-only profile so your connection stays intact across sessions until you explicitly remove it.
            </p>
          </div>
        </section>

        <section className="pt-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-t border-[#d5dbf2]">
          <div>
            <h2 className="text-[20px] font-bold text-[#17153b]">Start inspecting a repository</h2>
            <p className="text-[14px] text-[#565878]">Scan any GitHub repository URL and push clean Pull Requests.</p>
          </div>
          <Link
            href="/"
            className="inline-flex items-center gap-2 px-5 py-2.5 text-[14px] font-semibold text-white dc-btn-primary rounded-xl whitespace-nowrap self-start sm:self-auto"
          >
            <span>Open DrCode</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </section>
      </div>
    </WorkspaceShell>
  );
}
