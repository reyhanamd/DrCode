'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Github,
  Globe,
  KeyRound,
  Unplug,
} from 'lucide-react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { ConnectGitHubButton } from '@/components/github/connect-github-button';
import { ConfirmDeleteModal } from '@/components/common/confirm-delete-modal';
import { useApp } from '@/components/providers/app-providers';

const PRODUCTION_DOMAIN = 'https://drcode03.vercel.app';
const PRODUCTION_CALLBACK_URL = `${PRODUCTION_DOMAIN}/auth/callback`;

export default function IntegrationsPage() {
  const {
    githubConnected,
    githubOAuthConfigured,
    githubUser,
    refreshGitHubStatus,
    disconnectGitHub,
  } = useApp();

  const [copiedCallback, setCopiedCallback] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);

  const handleCopyCallback = async () => {
    try {
      await navigator.clipboard.writeText(PRODUCTION_CALLBACK_URL);
      setCopiedCallback(true);
      setTimeout(() => setCopiedCallback(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    try {
      await disconnectGitHub();
      setConfirmDisconnectOpen(false);
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <WorkspaceShell title="Integrations" breadcrumb="DrCode Workspace">
      <div className="max-w-3xl space-y-6">
        {/* GitHub OAuth & Account Card */}
        <section className="dc-card rounded-2xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-2xl bg-[#17153b] text-white flex items-center justify-center shrink-0">
                <Github className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-[17px] font-bold text-[#17153b]">
                  GitHub Account Connection
                </h2>
                <p className="text-[13px] text-[#565878]">
                  Required only when pushing commits, creating forks, and opening Pull Requests from Fix &amp; Push.
                </p>
              </div>
            </div>

            {githubConnected ? (
              <button
                type="button"
                disabled={disconnecting}
                onClick={() => setConfirmDisconnectOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-red-200 bg-white text-[13px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 shrink-0"
              >
                <Unplug className="w-4 h-4" />
                <span>{disconnecting ? 'Disconnecting...' : 'Disconnect GitHub'}</span>
              </button>
            ) : (
              <ConnectGitHubButton onConnected={refreshGitHubStatus} />
            )}
          </div>

          {githubConnected && githubUser ? (
            <div className="p-4 rounded-xl bg-emerald-50/80 border border-emerald-200 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                {githubUser.avatarUrl && (
                  <Image
                    src={githubUser.avatarUrl}
                    alt={githubUser.login}
                    width={40}
                    height={40}
                    className="rounded-full border border-emerald-200 shrink-0"
                    referrerPolicy="no-referrer"
                  />
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[14px] font-bold text-emerald-950">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="truncate">
                      Connected as @{githubUser.login}
                      {githubUser.name ? ` (${githubUser.name})` : ''}
                    </span>
                  </div>
                  <div className="text-[12px] text-emerald-800">
                    Ready to fork, branch, commit fixes, and open Pull Requests automatically.
                  </div>
                </div>
              </div>
              <a
                href={githubUser.htmlUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-emerald-800 hover:underline shrink-0"
              >
                <span>Profile</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-[#f5f6ff] border border-[#dfe2f7] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-[13px] text-[#454768]">
                {githubOAuthConfigured
                  ? 'Connect with GitHub OAuth above, or add a Personal Access Token directly in Settings.'
                  : 'Use a Personal Access Token in Settings to push PRs immediately, or configure GitHub OAuth using the callback URL below.'}
              </div>
              <Link
                href="/settings"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#d7dbf2] text-[12.5px] font-semibold text-[#17153b] hover:border-[#6338f5] shrink-0"
              >
                <KeyRound className="w-3.5 h-3.5 text-[#6338f5]" />
                <span>Add Token in Settings</span>
              </Link>
            </div>
          )}
        </section>

        {/* Production Domain & OAuth Callback Configuration */}
        <section className="dc-card rounded-2xl p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#eef0fb] border border-[#dce0f7] flex items-center justify-center shrink-0">
              <Globe className="w-5 h-5 text-[#4f46e5]" />
            </div>
            <div>
              <h2 className="text-[16px] font-bold text-[#17153b]">
                Production Domain &amp; GitHub OAuth Callback
              </h2>
              <p className="text-[13px] text-[#565878] mt-0.5">
                Configure this exact production URL in your GitHub OAuth App settings and Vercel deployment environment so authentication redirects to your live domain.
              </p>
            </div>
          </div>

          <div className="space-y-3 pt-1">
            <div>
              <div className="text-[12px] font-semibold text-[#565878] mb-1">
                Production App Domain
              </div>
              <div className="px-3.5 py-2.5 rounded-xl bg-[#f5f6ff] border border-[#dfe2f7] font-mono text-[13px] text-[#17153b]">
                {PRODUCTION_DOMAIN}
              </div>
            </div>

            <div>
              <div className="text-[12px] font-semibold text-[#565878] mb-1">
                Authorization Callback URL
              </div>
              <div className="flex items-center gap-2">
                <code className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#f5f6ff] border border-[#dfe2f7] font-mono text-[13px] text-[#17153b] overflow-x-auto">
                  {PRODUCTION_CALLBACK_URL}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyCallback()}
                  className="h-10 px-3.5 rounded-xl bg-white border border-[#d7dbf2] hover:border-[#6338f5] text-[12.5px] font-semibold text-[#17153b] inline-flex items-center gap-1.5 shrink-0"
                >
                  {copiedCallback ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>

      <ConfirmDeleteModal
        open={confirmDisconnectOpen}
        title="Disconnect GitHub account?"
        description="This removes your saved GitHub token and connection from your account and database. You can reconnect anytime."
        itemName={githubUser ? `@${githubUser.login}` : undefined}
        confirmLabel="Yes, Disconnect"
        busy={disconnecting}
        onConfirm={handleDisconnect}
        onCancel={() => setConfirmDisconnectOpen(false)}
      />
    </WorkspaceShell>
  );
}
