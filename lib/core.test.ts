import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectTechAndUnsupported,
  isSafeBranchName,
  isSafeRepoPath,
  parseGitHubUrl,
  redactSecrets,
} from './github-parse';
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
} from './scanner';
import { computeContributionHash, computeUnifiedDiff } from './diff';

test('parseGitHubUrl parses valid URLs and shorthand and rejects SSRF/traversal', () => {
  assert.deepEqual(parseGitHubUrl('https://github.com/vercel/next.js'), {
    owner: 'vercel',
    repo: 'next.js',
    fullName: 'vercel/next.js',
    htmlUrl: 'https://github.com/vercel/next.js',
  });
  assert.deepEqual(parseGitHubUrl('facebook/react.git'), {
    owner: 'facebook',
    repo: 'react',
    fullName: 'facebook/react',
    htmlUrl: 'https://github.com/facebook/react',
  });
  assert.equal(parseGitHubUrl('https://evil.com/vercel/next.js'), null);
  assert.equal(parseGitHubUrl('https://user:pass@github.com/a/b'), null);
  assert.equal(parseGitHubUrl('http://127.0.0.1/a/b'), null);
  assert.equal(parseGitHubUrl('../etc/passwd'), null);
  assert.equal(parseGitHubUrl(''), null);
});

test('isSafeRepoPath blocks traversal, absolute paths, and null bytes', () => {
  assert.equal(isSafeRepoPath('src/app/page.tsx'), true);
  assert.equal(isSafeRepoPath('../secret.env'), false);
  assert.equal(isSafeRepoPath('src/../../etc/passwd'), false);
  assert.equal(isSafeRepoPath('/etc/passwd'), false);
  assert.equal(isSafeRepoPath('src\\file.ts'), false);
  assert.equal(isSafeRepoPath(''), false);
});

test('isSafeBranchName allows valid git refs and blocks invalid syntax', () => {
  assert.equal(isSafeBranchName('main'), true);
  assert.equal(isSafeBranchName('drcode/fix-123'), true);
  assert.equal(isSafeBranchName('../main'), false);
  assert.equal(isSafeBranchName('-flag'), false);
  assert.equal(isSafeBranchName('feat@{0}'), false);
  assert.equal(isSafeBranchName('bad branch'), false);
});

test('redactSecrets masks known token formats without dropping structure', () => {
  const sample = 'const key = "ghp_1234567890abcdefghijklmnop"; const apiKey = "supersecretvalue1234";';
  const redacted = redactSecrets(sample);
  assert.ok(!redacted.includes('1234567890abcdefghijklmnop'));
  assert.ok(!redacted.includes('supersecretvalue1234'));
  assert.ok(redacted.includes('[REDACTED]'));
});

test('scanFileContent detects real security/bug patterns and skips comments', () => {
  const js = [
    '// eval(safeComment)',
    'export function run(x: string) {',
    '  return eval(x);',
    '}',
    'try { work(); } catch (e) {}',
  ].join('\n');
  const findings = scanFileContent('src/run.ts', js);
  assert.ok(findings.some((f) => f.ruleId === 'sec-eval-execution' && f.lineStart === 3));
  assert.ok(findings.some((f) => f.ruleId === 'bug-empty-catch' && f.lineStart === 5));
  assert.equal(findings.filter((f) => f.ruleId === 'sec-eval-execution').length, 1);

  const dockerfile = 'FROM node:latest\nWORKDIR /app\nCMD ["node", "index.js"]';
  const dfFindings = scanFileContent('Dockerfile', dockerfile);
  assert.ok(dfFindings.some((f) => f.ruleId === 'cfg-docker-latest'));
  assert.ok(dfFindings.some((f) => f.ruleId === 'cfg-docker-root'));
});

test('scanRepoHygiene reports missing README, LICENSE, and tests honestly', () => {
  const findings = scanRepoHygiene(['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts']);
  assert.ok(findings.some((f) => f.ruleId === 'doc-missing-readme'));
  assert.ok(findings.some((f) => f.ruleId === 'doc-missing-license'));
  assert.ok(findings.some((f) => f.ruleId === 'test-missing-suite'));

  const clean = scanRepoHygiene(['README.md', 'LICENSE', 'src/a.ts', 'src/a.test.ts', 'package.json']);
  assert.equal(clean.length, 0);
});

test('dependency parsers extract pinned npm and PyPI versions safely', () => {
  const npmDeps = parsePackageJsonDeps('{"dependencies":{"lodash":"^4.17.20"},"devDependencies":{"zod":"3.23.8"}}', 'package.json');
  assert.equal(npmDeps.length, 2);
  assert.equal(npmDeps[0].version, '4.17.20');
  assert.equal(parsePackageJsonDeps('{bad json', 'package.json').length, 0);

  const pyDeps = parseRequirementsTxtDeps('requests==2.31.0 # comment\n-r base.txt\nflask==3.0.0', 'requirements.txt');
  assert.equal(pyDeps.length, 2);
  assert.equal(pyDeps[1].name, 'flask');
});

test('extractSymbols and deduplicateFindings work accurately', () => {
  const syms = extractSymbols('route.ts', 'export async function GET() {}\nclass Worker {}');
  assert.ok(syms.some((s) => s.name === 'GET'));
  assert.ok(syms.some((s) => s.name === 'Worker'));

  const draft = scanFileContent('a.ts', 'eval(1)');
  assert.equal(deduplicateFindings([...draft, ...draft]).length, draft.length);
});

test('detectTechAndUnsupported accurately classifies static HTML vs Next.js runtimes', () => {
  const staticRepo = detectTechAndUnsupported(['index.html', 'style.css', 'app.js']);
  assert.equal(staticRepo.previewSupport.supported, true);
  assert.equal(staticRepo.previewSupport.mode, 'static-html');

  const nextRepo = detectTechAndUnsupported(['package.json', 'next.config.ts', 'app/page.tsx']);
  assert.equal(nextRepo.previewSupport.supported, false);
  assert.equal(nextRepo.previewSupport.mode, 'unsupported');
});

test('computeUnifiedDiff and computeContributionHash behave deterministically', async () => {
  const diff = computeUnifiedDiff('a.ts', 'const x = 1;\n', 'const x = 2;\n');
  assert.equal(diff.additions, 1);
  assert.equal(diff.deletions, 1);
  assert.ok(diff.unifiedDiff.includes('-const x = 1;'));
  assert.ok(diff.unifiedDiff.includes('+const x = 2;'));

  const h1 = await computeContributionHash({
    repoFullName: 'o/r',
    contributionType: 'issue',
    title: 'T',
    body: 'B',
    targetBranch: 'main',
    baseCommitSha: 'abcdef1',
  });
  const h2 = await computeContributionHash({
    repoFullName: 'o/r',
    contributionType: 'issue',
    title: 'T changed',
    body: 'B',
    targetBranch: 'main',
    baseCommitSha: 'abcdef1',
  });
  assert.equal(h1.length, 64);
  assert.notEqual(h1, h2);
});

test('extractImports, detectApiRoutes, detectDatabaseModels, and discoverTestFiles extract real structures', () => {
  const tsCode = [
    "import { NextResponse } from 'next/server';",
    "const fs = require('node:fs');",
    'export async function GET() { return NextResponse.json({}); }',
    'export async function POST() { return NextResponse.json({}); }',
  ].join('\n');
  const tsImports = extractImports('app/api/health/route.ts', tsCode);
  assert.deepEqual(tsImports.sort(), ['next/server', 'node:fs']);

  const pyCode = 'from fastapi import FastAPI\nimport os, sys as system\n@app.get("/items")\ndef list_items():\n  pass\n';
  assert.ok(extractImports('main.py', pyCode).includes('fastapi'));
  assert.ok(extractImports('main.py', pyCode).includes('sys'));
  assert.ok(detectApiRoutes('main.py', pyCode).some((r) => r.method === 'GET' && r.path === '/items'));

  const nextRoutes = detectApiRoutes('app/api/health/route.ts', tsCode);
  assert.equal(nextRoutes.length, 2);
  assert.equal(nextRoutes[0].path, '/api/health');

  const prisma = 'model User {\n  id String @id\n}\nmodel Scan {\n  id String @id\n}\n';
  assert.equal(detectDatabaseModels('prisma/schema.prisma', prisma).length, 2);

  const sql = 'CREATE TABLE IF NOT EXISTS repositories (id TEXT PRIMARY KEY);';
  assert.equal(detectDatabaseModels('schema.sql', sql)[0].name, 'repositories');

  const drizzle = "export const repos = pgTable('repos', {});";
  assert.equal(detectDatabaseModels('src/db/schema.ts', drizzle)[0].orm, 'Drizzle');

  const tests = discoverTestFiles(['src/app.ts', 'src/app.test.ts', 'tests/test_api.py', 'pkg/foo_test.go', 'README.md']);
  assert.equal(tests.length, 3);
});
