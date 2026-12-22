import Link from 'next/link';
import Image from 'next/image';
import { ArrowRight } from 'lucide-react';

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
    <div className="min-h-screen bg-white text-[#111318]">
      <header className="w-full border-b border-[#e6e8ec] sticky top-0 z-30 bg-white/95 backdrop-blur-sm">
        <div className="max-w-[1200px] mx-auto h-16 px-6 md:px-10 flex items-center justify-between gap-6">
          <Link href="/" className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <Image
              src="/assets/drcode/drcode-logo.png"
              alt="DrCode"
              width={32}
              height={32}
              className="rounded-lg object-cover border border-[#e6e8ec]"
              referrerPolicy="no-referrer"
            />
            <span className="text-[17px] font-semibold tracking-tight text-[#111318]">
              DrCode
            </span>
          </Link>
          <nav className="hidden md:flex items-center gap-7 text-[14px] text-[#5a6270]" aria-label="Primary">
            <Link href="/#workflow" className="hover:text-[#111318] transition-colors whitespace-nowrap">How it works</Link>
            <Link href="/#security" className="hover:text-[#111318] transition-colors whitespace-nowrap">Security</Link>
            <Link href="/docs" className="text-[#111318] font-medium whitespace-nowrap">Docs</Link>
            <Link href="/dashboard" className="hover:text-[#111318] transition-colors whitespace-nowrap">Workspace</Link>
          </nav>
          <Link
            href="/repositories"
            className="px-4 py-2 text-[13.5px] font-medium text-white bg-[#1d4ed8] hover:bg-[#1e40af] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            Open Scanner
          </Link>
        </div>
      </header>

      <main className="max-w-[1200px] mx-auto px-6 md:px-10 py-14 md:py-20 space-y-16">
        <section className="max-w-3xl pb-12 border-b border-[#e6e8ec]">
          <p className="text-[13px] font-medium text-[#1d4ed8] mb-3">Technical Documentation · v1.0</p>
          <h1 className="text-[clamp(2rem,4vw,3rem)] font-semibold tracking-[-0.03em] leading-[1.08] text-[#111318] mb-4">
            DrCode Architecture &amp; System Status
          </h1>
          <p className="text-[16px] leading-[1.65] text-[#5a6270]">
            Every capability in DrCode runs on real fetched repositories and explicit human approval. Features requiring external infrastructure are marked plainly rather than simulated.
          </p>
        </section>

        <section className="pb-12 border-b border-[#e6e8ec]">
          <h2 className="text-[22px] font-semibold tracking-tight text-[#111318] mb-3">
            DrCode Workspace Preview
          </h2>
          <p className="text-[14.5px] text-[#5a6270] mb-5">
            Find the problems. Fix with intelligence. Contribute with confidence.
          </p>
          <div className="rounded-2xl overflow-hidden border border-[#e6e8ec] shadow-lg bg-[#f5f6ff]">
            <Image
              src="/assets/drcode/screenshot.png"
              alt="DrCode dashboard screenshot showing repository audit and Pull Request workflow"
              width={1440}
              height={900}
              className="w-full h-auto block"
              referrerPolicy="no-referrer"
            />
          </div>
        </section>

        <section className="pb-12 border-b border-[#e6e8ec]">
          <h2 className="text-[22px] font-semibold tracking-tight text-[#111318] mb-4">
            End-to-end engineering workflow
          </h2>
          <p className="font-mono text-[13px] leading-relaxed text-[#353b45] break-words">
            {WORKFLOW.join('  →  ')}
          </p>
        </section>

        <section>
          <h2 className="text-[22px] font-semibold tracking-tight text-[#111318] mb-2">
            Live capabilities vs. external configuration
          </h2>
          <p className="text-[14.5px] text-[#5a6270] mb-6">
            Current implementation status across the nine DrCode engineering systems.
          </p>
          <div className="border-t border-b border-[#e6e8ec] divide-y divide-[#e6e8ec]">
            {CAPABILITY_STATUS.map((row) => (
              <div key={row.system} className="py-4 grid grid-cols-1 md:grid-cols-12 gap-2 md:gap-6 items-baseline">
                <div className="md:col-span-4 text-[14.5px] font-medium text-[#111318]">{row.system}</div>
                <div
                  className={`md:col-span-2 text-[13px] font-medium ${
                    row.status.startsWith('Live')
                      ? 'text-[#15803d]'
                      : row.status === 'Static HTML only'
                      ? 'text-[#a16207]'
                      : 'text-[#5a6270]'
                  }`}
                >
                  {row.status}
                </div>
                <div className="md:col-span-6 text-[14px] leading-relaxed text-[#5a6270]">{row.detail}</div>
              </div>
            ))}
          </div>
        </section>

        <section>
          <h2 className="text-[22px] font-semibold tracking-tight text-[#111318] mb-6">
            Security boundaries
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-10 border-t border-[#e6e8ec] pt-8">
            {SECURITY_BOUNDARIES.map((b) => (
              <div key={b.plane}>
                <h3 className="text-[16px] font-semibold text-[#111318] mb-2">{b.plane}</h3>
                <p className="text-[14.5px] leading-relaxed text-[#5a6270]">{b.items}</p>
              </div>
            ))}
          </div>
          <div className="mt-8 pt-6 border-t border-[#e6e8ec] text-[14px] text-[#5a6270] space-y-2 max-w-3xl">
            <p>
              All repository files passed to the managed analysis engine are wrapped inside explicit untrusted-data boundaries to resist prompt injection. Secret formats are redacted prior to storage or snippet display.
            </p>
            <p>
              GitHub access tokens are encrypted on the server and backed up to your owner-only profile so your connection stays intact across sessions until you explicitly remove it.
            </p>
          </div>
        </section>

        <section className="pt-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-t border-[#e6e8ec]">
          <div>
            <h2 className="text-[20px] font-semibold text-[#111318]">Start inspecting a repository</h2>
            <p className="text-[14px] text-[#5a6270]">Validate any public GitHub URL with zero token setup.</p>
          </div>
          <Link
            href="/repositories"
            className="inline-flex items-center gap-2 px-5 py-2.5 text-[14px] font-medium text-white bg-[#1d4ed8] hover:bg-[#1e40af] rounded-md whitespace-nowrap self-start sm:self-auto"
          >
            <span>Analyze a Repository</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </section>
      </main>
    </div>
  );
}
