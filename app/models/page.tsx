'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Cpu, Loader2, ShieldCheck } from 'lucide-react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { useApp } from '@/components/providers/app-providers';
import { listAiUsage, saveModelPreferences } from '@/lib/firestore-data';
import type { AiUsageRecord } from '@/lib/types';

export default function ModelsPage() {
  const { user } = useApp();
  const [usage, setUsage] = useState<AiUsageRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    let active = true;
    listAiUsage(uid)
      .then((rows) => {
        if (active) setUsage(rows);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [uid]);

  const handleConfirmDefaults = async () => {
    if (!user) return;
    setSaving(true);
    setNotice(null);
    try {
      await saveModelPreferences(user.uid, {
        reasoningModel: 'drcode-ai',
        codingModel: 'drcode-ai',
        securityModel: 'drcode-ai',
        reviewModel: 'drcode-ai',
        documentationModel: 'drcode-ai',
      });
      setNotice('Automated DrCode AI pipeline defaults verified.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <WorkspaceShell title="AI Engine" breadcrumb="DrCode Workspace">
      <div className="max-w-3xl space-y-6">
        {notice && (
          <div className="px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-[13.5px] text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        <section className="dc-card rounded-2xl p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#eef0fb] border border-[#dce0f7] flex items-center justify-center shrink-0">
              <Cpu className="w-5 h-5 text-[#4f46e5]" />
            </div>
            <div>
              <h2 className="text-[17px] font-bold text-[#17153b]">
                Managed DrCode AI Coding &amp; PR Pipeline
              </h2>
              <p className="text-[13.5px] text-[#565878] mt-1 leading-relaxed">
                DrCode automatically routes deep code repairs, security investigations, diff review checks, and Pull Request authoring through our managed high-speed server engine with zero browser key configuration required.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
            <div className="p-3.5 rounded-xl bg-[#f5f6ff] border border-[#dfe2f7]">
              <div className="text-[12px] font-semibold text-[#4f46e5]">Code Repair</div>
              <div className="text-[13px] font-bold text-[#17153b] mt-0.5">
                Multi-pass Patching
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#f5f6ff] border border-[#dfe2f7]">
              <div className="text-[12px] font-semibold text-[#4f46e5]">Review Check</div>
              <div className="text-[13px] font-bold text-[#17153b] mt-0.5">
                Diff Verification
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#f5f6ff] border border-[#dfe2f7]">
              <div className="text-[12px] font-semibold text-[#4f46e5]">PR Authoring</div>
              <div className="text-[13px] font-bold text-[#17153b] mt-0.5">
                Automated Summary
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleConfirmDefaults()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl dc-btn-primary text-white text-[13px] font-semibold disabled:opacity-60"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{saving ? 'Syncing...' : 'Sync Engine Profile'}</span>
            </button>
            <Link
              href="/settings"
              className="text-[13px] font-semibold text-[#4f46e5] hover:underline"
            >
              Go to Settings →
            </Link>
          </div>
        </section>

        <section className="dc-card rounded-2xl p-6">
          <h3 className="text-[15px] font-bold text-[#17153b] mb-3">
            Recent Automated Tasks
          </h3>
          {uid && loading ? (
            <div className="py-6 text-[13px] text-[#6f7296] flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading usage log...</span>
            </div>
          ) : usage.length === 0 ? (
            <p className="text-[13px] text-[#565878]">
              No automated repair or investigation tasks recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-[#eef0fb] text-[13px]">
              {usage.slice(0, 15).map((item) => (
                <div key={item.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#17153b] truncate">
                      {item.summary || item.taskType}
                    </div>
                    <div className="text-[12px] text-[#6f7296]">{item.repoFullName}</div>
                  </div>
                  <span className="text-[12px] font-mono text-[#565878] tabular-nums shrink-0">
                    {item.latencyMs}ms
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </WorkspaceShell>
  );
}
