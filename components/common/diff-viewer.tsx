'use client';

import React from 'react';

export function DiffViewer({ unifiedDiff }: { unifiedDiff: string }) {
  const lines = unifiedDiff.split(/\r?\n/);
  return (
    <div className="w-full overflow-x-auto border-t border-b border-[#d5dbf2] bg-white/75 font-mono text-[12.5px] leading-[1.6]">
      {lines.map((line, idx) => {
        let rowClass = 'text-[#353759]';
        if (line.startsWith('+++') || line.startsWith('---')) {
          rowClass = 'text-[#565878] bg-[#f4f5ff] font-medium';
        } else if (line.startsWith('@@')) {
          rowClass = 'text-[#4f46e5] bg-[#eef0ff]';
        } else if (line.startsWith('+')) {
          rowClass = 'text-emerald-900 bg-emerald-50/90';
        } else if (line.startsWith('-')) {
          rowClass = 'text-red-900 bg-red-50/90';
        } else if (line.startsWith('===') || line.startsWith('Index:')) {
          rowClass = 'text-[#6f7296] bg-[#f4f5ff]/60';
        }
        return (
          <div key={idx} className={`flex whitespace-pre px-4 py-0.5 ${rowClass}`}>
            <span className="select-none w-9 shrink-0 text-right pr-3 text-[#9295b5] tabular-nums">
              {idx + 1}
            </span>
            <span className="flex-1 min-w-0">{line || ' '}</span>
          </div>
        );
      })}
    </div>
  );
}
