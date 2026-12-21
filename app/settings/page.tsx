'use client';

import React, { useEffect, useState } from 'react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { useApp } from '@/components/providers/app-providers';
import {
  deleteAllUserCollectionDocs,
  getUserProfile,
  updateUserSettings,
} from '@/lib/firestore-data';

export default function SettingsPage() {
  const { user, refreshRepositories } = useApp();
  const [displayName, setDisplayName] = useState('');
  const [defaultBranch, setDefaultBranch] = useState('main');
  const [maxFilesPerScan, setMaxFilesPerScan] = useState(24);
  const [enableOsvScan, setEnableOsvScan] = useState(true);
  const [enableDocCheck, setEnableDocCheck] = useState(true);
  const [saving, setSaving] = useState(false);
  const [wiping, setWiping] = useState(false);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    getUserProfile(uid)
      .then((profile) => {
        if (!profile) return;
        setDisplayName(profile.displayName || '');
        setDefaultBranch(profile.defaultBranch || 'main');
        setMaxFilesPerScan(profile.maxFilesPerScan ?? 24);
        setEnableOsvScan(profile.enableOsvScan !== false);
        setEnableDocCheck(profile.enableDocCheck !== false);
      })
      .catch(() => {});
  }, [uid]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      await updateUserSettings(user.uid, {
        displayName,
        defaultBranch,
        maxFilesPerScan,
        enableOsvScan,
        enableDocCheck,
      });
      setNotice('Settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAllData = async () => {
    if (!user) return;
    setWiping(true);
    setError(null);
    try {
      const collections = ['contributions', 'repairs', 'findings', 'scans', 'repositories', 'aiUsage', 'activity'];
      for (const name of collections) {
        await deleteAllUserCollectionDocs(user.uid, name);
      }
      await refreshRepositories();
      setConfirmWipe(false);
      setNotice('All workspace records have been permanently deleted from your account.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete workspace records.');
    } finally {
      setWiping(false);
    }
  };

  return (
    <WorkspaceShell title="Settings" breadcrumb="Configuration">
      <div className="max-w-2xl space-y-12">
        {error && <div className="pb-3 border-b border-[#fecaca] text-[13.5px] text-[#b91c1c]">{error}</div>}
        {notice && <div className="pb-3 border-b border-[#bbf7d0] text-[13.5px] text-[#15803d]">{notice}</div>}

        <form onSubmit={(e) => void handleSave(e)} className="divide-y divide-[#e6e8ec] border-t border-b border-[#e6e8ec]">
          <div className="py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <label htmlFor="settings-name" className="text-[14px] font-medium text-[#111318]">
              Display name
            </label>
            <input
              id="settings-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="sm:w-72 h-9 px-3 text-[14px] bg-[#fafbfc] border-b border-[#d2d6dd] focus:border-[#1d4ed8] focus:outline-none"
            />
          </div>

          <div className="py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span className="text-[14px] font-medium text-[#111318]">Account email</span>
            <span className="text-[14px] text-[#5a6270]">{user?.email}</span>
          </div>

          <div className="py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <label htmlFor="settings-branch" className="text-[14px] font-medium text-[#111318]">
              Default branch preference
            </label>
            <input
              id="settings-branch"
              type="text"
              value={defaultBranch}
              onChange={(e) => setDefaultBranch(e.target.value)}
              className="sm:w-44 h-9 px-3 text-[13.5px] font-mono bg-[#fafbfc] border-b border-[#d2d6dd] focus:border-[#1d4ed8] focus:outline-none"
            />
          </div>

          <div className="py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <label htmlFor="settings-max-files" className="text-[14px] font-medium text-[#111318]">
              Files inspected per scan (5–40)
            </label>
            <input
              id="settings-max-files"
              type="number"
              min={5}
              max={40}
              value={maxFilesPerScan}
              onChange={(e) => setMaxFilesPerScan(Number(e.target.value))}
              className="w-24 h-9 px-3 text-[14px] tabular-nums bg-[#fafbfc] border-b border-[#d2d6dd] focus:border-[#1d4ed8] focus:outline-none"
            />
          </div>

          <div className="py-5 flex items-center justify-between gap-3">
            <label htmlFor="settings-osv" className="text-[14px] font-medium text-[#111318]">
              Query OSV.dev for dependency vulnerabilities
            </label>
            <input
              id="settings-osv"
              type="checkbox"
              checked={enableOsvScan}
              onChange={(e) => setEnableOsvScan(e.target.checked)}
              className="w-4 h-4 accent-[#1d4ed8]"
            />
          </div>

          <div className="py-5 flex items-center justify-between gap-3">
            <label htmlFor="settings-doc" className="text-[14px] font-medium text-[#111318]">
              Run documentation & test discovery checks
            </label>
            <input
              id="settings-doc"
              type="checkbox"
              checked={enableDocCheck}
              onChange={(e) => setEnableDocCheck(e.target.checked)}
              className="w-4 h-4 accent-[#1d4ed8]"
            />
          </div>

          <div className="py-5">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-[13.5px] font-medium text-white bg-[#1d4ed8] hover:bg-[#1e40af] rounded-md disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save preferences'}
            </button>
          </div>
        </form>

        {/* Data retention / deletion */}
        <section className="pt-2">
          <h2 className="text-[16px] font-semibold text-[#b91c1c] mb-1.5">Data retention & deletion</h2>
          <p className="text-[14px] text-[#5a6270] mb-4">
            Permanently remove all imported repository snapshots, scans, findings, generated patches, and contribution records stored under your account.
          </p>
          {confirmWipe ? (
            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={wiping}
                onClick={() => void handleDeleteAllData()}
                className="px-4 py-2 text-[13px] font-medium text-white bg-[#b91c1c] rounded-md disabled:opacity-60"
              >
                {wiping ? 'Deleting...' : 'Confirm permanent deletion'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmWipe(false)}
                className="text-[13px] text-[#5a6270]"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmWipe(true)}
              className="px-4 py-2 text-[13px] font-medium text-[#b91c1c] border border-[#fecaca] rounded-md hover:bg-[#fef2f2]"
            >
              Delete all workspace data
            </button>
          )}
        </section>
      </div>
    </WorkspaceShell>
  );
}
