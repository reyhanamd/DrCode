'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import Markdown from 'react-markdown';
import { ArrowLeft, ExternalLink, Send, Sparkles, Wrench } from 'lucide-react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { CodeBlock } from '@/components/common/code-block';
import { useApp } from '@/components/providers/app-providers';
import {
  createContribution,
  createRepair,
  getFinding,
  logActivity,
  logAiUsage,
  updateFinding,
} from '@/lib/firestore-data';
import { computeContributionHash } from '@/lib/diff';
import type { FindingRecord, FindingStatus } from '@/lib/types';

interface DuplicateItem {
  number: number;
  title: string;
  state: string;
  url: string;
  isPr: boolean;
}

export default function FindingDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const findingId = params?.id || '';
  const { user } = useApp();

  const [finding, setFinding] = useState<FindingRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [investigating, setInvestigating] = useState(false);
  const [generatingFix, setGeneratingFix] = useState(false);
  const [preparingIssue, setPreparingIssue] = useState(false);
  const [duplicates, setDuplicates] = useState<DuplicateItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [chatMessages, setChatMessages] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);

  useEffect(() => {
    if (!findingId || !user) return;
    let active = true;
    getFinding(findingId)
      .then((row) => {
        if (!active) return;
        if (!row) setError('Finding not found.');
        else setFinding(row);
      })
      .catch((err) => { if (active) setError(err instanceof Error ? err.message : 'Failed to load finding.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [findingId, user]);

  const handleStatusChange = async (nextStatus: FindingStatus) => {
    if (!finding || !user) return;
    try {
      await updateFinding(finding.id, { status: nextStatus });
      setFinding({ ...finding, status: nextStatus });
      await logActivity(user.uid, {
        action: 'finding.updated',
        resourceType: 'finding',
        resourceId: finding.id,
        summary: `Updated "${finding.title}" to ${nextStatus.replaceAll('_', ' ')}`,
      });
      setNotice(`Status updated to ${nextStatus.replaceAll('_', ' ')}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status update failed.');
    }
  };

  const handleInvestigate = async () => {
    if (!finding || !user) return;
    setInvestigating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/ai/investigate', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoFullName: finding.repoFullName,
          commitSha: finding.commitSha,
          filePath: finding.filePath,
          lineStart: finding.lineStart,
          title: finding.title,
          description: finding.description,
          codeSnippet: finding.codeSnippet || '',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        await logAiUsage(user.uid, {
          taskType: 'investigation',
          model: 'gemini-helium',
          repoFullName: finding.repoFullName,
          status: 'failed',
          latencyMs: 0,
          summary: data.error || 'Investigation failed',
        });
        setError(data.error || 'AI investigation failed.');
        return;
      }

      const inv = data.investigation;
      const updates = {
        status: inv.verdict as FindingStatus,
        confidence: typeof inv.confidence === 'number' ? Math.min(1, Math.max(0, inv.confidence)) : finding.confidence,
        rootCause: inv.rootCause,
        evidence: inv.evidence,
        reproductionSteps: inv.reproductionSteps,
        potentialImpact: inv.potentialImpact,
        suggestedFix: inv.suggestedFix,
      };
      await updateFinding(finding.id, updates);
      await logAiUsage(user.uid, {
        taskType: 'investigation',
        model: data.model || 'gemini-helium',
        repoFullName: finding.repoFullName,
        status: 'completed',
        latencyMs: data.latencyMs || 0,
        summary: `Investigated ${finding.filePath}:${finding.lineStart}`,
      });
      await logActivity(user.uid, {
        action: 'finding.investigated',
        resourceType: 'finding',
        resourceId: finding.id,
        summary: `AI investigated "${finding.title}" (${inv.verdict})`,
      });
      setFinding({ ...finding, ...updates });
      setNotice(
        `Investigation complete via ${data.model}${data.fetchedFullFile ? ' using full file context' : ''}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Investigation failed.');
    } finally {
      setInvestigating(false);
    }
  };

  const handleGenerateRepair = async () => {
    if (!finding || !user) return;
    setGeneratingFix(true);
    setError(null);
    try {
      const res = await fetch('/api/ai/repair', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoFullName: finding.repoFullName,
          commitSha: finding.commitSha,
          filePath: finding.filePath,
          findingTitle: finding.title,
          findingDescription: finding.description,
          rootCause: finding.rootCause || '',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not generate repair patch.');
        return;
      }

      const repairId = await createRepair(user.uid, {
        repoId: finding.repoId,
        repoFullName: finding.repoFullName,
        findingId: finding.id,
        findingTitle: finding.title,
        filePath: finding.filePath,
        baseCommitSha: finding.commitSha,
        originalContent: data.originalContent,
        proposedContent: data.proposedContent,
        unifiedDiff: data.unifiedDiff,
        additions: data.additions,
        deletions: data.deletions,
        explanation: data.explanation,
        riskAssessment: data.riskAssessment,
        reviewerVerdict: data.reviewerVerdict,
        reviewerNotes: data.reviewerNotes,
        modelUsed: data.model || 'gemini-helium',
        payloadHash: data.payloadHash,
        status: 'draft',
      });
      await updateFinding(finding.id, { status: 'fix_generated' });
      await logAiUsage(user.uid, {
        taskType: 'code_repair_and_review',
        model: data.model || 'gemini-helium',
        repoFullName: finding.repoFullName,
        status: 'completed',
        latencyMs: data.latencyMs || 0,
        summary: `Generated patch (+${data.additions}/-${data.deletions}) for ${finding.filePath}`,
      });
      await logActivity(user.uid, {
        action: 'repair.generated',
        resourceType: 'repair',
        resourceId: repairId,
        summary: `Generated patch for "${finding.title}" (${data.reviewerVerdict})`,
      });
      router.push(`/repairs?selected=${repairId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Repair generation failed.');
    } finally {
      setGeneratingFix(false);
    }
  };

  const handlePrepareIssue = async () => {
    if (!finding || !user) return;
    setPreparingIssue(true);
    setError(null);
    try {
      // Search existing GitHub issues for duplicates before preparing
      const dupRes = await fetch(
        `/api/github/issues?repo=${encodeURIComponent(finding.repoFullName)}&q=${encodeURIComponent(finding.title.slice(0, 60))}`,
        { credentials: 'include' }
      );
      if (dupRes.ok) {
        const dupData = await dupRes.json();
        setDuplicates(dupData.items || []);
      }

      const body = [
        `## Summary`,
        finding.description,
        '',
        `**Location:** \`${finding.filePath}:${finding.lineStart}\` (commit \`${finding.commitSha.slice(0, 7)}\`)`,
        `**Severity:** ${finding.severity} · **Category:** ${finding.category}`,
        '',
        finding.rootCause ? `## Root Cause\n${finding.rootCause}\n` : '',
        finding.evidence ? `## Evidence\n${finding.evidence}\n` : '',
        finding.reproductionSteps ? `## Reproduction Steps\n${finding.reproductionSteps}\n` : '',
        finding.suggestedFix ? `## Suggested Resolution\n${finding.suggestedFix}\n` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const hash = await computeContributionHash({
        repoFullName: finding.repoFullName,
        contributionType: 'issue',
        title: finding.title,
        body,
        targetBranch: 'main',
        baseCommitSha: finding.commitSha,
      });

      const contribId = await createContribution(user.uid, {
        repoId: finding.repoId,
        repoFullName: finding.repoFullName,
        findingId: finding.id,
        contributionType: 'issue',
        title: finding.title,
        body,
        targetBranch: 'main',
        baseCommitSha: finding.commitSha,
        payloadHash: hash,
        status: 'prepared',
      });
      await logActivity(user.uid, {
        action: 'contribution.prepared',
        resourceType: 'contribution',
        resourceId: contribId,
        summary: `Prepared GitHub issue draft for "${finding.title}"`,
      });
      setNotice('Issue draft prepared in Contributions. Explicit approval is required before publishing to GitHub.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not prepare GitHub issue.');
    } finally {
      setPreparingIssue(false);
    }
  };

  const handleChatSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!finding || !chatInput.trim()) return;
    const userMsg = { role: 'user' as const, content: chatInput.trim() };
    const nextHistory = [...chatMessages, userMsg];
    setChatMessages(nextHistory);
    setChatInput('');
    setChatBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          findingTitle: finding.title,
          filePath: finding.filePath,
          codeSnippet: finding.codeSnippet || '',
          messages: nextHistory,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Chat request failed.');
        return;
      }
      setChatMessages([...nextHistory, { role: 'assistant', content: data.reply }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chat failed.');
    } finally {
      setChatBusy(false);
    }
  };

  return (
    <WorkspaceShell
      title={finding?.title || 'Finding detail'}
      breadcrumb="Findings"
      actions={
        finding && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleInvestigate()}
              disabled={investigating}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium text-[#111318] border border-[#d2d6dd] hover:border-[#111318] rounded-md transition-colors whitespace-nowrap disabled:opacity-60"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{investigating ? 'Investigating...' : 'AI Investigate'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleGenerateRepair()}
              disabled={generatingFix}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium text-white bg-[#1d4ed8] hover:bg-[#1e40af] rounded-md transition-colors whitespace-nowrap disabled:opacity-60"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>{generatingFix ? 'Generating patch...' : 'Generate Fix'}</span>
            </button>
          </div>
        )
      }
    >
      <div className="mb-5">
        <Link href="/findings" className="inline-flex items-center gap-1.5 text-[13px] text-[#5a6270] hover:text-[#111318]">
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to findings</span>
        </Link>
      </div>

      {error && <div className="mb-5 pb-3 border-b border-[#fecaca] text-[13.5px] text-[#b91c1c]">{error}</div>}
      {notice && <div className="mb-5 pb-3 border-b border-[#bfdbfe] text-[13.5px] text-[#1e40af]">{notice}</div>}

      {loading ? (
        <p className="py-10 text-[14px] text-[#7c8594]">Loading finding evidence...</p>
      ) : finding ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12">
          <div className="lg:col-span-8 space-y-8">
            <header className="pb-6 border-b border-[#e6e8ec]">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] mb-2">
                <span className={`font-semibold capitalize ${
                  finding.severity === 'critical'
                    ? 'text-[#b91c1c]'
                    : finding.severity === 'high'
                    ? 'text-[#c2410c]'
                    : 'text-[#5a6270]'
                }`}>
                  {finding.severity}
                </span>
                <span aria-hidden="true" className="text-[#c5cbd4]">·</span>
                <span className="capitalize text-[#5a6270]">{finding.category}</span>
                <span aria-hidden="true" className="text-[#c5cbd4]">·</span>
                <span className="tabular-nums text-[#5a6270]">{Math.round(finding.confidence * 100)}% confidence</span>
                <span aria-hidden="true" className="text-[#c5cbd4]">·</span>
                <span className="text-[#5a6270]">{finding.status.replaceAll('_', ' ')}</span>
              </div>
              <h2 className="text-[24px] font-semibold tracking-tight text-[#111318]">{finding.title}</h2>
              <p className="mt-2 text-[15px] leading-relaxed text-[#444c58]">{finding.description}</p>
            </header>

            {finding.codeSnippet && (
              <section>
                <h3 className="text-[14px] font-semibold text-[#111318] mb-3">Source evidence</h3>
                <CodeBlock code={finding.codeSnippet} filePath={`${finding.filePath}:${finding.lineStart}`} />
              </section>
            )}

            <section className="divide-y divide-[#e6e8ec] border-t border-b border-[#e6e8ec]">
              <div className="py-5">
                <h3 className="text-[13.5px] font-semibold text-[#111318] mb-1.5">Root cause</h3>
                <p className="text-[14.5px] leading-relaxed text-[#444c58]">{finding.rootCause || 'Not yet investigated.'}</p>
              </div>
              <div className="py-5">
                <h3 className="text-[13.5px] font-semibold text-[#111318] mb-1.5">Evidence</h3>
                <p className="text-[14.5px] leading-relaxed text-[#444c58]">{finding.evidence || 'No evidence summary attached.'}</p>
              </div>
              <div className="py-5">
                <h3 className="text-[13.5px] font-semibold text-[#111318] mb-1.5">Potential impact</h3>
                <p className="text-[14.5px] leading-relaxed text-[#444c58]">{finding.potentialImpact || 'Pending investigation.'}</p>
              </div>
              <div className="py-5">
                <h3 className="text-[13.5px] font-semibold text-[#111318] mb-1.5">Reproduction steps</h3>
                <p className="text-[14.5px] leading-relaxed text-[#444c58]">{finding.reproductionSteps || 'Review the referenced file and line range.'}</p>
              </div>
              <div className="py-5">
                <h3 className="text-[13.5px] font-semibold text-[#111318] mb-1.5">Recommended resolution</h3>
                <p className="text-[14.5px] leading-relaxed text-[#444c58]">{finding.suggestedFix || 'Generate a repair patch to review an explicit diff.'}</p>
              </div>
            </section>

            {/* AI Investigation Chat */}
            <section>
              <h3 className="text-[16px] font-semibold text-[#111318] mb-3">Investigation conversation</h3>
              {chatMessages.length > 0 && (
                <div className="divide-y divide-[#eef0f3] border-t border-b border-[#e6e8ec] mb-4">
                  {chatMessages.map((m, idx) => (
                    <div key={idx} className="py-4">
                      <div className="text-[12px] font-medium text-[#7c8594] mb-1">
                        {m.role === 'user' ? 'You' : 'DrCode Investigation Agent'}
                      </div>
                      <div className="drcode-prose">
                        <Markdown>{m.content}</Markdown>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <form onSubmit={(e) => void handleChatSend(e)} className="flex gap-2.5">
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Ask a follow-up question about this finding..."
                  className="flex-1 h-10 px-3 text-[14px] bg-[#fafbfc] border-b border-[#d2d6dd] focus:border-[#1d4ed8] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={chatBusy}
                  aria-label="Send investigation question"
                  className="px-4 h-10 bg-[#111318] text-white text-[13px] font-medium rounded-md hover:bg-[#252b34] inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{chatBusy ? 'Thinking...' : 'Ask'}</span>
                </button>
              </form>
            </section>
          </div>

          {/* Right metadata rail — unboxed hairline rows */}
          <aside className="lg:col-span-4 space-y-8">
            <div className="divide-y divide-[#e6e8ec] border-t border-b border-[#e6e8ec] text-[13.5px]">
              <div className="py-3 flex justify-between gap-3">
                <span className="text-[#7c8594]">Repository</span>
                <Link href={`/repositories/${finding.repoId}`} className="font-medium text-[#111318] hover:text-[#1d4ed8] truncate">
                  {finding.repoFullName}
                </Link>
              </div>
              <div className="py-3 flex justify-between gap-3">
                <span className="text-[#7c8594]">Commit</span>
                <span className="font-mono text-[#111318]">{finding.commitSha.slice(0, 7)}</span>
              </div>
              <div className="py-3 flex justify-between gap-3">
                <span className="text-[#7c8594]">File</span>
                <Link
                  href={`/workspace?repo=${finding.repoId}&file=${encodeURIComponent(finding.filePath)}`}
                  className="font-mono text-[#1d4ed8] hover:underline truncate max-w-[190px]"
                >
                  {finding.filePath}
                </Link>
              </div>
              <div className="py-3 flex justify-between gap-3">
                <span className="text-[#7c8594]">Line range</span>
                <span className="tabular-nums text-[#111318]">{finding.lineStart}–{finding.lineEnd}</span>
              </div>
              <div className="py-3 flex justify-between gap-3">
                <span className="text-[#7c8594]">Scanner</span>
                <span className="font-mono text-[12.5px] text-[#353b45]">{finding.scanner}</span>
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="text-[13px] font-semibold text-[#111318]">Triage actions</div>
              <div className="flex flex-col items-start gap-2 text-[13.5px]">
                <button type="button" onClick={() => void handleStatusChange('verified')} className="text-[#1d4ed8] hover:underline">
                  Mark as verified
                </button>
                <button type="button" onClick={() => void handleStatusChange('false_positive')} className="text-[#5a6270] hover:text-[#111318]">
                  Mark as false positive
                </button>
                <button type="button" onClick={() => void handleStatusChange('duplicate')} className="text-[#5a6270] hover:text-[#111318]">
                  Mark as duplicate
                </button>
                <button
                  type="button"
                  onClick={() => void handlePrepareIssue()}
                  disabled={preparingIssue}
                  className="mt-2 pt-3 border-t border-[#e6e8ec] w-full text-left text-[#111318] font-medium hover:text-[#1d4ed8]"
                >
                  {preparingIssue ? 'Checking duplicates...' : 'Prepare GitHub issue draft'}
                </button>
              </div>
            </div>

            {duplicates && (
              <div className="pt-4 border-t border-[#e6e8ec]">
                <div className="text-[13px] font-semibold text-[#111318] mb-2">
                  Similar GitHub issues ({duplicates.length})
                </div>
                {duplicates.length === 0 ? (
                  <p className="text-[13px] text-[#7c8594]">No matching existing issues found.</p>
                ) : (
                  <ul className="space-y-2 text-[13px]">
                    {duplicates.map((d) => (
                      <li key={d.number}>
                        <a
                          href={d.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[#1d4ed8] hover:underline inline-flex items-center gap-1"
                        >
                          <span>#{d.number} {d.title} ({d.state})</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
                <Link href="/contributions" className="block mt-3 text-[13px] font-medium text-[#111318] hover:text-[#1d4ed8]">
                  Review draft in Contributions →
                </Link>
              </div>
            )}
          </aside>
        </div>
      ) : null}
    </WorkspaceShell>
  );
}
