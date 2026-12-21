'use client';

import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

export function CodeBlock({
  code,
  filePath,
  highlightLine,
}: {
  code: string;
  filePath?: string;
  highlightLine?: number;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard unavailable
    }
  };

  const lines = code.split(/\r?\n/);

  return (
    <div className="w-full border-t border-b border-[#e6e8ec] bg-[#fafbfc]">
      {filePath && (
        <div className="flex items-center justify-between px-4 py-2 border-b border-[#e6e8ec] text-[12px] text-[#5a6270]">
          <span className="font-mono truncate">{filePath}</span>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="flex items-center gap-1.5 text-[#5a6270] hover:text-[#111318] transition-colors whitespace-nowrap shrink-0"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-[#15803d]" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      )}
      <div className="overflow-x-auto py-3 font-mono text-[12.5px] leading-[1.6]">
        {lines.map((line, idx) => {
          const lineNo = idx + 1;
          const isHighlighted = highlightLine !== undefined && lineNo === highlightLine;
          return (
            <div
              key={idx}
              className={`flex whitespace-pre px-4 ${
                isHighlighted ? 'bg-[#fef9c3] text-[#111318]' : 'text-[#252b34]'
              }`}
            >
              <span className="select-none w-10 shrink-0 text-right pr-3 text-[#9aa2af] tabular-nums">
                {lineNo}
              </span>
              <span className="flex-1 min-w-0">{line || ' '}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
