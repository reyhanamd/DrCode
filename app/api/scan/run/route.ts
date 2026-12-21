import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { parseGitHubUrl, detectTechAndUnsupported, isSafeBranchName } from '@/lib/github-parse';
import { getGitHubTokenFromRequest, fetchGitHubFileContent, githubFetchJson } from '@/lib/github-api-server';
import {
  deduplicateFindings,
  detectApiRoutes,
  detectDatabaseModels,
  discoverTestFiles,
  extractImports,
  extractSymbols,
  parsePackageJsonDeps,
  parseRequirementsTxtDeps,
  scanFileContent,
  scanRepoHygiene,
  type ApiRouteEntry,
  type DatabaseModelEntry,
  type ExtractedSymbol,
  type ParsedDependency,
  type ScannedFindingDraft,
} from '@/lib/scanner';

const scanRequestSchema = z.object({
  repoUrl: z.string().min(3).max(250),
  branch: z.string().max(120).optional(),
  maxFiles: z.number().int().min(5).max(40).optional(),
  enableOsvScan: z.boolean().optional(),
  enableDocCheck: z.boolean().optional(),
});

const SCANNABLE_EXT = /\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rb|java|html|yml|yaml|json|sql|prisma)$/i;
const SKIP_DIRS = /(?:^|\/)(?:node_modules|\.git|dist|build|\.next|coverage|vendor|__pycache__)\//i;

function prioritizeFiles(paths: string[], maxFiles: number): string[] {
  const score = (p: string) => {
    const lower = p.toLowerCase();
    const base = lower.split('/').pop() || lower;
    if (base === 'package.json' || base === 'requirements.txt' || base === 'dockerfile') return 100;
    if (lower.includes('api/') || lower.includes('route') || lower.includes('auth') || lower.includes('server')) return 90;
    if (lower.includes('security') || lower.includes('db') || lower.includes('sql') || lower.includes('config')) return 85;
    if (lower.startsWith('.github/workflows/')) return 80;
    if (lower.startsWith('src/') || lower.startsWith('app/') || lower.startsWith('lib/')) return 70;
    if (lower.endsWith('.tsx') || lower.endsWith('.ts') || lower.endsWith('.py') || lower.endsWith('.js')) return 60;
    return 40;
  };
  return paths
    .filter((p) => {
      if (SKIP_DIRS.test(p)) return false;
      const base = (p.split('/').pop() || '').toLowerCase();
      if (base === 'package-lock.json' || base === 'yarn.lock' || base === 'pnpm-lock.yaml' || base === 'bun.lock') return false;
      if (base === 'dockerfile' || base.startsWith('dockerfile.')) return true;
      return SCANNABLE_EXT.test(p);
    })
    .sort((a, b) => score(b) - score(a))
    .slice(0, maxFiles);
}

interface OsvBatchResponse {
  results?: Array<{
    vulns?: Array<{ id: string; modified?: string }>;
  }>;
}

interface OsvVulnDetail {
  id: string;
  summary?: string;
  details?: string;
  database_specific?: { severity?: string };
  references?: Array<{ url?: string }>;
}

async function queryOsvDependencies(deps: ParsedDependency[]): Promise<{
  findings: ScannedFindingDraft[];
  checkedCount: number;
  log: string;
}> {
  const unique = new Map<string, ParsedDependency>();
  for (const d of deps) {
    unique.set(`${d.ecosystem}:${d.name}@${d.version}`, d);
  }
  const batch = Array.from(unique.values()).slice(0, 60);
  if (batch.length === 0) {
    return { findings: [], checkedCount: 0, log: 'OSV audit: no pinned package versions found in manifests.' };
  }

  try {
    const res = await fetch('https://api.osv.dev/v1/querybatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        queries: batch.map((d) => ({
          package: { name: d.name, ecosystem: d.ecosystem },
          version: d.version,
        })),
      }),
    });
    if (!res.ok) {
      return {
        findings: [],
        checkedCount: batch.length,
        log: `OSV audit skipped: upstream returned HTTP ${res.status}.`,
      };
    }
    const data = (await res.json()) as OsvBatchResponse;
    const hits: Array<{ dep: ParsedDependency; vulnId: string }> = [];
    (data.results || []).forEach((r, idx) => {
      if (r.vulns && r.vulns.length > 0 && batch[idx]) {
        hits.push({ dep: batch[idx], vulnId: r.vulns[0].id });
      }
    });

    const limitedHits = hits.slice(0, 10);
    const findings: ScannedFindingDraft[] = await Promise.all(
      limitedHits.map(async ({ dep, vulnId }) => {
        let summary = `Known vulnerability ${vulnId} affects ${dep.name}@${dep.version}.`;
        let severity: ScannedFindingDraft['severity'] = 'high';
        let refUrl = `https://osv.dev/vulnerability/${encodeURIComponent(vulnId)}`;
        try {
          const detailRes = await fetch(`https://api.osv.dev/v1/vulns/${encodeURIComponent(vulnId)}`);
          if (detailRes.ok) {
            const detail = (await detailRes.json()) as OsvVulnDetail;
            if (detail.summary) summary = detail.summary;
            const rawSev = detail.database_specific?.severity?.toLowerCase();
            if (rawSev === 'critical') severity = 'critical';
            else if (rawSev === 'high') severity = 'high';
            else if (rawSev === 'moderate' || rawSev === 'medium') severity = 'medium';
            else if (rawSev === 'low') severity = 'low';
            if (detail.references?.[0]?.url) refUrl = detail.references[0].url;
          }
        } catch {
          // keep baseline OSV ID info
        }
        return {
          title: `Vulnerable dependency ${dep.name}@${dep.version} (${vulnId})`,
          category: 'dependency',
          severity,
          confidence: 0.96,
          filePath: dep.manifestPath,
          lineStart: 1,
          lineEnd: 1,
          description: summary,
          codeSnippet: `"${dep.name}": "${dep.version}"`,
          rootCause: `Manifest references ${dep.ecosystem} package ${dep.name} version ${dep.version}, which matches advisory ${vulnId} in OSV.dev.`,
          evidence: `OSV.dev advisory ${vulnId} (${refUrl})`,
          reproductionSteps: `Check ${dep.manifestPath} for ${dep.name}@${dep.version} and verify against ${refUrl}.`,
          potentialImpact: `Known security advisory reported for ${dep.name}. Review advisory details for exploitability in this repository.`,
          suggestedFix: `Upgrade ${dep.name} to a patched release documented in ${refUrl} and re-run project tests.`,
          scanner: 'osv-scanner',
          ruleId: `osv-${vulnId}`,
        };
      })
    );

    return {
      findings,
      checkedCount: batch.length,
      log: `OSV audit: checked ${batch.length} pinned dependencies, found ${hits.length} advisories (${findings.length} recorded).`,
    };
  } catch (err) {
    return {
      findings: [],
      checkedCount: 0,
      log: `OSV audit unavailable: ${err instanceof Error ? err.message : 'network error'}.`,
    };
  }
}

export async function POST(req: NextRequest) {
  let input: z.infer<typeof scanRequestSchema>;
  try {
    input = scanRequestSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: 'Invalid scan request.' }, { status: 400 });
  }

  const parsed = parseGitHubUrl(input.repoUrl);
  if (!parsed) {
    return NextResponse.json({ error: 'Invalid GitHub repository URL.' }, { status: 400 });
  }
  if (input.branch && !isSafeBranchName(input.branch)) {
    return NextResponse.json({ error: 'Invalid branch name.' }, { status: 400 });
  }

  const token = getGitHubTokenFromRequest(req);
  const logs: string[] = [];
  const repoRes = await githubFetchJson<{ default_branch: string; full_name: string }>(
    `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`,
    token
  );
  if (!repoRes.ok || !repoRes.data) {
    return NextResponse.json({ error: repoRes.error || 'Repository not accessible.' }, { status: repoRes.status || 404 });
  }

  const branch = input.branch || repoRes.data.default_branch;
  const commitRes = await githubFetchJson<{ sha: string }>(
    `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/commits/${encodeURIComponent(branch)}`,
    token
  );
  const commitSha = commitRes.data?.sha || 'unknown';
  logs.push(`Resolved ${parsed.fullName}@${branch} (${commitSha.slice(0, 7)})`);

  const treeRes = await githubFetchJson<{
    tree?: Array<{ path: string; type: 'blob' | 'tree'; size?: number }>;
  }>(
    `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/git/trees/${encodeURIComponent(commitSha)}?recursive=1`,
    token
  );
  const allBlobPaths = (treeRes.data?.tree || [])
    .filter((i) => i.type === 'blob' && !SKIP_DIRS.test(i.path))
    .map((i) => i.path);

  const analysis = detectTechAndUnsupported(allBlobPaths);
  logs.push(`Inventoried ${allBlobPaths.length} files. Detected: ${analysis.detectedTech.join(', ') || 'General source'}`);

  const maxFiles = input.maxFiles ?? 24;
  const targetFiles = prioritizeFiles(allBlobPaths, maxFiles);
  logs.push(`Selected ${targetFiles.length} high-priority files for deep static inspection.`);

  const rawFindings: ScannedFindingDraft[] = [];
  const deps: ParsedDependency[] = [];
  const importCounts = new Map<string, number>();
  const apiRoutes: ApiRouteEntry[] = [];
  const databaseModels: DatabaseModelEntry[] = [];
  const symbolsSample: ExtractedSymbol[] = [];
  let symbolsCount = 0;
  let filesFetched = 0;

  // Fetch files in small controlled concurrency batches
  const batchSize = 6;
  for (let i = 0; i < targetFiles.length; i += batchSize) {
    const chunk = targetFiles.slice(i, i + batchSize);
    const results = await Promise.all(
      chunk.map((filePath) =>
        fetchGitHubFileContent(parsed.owner, parsed.repo, filePath, commitSha, token).then((res) => ({
          filePath,
          res,
        }))
      )
    );
    for (const { filePath, res } of results) {
      if (!res.ok || typeof res.content !== 'string') continue;
      filesFetched++;
      rawFindings.push(...scanFileContent(filePath, res.content));
      const syms = extractSymbols(filePath, res.content);
      symbolsCount += syms.length;
      if (symbolsSample.length < 40) {
        symbolsSample.push(...syms.slice(0, 40 - symbolsSample.length));
      }
      for (const imp of extractImports(filePath, res.content)) {
        importCounts.set(imp, (importCounts.get(imp) || 0) + 1);
      }
      if (apiRoutes.length < 40) {
        apiRoutes.push(...detectApiRoutes(filePath, res.content).slice(0, 40 - apiRoutes.length));
      }
      if (databaseModels.length < 40) {
        databaseModels.push(...detectDatabaseModels(filePath, res.content).slice(0, 40 - databaseModels.length));
      }
      const lowerBase = (filePath.split('/').pop() || '').toLowerCase();
      if (lowerBase === 'package.json') {
        deps.push(...parsePackageJsonDeps(res.content, filePath));
      } else if (lowerBase === 'requirements.txt') {
        deps.push(...parseRequirementsTxtDeps(res.content, filePath));
      }
    }
  }
  const testFiles = discoverTestFiles(allBlobPaths);
  const topImports = Array.from(importCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([name, count]) => ({ name, count }));

  logs.push(
    `Static analysis scanned ${filesFetched} files (${symbolsCount} symbols, ${importCounts.size} unique imports, ${apiRoutes.length} API routes, ${databaseModels.length} DB models, ${testFiles.length} test files).`
  );

  if (input.enableDocCheck !== false) {
    const hygiene = scanRepoHygiene(allBlobPaths);
    rawFindings.push(...hygiene);
    logs.push(`Hygiene & test discovery completed (${hygiene.length} observations).`);
  }

  let dependenciesChecked = 0;
  if (input.enableOsvScan !== false) {
    const osv = await queryOsvDependencies(deps);
    dependenciesChecked = osv.checkedCount;
    rawFindings.push(...osv.findings);
    logs.push(osv.log);
  }

  const deduped = deduplicateFindings(rawFindings).slice(0, 60);
  logs.push(`Normalized and deduplicated ${deduped.length} evidence-backed findings.`);

  return NextResponse.json({
    repoFullName: parsed.fullName,
    branch,
    commitSha,
    totalFiles: allBlobPaths.length,
    filesAnalyzed: filesFetched,
    symbolsIndexed: symbolsCount,
    dependenciesChecked,
    detectedTech: analysis.detectedTech,
    unsupportedComponents: analysis.unsupportedComponents,
    architecture: {
      uniqueImports: importCounts.size,
      topImports,
      apiRoutes,
      databaseModels,
      testFiles,
      symbolsSample,
    },
    scannerSummary: `Analyzed ${filesFetched} of ${allBlobPaths.length} files, indexed ${symbolsCount} symbols, mapped ${apiRoutes.length} API routes and ${databaseModels.length} DB models, checked ${dependenciesChecked} pinned dependencies against OSV.dev, and produced ${deduped.length} evidence-backed findings.`,
    logs,
    findings: deduped,
  });
}
