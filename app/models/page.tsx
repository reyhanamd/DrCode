'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Loader2, ShieldCheck } from 'lucide-react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { useApp } from '@/components/providers/app-providers';
import { listAiUsage } from '@/lib/firestore-data';
import type { AiUsageRecord } from '@/lib/types';

interface AutomationStatusPayload {
  status: 'ready' | 'unavailable';
  confidenceTarget: number;
}

export default function AutomationStatusPage() {
  const { user } = useApp();
  const [usage, setUsage] = useState<AiUsageRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<AutomationStatusPayload | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/models/status', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: AutomationStatusPayload | null) => {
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

  return (
    <WorkspaceShell title="Automation Status" breadcrumb="DrCode Workspace">
      <div className="max-w-4xl divide-y divide-[#d5dbf2]">
        <section className="pb-8 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="flex items-start gap-3.5 max-w-2xl">
              <ShieldCheck className="w-5 h-5 text-[#4f46e5] shrink-0 mt-1" />
              <div>
                <h2 className="text-[18px] font-bold text-[#17153b]">
                  Automated Verification &amp; Repair Pipeline
                </h2>
                <p className="text-[14px] text-[#565878] mt-1 leading-relaxed">
                  Every repository scan, patch, build verification, maintainer safety review, documentation draft, and pull request summary runs through the workspace verification pipeline targeting {status?.confidenceTarget ?? 100}/100 confidence before submission.
                </p>
              </div>
            </div>

            <div className="shrink-0 text-[12.5px] font-semibold">
              {status ? (
                status.status === 'ready' ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-700">
                    <CheckCircle2 className="w-4 h-4" />
                    Pipeline Ready
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-amber-800">
                    Temporarily Unavailable
                  </span>
                )
              ) : (
                <span className="text-[#6f7296]">Checking status...</span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4">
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
              <span>Loading history...</span>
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
