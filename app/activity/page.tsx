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
    <WorkspaceShell title="Activity" breadcrumb="Delivery">
      <div className="pb-4 border-b border-[#e6e8ec] flex items-center justify-between gap-4">
        <span className="text-[14px] text-[#5a6270] tabular-nums">{filtered.length} recorded events</span>
        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter events..."
          className="h-8 px-3 text-[13px] bg-[#fafbfc] border-b border-[#d2d6dd] focus:border-[#1d4ed8] focus:outline-none w-56"
        />
      </div>

      {loading ? (
        <p className="py-10 text-[14px] text-[#7c8594]">Loading activity log...</p>
      ) : filtered.length === 0 ? (
        <p className="py-10 text-[14px] text-[#7c8594]">No activity events recorded yet.</p>
      ) : (
        <div className="divide-y divide-[#e6e8ec]">
          {filtered.map((ev) => (
            <div key={ev.id} className="py-4 flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
              <div>
                <div className="text-[14px] text-[#111318]">{ev.summary}</div>
                <div className="text-[12px] font-mono text-[#7c8594] mt-0.5">
                  {ev.action} · {ev.resourceType}
                </div>
              </div>
              <span className="text-[12.5px] text-[#7c8594] shrink-0 tabular-nums">
                {formatRelativeTime(ev.createdAt)}
              </span>
            </div>
          ))}
        </div>
      )}
    </WorkspaceShell>
  );
}
