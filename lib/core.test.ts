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
import { buildSafeBranchName, resolveHeadTarget } from './github-contribute';
import {
  NVIDIA_REPAIR_MODEL,
  NVIDIA_FAST_MODEL,
  resolveNvidiaConfig,
  extractJsonObjectFromText,
  fenceUntrustedCode,
  isModelUnavailableError,
  stripThinkingBlocks,
} from './nvidia-ai';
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
  assert.equal(NVIDIA_REPAIR_MODEL, 'nvidia/nemotron-3.5-lightning-30b-a3b');
  assert.equal(NVIDIA_FAST_MODEL, 'nvidia/nemotron-3.5-lightning-30b-a3b');

  const prev = process.env['NVIDIA_API_KEY'];
  const prevModel = process.env['NVIDIA_CODING_MODEL'];
  process.env['NVIDIA_API_KEY'] = 'nvapi-test-key-123456';
  process.env['NVIDIA_CODING_MODEL'] = 'meta/llama-3.3-70b-instruct';
  try {
    const resolved = resolveNvidiaConfig();
    assert.equal(resolved.source, 'env');
    assert.equal(resolved.apiKey, 'nvapi-test-key-123456');
    assert.equal(resolved.model, NVIDIA_REPAIR_MODEL);
  } finally {
    if (prev === undefined) delete process.env['NVIDIA_API_KEY'];
    else process.env['NVIDIA_API_KEY'] = prev;
    if (prevModel === undefined) delete process.env['NVIDIA_CODING_MODEL'];
    else process.env['NVIDIA_CODING_MODEL'] = prevModel;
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
