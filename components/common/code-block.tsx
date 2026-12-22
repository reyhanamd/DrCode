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
    <div className="w-full border-t border-b border-[#d5dbf2] bg-white/70">
      {filePath && (
        <div className="flex items-center justify-between px-4 py-2 border-b border-[#d5dbf2] text-[12px] text-[#565878] bg-[#f4f5ff]/70">
          <span className="font-mono truncate">{filePath}</span>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="flex items-center gap-1.5 text-[#565878] hover:text-[#17153b] transition-colors whitespace-nowrap shrink-0"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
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
                isHighlighted ? 'bg-amber-100/80 text-[#17153b]' : 'text-[#2b2950]'
              }`}
            >
              <span className="select-none w-10 shrink-0 text-right pr-3 text-[#9295b5] tabular-nums">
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
