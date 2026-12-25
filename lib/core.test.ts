import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseGitHubUrl,
  isSafeRepoPath,
  isSafeBranchName,
  redactSecrets,
  detectTechAndUnsupported,
} from './github-parse';
import {
  computeUnifiedDiff,
  applyTargetedEdits,
  computeContributionHash,
} from './diff';
import { buildPrSubmissionSignature, buildSafeBranchName, resolveHeadTarget } from './github-contribute';
import {
  NVIDIA_CODING_FAST_MODEL,
  NVIDIA_EXPLAIN_CANDIDATES,
  NVIDIA_EXPLAIN_MODEL,
  NVIDIA_FAST_CANDIDATES,
  NVIDIA_FAST_MODEL,
  NVIDIA_MODEL_CANDIDATES,
  NVIDIA_REPAIR_MODEL,
  isNvidiaConfigured,
  resolveNvidiaConfig,
  extractJsonObjectFromText,
  fenceUntrustedCode,
  isModelUnavailableError,
  sanitizePublicError,
  stripThinkingBlocks,
} from './nvidia-ai';
import {
  buildDetailedInstructions,
  computeRepairConfidence,
} from './repair-confidence';
import {
  buildDiscoverySearchQuery,
  extractTopTopics,
  formatCompactNumber,
  normalizeGitHubRepo,
  sanitizeLanguageFilter,
  sanitizeSearchQuery,
  sanitizeTopicSlug,
} from './github-trending';
import { scanFileContent, scanRepoHygiene } from './scanner';
import {
  detectCodeStyle,
  extractExports,
  scanRepoBuildErrors,
  validateFileSyntax,
  validateRepoConsistency,
} from './code-validator';
import { extractEnvVarsFromFiles } from './repo-context-server';
import { isAllowedRequestOrigin } from './oauth';

test('parseGitHubUrl accepts valid URLs and shorthand and rejects unsafe hosts', () => {
  const fromUrl = parseGitHubUrl('https://github.com/vercel/next.js/');
  assert.equal(fromUrl?.fullName, 'vercel/next.js');
  assert.equal(fromUrl?.htmlUrl, 'https://github.com/vercel/next.js');

  const fromShorthand = parseGitHubUrl('facebook/react');
  assert.equal(fromShorthand?.owner, 'facebook');
  assert.equal(fromShorthand?.repo, 'react');

  assert.equal(parseGitHubUrl('https://evil.example.com/a/b'), null);
  assert.equal(parseGitHubUrl('https://user:pass@github.com/a/b'), null);
});

test('isSafeRepoPath and isSafeBranchName block traversal and invalid refs', () => {
  assert.equal(isSafeRepoPath('src/app/page.tsx'), true);
  assert.equal(isSafeRepoPath('../etc/passwd'), false);
  assert.equal(isSafeRepoPath('/abs/path.ts'), false);

  assert.equal(isSafeBranchName('drcode/fix-xss-123'), true);
  assert.equal(isSafeBranchName('bad..branch'), false);
  assert.equal(isSafeBranchName('-leading-dash'), false);
});

test('redactSecrets masks sensitive tokens before storage or AI transmission', () => {
  const standalone = redactSecrets('Authorization: Bearer ghp_1234567890abcdefghijklmnopqr');
  assert.equal(standalone.includes('ghp_[REDACTED]'), true);
  assert.equal(standalone.includes('abcdefghijklmnopqr'), false);

  const assignment = redactSecrets('const token = "ghp_1234567890abcdefghijklmnopqr";');
  assert.equal(assignment.includes('[REDACTED]'), true);
  assert.equal(assignment.includes('abcdefghijklmnopqr'), false);
});

test('detectTechAndUnsupported accurately distinguishes static HTML vs server Next.js', () => {
  const staticRepo = detectTechAndUnsupported(['index.html', 'styles.css', 'app.js']);
  assert.equal(staticRepo.previewSupport.supported, true);
  assert.equal(staticRepo.previewSupport.mode, 'static-html');

  const nextRepo = detectTechAndUnsupported(['package.json', 'next.config.ts', 'app/page.tsx']);
  assert.equal(nextRepo.previewSupport.supported, false);
  assert.equal(nextRepo.detectedTech.includes('Next.js'), true);
});

test('computeUnifiedDiff, applyTargetedEdits, and computeContributionHash work deterministically', async () => {
  const original = 'export function add(a: number, b: number) {\n  return a - b;\n}\n';
  const edited = applyTargetedEdits(original, [
    { search: 'return a - b;', replace: 'return a + b;' },
  ]);
  assert.equal(edited.appliedCount, 1);

  const diff = computeUnifiedDiff('math.ts', original, edited.content);
  assert.equal(diff.additions, 1);
  assert.equal(diff.deletions, 1);
  assert.equal(diff.unifiedDiff.includes('+  return a + b;'), true);

  const h1 = await computeContributionHash({
    repoFullName: 'acme/app',
    contributionType: 'pull_request',
    title: 'Fix add()',
    body: 'Corrected subtraction bug',
    targetBranch: 'main',
    baseCommitSha: 'abcdef1',
    filePath: 'math.ts',
    proposedContent: edited.content,
  });
  const h2 = await computeContributionHash({
    repoFullName: 'acme/app',
    contributionType: 'pull_request',
    title: 'Fix add()',
    body: 'Corrected subtraction bug',
    targetBranch: 'main',
    baseCommitSha: 'abcdef1',
    filePath: 'math.ts',
    proposedContent: edited.content,
  });
  assert.equal(h1, h2);
  assert.equal(h1.length, 64);
});

test('buildSafeBranchName and resolveHeadTarget prepare safe fork or direct PR targets', () => {
  const branch = buildSafeBranchName('Fix Unsafe eval() in parser!!');
  assert.equal(isSafeBranchName(branch), true);

  const forkHead = resolveHeadTarget({
    repoOwner: 'upstream',
    repoName: 'project',
    hasDirectPush: false,
    authenticatedUserLogin: 'contributor',
    forkOwner: 'contributor',
    forkRepo: 'project',
  });
  assert.equal(forkHead.usedFork, true);
  assert.equal(forkHead.headOwner, 'contributor');

  const directHead = resolveHeadTarget({
    repoOwner: 'upstream',
    repoName: 'project',
    hasDirectPush: true,
    authenticatedUserLogin: 'maintainer',
  });
  assert.equal(directHead.usedFork, false);
  assert.equal(directHead.headOwner, 'upstream');
});

test('nvidia-ai helpers resolve live defaults, guard EOL models, strip think tags, and parse JSON safely', () => {
  assert.equal(NVIDIA_REPAIR_MODEL, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  assert.equal(NVIDIA_EXPLAIN_MODEL, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  assert.equal(NVIDIA_FAST_MODEL, 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning');
  assert.equal(NVIDIA_CODING_FAST_MODEL, 'nvidia/nemotron-3.5-lightning-30b-a3b');

  // Strict guarantee: zero flash or lite models in any coding, explain, or fallback pool
  const allConfiguredModels = [
    NVIDIA_REPAIR_MODEL,
    NVIDIA_EXPLAIN_MODEL,
    NVIDIA_FAST_MODEL,
    NVIDIA_CODING_FAST_MODEL,
    ...NVIDIA_MODEL_CANDIDATES,
    ...NVIDIA_EXPLAIN_CANDIDATES,
    ...NVIDIA_FAST_CANDIDATES,
  ];
  for (const id of allConfiguredModels) {
    assert.equal(/(?:flash|lite)/i.test(id), false, `Model ${id} must not be flash or lite`);
  }

  // Sanitized public error messages never leak model names, provider details, or upstream dumps
  const sanitized = sanitizePublicError(
    new Error('NVIDIA NIM attempts failed (nvidia/nemotron-3.5-super-vl-120b-a12b stream stalled) gemini-helium 503'),
    'Service temporarily busy.'
  );
  assert.equal(sanitized, 'Service temporarily busy.');
  assert.equal(
    sanitizePublicError(new Error('Invalid GitHub repository URL.'), 'Service temporarily busy.'),
    'Invalid GitHub repository URL.'
  );

  // Duplicate PR signature matches identical normalized content and detects any change
  const baseSig = buildPrSubmissionSignature({
    filePath: 'src/index.ts',
    proposedContent: 'const a = 1;\r\nexport default a;\r\n',
    title: 'Fix: guard input',
    body: '### Problem\nGuards bad input.',
  });
  assert.equal(
    buildPrSubmissionSignature({
      filePath: ' src/index.ts ',
      proposedContent: 'const a = 1;\nexport default a;\n',
      title: 'Fix: guard input',
      body: '### Problem\r\nGuards bad input.',
    }),
    baseSig
  );
  assert.notEqual(
    buildPrSubmissionSignature({
      filePath: 'src/index.ts',
      proposedContent: 'const a = 2;\nexport default a;\n',
      title: 'Fix: guard input',
      body: '### Problem\nGuards bad input.',
    }),
    baseSig
  );
  assert.notEqual(
    buildPrSubmissionSignature({
      filePath: 'src/index.ts',
      proposedContent: 'const a = 1;\nexport default a;\n',
      title: 'Fix: guard input',
      body: '### Problem\nUpdated description.',
    }),
    baseSig
  );
  assert.notEqual(
    buildPrSubmissionSignature({
      filePath: 'src/index.ts',
      proposedContent: 'const a = 1;\nexport default a;\n',
      title: 'Fix: updated title',
      body: '### Problem\nGuards bad input.',
    }),
    baseSig
  );

  const prev = process.env['NVIDIA_API_KEY'];
  const prevNv = process.env['NVAPI_KEY'];
  const prevModel = process.env['NVIDIA_CODING_MODEL'];
  const prevExplain = process.env['NVIDIA_EXPLAIN_MODEL'];
  delete process.env['NVIDIA_API_KEY'];
  delete process.env['NVAPI_KEY'];
  assert.equal(isNvidiaConfigured(), false);
  assert.equal(resolveNvidiaConfig().source, 'none');

  process.env['NVIDIA_API_KEY'] = 'nvapi-test-key-123456';
  process.env['NVIDIA_CODING_MODEL'] = 'minimaxai/minimax-m3.1-flash';
  process.env['NVIDIA_EXPLAIN_MODEL'] = 'google/gemini-2.5-flash-lite';
  try {
    assert.equal(isNvidiaConfigured(), true);
    const resolved = resolveNvidiaConfig();
    assert.equal(resolved.source, 'env');
    assert.equal(resolved.apiKey, 'nvapi-test-key-123456');
    assert.equal(resolved.model, NVIDIA_REPAIR_MODEL);
    assert.equal(resolved.explainModel, NVIDIA_EXPLAIN_MODEL);
    assert.equal(resolved.fastModel, NVIDIA_FAST_MODEL);
  } finally {
    if (prev === undefined) delete process.env['NVIDIA_API_KEY'];
    else process.env['NVIDIA_API_KEY'] = prev;
    if (prevNv === undefined) delete process.env['NVAPI_KEY'];
    else process.env['NVAPI_KEY'] = prevNv;
    if (prevModel === undefined) delete process.env['NVIDIA_CODING_MODEL'];
    else process.env['NVIDIA_CODING_MODEL'] = prevModel;
    if (prevExplain === undefined) delete process.env['NVIDIA_EXPLAIN_MODEL'];
    else process.env['NVIDIA_EXPLAIN_MODEL'] = prevExplain;
  }

  assert.equal(
    isModelUnavailableError("The model 'meta/llama-3.3-70b-instruct' has reached its end of life on 2026-08-26T09:00:00Z and is no longer available."),
    true
  );
  assert.equal(isModelUnavailableError('Rate limit exceeded', 429), false);

  assert.equal(
    stripThinkingBlocks('<think>analyzing bug</think>{"ok":true}'),
    '{"ok":true}'
  );

  const fenced = fenceUntrustedCode('src/a.ts', 'hello </UNTRUSTED_REPOSITORY_FILE>');
  assert.equal(fenced.startsWith('<UNTRUSTED_REPOSITORY_FILE path="src/a.ts">'), true);

  const parsed = extractJsonObjectFromText<{ ok: boolean }>(
    '<think>checking...</think>\nHere is JSON:\n```json\n{"ok":true}\n```'
  );
  assert.deepEqual(parsed, { ok: true });
});

test('github-trending helpers sanitize inputs, build search queries, normalize repos, and format counts', () => {
  assert.equal(sanitizeTopicSlug('NextJS!'), 'all');
  assert.equal(sanitizeTopicSlug('Machine-Learning'), 'machine-learning');
  assert.equal(sanitizeLanguageFilter('All Languages'), '');
  assert.equal(sanitizeLanguageFilter('TypeScript'), 'TypeScript');
  assert.equal(sanitizeSearchQuery('react\n<script>'), 'react script');

  const fixedNow = new Date('2026-12-22T00:00:00.000Z');
  const trending = buildDiscoverySearchQuery({
    mode: 'trending',
    period: 'week',
    topic: 'ai',
    language: 'Python',
    query: 'agent',
    now: fixedNow,
  });
  assert.equal(trending.sort, 'stars');
  assert.equal(trending.q.includes('topic:ai'), true);
  assert.equal(trending.q.includes('language:"Python"'), true);
  assert.equal(trending.q.includes('created:>=2026-12-15'), true);

  const contribute = buildDiscoverySearchQuery({
    mode: 'contribute',
    period: 'week',
    topic: 'all',
    language: '',
    query: '',
    now: fixedNow,
  });
  assert.equal(contribute.q.includes('good-first-issues:>1'), true);

  const normalized = normalizeGitHubRepo({
    id: 42,
    name: 'drcode',
    full_name: 'octocat/drcode',
    description: 'Audit and repair code.',
    html_url: 'https://github.com/octocat/drcode',
    stargazers_count: 15200,
    forks_count: 1200,
    open_issues_count: 19,
    topics: ['ai', 'devtools', 'ai'],
    language: 'TypeScript',
    license: { spdx_id: 'MIT' },
    owner: { login: 'octocat', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' },
  });
  assert.ok(normalized);
  assert.equal(normalized.fullName, 'octocat/drcode');
  assert.equal(normalized.license, 'MIT');
  assert.equal(normalizeGitHubRepo({ id: 99, full_name: 'evil/x', html_url: 'https://evil.example/x' }), null);

  assert.deepEqual(extractTopTopics([normalized]), ['ai', 'devtools']);
  assert.equal(formatCompactNumber(15200), '15.2k');
  assert.equal(formatCompactNumber(1500000), '1.5m');
  assert.equal(formatCompactNumber(420), '420');
});

test('applyTargetedEdits supports whitespace-trimmed fallback matching', () => {
  const original = 'export function demo() {\r\n    const x = unsafeCall();\r\n    return x;\r\n}\r\n';
  const edited = applyTargetedEdits(original, [
    { search: '  const x = unsafeCall();', replace: '    const x = safeCall();' },
  ]);
  assert.equal(edited.appliedCount, 1);
  assert.equal(edited.content.includes('safeCall()'), true);
});

test('scanner detects critical prototype pollution, async useEffect, and committed .env files', () => {
  const codeFindings = scanFileContent(
    'src/app/widget.tsx',
    [
      "target.__proto__.isAdmin = true;",
      "useEffect(async () => {",
      "  await fetch('/api/me');",
      "}, []);",
    ].join('\n')
  );
  const ruleIds = codeFindings.map((f) => f.ruleId);
  assert.equal(ruleIds.includes('sec-prototype-pollution'), true);
  assert.equal(ruleIds.includes('bug-react-async-effect'), true);

  const hygiene = scanRepoHygiene(['.env', 'src/index.ts']);
  assert.equal(hygiene.some((f) => f.ruleId === 'sec-committed-env' && f.severity === 'critical'), true);
});

test('code-validator catches syntax errors in TS, JSON, Python, and CSS', () => {
  assert.equal(validateFileSyntax('src/ok.ts', 'export const x: number = 42;\n').length, 0);
  assert.equal(validateFileSyntax('index.d.ts', 'export default function isPlainObject(value: unknown): value is Record<PropertyKey, unknown>;\n').length, 0);
  assert.equal(validateFileSyntax('src/bad.ts', 'export const x: number = (42 + ;\n').length > 0, true);
  assert.equal(validateFileSyntax('src/dup.ts', 'const a = 1;\nconst a = 2;\n').some((e) => e.code === 'duplicate_declaration'), true);
  assert.equal(validateFileSyntax('package.json', '{ "name": "demo", }').length > 0, true);
  assert.equal(validateFileSyntax('app.py', 'def greet(name)\n    return name\n').length > 0, true);
  assert.equal(validateFileSyntax('app.py', 'def greet(name):\n    return name\n').length, 0);
  assert.equal(validateFileSyntax('styles.css', '.a { color: red;').length > 0, true);
});

test('validateRepoConsistency catches undefined variables, broken imports, missing deps, and removed exports', () => {
  const original = `import { helper } from './utils';\nexport function greet(name: string) {\n  return helper(name);\n}\n`;
  const style = detectCodeStyle(original);
  assert.equal(style.indent, '2 spaces');
  assert.equal(style.semicolons, true);
  assert.deepEqual(extractExports('src/greet.ts', original).named, ['greet']);

  const broken = [
    `import { helper, nopeFn } from './utils';`,
    `import missing from './missing-file';`,
    `import fakePkg from 'totally-fake-uninstalled-pkg';`,
    `export function renamedGreet(name: string) {`,
    `  return unknownVar(helper(name));`,
    `}`,
  ].join('\n');

  const report = validateRepoConsistency({
    filePath: 'src/greet.ts',
    originalContent: original,
    proposedContent: broken,
    allRepoPaths: ['src/greet.ts', 'src/utils.ts', 'src/consumer.ts', 'package.json'],
    importedFiles: {
      'src/utils.ts': 'export function helper(s: string) { return s.trim(); }\n',
    },
    dependentFiles: {
      'src/consumer.ts': `import { greet } from './greet';\nconsole.log(greet('hi'));\n`,
    },
    packageJsonContent: JSON.stringify({ dependencies: { react: '^19.0.0' } }),
  });

  assert.equal(report.valid, false);
  const codes = new Set(report.errors.map((e) => e.code));
  assert.equal(codes.has('undefined_variable'), true);
  assert.equal(codes.has('missing_named_export'), true);
  assert.equal(codes.has('missing_import_file'), true);
  assert.equal(codes.has('missing_dependency'), true);
  assert.equal(codes.has('breaking_export_change'), true);

  const validFix = `import { helper } from './utils';\nexport function greet(name: string) {\n  return helper(name || 'friend');\n}\n`;
  const cleanReport = validateRepoConsistency({
    filePath: 'src/greet.ts',
    originalContent: original,
    proposedContent: validFix,
    allRepoPaths: ['src/greet.ts', 'src/utils.ts', 'src/consumer.ts', 'package.json'],
    importedFiles: {
      'src/utils.ts': 'export function helper(s: string) { return s.trim(); }\n',
    },
    dependentFiles: {
      'src/consumer.ts': `import { greet } from './greet';\nconsole.log(greet('hi'));\n`,
    },
    packageJsonContent: JSON.stringify({ dependencies: { react: '^19.0.0' } }),
  });
  assert.equal(cleanReport.valid, true);
  assert.equal(cleanReport.errors.length, 0);
});

test('validateRepoConsistency catches cross-file TypeScript signature breaks in callers and placeholder code', () => {
  const originalMath = 'export function add(a: number, b: number): number {\n  return a + b;\n}\n';
  const caller = "import { add } from './math';\nexport const total: number = add(2, 3);\n";

  // Changing return type from number -> string breaks src/caller.ts!
  const breakingMath = 'export function add(a: number, b: number): string {\n  return String(a + b);\n}\n';
  const crossFileReport = validateRepoConsistency({
    filePath: 'src/math.ts',
    originalContent: originalMath,
    proposedContent: breakingMath,
    allRepoPaths: ['src/math.ts', 'src/caller.ts'],
    allRepoFiles: {
      'src/math.ts': originalMath,
      'src/caller.ts': caller,
    },
    dependentFiles: {
      'src/caller.ts': caller,
    },
    tsconfigJsonContent: JSON.stringify({ compilerOptions: { strict: true } }),
  });

  assert.equal(crossFileReport.typeCheckRan, true);
  assert.equal(crossFileReport.typeCheckPassed, false);
  assert.equal(crossFileReport.valid, false);
  assert.equal(
    crossFileReport.errors.some((e) => e.code === 'type_error' && e.file === 'src/caller.ts'),
    true
  );

  // Introducing ellipsis placeholder or stray debugger statement must fail
  const placeholderFix = 'export function add(a: number, b: number): number {\n  // ... existing code ...\n  debugger;\n  return a + b;\n}\n';
  const hygieneReport = validateRepoConsistency({
    filePath: 'src/math.ts',
    originalContent: originalMath,
    proposedContent: placeholderFix,
    allRepoPaths: ['src/math.ts', 'src/caller.ts'],
    allRepoFiles: {
      'src/math.ts': originalMath,
      'src/caller.ts': caller,
    },
    dependentFiles: {
      'src/caller.ts': caller,
    },
  });
  assert.equal(hygieneReport.valid, false);
  assert.equal(
    hygieneReport.errors.some((e) => e.code === 'placeholder_code'),
    true
  );

  // Safe backwards-compatible fix passes full cross-file type check!
  const safeFix = 'export function add(a: number, b: number): number {\n  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;\n  return a + b;\n}\n';
  const safeReport = validateRepoConsistency({
    filePath: 'src/math.ts',
    originalContent: originalMath,
    proposedContent: safeFix,
    allRepoPaths: ['src/math.ts', 'src/caller.ts'],
    allRepoFiles: {
      'src/math.ts': originalMath,
      'src/caller.ts': caller,
    },
    dependentFiles: {
      'src/caller.ts': caller,
    },
    tsconfigJsonContent: JSON.stringify({ compilerOptions: { strict: true } }),
  });
  assert.equal(safeReport.typeCheckRan, true);
  assert.equal(safeReport.typeCheckPassed, true);
  assert.equal(safeReport.valid, true);
});

test('validateRepoConsistency catches ESM/CommonJS mismatch, displaced use client directive, and SSR browser globals', () => {
  // 1. CommonJS require() inside ESM file
  const esmReport = validateRepoConsistency({
    filePath: 'src/util.js',
    originalContent: 'export function ping() {\n  return true;\n}\n',
    proposedContent: "const fs = require('fs');\nexport function ping() {\n  return Boolean(fs);\n}\n",
    moduleFormat: 'esm',
  });
  assert.equal(esmReport.valid, false);
  assert.equal(esmReport.errors.some((e) => e.code === 'module_mismatch'), true);

  // 2. ESM import inside CommonJS file
  const cjsReport = validateRepoConsistency({
    filePath: 'lib/util.js',
    originalContent: "const path = require('path');\nmodule.exports = { join: path.join };\n",
    proposedContent: "import path from 'path';\nmodule.exports = { join: path.join };\n",
    moduleFormat: 'commonjs',
  });
  assert.equal(cjsReport.valid, false);
  assert.equal(cjsReport.errors.some((e) => e.code === 'module_mismatch'), true);

  // 3. Displaced 'use client' directive
  const directiveReport = validateRepoConsistency({
    filePath: 'app/widget.tsx',
    originalContent: "'use client';\nimport React from 'react';\nexport function Widget() { return null; }\n",
    proposedContent: "import React from 'react';\n'use client';\nexport function Widget() { return null; }\n",
  });
  assert.equal(directiveReport.valid, false);
  assert.equal(directiveReport.errors.some((e) => e.code === 'directive_misplaced'), true);

  // 4. Unguarded window. inside Next.js Server Component
  const ssrReport = validateRepoConsistency({
    filePath: 'app/about/page.tsx',
    originalContent: 'export default function AboutPage() {\n  return <div>About</div>;\n}\n',
    proposedContent: 'export default function AboutPage() {\n  const href = window.location.href;\n  return <div>{href}</div>;\n}\n',
  });
  assert.equal(ssrReport.valid, false);
  assert.equal(ssrReport.errors.some((e) => e.code === 'ssr_browser_global'), true);
});

test('validateRepoConsistency recognizes TypeScript namespace declarations and nested var hoisting', () => {
  const originalNs = [
    'export namespace util {',
    '  export function assertNever(_x: never): never {',
    '    throw new Error();',
    '  }',
    '  export const jsonStringifyReplacer = (_: string, v: unknown) => v;',
    '}',
  ].join('\n');

  const patchedNs = [
    'export namespace util {',
    '  export function assertNever(x: never): never {',
    '    throw new Error(JSON.stringify(x, jsonStringifyReplacer));',
    '  }',
    '  export const jsonStringifyReplacer = (_: string, v: unknown) => v;',
    '}',
  ].join('\n');

  const nsReport = validateRepoConsistency({
    filePath: 'src/util.ts',
    originalContent: originalNs,
    proposedContent: patchedNs,
  });
  assert.equal(nsReport.variablesVerified, true);
  assert.equal(nsReport.valid, true);
  assert.equal(nsReport.errors.length, 0);

  const origVar = 'export function demo(flag: boolean) {\n  return flag;\n}\n';
  const patchedVar = 'export function demo(flag: boolean) {\n  if (flag) { var msg = "ok"; }\n  return msg;\n}\n';
  const varReport = validateRepoConsistency({
    filePath: 'src/demo.ts',
    originalContent: origVar,
    proposedContent: patchedVar,
  });
  assert.equal(varReport.variablesVerified, true);
});

test('isAllowedRequestOrigin supports forwarded hosts and official preview subdomains while blocking external origins', () => {
  assert.equal(
    isAllowedRequestOrigin(
      'https://drcode03.vercel.app',
      'drcode03.vercel.app, internal-proxy:3000'
    ),
    true
  );
  assert.equal(
    isAllowedRequestOrigin(
      'https://ais-dev-jbbyy2wuz2676d7v275p3f-799205699644.asia-southeast1.run.app',
      'localhost:3000'
    ),
    true
  );
  assert.equal(
    isAllowedRequestOrigin(
      'https://drcode03-git-fix.vercel.app',
      'localhost:3000'
    ),
    true
  );
  assert.equal(
    isAllowedRequestOrigin('https://evil.example.com', 'drcode03.vercel.app'),
    false
  );
  assert.equal(
    isAllowedRequestOrigin('http://ais-dev-spoof.run.app', 'localhost:3000'),
    false
  );
});

test('validateRepoConsistency downgrades pre-existing unresolved named imports to warnings but blocks newly added ones', () => {
  const original = `import { dynamicThing } from './legacy';\nexport function run() {\n  return dynamicThing();\n}\n`;
  const untouchedImportFix = `import { dynamicThing } from './legacy';\nexport function run() {\n  return dynamicThing() ?? null;\n}\n`;

  const preExistingReport = validateRepoConsistency({
    filePath: 'src/run.ts',
    originalContent: original,
    proposedContent: untouchedImportFix,
    allRepoPaths: ['src/run.ts', 'src/legacy.js'],
    importedFiles: {
      'src/legacy.js': 'module.exports = createExports();\n',
    },
  });
  assert.equal(preExistingReport.valid, true);
  assert.equal(preExistingReport.errors.some((e) => e.code === 'missing_named_export'), false);
  assert.equal(preExistingReport.warnings.some((w) => w.code === 'missing_named_export'), true);

  const newlyBrokenImport = `import { dynamicThing, brandNewMissing } from './legacy';\nexport function run() {\n  return dynamicThing() ?? brandNewMissing();\n}\n`;
  const newErrorReport = validateRepoConsistency({
    filePath: 'src/run.ts',
    originalContent: original,
    proposedContent: newlyBrokenImport,
    allRepoPaths: ['src/run.ts', 'src/legacy.js'],
    importedFiles: {
      'src/legacy.js': 'module.exports = createExports();\n',
    },
  });
  assert.equal(newErrorReport.valid, false);
  assert.equal(newErrorReport.errors.some((e) => e.code === 'missing_named_export'), true);
});

test('scanner catches all issues past previous 8-match cap, App Router RSC hooks, SSR browser globals, and missing docs/LICENSE', () => {
  const manyLines = Array.from({ length: 12 }, (_, idx) => `const v${idx} = eval(input${idx});`).join('\n');
  const strictMatches = scanFileContent('src/legacy.js', manyLines).filter((f) => f.ruleId === 'sec-eval-execution');
  assert.equal(strictMatches.length, 12);

  const rscFindings = scanFileContent(
    'app/dashboard/page.tsx',
    [
      "import { useState } from 'react';",
      'export default function DashboardPage() {',
      '  const [count, setCount] = useState(0);',
      '  const host = window.location.host;',
      '  return <div>{host}:{count}</div>;',
      '}',
    ].join('\n')
  );
  assert.equal(rscFindings.some((f) => f.ruleId === 'bug-rsc-missing-use-client'), true);
  assert.equal(rscFindings.some((f) => f.ruleId === 'bug-ssr-browser-global'), true);

  const hygiene = scanRepoHygiene(
    [
      'package.json',
      'src/a.ts',
      'src/b.ts',
      'src/c.ts',
      'src/d.ts',
      'src/e.ts',
      'src/f.ts',
      'src/g.ts',
      'src/h.ts',
    ],
    { hasEnvVarUsage: true, envVarNames: ['DATABASE_URL', 'GEMINI_API_KEY'] }
  );
  const rules = new Set(hygiene.map((f) => f.ruleId));
  assert.equal(rules.has('doc-missing-readme'), true);
  assert.equal(rules.has('doc-missing-license'), true);
  assert.equal(rules.has('doc-missing-contributing'), true);
  assert.equal(rules.has('doc-missing-security'), true);
  assert.equal(rules.has('doc-missing-env-example'), true);

  const extracted = extractEnvVarsFromFiles({
    'lib/env.ts': 'export const a = process.env.DATABASE_URL;\nexport const b = import.meta.env.VITE_API_URL;\n',
  });
  assert.deepEqual(extracted, ['DATABASE_URL', 'VITE_API_URL']);
});

test('scanRepoBuildErrors uncovers cross-file TS errors and validateRepoConsistency guards docs, LICENSE, and Next.js build rules', () => {
  const repoFiles = {
    'src/math.ts': 'export function add(a: number, b: number): string { return String(a + b); }\n',
    'src/app.ts': "import { add } from './math';\nexport const sum: number = add(1, 2);\n",
  };
  const buildErrors = scanRepoBuildErrors({
    allRepoFiles: repoFiles,
    allRepoPaths: Object.keys(repoFiles),
    tsconfigJsonContent: JSON.stringify({ compilerOptions: { strict: true } }),
  });
  assert.equal(buildErrors.some((e) => e.file === 'src/app.ts' && e.code === 2322), true);

  // Generated LICENSE with template placeholders or empty doc output must fail
  const emptyDoc = validateRepoConsistency({
    filePath: 'CONTRIBUTING.md',
    originalContent: '',
    proposedContent: '\n',
  });
  assert.equal(emptyDoc.valid, false);
  assert.equal(emptyDoc.errors.some((e) => e.code === 'placeholder_code'), true);

  const placeholderLicense = validateRepoConsistency({
    filePath: 'LICENSE',
    originalContent: '',
    proposedContent: 'MIT License\n\nCopyright (c) [year] [fullname]\n',
  });
  assert.equal(placeholderLicense.valid, false);
  assert.equal(placeholderLicense.errors.some((e) => e.code === 'placeholder_code'), true);

  // Complete personalized LICENSE and SECURITY.md pass cleanly; docs with <your-email> placeholder fail
  const placeholderSecurity = validateRepoConsistency({
    filePath: 'SECURITY.md',
    originalContent: '',
    proposedContent: '# Security Policy\n\nPlease email <your-email> to report issues.\n',
  });
  assert.equal(placeholderSecurity.valid, false);
  assert.equal(placeholderSecurity.errors.some((e) => e.code === 'placeholder_code'), true);

  const validLicense = validateRepoConsistency({
    filePath: 'LICENSE',
    originalContent: '',
    proposedContent:
      'MIT License\n\nCopyright (c) 2026 Rehan (@rehan-dev)\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software.\n',
  });
  assert.equal(validLicense.valid, true);
  assert.equal(validLicense.deploymentReady, true);

  const validArchitectureDoc = validateRepoConsistency({
    filePath: 'docs/ARCHITECTURE.md',
    originalContent: '',
    proposedContent:
      '# Architecture Overview\n\nMaintained by Rehan (@rehan-dev). Routes live under app/api/ and use Next.js App Router.\n',
  });
  assert.equal(validArchitectureDoc.valid, true);

  // Invalid export in app/api/*/route.ts fails Next.js production build guard
  const invalidRoute = validateRepoConsistency({
    filePath: 'app/api/demo/route.ts',
    originalContent: 'export async function GET() { return Response.json({ ok: true }); }\n',
    proposedContent: 'export function helper() { return 1; }\nexport async function GET() { return Response.json({ ok: helper() }); }\n',
  });
  assert.equal(invalidRoute.valid, false);
  assert.equal(invalidRoute.errors.some((e) => e.code === 'style_mismatch'), true);
});

test('repair-confidence only awards 100/100 when every validation, deployment, and review gate passes cleanly', () => {
  const cleanValidation = validateRepoConsistency({
    filePath: 'src/math.ts',
    originalContent: 'export function add(a: number, b: number): number { return a - b; }\n',
    proposedContent: 'export function add(a: number, b: number): number { return a + b; }\n',
    allRepoPaths: ['src/math.ts'],
    buildScripts: { build: 'next build', test: 'vitest run' },
    ciWorkflowsDetected: ['.github/workflows/ci.yml'],
  });

  const perfect = computeRepairConfidence({
    validation: cleanValidation,
    reviewData: {
      verdict: 'approved',
      criticalIssues: [],
      buildReadiness: 'ready',
      productionNotes: 'Safe to merge and deploy.',
    },
    reviewRan: true,
  });
  assert.equal(perfect.score, 100);
  assert.equal(perfect.status, 'ready');
  assert.equal(perfect.checksPassed, 6);
  assert.equal(perfect.totalChecks, 6);

  const needsWork = computeRepairConfidence({
    validation: cleanValidation,
    reviewData: {
      verdict: 'needs_fix',
      criticalIssues: ['Handle negative overflow edge case'],
      buildReadiness: 'risk',
    },
    reviewRan: true,
  });
  assert.equal(needsWork.score < 100, true);
  assert.equal(needsWork.status, 'caution');
  assert.equal(needsWork.blockingReasons.some((r) => r.includes('overflow')), true);

  const brokenValidation = validateRepoConsistency({
    filePath: 'src/bad.ts',
    originalContent: 'export const ok = 1;\n',
    proposedContent: 'export const ok = (1 + ;\n',
  });
  const blocked = computeRepairConfidence({
    validation: brokenValidation,
    reviewData: null,
    reviewRan: false,
  });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.score <= 55, true);

  const instructions = buildDetailedInstructions({
    filePath: 'src/math.ts',
    targetBranch: 'main',
    isNewFile: false,
    buildScripts: { build: 'next build', test: 'vitest run' },
    ciWorkflowsDetected: ['.github/workflows/ci.yml'],
    validation: cleanValidation,
    confidenceScore: perfect.score,
    testChecklist: ['npm run build', 'npm test'],
  });
  assert.equal(instructions.length, 4);
  assert.equal(instructions.some((s) => s.includes('100/100')), true);
  assert.equal(instructions.some((s) => s.includes('npm run build && npm test')), true);
  assert.equal(instructions.some((s) => s.includes('.github/workflows/ci.yml')), true);
});

test('maintainer review & production safety gate fails closed on missing, malformed, or unrun reviews', () => {
  const cleanValidation = validateRepoConsistency({
    filePath: 'src/math.ts',
    originalContent: 'export function add(a: number, b: number): number { return a - b; }\n',
    proposedContent: 'export function add(a: number, b: number): number { return a + b; }\n',
    allRepoPaths: ['src/math.ts'],
  });

  // Review ran but timed out / returned null -> MUST NOT award 100/100 or approved!
  const missingReview = computeRepairConfidence({
    validation: cleanValidation,
    reviewData: null,
    reviewRan: true,
  });
  assert.equal(missingReview.score, 85);
  assert.equal(missingReview.status, 'caution');
  assert.equal(missingReview.reviewApproved, false);
  const gate6Missing = missingReview.breakdown.find((g) => g.label.includes('Maintainer review'));
  assert.equal(gate6Missing?.passed, false);
  assert.equal(missingReview.blockingReasons.some((r) => r.includes('did not complete')), true);

  // Ambiguous / malformed verdict or missing buildReadiness -> MUST fail closed!
  const ambiguousReview = computeRepairConfidence({
    validation: cleanValidation,
    reviewData: {
      verdict: 'approved',
      criticalIssues: [],
      buildReadiness: '',
    },
    reviewRan: true,
  });
  assert.equal(ambiguousReview.score, 85);
  assert.equal(ambiguousReview.status, 'caution');
  assert.equal(ambiguousReview.reviewApproved, false);

  // Unrun review -> MUST NOT falsely report 100/100 ready
  const unrunReview = computeRepairConfidence({
    validation: cleanValidation,
    reviewData: null,
    reviewRan: false,
  });
  assert.equal(unrunReview.score, 85);
  assert.equal(unrunReview.status, 'caution');
  assert.equal(unrunReview.reviewApproved, false);
});

test('validateRepoConsistency catches newly introduced production-safety defects on exact new line and blocks deployment', () => {
  // Even when line 1 already contains eval(), adding a second eval() on line 4 must report line 4 and block!
  const orig = [
    'const legacy = (x: string) => eval(x);',
    'export function parseValue(raw: string) {',
    '  return raw.trim();',
    '}',
    '',
  ].join('\n');
  const next = [
    'const legacy = (x: string) => eval(x);',
    'export function parseValue(raw: string) {',
    '  const cleaned = raw.trim();',
    '  return eval(cleaned);',
    '}',
    '',
  ].join('\n');

  const reg = validateRepoConsistency({
    filePath: 'src/parse.ts',
    originalContent: orig,
    proposedContent: next,
    allRepoPaths: ['src/parse.ts'],
  });
  assert.equal(reg.valid, false);
  assert.equal(reg.deploymentReady, false);
  const regErr = reg.errors.find((e) => e.code === 'new_security_regression');
  assert.ok(regErr);
  assert.equal(regErr?.line, 4);

  const clientServerImport = validateRepoConsistency({
    filePath: 'app/panel.tsx',
    originalContent: 'export default function Panel() { return <div>ok</div>; }\n',
    proposedContent: "'use client';\nimport { cookies } from 'next/headers';\nexport default function Panel() { return <div>{String(Boolean(cookies))}</div>; }\n",
  });
  assert.equal(clientServerImport.valid, false);
  assert.equal(clientServerImport.deploymentReady, false);

  const clientMetadata = validateRepoConsistency({
    filePath: 'app/page.tsx',
    originalContent: 'export default function Page() { return <main>hi</main>; }\n',
    proposedContent: "'use client';\nexport const metadata = { title: 'Oops' };\nexport default function Page() { return <main>hi</main>; }\n",
  });
  assert.equal(clientMetadata.valid, false);
  assert.equal(clientMetadata.deploymentReady, false);

  const serverHook = validateRepoConsistency({
    filePath: 'app/actions.tsx',
    originalContent: "'use server';\nexport async function ping() { return 'pong'; }\n",
    proposedContent: "'use server';\nimport { useState } from 'react';\nexport async function ping() { return useState; }\nexport function Bad() { const [x] = useState(0); return x; }\n",
  });
  assert.equal(serverHook.valid, false);
  assert.equal(serverHook.deploymentReady, false);

  const clientAsyncDefault = validateRepoConsistency({
    filePath: 'app/client-page.tsx',
    originalContent: 'export default function Page() { return <main>hi</main>; }\n',
    proposedContent: "'use client';\nexport default async function Page() { return <main>hi</main>; }\n",
  });
  assert.equal(clientAsyncDefault.valid, false);
  assert.equal(clientAsyncDefault.deploymentReady, false);
});

test('maintainer review ignores non-issue sentinel entries and deduplicates blocking reasons', () => {
  const cleanValidation = validateRepoConsistency({
    filePath: 'src/ok.ts',
    originalContent: 'export const x = 1;\n',
    proposedContent: 'export const x = 2;\n',
    allRepoPaths: ['src/ok.ts'],
  });

  const approvedWithSentinels = computeRepairConfidence({
    validation: cleanValidation,
    reviewData: {
      verdict: 'approved',
      criticalIssues: ['None', 'No critical issues found.', 'N/A'],
      buildReadiness: 'ready',
      productionNotes: 'Safe to deploy.',
    },
    reviewRan: true,
  });
  assert.equal(approvedWithSentinels.score, 100);
  assert.equal(approvedWithSentinels.status, 'ready');
  assert.equal(approvedWithSentinels.reviewApproved, true);
  assert.equal(approvedWithSentinels.blockingReasons.length, 0);

  const dupReasons = computeRepairConfidence({
    validation: cleanValidation,
    reviewData: {
      verdict: 'needs_fix',
      criticalIssues: ['Restore typeof guard'],
      buildReadiness: 'risk',
      productionNotes: 'Maintainer review flagged: Restore typeof guard',
    },
    reviewRan: true,
  });
  assert.equal(dupReasons.score, 85);
  assert.equal(dupReasons.status, 'caution');
  assert.equal(dupReasons.blockingReasons.length, 1);
});



