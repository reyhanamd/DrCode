'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Cpu, Loader2, ShieldCheck, Terminal, Zap } from 'lucide-react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { useApp } from '@/components/providers/app-providers';
import { listAiUsage, saveModelPreferences } from '@/lib/firestore-data';
import type { AiUsageRecord } from '@/lib/types';

interface ModelStatusPayload {
  provider: 'nvidia-nim' | 'managed-fallback';
  nvidiaConfigured: boolean;
  codingModel: string;
  explainModel: string;
  codingFastModel: string;
  fastModel: string;
  codingCandidates: string[];
  explainCandidates: string[];
  recommendedModels: string[];
  liveModelsCount: number;
  liveModelsSample: string[];
  confidenceTarget: number;
}

export default function ModelsPage() {
  const { user } = useApp();
  const [usage, setUsage] = useState<AiUsageRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<ModelStatusPayload | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/models/status', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ModelStatusPayload | null) => {
        if (active && data) setStatus(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const uid = user?.uid;
  useEffect(() => {
    if (!uid) {
      setLoading(false);
      return;
    }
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
      const codingModel = status?.codingModel || 'nvidia/nemotron-3.5-super-vl-120b-a12b';
      const explainModel = status?.explainModel || 'nvidia/nemotron-3.5-super-vl-120b-a12b';
      const fastModel = status?.fastModel || 'nvidia/nemotron-3.5-super-vl-120b-a12b';
      await saveModelPreferences(user.uid, {
        reasoningModel: codingModel,
        codingModel,
        securityModel: codingModel,
        reviewModel: fastModel,
        documentationModel: explainModel,
      });
      setNotice('NVIDIA NIM coding, documentation & explanation defaults synced to your profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <WorkspaceShell title="AI Engine" breadcrumb="DrCode Workspace">
      <div className="max-w-4xl divide-y divide-[#d5dbf2]">
        {notice && (
          <div className="pb-5">
            <div className="px-4 py-2.5 rounded-xl bg-emerald-50/90 border border-emerald-200/80 text-[13.5px] text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </div>
          </div>
        )}

        <section className="pb-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="flex items-start gap-3.5 max-w-2xl">
              <Cpu className="w-5 h-5 text-[#4f46e5] shrink-0 mt-1" />
              <div>
                <h2 className="text-[18px] font-bold text-[#17153b]">
                  NVIDIA NIM Real-Time Coding &amp; 100/100 Confidence Pipeline
                </h2>
                <p className="text-[14px] text-[#565878] mt-1 leading-relaxed">
                  All repository scanning, full-file patching, iterative self-healing, maintainer reviews, security investigations, documentation, and PR authoring route first through NVIDIA NIM coding models until validation and review reach 100/100 confidence.
                </p>
              </div>
            </div>

            <div className="shrink-0 text-[12.5px] font-semibold">
              {status ? (
                status.nvidiaConfigured ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-700">
                    <Zap className="w-4 h-4" />
                    NVIDIA NIM Active ({status.liveModelsCount} live models)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-amber-800">
                    <Terminal className="w-4 h-4" />
                    Add NVIDIA_API_KEY in server env
                  </span>
                )
              ) : (
                <span className="text-[#6f7296]">Checking live catalog...</span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border-y border-[#d5dbf2] divide-y sm:divide-y-0 sm:divide-x divide-[#d5dbf2]">
            <div className="py-4 sm:pr-4">
              <div className="text-[12px] font-semibold text-[#4f46e5]">Primary Coding &amp; Deep Audit</div>
              <div className="text-[13px] font-mono font-bold text-[#17153b] mt-0.5 break-all">
                {status?.codingModel || 'nvidia/nemotron-3.5-super-vl-120b-a12b'}
              </div>
            </div>
            <div className="py-4 sm:px-4">
              <div className="text-[12px] font-semibold text-[#4f46e5]">Detailed Docs &amp; Explanation</div>
              <div className="text-[13px] font-mono font-bold text-[#17153b] mt-0.5 break-all">
                {status?.explainModel || 'nvidia/nemotron-3.5-super-vl-120b-a12b'}
              </div>
            </div>
            <div className="py-4 sm:px-4">
              <div className="text-[12px] font-semibold text-[#4f46e5]">Fast Coding Reasoning</div>
              <div className="text-[13px] font-mono font-bold text-[#17153b] mt-0.5 break-all">
                {status?.codingFastModel || 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning'}
              </div>
            </div>
            <div className="py-4 sm:pl-4">
              <div className="text-[12px] font-semibold text-[#4f46e5]">Real-Time Review &amp; PR</div>
              <div className="text-[13px] font-mono font-bold text-[#17153b] mt-0.5 break-all">
                {status?.fastModel || 'nvidia/nemotron-3.5-super-vl-120b-a12b'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-[12.5px]">
            <div className="p-4 rounded-xl bg-white/70 border border-[#d5dbf2] space-y-1.5">
              <div className="font-bold text-[#17153b]">Curated NVIDIA Coding Queue</div>
              <div className="font-mono text-[#2d2f52] space-y-1">
                {(status?.codingCandidates || [
                  'nvidia/nemotron-3.5-super-vl-120b-a12b',
                  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
                  'nvidia/nemotron-3.5-lightning-30b-a3b',
                  'qwen/qwen4-35b-a3b',
                  'poolside/laguna-xs-2.1',
                  'moonshotai/kimi-k3.1-pro',
                  'stepfun-ai/step-5-preview',
                ]).map((id) => (
                  <div key={id} className="truncate">{id}</div>
                ))}
              </div>
            </div>
            <div className="p-4 rounded-xl bg-white/70 border border-[#d5dbf2] space-y-1.5">
              <div className="font-bold text-[#17153b]">Curated NVIDIA Detailed Explain &amp; Docs Queue</div>
              <div className="font-mono text-[#2d2f52] space-y-1">
                {(status?.explainCandidates || [
                  'nvidia/nemotron-3.5-super-vl-120b-a12b',
                  'moonshotai/kimi-k3.1-pro',
                  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
                  'stepfun-ai/step-5-preview',
                  'nvidia/nemotron-3.5-lightning-30b-a3b',
                  'qwen/qwen4-35b-a3b',
                  'thinkingmachines/inkling-2-small',
                ]).map((id) => (
                  <div key={id} className="truncate">{id}</div>
                ))}
              </div>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-white/75 border border-[#d5dbf2] space-y-2.5 text-[13px] text-[#2d2f52]">
            <div className="font-bold text-[#17153b] flex items-center gap-2">
              <Terminal className="w-4 h-4 text-[#4f46e5]" />
              <span>Detailed Server Setup Instructions (NVIDIA NIM)</span>
            </div>
            <ol className="list-decimal list-inside space-y-1.5 leading-relaxed">
              <li>
                Generate an API key in NVIDIA NIM (<span className="font-mono text-[12px]">build.nvidia.com</span>) and add <code className="font-mono text-[12px] px-1.5 py-0.5 rounded bg-indigo-50 text-[#17153b]">NVIDIA_API_KEY=&quot;nvapi-...&quot;</code> to your server environment variables (AI Studio Secrets, <code className="font-mono text-[12px]">.env</code>, or Vercel Project Settings).
              </li>
              <li>
                Optional model tuning: set <code className="font-mono text-[12px]">NVIDIA_CODING_MODEL</code>, <code className="font-mono text-[12px]">NVIDIA_EXPLAIN_MODEL</code>, and <code className="font-mono text-[12px]">NVIDIA_FAST_MODEL</code> (default <code className="font-mono text-[12px]">nvidia/nemotron-3.5-super-vl-120b-a12b</code>).
              </li>
              <li>
                Run a strict scan on any GitHub repository, open a finding, and click <strong>Fix with AI</strong> — DrCode runs parallel AST/compiler/caller/review checks in a closed loop until <strong>Confidence hits 100/100</strong>, then outputs repo-specific merge steps and complete explained documentation/licenses grounded in real owner &amp; codebase data.
              </li>
              <li>
                Keep your server key secret: API keys never live in browser state and DrCode automatically fails over across full-strength live NVIDIA NIM coding &amp; explanation models without flash/lite downgrades.
              </li>
            </ol>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              disabled={saving || !user}
              onClick={() => void handleConfirmDefaults()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl dc-btn-primary text-white text-[13px] font-semibold disabled:opacity-60"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{saving ? 'Syncing...' : 'Sync NVIDIA Engine Profile'}</span>
            </button>
            <Link
              href="/settings"
              className="text-[13px] font-semibold text-[#4f46e5] hover:underline"
            >
              Go to Settings →
            </Link>
          </div>
        </section>

        <section className="pt-8">
          <h3 className="text-[16px] font-bold text-[#17153b] mb-3">
            Recent Automated Tasks
          </h3>
          {uid && loading ? (
            <div className="py-6 text-[13px] text-[#6f7296] flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading usage log...</span>
            </div>
          ) : usage.length === 0 ? (
            <p className="text-[13.5px] text-[#565878]">
              No automated repair or investigation tasks recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-[#d5dbf2] border-t border-[#d5dbf2] text-[13px]">
              {usage.slice(0, 15).map((item) => (
                <div key={item.id} className="py-3 flex items-center justify-between gap-3">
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
