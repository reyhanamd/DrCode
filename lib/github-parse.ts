export interface ParsedGitHubRepo {
  owner: string;
  repo: string;
  fullName: string;
  htmlUrl: string;
}

const VALID_GITHUB_SEGMENT = /^[a-zA-Z0-9._-]+$/;

/**
 * Strictly parses a GitHub repository URL or `owner/repo` shorthand.
 * Rejects non-GitHub hosts, credentials in URLs, query injection, or traversal.
 */
export function parseGitHubUrl(raw: string): ParsedGitHubRepo | null {
  const input = raw.trim().replace(/\.git$/i, '').replace(/\/+$/, '');
  if (!input || input.length > 250) return null;

  let owner = '';
  let repo = '';

  if (/^https?:\/\//i.test(input)) {
    let url: URL;
    try {
      url = new URL(input);
    } catch {
      return null;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const host = url.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') return null;
    if (url.username || url.password) return null;

    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    owner = parts[0];
    repo = parts[1];
  } else {
    const parts = input.split('/').filter(Boolean);
    if (parts.length !== 2) return null;
    owner = parts[0];
    repo = parts[1];
  }

  if (
    !VALID_GITHUB_SEGMENT.test(owner) ||
    !VALID_GITHUB_SEGMENT.test(repo) ||
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..'
  ) {
    return null;
  }

  return {
    owner,
    repo,
    fullName: `${owner}/${repo}`,
    htmlUrl: `https://github.com/${owner}/${repo}`,
  };
}

/**
 * Validates a repository-relative file path to prevent traversal attacks.
 */
export function isSafeRepoPath(filePath: string): boolean {
  if (!filePath || filePath.length > 400) return false;
  if (filePath.startsWith('/') || filePath.startsWith('\\')) return false;
  if (filePath.includes('\0') || filePath.includes('\\')) return false;
  const segments = filePath.split('/');
  return segments.every((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
}

/**
 * Validates a Git branch name against safe ref characters.
 */
export function isSafeBranchName(branch: string): boolean {
  if (!branch || branch.length > 120) return false;
  if (branch.startsWith('-') || branch.startsWith('/') || branch.endsWith('/')) return false;
  if (branch.includes('..') || branch.includes('@{') || /\s/.test(branch)) return false;
  return /^[a-zA-Z0-9._/\-]+$/.test(branch);
}

/**
 * Redacts potential secret token values from code snippets before storing or sending to AI.
 */
export function redactSecrets(input: string): string {
  return input
    .replace(/\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/g, '$1_[REDACTED]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, 'github_pat_[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z\-_]{25,}\b/g, 'AIza[REDACTED]')
    .replace(/\bsk-[A-Za-z0-9\-_]{20,}\b/g, 'sk-[REDACTED]')
    .replace(/\bhf_[A-Za-z0-9]{20,}\b/g, 'hf_[REDACTED]')
    .replace(
      /(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----)/g,
      '$1\n[REDACTED_KEY_BODY]\n$2'
    )
    .replace(
      /((?:api[_-]?key|secret|password|token|private[_-]?key)\s*[:=]\s*['"])([^'"]{12,})(['"])/gi,
      '$1[REDACTED]$3'
    );
}

/**
 * Detects technologies and unsupported execution runtimes from a real GitHub file tree.
 */
export function detectTechAndUnsupported(paths: string[]): {
  detectedTech: string[];
  unsupportedComponents: string[];
  previewSupport: {
    supported: boolean;
    mode: 'static-html' | 'unsupported';
    entryFile: string | null;
    reason: string;
    detectedRuntime: string;
    suggestedCommand: string;
  };
} {
  const lower = new Set(paths.map((p) => p.toLowerCase()));
  const hasExt = (ext: string) => paths.some((p) => p.toLowerCase().endsWith(ext));
  const hasName = (name: string) =>
    paths.some((p) => p.toLowerCase() === name || p.toLowerCase().endsWith(`/${name}`));

  const tech = new Set<string>();
  const unsupported = new Set<string>();

  if (hasName('package.json')) tech.add('Node.js / npm');
  if (hasExt('.ts') || hasExt('.tsx')) tech.add('TypeScript');
  if (hasExt('.js') || hasExt('.jsx') || hasExt('.mjs')) tech.add('JavaScript');
  if (hasName('next.config.ts') || hasName('next.config.js') || hasName('next.config.mjs')) {
    tech.add('Next.js');
  }
  if (hasName('vite.config.ts') || hasName('vite.config.js')) tech.add('Vite');
  if (hasName('requirements.txt') || hasName('pyproject.toml') || hasExt('.py')) {
    tech.add('Python');
  }
  if (hasName('go.mod') || hasExt('.go')) tech.add('Go');
  if (hasName('cargo.toml') || hasExt('.rs')) tech.add('Rust');
  if (hasName('dockerfile') || hasName('docker-compose.yml') || hasName('docker-compose.yaml')) {
    tech.add('Docker');
  }
  if (paths.some((p) => p.startsWith('.github/workflows/'))) tech.add('GitHub Actions');
  if (hasExt('.sql') || hasName('prisma/schema.prisma') || hasName('alembic.ini')) {
    tech.add('SQL / Database');
  }
  if (hasName('tailwind.config.js') || hasName('tailwind.config.ts')) tech.add('Tailwind CSS');
  if (hasExt('.html')) tech.add('HTML');
  if (hasExt('.css')) tech.add('CSS');
  if (hasExt('.md')) tech.add('Markdown Docs');
  if (hasExt('.swift') || hasExt('.kt') || hasName('androidmanifest.xml')) {
    tech.add('Mobile App');
    unsupported.add('Native mobile builds (iOS/Android) require external device runners');
  }
  if (hasName('terraform.tf') || hasExt('.tf') || hasExt('.helm')) {
    tech.add('Infrastructure as Code');
    unsupported.add('Terraform/Helm cloud execution is static-only in browser mode');
  }
  if (hasName('docker-compose.yml') || hasName('docker-compose.yaml')) {
    unsupported.add('Multi-container Docker Compose execution requires an external sandbox runner');
  }
  if (hasExt('.py') && (hasName('requirements.txt') || hasName('pyproject.toml'))) {
    unsupported.add('Python runtime execution requires an isolated server container');
  }
  if (hasName('go.mod') || hasName('cargo.toml')) {
    unsupported.add('Compiled backend binary execution (Go/Rust) requires an external sandbox runner');
  }

  // Detect preview support accurately (zero fake server previews!)
  const indexHtml =
    paths.find((p) => p.toLowerCase() === 'index.html') ||
    paths.find((p) => p.toLowerCase() === 'public/index.html') ||
    paths.find((p) => p.toLowerCase().endsWith('/index.html'));

  const hasPackageJson = lower.has('package.json');
  const hasNextConfig =
    lower.has('next.config.ts') || lower.has('next.config.js') || lower.has('next.config.mjs');
  const hasDockerfile = lower.has('dockerfile');

  if (indexHtml && !hasPackageJson && !hasName('requirements.txt') && !hasName('go.mod')) {
    return {
      detectedTech: Array.from(tech),
      unsupportedComponents: Array.from(unsupported),
      previewSupport: {
        supported: true,
        mode: 'static-html',
        entryFile: indexHtml,
        reason: 'Static HTML/CSS/JS repository can be rendered directly inside an isolated sandboxed iframe.',
        detectedRuntime: 'Static Browser HTML',
        suggestedCommand: 'Open index.html',
      },
    };
  }

  if (hasNextConfig) {
    return {
      detectedTech: Array.from(tech),
      unsupportedComponents: Array.from(unsupported),
      previewSupport: {
        supported: false,
        mode: 'unsupported',
        entryFile: indexHtml ?? null,
        reason:
          'Full-stack Next.js applications require a server-side Node.js build container to execute SSR, API routes, and module bundling. Configure SANDBOX_RUNNER_URL for live container previews.',
        detectedRuntime: 'Node.js / Next.js',
        suggestedCommand: 'npm install && npm run dev',
      },
    };
  }

  if (hasPackageJson) {
    return {
      detectedTech: Array.from(tech),
      unsupportedComponents: Array.from(unsupported),
      previewSupport: {
        supported: indexHtml ? true : false,
        mode: indexHtml ? 'static-html' : 'unsupported',
        entryFile: indexHtml ?? null,
        reason: indexHtml
          ? 'Rendered raw HTML entry snapshot inside a sandboxed iframe; bundler-dependent scripts (npm/Vite/Webpack) require an external container runner.'
          : 'Node.js package requires an isolated build container to install dependencies and serve runtime output.',
        detectedRuntime: 'Node.js / npm',
        suggestedCommand: 'npm install && npm run dev',
      },
    };
  }

  if (hasDockerfile || hasName('requirements.txt') || hasName('go.mod') || hasName('cargo.toml')) {
    return {
      detectedTech: Array.from(tech),
      unsupportedComponents: Array.from(unsupported),
      previewSupport: {
        supported: false,
        mode: 'unsupported',
        entryFile: null,
        reason:
          'This repository requires a backend container runtime (Python, Go, Rust, or Docker) that cannot execute directly inside a browser sandbox. Static analysis and AI repair remain fully available.',
        detectedRuntime: Array.from(tech)[0] || 'Server Runtime',
        suggestedCommand: hasDockerfile ? 'docker build -t app . && docker run -p 3000:3000 app' : 'See repository README',
      },
    };
  }

  return {
    detectedTech: Array.from(tech),
    unsupportedComponents: Array.from(unsupported),
    previewSupport: {
      supported: Boolean(indexHtml),
      mode: indexHtml ? 'static-html' : 'unsupported',
      entryFile: indexHtml ?? null,
      reason: indexHtml
        ? 'Static HTML entry file detected and available for sandboxed preview.'
        : 'No runnable HTML entry file was found in this repository.',
      detectedRuntime: indexHtml ? 'Static HTML' : 'Library / Source Only',
      suggestedCommand: 'Inspect source files in Code Workspace',
    },
  };
}
