'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { ConfirmDeleteModal } from '@/components/common/confirm-delete-modal';
import { useApp } from '@/components/providers/app-providers';
import {
  clearUserGitHubVault,
  deleteAllUserCollectionDocs,
  getUserProfile,
  logActivity,
  updateUserGitHubVault,
  updateUserSettings,
} from '@/lib/firestore-data';

import {
  clearClientVaultToken,
  getVaultHeaders,
  setClientVaultToken,
} from '@/lib/github-vault-client';

export default function SettingsPage() {
  const { user, githubConnected, githubUser, refreshGitHubStatus, refreshRepositories } = useApp();

  // GitHub PAT credential state (HttpOnly server cookie + encrypted vault fallback)
  const [githubTokenInput, setGithubTokenInput] = useState('');
  const [hasGithubToken, setHasGithubToken] = useState(false);
  const [githubTokenHint, setGithubTokenHint] = useState<string | null>(null);
  const [githubMethod, setGithubMethod] = useState<string>('none');
  const [savingToken, setSavingToken] = useState(false);
  const [clearingToken, setClearingToken] = useState(false);

  // Workspace preferences stored in Firestore
  const [displayName, setDisplayName] = useState('');
  const [defaultBranch, setDefaultBranch] = useState('main');
  const [maxFilesPerScan, setMaxFilesPerScan] = useState(28);
  const [enableOsvScan, setEnableOsvScan] = useState(true);
  const [enableDocCheck, setEnableDocCheck] = useState(true);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [savingPrefs, setSavingPrefs] = useState(false);

  // Data deletion & disconnect confirmation state
  const [deletingData, setDeletingData] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [confirmRemoveToken, setConfirmRemoveToken] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/settings/credentials', {
      credentials: 'include',
      cache: 'no-store',
      headers: getVaultHeaders(),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        if (data.vaultToken) {
          setClientVaultToken(data.vaultToken);
        }
        setHasGithubToken(Boolean(data.hasGithubToken));
        setGithubTokenHint(data.githubTokenHint || null);
        setGithubMethod(data.githubMethod || 'none');
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [githubConnected]);

  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    let active = true;
    getUserProfile(uid)
      .then((profile) => {
        if (!active || !profile) return;
        setDisplayName(profile.displayName || '');
        setDefaultBranch(profile.defaultBranch || 'main');
        setMaxFilesPerScan(profile.maxFilesPerScan || 28);
        setEnableOsvScan(profile.enableOsvScan !== false);
        setEnableDocCheck(profile.enableDocCheck !== false);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load profile.');
      })
      .finally(() => {
        if (active) setLoadingProfile(false);
      });
    return () => {
      active = false;
    };
  }, [uid]);

  const handleSaveToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = githubTokenInput.trim();
    if (!trimmed) {
      setError('Enter a GitHub Personal Access Token before saving.');
      return;
    }
    setSavingToken(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/settings/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getVaultHeaders() },
        credentials: 'include',
        body: JSON.stringify({ githubToken: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Could not validate GitHub token.');
      }
      if (data.vaultToken) {
        setClientVaultToken(data.vaultToken);
        if (user) {
          await updateUserGitHubVault(user.uid, {
            githubVaultToken: data.vaultToken,
            githubTokenHint: data.githubTokenHint || 'saved',
            githubLogin: data.githubUser?.login || '',
            githubMethod: 'pat',
          }).catch(() => {});
        }
      }
      setGithubTokenInput('');
      setHasGithubToken(true);
      setGithubTokenHint(data.githubTokenHint || 'saved');
      setGithubMethod('pat');
      await refreshGitHubStatus();
      setNotice(
        `GitHub token verified for @${data.githubUser?.login || 'your account'} and saved permanently (even across logout) until you remove it.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save GitHub token.');
    } finally {
      setSavingToken(false);
    }
  };

  const handleRemoveToken = async () => {
    setClearingToken(true);
    setError(null);
    setNotice(null);
    try {
      const vaultHeaders = getVaultHeaders();
      clearClientVaultToken();
      if (user) {
        await clearUserGitHubVault(user.uid).catch(() => {});
      }
      const res = await fetch('/api/settings/credentials', {
        method: 'DELETE',
        credentials: 'include',
        headers: vaultHeaders,
      });
      if (!res.ok) {
        throw new Error('Could not remove GitHub credentials.');
      }
      setHasGithubToken(false);
      setGithubTokenHint(null);
      setGithubMethod('none');
      setConfirmRemoveToken(false);
      await refreshGitHubStatus();
      setNotice('GitHub token and session removed completely.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear token.');
    } finally {
      setClearingToken(false);
    }
  };

  const handleSavePreferences = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSavingPrefs(true);
    setError(null);
    setNotice(null);
    try {
      await updateUserSettings(user.uid, {
        displayName: displayName.trim() || user.displayName || 'Developer',
        defaultBranch: defaultBranch.trim() || 'main',
        maxFilesPerScan,
        enableOsvScan,
        enableDocCheck,
      });
      await logActivity(user.uid, {
        action: 'settings.updated',
        resourceType: 'user',
        resourceId: user.uid,
        summary: 'Updated scanner & workspace preferences',
      });
      setNotice('Workspace scan preferences saved to your database.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save preferences.');
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleDeleteAllData = async () => {
    if (!user) return;
    setDeletingData(true);
    setError(null);
    setNotice(null);
    try {
      const collections = [
        'contributions',
        'repairs',
        'findings',
        'scans',
        'repositories',
        'aiUsage',
        'activity',
      ];
      for (const col of collections) {
        await deleteAllUserCollectionDocs(user.uid, col);
      }
      await refreshRepositories();
      setConfirmClearAll(false);
      setNotice('All repositories, findings, repairs, and PR history removed from your database.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete workspace records.');
    } finally {
      setDeletingData(false);
    }
  };

  return (
    <WorkspaceShell title="Settings" breadcrumb="DrCode Workspace">
      <div className="max-w-3xl space-y-6">
        {error && (
          <div
            role="alert"
            className="px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-[13.5px] text-red-800"
          >
            {error}
          </div>
        )}

        {notice && (
          <div className="px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-[13.5px] text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {/* GitHub Token Settings */}
        <section className="dc-card rounded-2xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#eef0fb] border border-[#dce0f7] flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5 text-[#4f46e5]" />
              </div>
              <div>
                <h2 className="text-[16px] font-bold text-[#17153b]">
                  GitHub Token for Pushing Commits &amp; PRs
                </h2>
                <p className="text-[13px] text-[#565878] mt-0.5">
                  Scanning and browsing public repositories never requires a token. Add a GitHub Personal Access Token here (or use OAuth in Integrations) so Push can fork, commit fixes, and open Pull Requests under your account.
                </p>
              </div>
            </div>
            <Link
              href="/integrations"
              className="text-[12.5px] font-semibold text-[#4f46e5] hover:underline shrink-0"
            >
              Use GitHub OAuth →
            </Link>
          </div>

          {(hasGithubToken || githubConnected) && (
            <div className="p-3.5 rounded-xl bg-[#f5f6ff] border border-[#dfe2f7] flex flex-wrap items-center justify-between gap-3">
              <div className="text-[13px] text-[#17153b]">
                <span className="font-semibold">Active GitHub Auth:</span>{' '}
                {githubUser ? `@${githubUser.login}` : 'Connected'} (
                {githubMethod === 'pat' ? 'Personal Access Token' : 'OAuth'})
                {githubTokenHint && (
                  <span className="ml-2 font-mono text-[12px] text-[#565878]">
                    {githubTokenHint}
                  </span>
                )}
              </div>
              <button
                type="button"
                disabled={clearingToken}
                onClick={() => setConfirmRemoveToken(true)}
                className="px-3 py-1.5 rounded-lg border border-red-200 bg-white text-[12px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                {clearingToken ? 'Disconnecting...' : 'Remove / Disconnect'}
              </button>
            </div>
          )}

          <form onSubmit={(e) => void handleSaveToken(e)} className="space-y-3">
            <div>
              <label
                htmlFor="github-pat-input"
                className="block text-[12px] font-semibold text-[#565878] mb-1"
              >
                GitHub Personal Access Token (repo / public_repo scope)
              </label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  id="github-pat-input"
                  type="password"
                  value={githubTokenInput}
                  onChange={(e) => setGithubTokenInput(e.target.value)}
                  placeholder="ghp_... or github_pat_..."
                  autoComplete="off"
                  className="flex-1 h-10 px-3.5 rounded-xl bg-white border border-[#d7dbf2] font-mono text-[13px] text-[#17153b] focus:outline-none focus:border-[#6338f5]"
                />
                <button
                  type="submit"
                  disabled={savingToken}
                  className="h-10 px-5 rounded-xl dc-btn-primary text-white text-[13px] font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {savingToken ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verifying...</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      <span>Save GitHub Token</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>
        </section>

        {/* Scan & Workspace Preferences */}
        <section className="dc-card rounded-2xl p-6">
          <h2 className="text-[16px] font-bold text-[#17153b]">
            Scanner &amp; Profile Preferences
          </h2>
          <p className="text-[13px] text-[#565878] mt-0.5 mb-5">
            Default settings used when auditing repository sections and marking problems.
          </p>

          {loadingProfile ? (
            <div className="py-6 text-[13px] text-[#6f7296] flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading settings...</span>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSavePreferences(e)} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[12px] font-semibold text-[#565878] mb-1">
                    Display Name
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-white border border-[#d7dbf2] text-[13.5px] text-[#17153b] focus:outline-none focus:border-[#6338f5]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#565878] mb-1">
                    Fallback Branch Name
                  </label>
                  <input
                    type="text"
                    value={defaultBranch}
                    onChange={(e) => setDefaultBranch(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-white border border-[#d7dbf2] font-mono text-[13px] text-[#17153b] focus:outline-none focus:border-[#6338f5]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-[#565878] mb-1">
                  Files Inspected Per Scan ({maxFilesPerScan})
                </label>
                <input
                  type="range"
                  min={10}
                  max={40}
                  value={maxFilesPerScan}
                  onChange={(e) => setMaxFilesPerScan(Number(e.target.value))}
                  className="w-full accent-[#6338f5]"
                />
              </div>

              <div className="flex flex-col gap-2.5 pt-1">
                <label className="flex items-center gap-2.5 text-[13.5px] text-[#17153b] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableOsvScan}
                    onChange={(e) => setEnableOsvScan(e.target.checked)}
                    className="rounded accent-[#6338f5]"
                  />
                  <span>Check pinned dependencies against OSV vulnerability advisories</span>
                </label>
                <label className="flex items-center gap-2.5 text-[13.5px] text-[#17153b] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableDocCheck}
                    onChange={(e) => setEnableDocCheck(e.target.checked)}
                    className="rounded accent-[#6338f5]"
                  />
                  <span>Audit repository hygiene &amp; missing configuration files</span>
                </label>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={savingPrefs}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl dc-btn-primary text-white text-[13.5px] font-semibold disabled:opacity-60"
                >
                  {savingPrefs ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>Save Preferences</span>
                </button>
              </div>
            </form>
          )}
        </section>

        {/* Danger Zone: Delete Stored Workspace Data */}
        <section className="dc-card rounded-2xl p-6 border-red-200/80">
          <h2 className="text-[16px] font-bold text-[#17153b]">
            Clear Workspace Database
          </h2>
          <p className="text-[13px] text-[#565878] mt-1">
            Delete all saved repositories, scans, marked problems, repairs, and Pull Request history from your workspace database.
          </p>

          <button
            type="button"
            onClick={() => setConfirmClearAll(true)}
            className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-red-200 bg-white text-[13px] font-semibold text-red-700 hover:bg-red-50"
          >
            <Trash2 className="w-4 h-4" />
            <span>Delete All Saved Data</span>
          </button>
        </section>
      </div>

      <ConfirmDeleteModal
        open={confirmRemoveToken}
        title="Remove GitHub token & disconnect?"
        description="This permanently removes your encrypted GitHub token from your account and database. You will need to re-add it before pushing new Pull Requests."
        itemName={
          githubUser
            ? `@${githubUser.login}${githubTokenHint ? ` (${githubTokenHint})` : ''}`
            : githubTokenHint || undefined
        }
        confirmLabel="Yes, Remove Token"
        busy={clearingToken}
        onConfirm={handleRemoveToken}
        onCancel={() => setConfirmRemoveToken(false)}
      />

      <ConfirmDeleteModal
        open={confirmClearAll}
        title="Delete ALL saved workspace data?"
        description="This permanently erases all repositories, scans, findings, code repairs, Pull Request records, and activity logs from your database. This cannot be undone."
        itemName="All saved DrCode workspace records"
        confirmLabel="Yes, Delete Everything"
        busy={deletingData}
        onConfirm={handleDeleteAllData}
        onCancel={() => setConfirmClearAll(false)}
      />
    </WorkspaceShell>
  );
}
