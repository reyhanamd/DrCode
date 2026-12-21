'use client';

import React, { useCallback, useState, useSyncExternalStore } from 'react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { ConnectGitHubButton } from '@/components/github/connect-github-button';
import { useApp } from '@/components/providers/app-providers';

const emptySubscribe = () => () => {};

export default function IntegrationsPage() {
  const {
    user,
    githubConnected,
    githubOAuthConfigured,
    githubUser,
    refreshGitHubStatus,
    disconnectGitHub,
  } = useApp();
  const [notice, setNotice] = useState<string | null>(null);
  const callbackUrl = useSyncExternalStore(
    emptySubscribe,
    () => `${window.location.origin}/auth/callback`,
    () => ''
  );

  const handleConnected = useCallback(async () => {
    await refreshGitHubStatus();
    setNotice('GitHub account connected. You can now contribute issues and pull requests directly.');
  }, [refreshGitHubStatus]);

  const handleDisconnect = async () => {
    await disconnectGitHub();
    setNotice('GitHub account disconnected.');
  };

  const services = [
    {
      name: 'Public GitHub Browsing & Scanning',
      status: 'Active',
      detail: 'Inspect any public repository, browse files, preview static HTML apps, run static/OSV.dev scans, and generate AI analyses with zero login or token required.',
    },
    {
      name: 'GitHub OAuth Contributions',
      status: githubConnected
        ? 'Connected'
        : githubOAuthConfigured
        ? 'Ready to connect'
        : 'Needs OAuth credentials',
      detail: 'Authorize once via GitHub OAuth to unlock your repositories, private repo access, and approval-gated issue and pull request submissions without handling manual tokens.',
    },
    {
      name: 'Firebase Authentication & Firestore',
      status: user ? 'Connected' : 'Sign in required',
      detail: 'Persists repositories, scans, evidence findings, generated patches, and contribution drafts scoped to your user account.',
    },
    {
      name: 'Gemini AI Analysis & Repair',
      status: 'Server-managed',
      detail: 'Executes root-cause investigation, patch generation, independent diff review, and code explanations on the server.',
    },
    {
      name: 'OSV.dev Vulnerability Database',
      status: 'Active',
      detail: 'Queried live during repository scans to match pinned npm and PyPI packages against real security advisories.',
    },
    {
      name: 'External Container Sandbox Runner',
      status: 'Not configured',
      detail: 'Static HTML repositories preview directly in a sandboxed iframe. Full-stack Node/Python/Docker previews require setting SANDBOX_RUNNER_URL.',
    },
  ];

  return (
    <WorkspaceShell title="Integrations" breadcrumb="Configuration" requireAuth={false}>
      {/* One-Click GitHub OAuth Connection */}
      <section className="pb-10 border-b border-[#e6e8ec] max-w-2xl">
        <div className="flex items-baseline justify-between gap-4 mb-2">
          <h2 className="text-[19px] font-semibold text-[#111318]">GitHub Account Connection</h2>
          <span
            className={`text-[13px] font-medium ${
              githubConnected ? 'text-[#15803d]' : 'text-[#5a6270]'
            }`}
          >
            {githubConnected && githubUser
              ? `Connected as @${githubUser.login}`
              : 'Public browsing active'}
          </span>
        </div>
        <p className="text-[14px] leading-relaxed text-[#5a6270] mb-5">
          No token is needed to browse, scan, inspect code, or preview public repositories. Connect your GitHub account once to contribute approved issues and pull requests directly on repositories (and access your private repos). Your session stays securely on the server.
        </p>

        {notice && <p className="mb-4 text-[13.5px] text-[#15803d]">{notice}</p>}

        {githubConnected && githubUser ? (
          <div className="pt-4 border-t border-[#e6e8ec] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-[13.5px] text-[#444c58]">
              <div>
                <span className="font-medium text-[#111318]">
                  {githubUser.name || githubUser.login}
                </span>{' '}
                · {githubUser.publicRepos} public repos
              </div>
              <div className="text-[12.5px] text-[#7c8594] mt-0.5">
                Authorized scopes:{' '}
                {githubUser.scopes.length > 0 ? githubUser.scopes.join(', ') : 'repo, read:user'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleDisconnect()}
              className="px-3.5 py-2 text-[13px] text-[#b91c1c] border border-[#fecaca] rounded-md hover:bg-[#fef2f2]"
            >
              Disconnect GitHub
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <ConnectGitHubButton onConnected={handleConnected} />
            {!githubOAuthConfigured && (
              <div className="pt-3 border-t border-[#e6e8ec] text-[13px] text-[#5a6270] space-y-1.5">
                <p className="font-medium text-[#111318]">OAuth app setup required</p>
                <p>
                  Add <code className="font-mono text-[12px]">GITHUB_CLIENT_ID</code> and{' '}
                  <code className="font-mono text-[12px]">GITHUB_CLIENT_SECRET</code> in{' '}
                  <strong>Settings &gt; Secrets</strong>.
                </p>
                {callbackUrl && (
                  <p>
                    Callback URL:{' '}
                    <code className="font-mono text-[12px] text-[#111318] break-all">
                      {callbackUrl}
                    </code>
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Platform Integrations Status */}
      <section className="py-10">
        <h2 className="text-[17px] font-semibold text-[#111318] pb-3 border-b border-[#e6e8ec]">
          Connected services &amp; optional infrastructure
        </h2>
        <div className="divide-y divide-[#e6e8ec]">
          {services.map((svc) => (
            <div
              key={svc.name}
              className="py-5 flex flex-col md:flex-row md:items-start justify-between gap-2 md:gap-8"
            >
              <div className="max-w-xl">
                <div className="text-[15px] font-medium text-[#111318]">{svc.name}</div>
                <p className="text-[13.5px] text-[#5a6270] mt-1 leading-relaxed">{svc.detail}</p>
              </div>
              <div
                className={`text-[13px] font-medium shrink-0 ${
                  svc.status === 'Connected' ||
                  svc.status === 'Active' ||
                  svc.status === 'Server-managed'
                    ? 'text-[#15803d]'
                    : svc.status === 'Ready to connect'
                    ? 'text-[#1d4ed8]'
                    : 'text-[#7c8594]'
                }`}
              >
                {svc.status}
              </div>
            </div>
          ))}
        </div>
      </section>
    </WorkspaceShell>
  );
}
