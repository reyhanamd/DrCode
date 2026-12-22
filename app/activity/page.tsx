'use client';

import React, { useEffect, useState } from 'react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { useApp } from '@/components/providers/app-providers';
import { formatRelativeTime, listActivity } from '@/lib/firestore-data';
import type { ActivityEvent } from '@/lib/types';

export default function ActivityPage() {
  const { user } = useApp();
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [filter, setFilter] = useState('');
  const [loading, setLoading] = useState(true);

  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    let active = true;
    listActivity(uid)
      .then((rows) => { if (active) setEvents(rows); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [uid]);

  const filtered = events.filter((e) =>
    `${e.action} ${e.summary} ${e.resourceType}`.toLowerCase().includes(filter.trim().toLowerCase())
  );

  return (
    <WorkspaceShell title="Activity" breadcrumb="DrCode Workspace">
      <div className="pb-4 border-b border-[#d5dbf2] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <span className="text-[13.5px] text-[#565878] tabular-nums">
          {filtered.length} recorded events
        </span>
        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter events..."
          className="h-9 px-3 text-[13px] bg-transparent border-b border-[#c5cceb] text-[#17153b] placeholder:text-[#868ab0] focus:border-[#6338f5] focus:outline-none w-full sm:w-64"
        />
      </div>

      {loading ? (
        <p className="py-12 text-[14px] text-[#6f7296]">Loading activity log...</p>
      ) : filtered.length === 0 ? (
        <p className="py-12 text-[14px] text-[#6f7296]">No activity events recorded yet.</p>
      ) : (
        <div className="divide-y divide-[#dce0f5]">
          {filtered.map((ev) => (
            <div
              key={ev.id}
              className="py-4 flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 hover:bg-white/40 px-2 -mx-2 rounded-lg transition-colors"
            >
              <div>
                <div className="text-[14px] font-medium text-[#17153b]">{ev.summary}</div>
                <div className="text-[12px] font-mono text-[#6f7296] mt-0.5">
                  {ev.action} · {ev.resourceType}
                </div>
              </div>
              <span className="text-[12.5px] text-[#6f7296] shrink-0 tabular-nums">
                {formatRelativeTime(ev.createdAt)}
              </span>
            </div>
          ))}
        </div>
      )}
    </WorkspaceShell>
  );
}
