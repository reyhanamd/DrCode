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
const SHARED_APP_URL =
  'https://ais-pre-jbbyy2wuz2676d7v275p3f-799205699644.asia-southeast1.run.app';
const PRODUCTION_CALLBACK_URL = `${PRODUCTION_DOMAIN}/auth/callback`;

export default function IntegrationsPage() {
  const {
    githubConnected,
    githubOAuthConfigured,
    githubUser,
    refreshGitHubStatus,
    disconnectGitHub,
  } = useApp();

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);

  const handleCopyValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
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
      <div className="max-w-3xl divide-y divide-[#d5dbf2]">
        {/* GitHub OAuth & Account Section */}
        <section className="py-7 first:pt-2 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-[#17153b] text-white flex items-center justify-center shrink-0">
                <Github className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-[17px] font-bold text-[#17153b]">
                  GitHub Account Connection
                </h2>
                <p className="text-[13.5px] text-[#565878] mt-0.5 leading-relaxed">
                  Used when pushing commits, creating forks, and opening Pull Requests from Fix &amp; Push.
                </p>
              </div>
            </div>

            {githubConnected ? (
              <button
                type="button"
                disabled={disconnecting}
                onClick={() => setConfirmDisconnectOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-red-200 bg-white/80 text-[13px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 shrink-0"
              >
                <Unplug className="w-4 h-4" />
                <span>{disconnecting ? 'Disconnecting...' : 'Disconnect GitHub'}</span>
              </button>
            ) : (
              <ConnectGitHubButton onConnected={refreshGitHubStatus} />
            )}
          </div>

          {githubConnected && githubUser ? (
            <div className="py-3.5 border-y border-emerald-200/80 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                {githubUser.avatarUrl && (
                  <Image
                    src={githubUser.avatarUrl}
                    alt={githubUser.login}
                    width={38}
                    height={38}
                    className="rounded-full shrink-0"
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
                  <div className="text-[12.5px] text-emerald-800">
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
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
              <div className="text-[13.5px] text-[#565878]">
                {githubOAuthConfigured
                  ? 'Connect with GitHub OAuth above, or add a Personal Access Token directly in Settings.'
                  : 'Use a Personal Access Token in Settings to push PRs immediately, or configure GitHub OAuth using the callback URL below.'}
              </div>
              <Link
                href="/settings"
                prefetch={false}
                className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#4f46e5] hover:underline shrink-0"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Add Token in Settings →</span>
              </Link>
            </div>
          )}
        </section>

        {/* Production Domain & OAuth Callback Configuration */}
        <section className="py-7 space-y-5">
          <div className="flex items-start gap-3">
            <Globe className="w-5 h-5 text-[#4f46e5] mt-0.5 shrink-0" />
            <div>
              <h2 className="text-[16.5px] font-bold text-[#17153b]">
                Production Domain &amp; GitHub OAuth Callback
              </h2>
              <p className="text-[13.5px] text-[#565878] mt-1 leading-relaxed">
                Configure this exact production URL in your GitHub OAuth App settings and Vercel deployment environment so authentication redirects to your live domain.
              </p>
            </div>
          </div>

          <div className="divide-y divide-[#dce0f5]">
            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span className="text-[12.5px] font-semibold text-[#565878] shrink-0">
                Production App Link
              </span>
              <div className="flex items-center gap-3 min-w-0">
                <a
                  href={PRODUCTION_DOMAIN}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[13px] text-[#4f46e5] hover:underline truncate"
                >
                  <span>{PRODUCTION_DOMAIN}</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopyValue('prod', PRODUCTION_DOMAIN)}
                  className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#4f46e5] hover:underline shrink-0"
                >
                  {copiedKey === 'prod' ? (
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

            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span className="text-[12.5px] font-semibold text-[#565878] shrink-0">
                AI Studio Live App Link
              </span>
              <div className="flex items-center gap-3 min-w-0">
                <a
                  href={SHARED_APP_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[13px] text-[#17153b] hover:text-[#4f46e5] hover:underline truncate"
                >
                  <span className="truncate">{SHARED_APP_URL}</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopyValue('shared', SHARED_APP_URL)}
                  className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#4f46e5] hover:underline shrink-0"
                >
                  {copiedKey === 'shared' ? (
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

            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <span className="text-[12.5px] font-semibold text-[#565878] shrink-0">
                Authorization Callback URL
              </span>
              <div className="flex items-center gap-2 min-w-0">
                <code className="font-mono text-[13px] text-[#17153b] overflow-x-auto">
                  {PRODUCTION_CALLBACK_URL}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyValue('callback', PRODUCTION_CALLBACK_URL)}
                  className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#4f46e5] hover:underline shrink-0"
                >
                  {copiedKey === 'callback' ? (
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
