'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Github } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getVaultHeaders, setClientVaultToken } from '@/lib/github-vault-client';

interface ConnectGitHubButtonProps {
  onConnected: () => Promise<void> | void;
  label?: string;
  className?: string;
}

function isTrustedOAuthOrigin(origin: string): boolean {
  return origin === window.location.origin;
}

export function ConnectGitHubButton({
  onConnected,
  label = 'Connect GitHub',
  className,
}: ConnectGitHubButtonProps) {
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setError(null);
        void onConnected();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setError(typeof event.data.error === 'string' ? event.data.error : 'GitHub connection failed.');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [onConnected]);

  const handleConnect = async () => {
    setError(null);
    setConnecting(true);
    try {
      const response = await fetch('/api/auth/url', { credentials: 'include' });
      const data = (await response.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!response.ok || !data.url) {
        setConnecting(false);
        setError(data.error || 'Could not start GitHub OAuth connection.');
        return;
      }

      const popup = window.open(data.url, 'oauth_popup', 'width=600,height=700');
      if (!popup) {
        setConnecting(false);
        setError('Please allow popups for this site to connect your GitHub account.');
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        try {
          const statusRes = await fetch('/api/auth/status', {
            credentials: 'include',
            cache: 'no-store',
            headers: getVaultHeaders(),
          });
          if (statusRes.ok) {
            const status = (await statusRes.json()) as {
              connected?: boolean;
              vaultToken?: string;
            };
            if (status.vaultToken) {
              setClientVaultToken(status.vaultToken);
            }
            if (status.connected) {
              void onConnected();
            }
          }
        } catch {
          // Ignore transient status check errors when popup is manually closed
        }
      }, 500);
    } catch (err) {
      setConnecting(false);
      setError(err instanceof Error ? err.message : 'GitHub OAuth error.');
    }
  };

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => void handleConnect()}
        disabled={connecting}
        className={cn(
          'inline-flex items-center gap-2 px-4 py-2 text-[13.5px] font-medium text-white bg-[#17153b] hover:bg-[#27235d] rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap',
          className
        )}
      >
        <Github className="w-4 h-4 shrink-0" />
        <span>{connecting ? 'Connecting...' : label}</span>
      </button>
      {error && (
        <p role="alert" className="text-[12.5px] text-[#b91c1c]">
          {error}
        </p>
      )}
    </div>
  );
}
