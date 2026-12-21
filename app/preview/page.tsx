'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Monitor, Play, RefreshCw, Smartphone, Square, Tablet } from 'lucide-react';
import { WorkspaceShell } from '@/components/shell/workspace-shell';
import { useApp } from '@/components/providers/app-providers';
import { parseGitHubUrl } from '@/lib/github-parse';

interface PreviewSupportInfo {
  supported: boolean;
  mode: 'static-html' | 'unsupported';
  entryFile: string | null;
  reason: string;
  detectedRuntime: string;
  suggestedCommand: string;
}

function PreviewContent() {
  const searchParams = useSearchParams();
  const { repositories, activeRepoId, setActiveRepoId } = useApp();

  const repoParam = searchParams.get('repo');
  const urlParam = searchParams.get('url');
  const currentRepoId = repoParam || activeRepoId || repositories[0]?.id || null;
  const savedRepo = repositories.find((r) => r.id === currentRepoId) || null;
  const [urlInput, setUrlInput] = useState(urlParam || '');
  const [directRepoUrl, setDirectRepoUrl] = useState(() => {
    const parsed = urlParam ? parseGitHubUrl(urlParam) : null;
    return parsed ? parsed.htmlUrl : '';
  });
  const [directRepoMeta, setDirectRepoMeta] = useState<{
    fullName: string;
    htmlUrl: string;
    defaultBranch: string;
    commitSha: string;
  } | null>(null);
  const activeDirectMeta =
    directRepoUrl && directRepoMeta && directRepoMeta.htmlUrl === directRepoUrl
      ? directRepoMeta
      : null;
  const repo = directRepoUrl
    ? activeDirectMeta || {
        fullName: parseGitHubUrl(directRepoUrl)?.fullName || directRepoUrl,
        htmlUrl: directRepoUrl,
        defaultBranch: 'HEAD',
        commitSha: 'HEAD',
      }
    : savedRepo;

  const [info, setInfo] = useState<PreviewSupportInfo | null>(null);
  const [detectedTech, setDetectedTech] = useState<string[]>([]);
  const [srcDoc, setSrcDoc] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [loading, setLoading] = useState(false);
  const [viewport, setViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [consoleLogs, setConsoleLogs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (repoParam) setActiveRepoId(repoParam);
  }, [repoParam, setActiveRepoId]);

  const targetHtmlUrl = directRepoUrl || savedRepo?.htmlUrl || '';
  const targetBranch = directRepoUrl ? '' : savedRepo?.defaultBranch || '';

  useEffect(() => {
    if (!targetHtmlUrl) return;
    let active = true;
    const branchQuery = targetBranch ? `&branch=${encodeURIComponent(targetBranch)}` : '';
    fetch(`/api/github/repo?url=${encodeURIComponent(targetHtmlUrl)}${branchQuery}`, {
      credentials: 'include',
    })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Could not inspect repository runtime.');
        return d;
      })
      .then((d) => {
        if (!active) return;
        if (d.repository && directRepoUrl) {
          setDirectRepoMeta({
            fullName: d.repository.fullName,
            htmlUrl: d.repository.htmlUrl,
            defaultBranch: d.repository.defaultBranch,
            commitSha: d.repository.commitSha,
          });
        }
        setSrcDoc(null);
        setRunning(false);
        setConsoleLogs([]);
        setError(null);
        setInfo(d.previewSupport || null);
        setDetectedTech(d.detectedTech || []);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Preview inspection failed.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [targetHtmlUrl, targetBranch, directRepoUrl]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.data && event.data.__drcodeConsole) {
        setConsoleLogs((prev) => [...prev.slice(-40), `[${event.data.level}] ${String(event.data.text).slice(0, 300)}`]);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const handleStartPreview = async () => {
    if (!repo || !info?.entryFile) return;
    setLoading(true);
    setError(null);
    setConsoleLogs([]);
    try {
      const res = await fetch(
        `/api/github/file?repo=${encodeURIComponent(repo.htmlUrl)}&path=${encodeURIComponent(info.entryFile)}&ref=${encodeURIComponent(repo.commitSha || repo.defaultBranch)}`,
        { credentials: 'include' }
      );
      const data = await res.json();
      if (!res.ok || typeof data.content !== 'string') {
        setError(data.error || 'Could not load HTML entry file.');
        return;
      }

      const bridgeScript = `<script>
        ['log','warn','error'].forEach(function(lvl){
          var orig = console[lvl];
          console[lvl] = function(){
            try {
              var msg = Array.prototype.slice.call(arguments).map(function(a){
                return typeof a === 'object' ? JSON.stringify(a) : String(a);
              }).join(' ');
              window.parent.postMessage({ __drcodeConsole: true, level: lvl, text: msg }, '*');
            } catch(e){}
            if (orig) orig.apply(console, arguments);
          };
        });
        window.addEventListener('error', function(ev){
          window.parent.postMessage({ __drcodeConsole: true, level: 'error', text: ev.message || 'Runtime error' }, '*');
        });
      <\/script>`;

      const injected = data.content.includes('<head>')
        ? data.content.replace('<head>', `<head>${bridgeScript}`)
        : `${bridgeScript}${data.content}`;

      setSrcDoc(injected);
      setRunning(true);
      setConsoleLogs([`[info] Rendered ${info.entryFile} from ${repo.fullName}@${repo.commitSha.slice(0, 7)} in sandboxed iframe.`]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start preview.');
    } finally {
      setLoading(false);
    }
  };

  const widthClass =
    viewport === 'mobile' ? 'max-w-[390px]' : viewport === 'tablet' ? 'max-w-[768px]' : 'w-full';

  const handleLoadPublicPreview = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseGitHubUrl(urlInput.trim());
    if (!parsed) {
      setError('Enter a valid GitHub URL or owner/repo shorthand.');
      return;
    }
    setError(null);
    setInfo(null);
    setSrcDoc(null);
    setRunning(false);
    setDirectRepoMeta(null);
    setLoading(true);
    setDirectRepoUrl(parsed.htmlUrl);
  };

  return (
    <WorkspaceShell
      title="Browser Preview"
      breadcrumb="Workspace"
      requireAuth={false}
      actions={
        info?.supported && (
          <div className="flex items-center gap-2">
            {running ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleStartPreview()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] border border-[#d2d6dd] rounded-md text-[#111318]"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Restart</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRunning(false);
                    setSrcDoc(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] border border-[#fecaca] text-[#b91c1c] rounded-md"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>Stop</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => void handleStartPreview()}
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium text-white bg-[#1d4ed8] hover:bg-[#1e40af] rounded-md disabled:opacity-60"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Start Preview</span>
              </button>
            )}
          </div>
        )
      }
    >
      {error && <div className="mb-5 pb-3 border-b border-[#fecaca] text-[13.5px] text-[#b91c1c]">{error}</div>}

      <form onSubmit={handleLoadPublicPreview} className="mb-6 pb-5 border-b border-[#e6e8ec] flex flex-col sm:flex-row gap-2.5 max-w-2xl">
        <label htmlFor="preview-repo-url" className="sr-only">
          GitHub repository URL
        </label>
        <input
          id="preview-repo-url"
          type="text"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          placeholder="Preview any public repo (e.g., owner/repo)"
          className="flex-1 h-9 px-3 text-[13px] font-mono bg-[#fafbfc] border-b-2 border-[#d2d6dd] focus:border-[#1d4ed8] focus:outline-none"
        />
        <button
          type="submit"
          className="h-9 px-4 text-[13px] font-medium text-white bg-[#17153b] hover:bg-[#27235d] rounded-md whitespace-nowrap"
        >
          Inspect Preview
        </button>
      </form>

      {!repo ? (
        <p className="py-10 text-[14.5px] text-[#5a6270]">
          Enter any public GitHub repository above to inspect runtime compatibility and launch sandboxed static HTML previews with zero token required.
        </p>
      ) : loading && !info ? (
        <p className="py-10 text-[14px] text-[#7c8594]">Inspecting repository runtime...</p>
      ) : info ? (
        <div className="space-y-6">
          <div className="pb-5 border-b border-[#e6e8ec] flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div>
              <div className="text-[12.5px] text-[#7c8594] mb-1">
                {repo.fullName} · {info.detectedRuntime}
              </div>
              <h2 className="text-[19px] font-semibold text-[#111318]">
                {info.supported ? 'Static preview available' : 'External container sandbox required'}
              </h2>
              <p className="text-[14px] text-[#5a6270] mt-1 max-w-2xl leading-relaxed">{info.reason}</p>
            </div>

            {info.supported && (
              <div className="flex items-center gap-1 p-1 bg-[#f4f5f7] rounded-md shrink-0">
                {[
                  { id: 'desktop', label: 'Desktop', icon: Monitor },
                  { id: 'tablet', label: 'Tablet', icon: Tablet },
                  { id: 'mobile', label: 'Mobile', icon: Smartphone },
                ].map((v) => {
                  const Icon = v.icon;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setViewport(v.id as 'desktop' | 'tablet' | 'mobile')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12.5px] rounded transition-colors ${
                        viewport === v.id
                          ? 'bg-white text-[#111318] font-medium'
                          : 'text-[#5a6270] hover:text-[#111318]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{v.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {!info.supported ? (
            <div className="divide-y divide-[#e6e8ec] border-t border-b border-[#e6e8ec] text-[14px]">
              <div className="py-4 flex flex-col sm:flex-row sm:justify-between gap-2">
                <span className="text-[#7c8594]">Detected technologies</span>
                <span className="text-[#111318]">{detectedTech.join(', ') || 'Source repository'}</span>
              </div>
              <div className="py-4 flex flex-col sm:flex-row sm:justify-between gap-2">
                <span className="text-[#7c8594]">Detected startup command</span>
                <span className="font-mono text-[13px] text-[#111318]">{info.suggestedCommand}</span>
              </div>
              <div className="py-4 flex flex-col sm:flex-row sm:justify-between gap-2">
                <span className="text-[#7c8594]">Sandbox configuration</span>
                <span className="text-[#5a6270]">Set SANDBOX_RUNNER_URL to attach an isolated container host.</span>
              </div>
            </div>
          ) : running && srcDoc ? (
            <div className="space-y-5">
              <div className="bg-[#f4f5f7] p-4 flex justify-center">
                <div className={`${widthClass} w-full bg-white border border-[#e6e8ec]`}>
                  <iframe
                    title={`Sandboxed preview of ${repo.fullName}`}
                    sandbox="allow-scripts"
                    srcDoc={srcDoc}
                    className="w-full h-[520px] bg-white"
                  />
                </div>
              </div>

              <div className="border-t border-[#e6e8ec] pt-4">
                <h3 className="text-[13.5px] font-semibold text-[#111318] mb-2">Captured browser console</h3>
                <div className="font-mono text-[12px] text-[#444c58] space-y-1 max-h-40 overflow-y-auto bg-[#fafbfc] p-3 border-t border-b border-[#e6e8ec]">
                  {consoleLogs.length === 0 ? (
                    <div className="text-[#7c8594]">No console output captured.</div>
                  ) : (
                    consoleLogs.map((l, i) => <div key={i}>{l}</div>)
                  )}
                </div>
              </div>
            </div>
          ) : (
            <p className="py-10 text-[14px] text-[#7c8594]">
              Click Start Preview to load and render <span className="font-mono">{info.entryFile}</span> inside a sandboxed iframe.
            </p>
          )}
        </div>
      ) : null}
    </WorkspaceShell>
  );
}

export default function PreviewPage() {
  return (
    <Suspense fallback={<div className="p-8 text-[14px] text-[#7c8594]">Loading preview...</div>}>
      <PreviewContent />
    </Suspense>
  );
}
