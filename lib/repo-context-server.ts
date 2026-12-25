import {
  extractExports,
  extractImportsDetailed,
  parseTsconfigPathAliases,
  resolveRepoImportPath,
} from './code-validator';
import { fetchGitHubFileContent, githubFetchJson } from './github-api-server';
import { redactSecrets } from './github-parse';
import { fetchRepoArchiveWithAuth } from './github-public-archive';

export interface GitHubRepoOwnerProfile {
  repoFullName: string;
  repoName: string;
  repoDescription: string;
  homepage: string;
  topics: string[];
  primaryLanguage: string;
  licenseName: string;
  licenseSpdxId: string;
  defaultBranch: string;
  createdYear: number;
  repoHtmlUrl: string;
  ownerLogin: string;
  ownerName: string;
  ownerType: string;
  ownerBio: string;
  ownerCompany: string;
  ownerBlog: string;
  ownerLocation: string;
  ownerEmail: string;
  ownerTwitter: string;
  ownerHtmlUrl: string;
}

export interface RepoValidationContext {
  allRepoPaths: string[];
  allRepoFiles: Record<string, string>;
  importedFiles: Record<string, string>;
  dependentFiles: Record<string, string>;
  testFiles: Record<string, string>;
  configFiles: Record<string, string>;
  packageJsonContent: string | null;
  tsconfigJsonContent: string | null;
  moduleFormat: 'esm' | 'commonjs' | 'unknown';
  buildScripts: Record<string, string>;
  ciWorkflowsDetected: string[];
  envVarsReferenced: string[];
  relatedFilesRead: string[];
  contextSummary: string;
  fullRepoContextPrompt: string;
}

const SKIP_DIRS = /(?:^|\/)(?:node_modules|\.git|dist|build|\.next|out|coverage|vendor|__pycache__|target|\.venv|venv)\//i;
const CODE_EXT = /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts|py)$/i;
const JS_TS_JSON_EXT = /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts|json)$/i;
const TEST_FILE_RE = /(?:^|\/)(?:__tests__|tests?|spec)\/|\.(?:test|spec)\.[a-z0-9]+$/i;
const CONFIG_NAME_RE = /^(?:CONTRIBUTING\.md|README\.md|LICENSE|LICENSE\.md|eslint\.config\.[a-z]+|\.eslintrc(?:\.[a-z]+)?|\.prettierrc(?:\.[a-z]+)?|biome\.json|next\.config\.[a-z]+|vite\.config\.[a-z]+|vercel\.json|netlify\.toml|Dockerfile|pyproject\.toml|requirements\.txt|go\.mod|tsconfig\.json|jsconfig\.json)$/i;

/**
 * Fetches live repository metadata and the owner's public GitHub profile so
 * missing documentation (README, CONTRIBUTING, SECURITY) and LICENSE files are
 * tailored accurately to the real owner and project details.
 */
export async function fetchGitHubRepoAndOwnerProfile(
  owner: string,
  repo: string,
  token?: string | null
): Promise<GitHubRepoOwnerProfile> {
  const [repoRes, ownerRes] = await Promise.all([
    githubFetchJson<{
      name?: string;
      full_name?: string;
      description?: string | null;
      homepage?: string | null;
      topics?: string[];
      language?: string | null;
      license?: { name?: string; spdx_id?: string } | null;
      default_branch?: string;
      created_at?: string;
      html_url?: string;
      owner?: { login?: string; type?: string; html_url?: string };
    }>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, token),
    githubFetchJson<{
      login?: string;
      name?: string | null;
      type?: string;
      bio?: string | null;
      company?: string | null;
      blog?: string | null;
      location?: string | null;
      email?: string | null;
      twitter_username?: string | null;
      html_url?: string;
    }>(`/users/${encodeURIComponent(owner)}`, token),
  ]);

  const r = repoRes.ok && repoRes.data ? repoRes.data : {};
  const u = ownerRes.ok && ownerRes.data ? ownerRes.data : {};
  const createdYear = r.created_at
    ? new Date(r.created_at).getUTCFullYear() || new Date().getUTCFullYear()
    : new Date().getUTCFullYear();

  return {
    repoFullName: r.full_name || `${owner}/${repo}`,
    repoName: r.name || repo,
    repoDescription: (r.description || '').trim(),
    homepage: (r.homepage || '').trim(),
    topics: Array.isArray(r.topics) ? r.topics.slice(0, 12) : [],
    primaryLanguage: (r.language || '').trim(),
    licenseName: (r.license?.name || '').trim(),
    licenseSpdxId:
      r.license?.spdx_id && r.license.spdx_id !== 'NOASSERTION' ? r.license.spdx_id : '',
    defaultBranch: r.default_branch || 'main',
    createdYear,
    repoHtmlUrl: r.html_url || `https://github.com/${owner}/${repo}`,
    ownerLogin: u.login || r.owner?.login || owner,
    ownerName: (u.name || '').trim(),
    ownerType: u.type || r.owner?.type || 'User',
    ownerBio: (u.bio || '').trim(),
    ownerCompany: (u.company || '').trim(),
    ownerBlog: (u.blog || '').trim(),
    ownerLocation: (u.location || '').trim(),
    ownerEmail: (u.email || '').trim(),
    ownerTwitter: (u.twitter_username || '').trim(),
    ownerHtmlUrl: u.html_url || r.owner?.html_url || `https://github.com/${owner}`,
  };
}

export function extractEnvVarsFromFiles(
  files: Map<string, string> | Record<string, string>
): string[] {
  const vars = new Set<string>();
  const entries = files instanceof Map ? Array.from(files.entries()) : Object.entries(files);
  for (const [p, content] of entries) {
    if (vars.size >= 40) break;
    if (!/\.(?:ts|tsx|js|jsx|mjs|cjs|py|sh|yml|yaml)$/i.test(p)) continue;
    for (const m of content.matchAll(/\bprocess\.env\.([A-Z][A-Z0-9_]{1,50})\b/g)) {
      if (m[1] !== 'NODE_ENV' && m[1] !== 'TZ' && m[1] !== 'PWD') vars.add(m[1]);
    }
    for (const m of content.matchAll(/\bimport\.meta\.env\.([A-Z][A-Z0-9_]{1,50})\b/g)) {
      vars.add(m[1]);
    }
    for (const m of content.matchAll(/\bos\.(?:environ(?:\.get)?|getenv)\s*\(\s*['"]([A-Z][A-Z0-9_]{1,50})['"]/g)) {
      vars.add(m[1]);
    }
  }
  return Array.from(vars).sort().slice(0, 35);
}

function getAncestorDirs(filePath: string): string[] {
  const parts = filePath.split('/').slice(0, -1);
  const dirs: string[] = [];
  for (let i = parts.length; i >= 0; i--) {
    dirs.push(parts.slice(0, i).join('/'));
  }
  return dirs;
}

function findNearestFile(
  filePath: string,
  fileName: string,
  allPathsSet: Set<string>
): string | null {
  for (const dir of getAncestorDirs(filePath)) {
    const candidate = dir ? `${dir}/${fileName}` : fileName;
    if (allPathsSet.has(candidate)) return candidate;
  }
  return null;
}

function mergeTsconfigWithExtends(
  tsconfigPath: string,
  raw: string,
  readSync: (p: string) => string | null,
  allPathsSet: Set<string>
): string {
  try {
    const cleanJson = (s: string) =>
      s
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
        .replace(/,\s*([}\]])/g, '$1');

    const child = JSON.parse(cleanJson(raw)) as {
      extends?: string;
      compilerOptions?: Record<string, unknown>;
    };
    if (!child.extends || typeof child.extends !== 'string' || !child.extends.startsWith('.')) {
      return raw;
    }
    const dir = tsconfigPath.includes('/')
      ? tsconfigPath.slice(0, tsconfigPath.lastIndexOf('/'))
      : '';
    const parentResolved = resolveRepoImportPath(
      dir ? `${dir}/__x__.ts` : '__x__.ts',
      child.extends,
      allPathsSet
    );
    if (!parentResolved) return raw;
    const parentRaw = readSync(parentResolved);
    if (!parentRaw) return raw;
    const parent = JSON.parse(cleanJson(parentRaw)) as {
      compilerOptions?: Record<string, unknown>;
    };
    return JSON.stringify({
      compilerOptions: {
        ...(parent.compilerOptions || {}),
        ...(child.compilerOptions || {}),
      },
    });
  } catch {
    return raw;
  }
}

function extractCallerUsageLines(content: string, identifiers: string[]): string {
  if (identifiers.length === 0) return '';
  const lines = content.split(/\r?\n/);
  const matched = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    for (const id of identifiers) {
      if (lines[i].includes(id)) {
        for (let k = Math.max(0, i - 1); k <= Math.min(lines.length - 1, i + 2); k++) {
          matched.add(k);
        }
        break;
      }
    }
    if (matched.size >= 36) break;
  }
  const sorted = Array.from(matched).sort((a, b) => a - b);
  return sorted.map((idx) => `${idx + 1}: ${lines[idx]}`).join('\n');
}

function truncateSafe(text: string, maxChars: number): string {
  const safe = redactSecrets(text);
  if (safe.length <= maxChars) return safe;
  return `${safe.slice(0, maxChars)}\n// ... [${safe.length - maxChars} more chars omitted]`;
}

/**
 * Loads full repository context (via single-request authenticated tarball when a
 * GitHub token is present, or public codeload archive otherwise) so AI repairs
 * and pre-push gates inspect every imported module, reverse-dependent caller,
 * matching unit test, tsconfig/eslint/prettier rules, and CI workflow.
 */
export async function loadRepoValidationContext(params: {
  owner: string;
  repo: string;
  ref: string;
  filePath: string;
  fileContent: string;
  token?: string | null;
}): Promise<RepoValidationContext> {
  const { owner, repo, ref, filePath, fileContent, token } = params;

  let allRepoPaths: string[] = [];
  let inMemoryFiles: Map<string, string> | null = null;

  // Prefer single-request full repository archive (public OR private via token!)
  // so every sibling, caller, test, and config file is available in memory at once.
  const archive = await fetchRepoArchiveWithAuth(owner, repo, ref, token);
  if (archive.ok && archive.allPaths.length > 0) {
    allRepoPaths = archive.allPaths.filter((p) => !SKIP_DIRS.test(p)).slice(0, 8000);
    inMemoryFiles = archive.fileContents;
  } else if (token) {
    // Fallback for huge repos (>45MB tarball): GitHub REST recursive tree API
    const treeRes = await githubFetchJson<{
      tree?: Array<{ path: string; type: 'blob' | 'tree' }>;
    }>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
      token
    );
    if (treeRes.ok && Array.isArray(treeRes.data?.tree)) {
      allRepoPaths = treeRes.data.tree
        .filter((i) => i.type === 'blob' && !SKIP_DIRS.test(i.path))
        .map((i) => i.path)
        .slice(0, 8000);
    }
  }

  const allPathsSet = new Set(allRepoPaths);

  const readSync = (p: string): string | null => {
    if (!inMemoryFiles) return null;
    return inMemoryFiles.get(p) ?? null;
  };

  const readFile = async (p: string): Promise<string | null> => {
    if (!allPathsSet.has(p)) return null;
    if (inMemoryFiles && inMemoryFiles.has(p)) {
      return inMemoryFiles.get(p) ?? null;
    }
    const res = await fetchGitHubFileContent(owner, repo, p, ref, token);
    return res.ok && typeof res.content === 'string' ? res.content : null;
  };

  // 1. Find nearest package.json & tsconfig.json / jsconfig.json (supports monorepos!)
  const nearestPkgPath = findNearestFile(filePath, 'package.json', allPathsSet);
  const nearestTsconfigPath =
    findNearestFile(filePath, 'tsconfig.json', allPathsSet) ||
    findNearestFile(filePath, 'jsconfig.json', allPathsSet);
  const rootPkgPath = allPathsSet.has('package.json') ? 'package.json' : null;
  const rootTsconfigPath = allPathsSet.has('tsconfig.json')
    ? 'tsconfig.json'
    : allPathsSet.has('jsconfig.json')
    ? 'jsconfig.json'
    : null;

  const [nearestPkgRaw, rootPkgRaw, nearestTsRaw] = await Promise.all([
    nearestPkgPath ? readFile(nearestPkgPath) : Promise.resolve(null),
    rootPkgPath && rootPkgPath !== nearestPkgPath ? readFile(rootPkgPath) : Promise.resolve(null),
    nearestTsconfigPath
      ? readFile(nearestTsconfigPath)
      : rootTsconfigPath
      ? readFile(rootTsconfigPath)
      : Promise.resolve(null),
  ]);

  // Merge root + nearest package.json dependencies so monorepo hoisted deps are recognized
  let packageJsonContent: string | null = nearestPkgRaw || rootPkgRaw || null;
  let moduleFormat: 'esm' | 'commonjs' | 'unknown' = 'unknown';
  let nodeEngines = '';
  const buildScripts: Record<string, string> = {};
  if (nearestPkgRaw && rootPkgRaw) {
    try {
      const nPkg = JSON.parse(nearestPkgRaw) as {
        type?: string;
        engines?: { node?: string };
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        peerDependencies?: Record<string, string>;
        scripts?: Record<string, string>;
      };
      const rPkg = JSON.parse(rootPkgRaw) as {
        type?: string;
        engines?: { node?: string };
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        peerDependencies?: Record<string, string>;
        scripts?: Record<string, string>;
      };
      packageJsonContent = JSON.stringify({
        type: nPkg.type || rPkg.type,
        engines: { ...rPkg.engines, ...nPkg.engines },
        dependencies: { ...rPkg.dependencies, ...nPkg.dependencies },
        devDependencies: { ...rPkg.devDependencies, ...nPkg.devDependencies },
        peerDependencies: { ...rPkg.peerDependencies, ...nPkg.peerDependencies },
        scripts: { ...rPkg.scripts, ...nPkg.scripts },
      });
    } catch {
      // keep nearestPkgRaw
    }
  }
  if (packageJsonContent) {
    try {
      const parsed = JSON.parse(packageJsonContent) as {
        type?: string;
        engines?: { node?: string };
        scripts?: Record<string, string>;
      };
      if (parsed.type === 'module') moduleFormat = 'esm';
      else if (parsed.type === 'commonjs') moduleFormat = 'commonjs';
      if (parsed.engines?.node) nodeEngines = parsed.engines.node;
      for (const [k, v] of Object.entries(parsed.scripts || {})) {
        if (/^(?:build|dev|lint|typecheck|type-check|check|test|verify)$/i.test(k) && typeof v === 'string') {
          buildScripts[k] = v;
        }
      }
    } catch {
      // ignore invalid package.json
    }
  }
  if (!nodeEngines) {
    const nvmrc = readSync('.nvmrc') || readSync('.node-version');
    if (nvmrc) nodeEngines = nvmrc.trim().split(/\r?\n/)[0];
  }

  const effectiveTsconfigPath = nearestTsconfigPath || rootTsconfigPath;
  const tsconfigJsonContent =
    effectiveTsconfigPath && nearestTsRaw
      ? mergeTsconfigWithExtends(effectiveTsconfigPath, nearestTsRaw, readSync, allPathsSet)
      : nearestTsRaw;

  const pathAliases = parseTsconfigPathAliases(tsconfigJsonContent);

  // 2. Resolve ALL local sibling imports (up to 14 direct + 1-hop barrel re-exports)
  const effectiveTargetContent = fileContent || readSync(filePath) || '';
  const imports = extractImportsDetailed(filePath, effectiveTargetContent);
  const importedTargets: string[] = [];
  for (const imp of imports) {
    if (!imp.isRelative && !imp.isAlias) continue;
    const resolved = resolveRepoImportPath(filePath, imp.specifier, allPathsSet, pathAliases);
    if (resolved && resolved !== filePath && !importedTargets.includes(resolved)) {
      importedTargets.push(resolved);
    }
    if (importedTargets.length >= 14) break;
  }

  const importedFiles: Record<string, string> = {};
  const importedContents = await Promise.all(
    importedTargets.map(async (p) => ({ p, content: await readFile(p) }))
  );
  for (const { p, content } of importedContents) {
    if (content && content.length <= 120_000) {
      importedFiles[p] = content;
    }
  }

  // Follow 1-hop barrel re-exports (`export * from './...'`) so AI sees actual signatures
  for (const [impPath, impContent] of Object.entries({ ...importedFiles })) {
    if (Object.keys(importedFiles).length >= 18) break;
    const ex = extractExports(impPath, impContent);
    if (!ex.hasStarReExport) continue;
    for (const spec of ex.reExportSpecifiers.slice(0, 4)) {
      const target = resolveRepoImportPath(impPath, spec, allPathsSet, pathAliases);
      if (target && !importedFiles[target] && target !== filePath) {
        const subContent = await readFile(target);
        if (subContent && subContent.length <= 80_000) {
          importedFiles[target] = subContent;
        }
      }
    }
  }

  // 3. Scan ALL code files in the entire repository for reverse-dependent callers & matching tests
  const dependentFiles: Record<string, string> = {};
  const testFiles: Record<string, string> = {};
  const fileStem = (filePath.split('/').pop() || '').replace(/\.[^.]+$/, '');
  const isIndexFile = /^index\.[^.]+$/i.test(filePath.split('/').pop() || '');
  const parentStem = isIndexFile ? filePath.split('/').slice(-2, -1)[0] || '' : '';

  if (inMemoryFiles) {
    let scanned = 0;
    for (const [candidatePath, candidateContent] of inMemoryFiles.entries()) {
      if (candidatePath === filePath || !CODE_EXT.test(candidatePath)) continue;
      scanned++;
      if (scanned > 1500) break;

      const isTest = TEST_FILE_RE.test(candidatePath);
      const matchesStem =
        (fileStem && fileStem.length >= 2 && candidateContent.includes(fileStem)) ||
        (parentStem && parentStem.length >= 2 && candidateContent.includes(parentStem)) ||
        (isTest && fileStem && fileStem.length >= 2 && candidatePath.toLowerCase().includes(fileStem.toLowerCase()));

      if (!matchesStem) continue;

      if (JS_TS_JSON_EXT.test(candidatePath)) {
        const depImports = extractImportsDetailed(candidatePath, candidateContent);
        const importsTarget = depImports.some((imp) => {
          if (!imp.isRelative && !imp.isAlias) return false;
          return resolveRepoImportPath(candidatePath, imp.specifier, allPathsSet, pathAliases) === filePath;
        });
        if (importsTarget && candidateContent.length <= 100_000) {
          if (isTest && Object.keys(testFiles).length < 6) {
            testFiles[candidatePath] = candidateContent;
          } else if (!isTest && Object.keys(dependentFiles).length < 15) {
            dependentFiles[candidatePath] = candidateContent;
          }
          continue;
        }
      }

      if (
        isTest &&
        Object.keys(testFiles).length < 4 &&
        fileStem.length >= 3 &&
        candidatePath.toLowerCase().includes(fileStem.toLowerCase()) &&
        candidateContent.length <= 80_000
      ) {
        testFiles[candidatePath] = candidateContent;
      }
    }
  }

  // 4. Read repo configs, deployment manifests, lint rules, docs, and GitHub Actions CI workflows
  const configFiles: Record<string, string> = {};
  const ciWorkflowsDetected: string[] = [];
  for (const p of allRepoPaths) {
    const base = p.split('/').pop() || '';
    if (!p.includes('/') && CONFIG_NAME_RE.test(base) && Object.keys(configFiles).length < 12) {
      const c = readSync(p);
      if (c && c.length <= 24_000) configFiles[p] = c;
    } else if (/^\.github\/workflows\/[^/]+\.(?:ya?ml)$/i.test(p)) {
      ciWorkflowsDetected.push(p);
      const c = readSync(p);
      if (c && c.length <= 16_000 && Object.keys(configFiles).length < 15) {
        configFiles[p] = c;
      }
    }
  }
  const envVarsReferenced = inMemoryFiles ? extractEnvVarsFromFiles(inMemoryFiles) : [];

  // 5. Build compact in-memory JS/TS/JSON map for real cross-file TypeScript type-checking
  const allRepoFiles: Record<string, string> = {};
  if (inMemoryFiles) {
    let totalChars = 0;
    const MAX_TC_TOTAL_CHARS = 3_500_000;
    for (const [p, c] of inMemoryFiles.entries()) {
      if (!JS_TS_JSON_EXT.test(p) || c.length > 150_000) continue;
      if (TEST_FILE_RE.test(p) && !testFiles[p]) continue;
      if (totalChars + c.length > MAX_TC_TOTAL_CHARS) break;
      allRepoFiles[p] = c;
      totalChars += c.length;
    }
  } else {
    Object.assign(allRepoFiles, importedFiles, dependentFiles);
  }

  // 6. Build concise contract summary + rich deep-context prompt for AI repair
  const summaryLines: string[] = [];
  const promptSections: string[] = [];

  if (packageJsonContent) {
    try {
      const pkg = JSON.parse(packageJsonContent) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
      const depNames = Object.keys(allDeps);
      if (depNames.length > 0) {
        const listWithVersions = depNames
          .slice(0, 60)
          .map((d) => `${d}@${allDeps[d]}`)
          .join(', ');
        summaryLines.push(`Installed packages (use ONLY these or built-in APIs): ${depNames.slice(0, 60).join(', ')}`);
        promptSections.push(
          `## Runtime & Installed Packages (${depNames.length} total)\n` +
            `Module format: **${moduleFormat === 'unknown' ? 'match existing file syntax' : moduleFormat.toUpperCase()}**` +
            (nodeEngines ? ` · Node runtime: **${nodeEngines}**` : '') +
            `\n${listWithVersions}`
        );
      }
    } catch {
      // ignore
    }
  }

  // Complete project file tree & exported helper map (so AI knows the ENTIRE repo architecture!)
  if (allRepoPaths.length > 0) {
    const projectTree = allRepoPaths.slice(0, 180).join(', ');
    promptSections.push(
      `## Complete Project File Tree (${allRepoPaths.length} total files)\n${projectTree}${
        allRepoPaths.length > 180 ? ` ... (+${allRepoPaths.length - 180} more)` : ''
      }`
    );
  }
  if (inMemoryFiles) {
    const helperIndex: string[] = [];
    for (const [p, c] of inMemoryFiles.entries()) {
      if (!CODE_EXT.test(p) || TEST_FILE_RE.test(p) || p === filePath || importedFiles[p]) continue;
      if (helperIndex.length >= 60) break;
      const ex = extractExports(p, c);
      if (ex.hasDefault || ex.named.length > 0) {
        helperIndex.push(
          `- ${p}: [${ex.hasDefault ? 'default' : ''}${ex.hasDefault && ex.named.length > 0 ? ', ' : ''}${ex.named.slice(0, 8).join(', ')}]`
        );
      }
    }
    if (helperIndex.length > 0) {
      promptSections.push(`## Project-Wide Exported Modules & Helpers (reuse existing helpers when appropriate)\n${helperIndex.join('\n')}`);
    }
  }

  if (Object.keys(buildScripts).length > 0) {
    const scriptsText = Object.entries(buildScripts)
      .map(([k, v]) => `- ${k}: \`${v}\``)
      .join('\n');
    promptSections.push(`## Repository Build/Test/Lint Scripts (your patch MUST keep all passing)\n${scriptsText}`);
  }

  if (ciWorkflowsDetected.length > 0) {
    promptSections.push(`## Active CI Workflows\n${ciWorkflowsDetected.join(', ')}`);
  }

  // Imported local files: actual exports + key source code so AI matches exact types & signatures
  const importedSummaries: string[] = [];
  const importedCodeBlocks: string[] = [];
  let impBudget = 16_000;
  for (const [p, c] of Object.entries(importedFiles)) {
    const ex = extractExports(p, c);
    importedSummaries.push(`- ${p}: exports [${ex.hasDefault ? 'default, ' : ''}${ex.named.slice(0, 15).join(', ')}]`);
    if (impBudget > 800) {
      const take = Math.min(impBudget, 3200);
      const snippet = truncateSafe(c, take);
      importedCodeBlocks.push(`### Imported module: ${p}\n\`\`\`\n${snippet}\n\`\`\``);
      impBudget -= snippet.length;
    }
  }
  if (importedSummaries.length > 0) {
    summaryLines.push(`Available exports from local imported files:\n${importedSummaries.join('\n')}`);
    promptSections.push(`## Imported Local Modules (exact APIs & types — match them!)\n${importedCodeBlocks.join('\n\n')}`);
  }

  // Reverse-dependent callers: exact symbols imported + exact call-site lines
  const depSummaries: string[] = [];
  const depUsageBlocks: string[] = [];
  let depBudget = 10_000;
  for (const [depPath, depContent] of Object.entries(dependentFiles)) {
    const depImports = extractImportsDetailed(depPath, depContent);
    const usedIds: string[] = [];
    for (const imp of depImports) {
      if (!imp.isRelative && !imp.isAlias) continue;
      if (resolveRepoImportPath(depPath, imp.specifier, allPathsSet, pathAliases) === filePath) {
        const used = [imp.defaultName ? `default as ${imp.defaultName}` : '', ...imp.named]
          .filter(Boolean)
          .join(', ');
        if (used) depSummaries.push(`- ${depPath} imports { ${used} }`);
        if (imp.defaultName) usedIds.push(imp.defaultName);
        usedIds.push(...imp.named);
      }
    }
    if (depBudget > 400 && usedIds.length > 0) {
      const usage = extractCallerUsageLines(depContent, usedIds);
      if (usage) {
        const clipped = truncateSafe(usage, Math.min(depBudget, 1800));
        depUsageBlocks.push(`### Caller: ${depPath} (uses ${usedIds.join(', ')})\n\`\`\`\n${clipped}\n\`\`\``);
        depBudget -= clipped.length;
      }
    }
  }
  if (depSummaries.length > 0) {
    summaryLines.push(`MUST PRESERVE these exports (used by other repo files):\n${depSummaries.join('\n')}`);
    promptSections.push(`## Callers Across This Repository (DO NOT break any call site!)\n${depUsageBlocks.join('\n\n')}`);
  }

  // Matching unit tests so fixes pass real project test suites
  const testBlocks: string[] = [];
  let testBudget = 6_000;
  for (const [tp, tc] of Object.entries(testFiles)) {
    if (testBudget <= 500) break;
    const clipped = truncateSafe(tc, Math.min(testBudget, 2400));
    testBlocks.push(`### Test: ${tp}\n\`\`\`\n${clipped}\n\`\`\``);
    testBudget -= clipped.length;
  }
  if (testBlocks.length > 0) {
    promptSections.push(`## Existing Tests (your fix MUST preserve compatibility & pass these expectations)\n${testBlocks.join('\n\n')}`);
  }

  // Repo tsconfig / lint / deployment / contributing rules
  if (tsconfigJsonContent) {
    promptSections.push(`## tsconfig.json / jsconfig.json\n\`\`\`json\n${truncateSafe(tsconfigJsonContent, 1500)}\n\`\`\``);
  }
  if (envVarsReferenced.length > 0) {
    promptSections.push(`## Environment Variables Referenced Across Repo\n${envVarsReferenced.join(', ')}`);
  }
  for (const [cp, cc] of Object.entries(configFiles)) {
    if (cp.endsWith('tsconfig.json') || cp.endsWith('package.json')) continue;
    if (/(?:eslint|prettier|biome|CONTRIBUTING|README|LICENSE|next\.config|vite\.config|vercel\.json|netlify\.toml|Dockerfile|pyproject\.toml|requirements\.txt|go\.mod)/i.test(cp)) {
      promptSections.push(`## Config/Manifest: ${cp}\n\`\`\`\n${truncateSafe(cc, 1100)}\n\`\`\``);
    }
  }

  const relatedFilesRead = Array.from(
    new Set([
      ...Object.keys(importedFiles),
      ...Object.keys(dependentFiles),
      ...Object.keys(testFiles),
      ...(nearestPkgPath ? [nearestPkgPath] : []),
      ...(effectiveTsconfigPath ? [effectiveTsconfigPath] : []),
      ...Object.keys(configFiles),
    ])
  ).slice(0, 40);

  return {
    allRepoPaths,
    allRepoFiles,
    importedFiles,
    dependentFiles,
    testFiles,
    configFiles,
    packageJsonContent,
    tsconfigJsonContent,
    moduleFormat,
    buildScripts,
    ciWorkflowsDetected,
    envVarsReferenced,
    relatedFilesRead,
    contextSummary: summaryLines.join('\n\n'),
    fullRepoContextPrompt: promptSections.join('\n\n'),
  };
}
