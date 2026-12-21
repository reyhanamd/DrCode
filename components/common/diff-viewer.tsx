'use client';

import React from 'react';

export function DiffViewer({ unifiedDiff }: { unifiedDiff: string }) {
  const lines = unifiedDiff.split(/\r?\n/);
  return (
    <div className="w-full overflow-x-auto border-t border-b border-[#e6e8ec] bg-[#fcfcfd] font-mono text-[12.5px] leading-[1.6]">
      {lines.map((line, idx) => {
        let rowClass = 'text-[#353b45]';
        if (line.startsWith('+++') || line.startsWith('---')) {
          rowClass = 'text-[#5a6270] bg-[#f4f5f7] font-medium';
        } else if (line.startsWith('@@')) {
          rowClass = 'text-[#1d4ed8] bg-[#eff4ff]';
        } else if (line.startsWith('+')) {
          rowClass = 'text-[#14532d] bg-[#ecfdf3]';
        } else if (line.startsWith('-')) {
          rowClass = 'text-[#7f1d1d] bg-[#fef2f2]';
        } else if (line.startsWith('===') || line.startsWith('Index:')) {
          rowClass = 'text-[#7c8594] bg-[#f7f8fa]';
        }
        return (
          <div key={idx} className={`flex whitespace-pre px-4 py-0.5 ${rowClass}`}>
            <span className="select-none w-9 shrink-0 text-right pr-3 text-[#9aa2af] tabular-nums">
              {idx + 1}
            </span>
            <span className="flex-1 min-w-0">{line || ' '}</span>
          </div>
        );
      })}
    </div>
  );
}
