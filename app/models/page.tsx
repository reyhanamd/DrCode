'use client';

import React, { useEffect, useState } from 'react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { useApp } from '@/components/providers/app-providers';
import { formatRelativeTime, getModelPreferences, listAiUsage, saveModelPreferences } from '@/lib/firestore-data';
import type { AiUsageRecord } from '@/lib/types';

const AVAILABLE_MODELS = [
  { id: 'gemini-helium', label: 'Gemini Helium (Server-configured · Fast reasoning & coding)' },
];

export default function ModelsPage() {
  const { user } = useApp();
  const [usage, setUsage] = useState<AiUsageRecord[]>([]);
  const [prefs, setPrefs] = useState({
    reasoningModel: 'gemini-helium',
    codingModel: 'gemini-helium',
    securityModel: 'gemini-helium',
    reviewModel: 'gemini-helium',
    documentationModel: 'gemini-helium',
  });
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    Promise.all([listAiUsage(uid), getModelPreferences(uid)])
      .then(([u, p]) => {
        setUsage(u);
        if (p) {
          setPrefs({
            reasoningModel: p.reasoningModel,
            codingModel: p.codingModel,
            securityModel: p.securityModel,
            reviewModel: p.reviewModel,
            documentationModel: p.documentationModel,
          });
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load model settings.'));
  }, [uid]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      await saveModelPreferences(user.uid, prefs);
      setNotice('Task routing preferences saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save preferences.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <WorkspaceShell title="AI Models" breadcrumb="Configuration">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-12">
        <section className="lg:col-span-6">
          <h2 className="text-[18px] font-semibold text-[#111318] mb-1.5">Task-based model routing</h2>
          <p className="text-[14px] text-[#5a6270] mb-6">
            AI inference executes server-side through the configured Gemini runtime. Credentials stay strictly on the server.
          </p>

          {error && <div className="mb-4 text-[13.5px] text-[#b91c1c]">{error}</div>}
          {notice && <div className="mb-4 text-[13.5px] text-[#15803d]">{notice}</div>}

          <form onSubmit={(e) => void handleSave(e)} className="divide-y divide-[#e6e8ec] border-t border-b border-[#e6e8ec]">
            {[
              { key: 'reasoningModel', label: 'Root-cause investigation' },
              { key: 'codingModel', label: 'Code repair generation' },
              { key: 'securityModel', label: 'Security analysis' },
              { key: 'reviewModel', label: 'Independent diff review' },
              { key: 'documentationModel', label: 'File explanation & docs' },
            ].map((role) => (
              <div key={role.key} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <label htmlFor={role.key} className="text-[14px] font-medium text-[#111318]">
                  {role.label}
                </label>
                <select
                  id={role.key}
                  value={prefs[role.key as keyof typeof prefs]}
                  onChange={(e) => setPrefs((prev) => ({ ...prev, [role.key]: e.target.value }))}
                  className="text-[13px] bg-[#fafbfc] border-b border-[#d2d6dd] py-1.5 px-2 focus:outline-none focus:border-[#1d4ed8]"
                >
                  {AVAILABLE_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>{m.label}</option>
                  ))}
                </select>
              </div>
            ))}
            <div className="py-5">
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-[13.5px] font-medium text-white bg-[#1d4ed8] hover:bg-[#1e40af] rounded-md disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Save routing preferences'}
              </button>
            </div>
          </form>

          <div className="mt-8 pt-6 border-t border-[#e6e8ec]">
            <h3 className="text-[14.5px] font-semibold text-[#111318] mb-1.5">Additional external providers</h3>
            <p className="text-[13.5px] text-[#5a6270] leading-relaxed">
              Hugging Face Inference endpoints and OpenAI-compatible self-hosted gateways are not connected in this deployment. Server-side adapters can be attached by deploying a dedicated backend worker with provider credentials.
            </p>
          </div>
        </section>

        <section className="lg:col-span-6">
          <h2 className="text-[18px] font-semibold text-[#111318] pb-3 border-b border-[#e6e8ec]">
            Logged AI executions <span className="text-[#7c8594] font-normal tabular-nums">({usage.length})</span>
          </h2>
          {usage.length === 0 ? (
            <p className="py-6 text-[14px] text-[#7c8594]">
              No AI executions logged yet. Every investigation and patch request records model, status, and real server latency here.
            </p>
          ) : (
            <div className="divide-y divide-[#e6e8ec]">
              {usage.map((u) => (
                <div key={u.id} className="py-3.5 flex items-start justify-between gap-4 text-[13.5px]">
                  <div className="min-w-0">
                    <div className="font-medium text-[#111318]">{u.taskType.replaceAll('_', ' ')}</div>
                    <div className="text-[12.5px] text-[#7c8594] truncate">
                      {u.model} {u.repoFullName ? `· ${u.repoFullName}` : ''} · {formatRelativeTime(u.createdAt)}
                    </div>
                    {u.summary && <div className="text-[12.5px] text-[#5a6270] mt-0.5">{u.summary}</div>}
                  </div>
                  <div className="text-right shrink-0 tabular-nums text-[12.5px]">
                    <div className={u.status === 'failed' ? 'text-[#b91c1c]' : 'text-[#15803d]'}>{u.status}</div>
                    <div className="text-[#7c8594]">{u.latencyMs} ms</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </WorkspaceShell>
  );
}
