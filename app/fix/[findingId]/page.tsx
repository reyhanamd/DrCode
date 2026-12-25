'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Markdown from 'react-markdown';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  Trash2,
} from 'lucide-react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { FixAndPushPanel } from '@/components/github/fix-and-push-panel';
import { CodeBlock } from '@/components/common/code-block';
import { ConfirmDeleteModal } from '@/components/common/confirm-delete-modal';
import { DiffViewer } from '@/components/common/diff-viewer';
import { useApp } from '@/components/providers/app-providers';
import {
  deleteFindingCascade,
  getFinding,
  getRepository,
  listContributionsForFinding,
  listRepairsForFinding,
} from '@/lib/firestore-data';
import type {
  ContributionRecord,
  FindingRecord,
  RepairRecord,
  RepositoryRecord,
} from '@/lib/types';

const DEMO_FINDING: FindingRecord = {
  id: 'test-finding',
  ownerId: 'demo',
  repoId: 'demo-repo',
  repoFullName: 'vercel/next.js',
  scanId: 'demo-scan',
  commitSha: 'HEAD',
  title: 'Example unsafe eval usage in helper script',
  category: 'security',
  severity: 'high',
  confidence: 0.92,
  status: 'detected',
  filePath: 'scripts/format.js',
  lineStart: 4,
  lineEnd: 6,
  description: 'Dynamic eval() call on unvalidated configuration input.',
  codeSnippet: "function parseConfig(raw) {\n  return eval('(' + raw + ')');\n}\n",
  suggestedFix: "function parseConfig(raw) {\n  return JSON.parse(raw);\n}\n",
  scanner: 'drcode-strict-scanner',
  createdAt: '',
  updatedAt: '',
};

export default function FixFindingPage() {
  const params = useParams<{ findingId: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user } = useApp();

  const findingId = params?.findingId || '';
  const isDemo = findingId === 'test-finding' || searchParams.get('demo') === '1';

  const [finding, setFinding] = useState<FindingRecord | null>(isDemo ? DEMO_FINDING : null);
  const [repo, setRepo] = useState<RepositoryRecord | null>(null);
  const [pastRepairs, setPastRepairs] = useState<RepairRecord[]>([]);
  const [pastContributions, setPastContributions] = useState<ContributionRecord[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(!isDemo);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const uid = user?.uid;
  useEffect(() => {
    if (isDemo || !uid || !findingId) return;
    let active = true;
    getFinding(findingId)
      .then(async (f) => {
        if (!active) return;
        if (!f) {
          setError('Finding was not found in your workspace.');
          setLoading(false);
          return;
        }
        setFinding(f);
        const [r, repairs, contribs] = await Promise.all([
          f.repoId ? getRepository(f.repoId) : Promise.resolve(null),
          listRepairsForFinding(uid, f.id),
          listContributionsForFinding(uid, f.id),
        ]);
        if (!active) return;
        setRepo(r);
        setPastRepairs(repairs);
        setPastContributions(contribs);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Could not load finding.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isDemo, uid, findingId]);

  const handleDeleteFinding = async () => {
    if (!user || !finding || isDemo) return;
    setDeleting(true);
    try {
      await deleteFindingCascade(user.uid, finding.id);
      router.push('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete finding.');
      setDeleting(false);
    }
  };

  const refreshRecords = async () => {
    if (!user || !finding || isDemo) return;
    const [repairs, contribs] = await Promise.all([
      listRepairsForFinding(user.uid, finding.id),
      listContributionsForFinding(user.uid, finding.id),
    ]);
    setPastRepairs(repairs);
    setPastContributions(contribs);
    setFinding((prev) => (prev ? { ...prev, status: 'submitted' } : prev));
    if (contribs[0]?.id) {
      setExpandedId(contribs[0].id);
    }
  };

  return (
    <WorkspaceShell
      title="Fix & Push"
      breadcrumb={finding ? finding.repoFullName : 'Workspace'}
      requireAuth={!isDemo}
      actions={
        <div className="flex items-center gap-2">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#dfe2f7] text-[12.5px] font-medium text-[#17153b] hover:border-[#6338f5]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Overview</span>
          </Link>
          {finding && !isDemo && (
            <button
              type="button"
              disabled={deleting}
              onClick={() => setConfirmDeleteOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-red-200 text-[12.5px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
            >
              {deleting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              <span>Delete</span>
            </button>
          )}
        </div>
      }
    >
      {loading ? (
        <div className="py-16 text-center text-[13.5px] text-[#6f7296] flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Loading finding workspace...</span>
        </div>
      ) : error || !finding ? (
        <div className="py-14 text-center max-w-md mx-auto">
          <h2 className="text-[18px] font-bold text-[#17153b]">
            {error || 'Finding not found'}
          </h2>
          <Link
            href="/"
            className="inline-block mt-4 px-5 py-2.5 rounded-xl dc-btn-primary text-white text-[13px] font-semibold"
          >
            Return to Overview
          </Link>
        </div>
      ) : (
        <div className="space-y-10">
          <FixAndPushPanel
            finding={finding}
            repo={repo}
            pastContributions={pastContributions}
            pastRepairs={pastRepairs}
            demoMode={isDemo}
            onCommitted={() => {
              void refreshRecords();
            }}
          />

          {(pastContributions.length > 0 || pastRepairs.length > 0) && (
            <section className="pt-8 border-t border-[#d5dbf2] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[16px] font-bold text-[#17153b]">
                  Saved PR &amp; Repair History ({pastContributions.length})
                </h3>
                <Link
                  href="/contributions"
                  className="text-[12.5px] font-semibold text-[#4f46e5] hover:underline"
                >
                  Open All Marked PRs →
                </Link>
              </div>
              <div className="divide-y divide-[#d5dbf2] border-t border-[#d5dbf2]">
                {pastContributions.map((c) => {
                  const linkedRepair =
                    (c.repairId && pastRepairs.find((r) => r.id === c.repairId)) ||
                    pastRepairs.find((r) => r.findingId === c.findingId) ||
                    null;
                  const isOpen = expandedId === c.id;
                  return (
                    <div key={c.id} className="py-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-[12px]">
                            <span
                              className={`inline-flex items-center gap-1 font-semibold uppercase tracking-wide text-[11px] ${
                                c.status === 'submitted'
                                  ? 'text-emerald-700'
                                  : c.status === 'failed'
                                  ? 'text-red-700'
                                  : 'text-indigo-700'
                              }`}
                            >
                              {c.status === 'submitted' && <CheckCircle2 className="w-3.5 h-3.5" />}
                              <span>{c.status === 'submitted' ? 'PR Sent · Marked' : c.status}</span>
                            </span>
                            {c.githubNumber ? (
                              <span className="font-mono text-[#565878]">· PR #{c.githubNumber}</span>
                            ) : null}
                            {linkedRepair && (
                              <span className="font-mono tabular-nums text-[#565878]">
                                · <span className="text-emerald-700">+{linkedRepair.additions}</span>
                                {' / '}
                                <span className="text-red-700">-{linkedRepair.deletions}</span>
                              </span>
                            )}
                          </div>
                          <div className="font-semibold text-[14.5px] text-[#17153b]">{c.title}</div>
                          <div className="text-[12px] font-mono text-[#6f7296]">
                            Branch: {c.branchName || c.targetBranch}
                            {c.commitSha ? ` · Commit ${c.commitSha.slice(0, 8)}` : ''}
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <button
                            type="button"
                            onClick={() => setExpandedId(isOpen ? null : c.id)}
                            className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#17153b] hover:text-[#4f46e5]"
                          >
                            <span>{isOpen ? 'Hide Details' : 'Fix Code & Description'}</span>
                            {isOpen ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                          {c.githubUrl && (
                            <a
                              href={c.githubUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[#4f46e5] text-[12.5px] font-semibold hover:underline"
                            >
                              <span>PR #{c.githubNumber || ''}</span>
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                      </div>

                      {isOpen && (
                        <div className="mt-4 pt-4 border-t border-[#e2e6f7] space-y-5">
                          <div>
                            <div className="text-[12px] font-semibold text-[#565878] uppercase tracking-wide mb-1.5">
                              PR Description
                            </div>
                            <div className="drcode-prose text-[13.5px] max-w-3xl">
                              <Markdown>{c.body || 'No description provided.'}</Markdown>
                            </div>
                          </div>

                          {linkedRepair?.explanation && (
                            <div>
                              <div className="text-[12px] font-semibold text-[#565878] uppercase tracking-wide mb-1">
                                Fix Explanation
                              </div>
                              <p className="text-[13.5px] text-[#353759] leading-relaxed max-w-3xl">
                                {linkedRepair.explanation}
                              </p>
                            </div>
                          )}

                          {linkedRepair?.unifiedDiff && (
                            <div>
                              <div className="text-[12px] font-semibold text-[#565878] uppercase tracking-wide mb-1.5">
                                Generated Diff ({linkedRepair.filePath})
                              </div>
                              <DiffViewer unifiedDiff={linkedRepair.unifiedDiff} />
                            </div>
                          )}

                          {linkedRepair?.proposedContent && (
                            <div>
                              <div className="text-[12px] font-semibold text-[#565878] uppercase tracking-wide mb-1.5">
                                Full Fixed Code
                              </div>
                              <div className="max-h-[380px] overflow-y-auto">
                                <CodeBlock
                                  code={linkedRepair.proposedContent}
                                  filePath={linkedRepair.filePath}
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      <ConfirmDeleteModal
        open={confirmDeleteOpen && Boolean(finding)}
        title="Delete this finding permanently?"
        description="This removes the finding and any linked repair history from your database. This action cannot be undone."
        itemName={finding ? `${finding.title} (${finding.filePath})` : undefined}
        confirmLabel="Yes, Delete Finding"
        busy={deleting}
        onConfirm={handleDeleteFinding}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
    </WorkspaceShell>
  );
}
