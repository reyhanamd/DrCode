import { FindingCategory, FindingSeverity } from './types';
import { redactSecrets } from './github-parse';

export interface ScannedFindingDraft {
  title: string;
  category: FindingCategory;
  severity: FindingSeverity;
  confidence: number;
  filePath: string;
  lineStart: number;
  lineEnd: number;
  description: string;
  codeSnippet: string;
  rootCause: string;
  evidence: string;
  reproductionSteps: string;
  potentialImpact: string;
  suggestedFix: string;
  scanner: string;
  ruleId: string;
}

export interface ParsedDependency {
  name: string;
  version: string;
  ecosystem: 'npm' | 'PyPI';
  manifestPath: string;
}

export interface ExtractedSymbol {
  name: string;
  kind: 'function' | 'class' | 'export' | 'route';
  filePath: string;
  line: number;
}

export type RepoSectionName =
  | 'Security & Auth'
  | 'Backend & API'
  | 'Frontend & UI'
  | 'Database & Models'
  | 'Config & CI/CD'
  | 'Dependencies'
  | 'Tests & Quality'
  | 'Documentation';

export interface RepoSectionSummary {
  section: RepoSectionName;
  filesTotal: number;
  filesChecked: number;
  issuesCount: number;
}

interface StaticRule {
  id: string;
  title: string;
  category: FindingCategory;
  severity: FindingSeverity;
  confidence: number;
  extensions: string[];
  pattern: RegExp;
  description: string;
  rootCause: string;
  potentialImpact: string;
  suggestedFix: string;
}

const STATIC_RULES: StaticRule[] = [
  {
    id: 'sec-eval-execution',
    title: 'Dynamic code execution via eval or Function constructor',
    category: 'security',
    severity: 'critical',
    confidence: 0.92,
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.py'],
    pattern: /\b(?:eval|new\s+Function)\s*\(/,
    description: 'Code calls eval() or new Function(), which can execute arbitrary code if fed untrusted input.',
    rootCause: 'Dynamic runtime evaluation bypasses static parsing and executes string input as code.',
    potentialImpact: 'Arbitrary code execution or cross-site scripting when untrusted values reach the call.',
    suggestedFix: 'Replace eval()/Function() with structured parsing (JSON.parse) or an explicit lookup map.',
  },
  {
    id: 'bug-eval-timer-string',
    title: 'String passed to setTimeout/setInterval triggers implicit eval',
    category: 'security',
    severity: 'high',
    confidence: 0.85,
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.html'],
    pattern: /\b(?:setTimeout|setInterval)\s*\(\s*['"`]/,
    description: 'Passing a string literal or template to setTimeout/setInterval evaluates code dynamically at runtime.',
    rootCause: 'Timer APIs compile string first arguments like eval().',
    potentialImpact: 'Breaks strict CSP policies and increases XSS risk if interpolated.',
    suggestedFix: 'Pass a function reference or arrow function callback instead of a string.',
  },
  {
    id: 'sec-dangerously-set-html',
    title: 'Unescaped HTML injection sink in React component',
    category: 'security',
    severity: 'high',
    confidence: 0.86,
    extensions: ['.jsx', '.tsx', '.js', '.ts'],
    pattern: /dangerouslySetInnerHTML\s*=/,
    description: 'Component renders raw HTML through dangerouslySetInnerHTML.',
    rootCause: 'Bypassing React text escaping exposes rendered output to script injection if unsanitized.',
    potentialImpact: 'Cross-site scripting (XSS) if user-controlled or external HTML is passed without sanitization.',
    suggestedFix: 'Render plain text or sanitize markup with a well-tested sanitizer (e.g., DOMPurify) before insertion.',
  },
  {
    id: 'sec-dom-innerhtml',
    title: 'Direct DOM innerHTML / outerHTML assignment',
    category: 'security',
    severity: 'high',
    confidence: 0.82,
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.html', '.vue', '.svelte'],
    pattern: /\.(?:innerHTML|outerHTML)\s*=\s*(?!['"]['"])/,
    description: 'Code assigns non-empty markup directly to innerHTML or outerHTML.',
    rootCause: 'Direct HTML DOM mutation skips escaping and executes inline scripts or event handlers.',
    potentialImpact: 'Potential DOM-based XSS if any interpolated value originates outside trusted constants.',
    suggestedFix: 'Use textContent, createElement/appendChild, or sanitize the HTML strictly prior to assignment.',
  },
  {
    id: 'sec-unsafe-href',
    title: 'javascript: URL used in anchor or navigation attribute',
    category: 'security',
    severity: 'high',
    confidence: 0.9,
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.html', '.vue', '.svelte'],
    pattern: /\b(?:href|src|action)\s*=\s*['"]\s*javascript:/i,
    description: 'HTML or JSX attribute binds a javascript: protocol handler.',
    rootCause: 'Executing inline script via href="javascript:..." creates XSS surfaces and breaks accessibility.',
    potentialImpact: 'Cross-site scripting exposure and unexpected browser navigation behavior.',
    suggestedFix: 'Use a semantic <button type="button" onClick={...}> instead of a javascript: URI.',
  },
  {
    id: 'sec-document-write',
    title: 'Unsafe document.write or insertAdjacentHTML sink',
    category: 'security',
    severity: 'high',
    confidence: 0.86,
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.html', '.vue', '.svelte'],
    pattern: /\b(?:document\.write(?:ln)?|insertAdjacentHTML)\s*\(/,
    description: 'DOM API writes raw HTML directly into the document without escaping.',
    rootCause: 'Unescaped DOM HTML injection parses script and event-handler payloads.',
    potentialImpact: 'DOM-based cross-site scripting (XSS) if untrusted data reaches this sink.',
    suggestedFix: 'Use textContent, DOM node creation APIs, or sanitize HTML with DOMPurify first.',
  },
  {
    id: 'sec-prototype-pollution',
    title: 'Potential prototype pollution via __proto__ or constructor.prototype access',
    category: 'security',
    severity: 'critical',
    confidence: 0.88,
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs'],
    pattern: /\b__proto__\b|constructor\s*\[\s*['"]prototype['"]\s*\]|\.constructor\.prototype\b/,
    description: 'Code accesses or mutates __proto__ or constructor.prototype dynamically.',
    rootCause: 'Allowing special object property keys lets attackers inject properties onto Object.prototype.',
    potentialImpact: 'Application-wide property injection, privilege escalation, or denial of service.',
    suggestedFix: 'Reject "__proto__", "constructor", and "prototype" keys, or store maps in Object.create(null) / Map.',
  },
  {
    id: 'sec-path-traversal',
    title: 'Request input passed directly into filesystem or sendFile path',
    category: 'security',
    severity: 'critical',
    confidence: 0.82,
    extensions: ['.js', '.ts', '.mjs', '.cjs', '.py'],
    pattern: /\b(?:readFile|readFileSync|writeFile|writeFileSync|createReadStream|sendFile|unlink|unlinkSync|open)\s*\([^)]*(?:req\.(?:params|query|body)|request\.(?:args|form|files)|searchParams\.get)/,
    description: 'Filesystem or file-serving call directly consumes request parameters without visible canonicalization.',
    rootCause: 'Concatenating user-supplied paths allows "../" sequences to escape the intended directory.',
    potentialImpact: 'Arbitrary file read, overwrite, or deletion on the server host.',
    suggestedFix: 'Resolve with path.resolve(baseDir, input) and verify resolved.startsWith(path.resolve(baseDir) + path.sep).',
  },
  {
    id: 'sec-ssrf-fetch',
    title: 'Potential SSRF: request parameter used directly as fetch/axios URL',
    category: 'security',
    severity: 'high',
    confidence: 0.78,
    extensions: ['.js', '.ts', '.mjs', '.cjs', '.py'],
    pattern: /\b(?:fetch|axios(?:\.(?:get|post|request))?|requests\.(?:get|post|request))\s*\(\s*(?:req\.(?:query|body|params)|request\.(?:args|json|form)|urlParam)/,
    description: 'Outbound HTTP request takes a destination URL directly from incoming request data.',
    rootCause: 'Unvalidated external URLs let callers probe internal metadata services or private networks.',
    potentialImpact: 'Server-Side Request Forgery (SSRF) exposing internal services or cloud credentials.',
    suggestedFix: 'Validate parsed URL scheme (https only) and enforce an explicit hostname allowlist.',
  },
  {
    id: 'sec-open-redirect',
    title: 'Potential Open Redirect using unvalidated request parameter',
    category: 'security',
    severity: 'medium',
    confidence: 0.78,
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.py'],
    pattern: /\b(?:res\.redirect|NextResponse\.redirect|redirect)\s*\([^)]*(?:req\.(?:query|body|params)|searchParams\.get|request\.args)/,
    description: 'HTTP redirect target is derived directly from request query or body parameters.',
    rootCause: 'Unvalidated redirect destinations allow attackers to craft trusted-domain phishing links.',
    potentialImpact: 'Phishing and credential theft via trusted domain redirects.',
    suggestedFix: 'Restrict redirects to relative paths starting with "/" (and not "//") or an allowlisted origin.',
  },
  {
    id: 'sec-insecure-deserialization',
    title: 'Unsafe deserialization via pickle, marshal, or unguarded yaml.load',
    category: 'security',
    severity: 'critical',
    confidence: 0.91,
    extensions: ['.py'],
    pattern: /\b(?:pickle\.loads?|cPickle\.loads?|marshal\.loads?)\s*\(|\byaml\.load\s*\((?![^)]*Loader\s*=\s*(?:SafeLoader|yaml\.SafeLoader))/,
    description: 'Code deserializes untrusted Python payloads with pickle/marshal or yaml.load without SafeLoader.',
    rootCause: 'Arbitrary object deserialization instantiates code gadgets during parsing.',
    potentialImpact: 'Remote code execution when processing untrusted input files or network data.',
    suggestedFix: 'Use json.loads() or yaml.safe_load() / yaml.load(..., Loader=yaml.SafeLoader).',
  },
  {
    id: 'sec-jwt-no-verify',
    title: 'Unverified JWT decoding or insecure "none" algorithm',
    category: 'security',
    severity: 'critical',
    confidence: 0.86,
    extensions: ['.js', '.ts', '.mjs', '.cjs', '.py'],
    pattern: /\bjwt\.decode\s*\(|algorithms\s*:\s*\[[^\]]*['"]none['"]/i,
    description: 'JWT token is decoded without cryptographic signature verification or permits the "none" algorithm.',
    rootCause: 'Skipping signature verification allows forged claims to be accepted as authentic.',
    potentialImpact: 'Authentication bypass and account impersonation.',
    suggestedFix: 'Use jwt.verify() with an explicit secret/public key and pin secure algorithms (e.g. RS256, HS256).',
  },
  {
    id: 'sec-weak-random',
    title: 'Predictable Math.random() used in security/token/ID context',
    category: 'security',
    severity: 'high',
    confidence: 0.8,
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs'],
    pattern: /(?:token|secret|nonce|session|password|otp|apiKey|salt)[^=\n]{0,30}=\s*[^;\n]*Math\.random\s*\(/i,
    description: 'Security-sensitive identifier or token uses non-cryptographic Math.random().',
    rootCause: 'Math.random() PRNG output is predictable and unsuitable for security tokens.',
    potentialImpact: 'Session hijacking or predictable token/OTP guessing.',
    suggestedFix: 'Replace Math.random() with crypto.randomBytes() or crypto.randomUUID().',
  },
  {
    id: 'sec-db-conn-string',
    title: 'Hardcoded database connection string with embedded credentials',
    category: 'database',
    severity: 'critical',
    confidence: 0.9,
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.py', '.go', '.env', '.yml', '.yaml', '.json', '.sh'],
    pattern: /(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis):\/\/[A-Za-z0-9._-]+:[^@\s'"${}]{4,}@[A-Za-z0-9.-]+/,
    description: 'Database URI includes inline username and password credentials in source code.',
    rootCause: 'Connection credentials were embedded literally instead of loaded from environment variables.',
    potentialImpact: 'Full database read/write compromise if repository source is exposed.',
    suggestedFix: 'Move connection URIs to server environment variables (process.env.DATABASE_URL) and rotate credentials.',
  },
  {
    id: 'sec-shell-exec',
    title: 'Shell command execution pattern detected',
    category: 'security',
    severity: 'high',
    confidence: 0.78,
    extensions: ['.js', '.ts', '.mjs', '.cjs', '.py'],
    pattern: /\b(?:execSync|child_process\.exec|subprocess\.(?:Popen|run|call)\([^)]*shell\s*=\s*True|os\.system\s*\()/,
    description: 'Code invokes a shell command interpreter directly.',
    rootCause: 'Invoking a shell parses metacharacters; interpolated input can alter command structure.',
    potentialImpact: 'Command injection if untrusted parameters or file names are included in the command string.',
    suggestedFix: 'Use argument arrays without a shell (execFile/spawn with shell: false, subprocess.run with list args).',
  },
  {
    id: 'sec-hardcoded-secret',
    title: 'Potential hardcoded credential or API token',
    category: 'security',
    severity: 'critical',
    confidence: 0.85,
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.py', '.go', '.rb', '.java', '.php', '.env', '.yaml', '.yml', '.json', '.sh'],
    pattern: /\b(?:ghp_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z\-_]{25,}|sk-[A-Za-z0-9\-_]{20,}|hf_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)\b/,
    description: 'A token or private key matching a known credential format appears directly in source control (value redacted).',
    rootCause: 'Credentials were committed in plain text instead of injected from environment or secret management.',
    potentialImpact: 'Unauthorized account or API access if the repository is public or accessible to third parties.',
    suggestedFix: 'Revoke and rotate the credential immediately, remove it from git history, and read from environment variables.',
  },
  {
    id: 'sec-tls-disabled',
    title: 'TLS certificate verification disabled',
    category: 'security',
    severity: 'high',
    confidence: 0.9,
    extensions: ['.js', '.ts', '.mjs', '.cjs', '.py', '.go', '.sh'],
    pattern: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0['"]?|\bverify\s*=\s*False\b|InsecureSkipVerify\s*:\s*true/,
    description: 'Code explicitly disables TLS certificate validation for outbound network requests.',
    rootCause: 'Bypassing certificate checks accepts forged or self-signed certificates from attackers.',
    potentialImpact: 'Man-in-the-middle interception and credential leakage on untrusted networks.',
    suggestedFix: 'Keep TLS verification enabled and configure a trusted CA bundle if internal certificates are required.',
  },
  {
    id: 'sec-weak-crypto-hash',
    title: 'Weak MD5 or SHA-1 hash algorithm used',
    category: 'security',
    severity: 'medium',
    confidence: 0.76,
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.py', '.go', '.php'],
    pattern: /(?:createHash\s*\(\s*['"](?:md5|sha1)['"]\)|hashlib\.(?:md5|sha1)\s*\(|\b(?:md5|sha1)\s*\()/i,
    description: 'Code computes digests using MD5 or SHA-1, which have known collision weaknesses.',
    rootCause: 'Legacy digest algorithms do not provide collision or password resistance.',
    potentialImpact: 'Weakened integrity guarantees or password/token cracking if used in security contexts.',
    suggestedFix: 'Use SHA-256 (crypto.createHash("sha256")) for checksums or Argon2/scrypt/bcrypt for credentials.',
  },
  {
    id: 'sec-cors-wildcard',
    title: 'Wildcard CORS origin header configured',
    category: 'api',
    severity: 'medium',
    confidence: 0.75,
    extensions: ['.js', '.ts', '.py', '.go', '.json'],
    pattern: /Access-Control-Allow-Origin['"]?\s*[:=]\s*['"]\*['"]/,
    description: 'HTTP response allows requests from any origin (*).',
    rootCause: 'Using a wildcard origin removes browser origin isolation for the endpoint.',
    potentialImpact: 'Any third-party website can read responses from unauthenticated or public-credential endpoints.',
    suggestedFix: 'Restrict Access-Control-Allow-Origin to an explicit allowlist of trusted origins.',
  },
  {
    id: 'sec-debug-mode-prod',
    title: 'Debug server mode or wildcard rule enabled in code',
    category: 'config',
    severity: 'high',
    confidence: 0.84,
    extensions: ['.py', '.js', '.ts', '.rules'],
    pattern: /\bapp\.run\([^)]*debug\s*=\s*True|allow\s+read\s*,\s*write\s*:\s*if\s+true\b/,
    description: 'Application enables Flask/server debug mode or unrestricted database access.',
    rootCause: 'Development-only debug or allow-all rules were left in committed source.',
    potentialImpact: 'Remote debugger RCE (Werkzeug) or public read/write database compromise.',
    suggestedFix: 'Disable debug=True in production configs and enforce strict authenticated owner checks.',
  },
  {
    id: 'sec-sql-interp',
    title: 'Potential SQL query string interpolation',
    category: 'database',
    severity: 'high',
    confidence: 0.74,
    extensions: ['.js', '.ts', '.py', '.go', '.php'],
    pattern: /(?:SELECT|INSERT|UPDATE|DELETE)\s+[^;\n]*(?:\$\{|%\s*\(|\.format\()/i,
    description: 'SQL query appears to interpolate dynamic values directly into the query string.',
    rootCause: 'Building SQL statements via string interpolation mixes executable syntax with untrusted data.',
    potentialImpact: 'SQL injection allowing unauthorized data reads, modification, or deletion.',
    suggestedFix: 'Use parameterized queries or prepared statements with bound parameters.',
  },
  {
    id: 'sec-insecure-http',
    title: 'Unencrypted HTTP endpoint referenced in source code',
    category: 'security',
    severity: 'low',
    confidence: 0.65,
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.py', '.go', '.yaml', '.yml'],
    pattern: /['"]http:\/\/(?!localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|schemas\.|www\.w3\.org|example\.com)[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/,
    description: 'Source references a remote external URL over plain HTTP instead of HTTPS.',
    rootCause: 'Missing TLS scheme allows unencrypted transport and potential downgrade attacks.',
    potentialImpact: 'Traffic interception or tampering on untrusted networks.',
    suggestedFix: 'Switch the endpoint to https:// if supported by the remote service.',
  },
  {
    id: 'bug-react-async-effect',
    title: 'Async function passed directly to React useEffect',
    category: 'frontend',
    severity: 'high',
    confidence: 0.91,
    extensions: ['.jsx', '.tsx', '.js', '.ts'],
    pattern: /\buseEffect\s*\(\s*async\s*(?:\(|=>)/,
    description: 'Passing an async function directly to useEffect returns a Promise instead of a cleanup function.',
    rootCause: 'React expects useEffect callbacks to return undefined or a synchronous cleanup function, not a Promise.',
    potentialImpact: 'Breaks effect cleanup, causes stale state updates after unmount, and triggers React runtime warnings.',
    suggestedFix: 'Define an inner async helper inside useEffect and call it synchronously, returning a cleanup cancellation flag.',
  },
  {
    id: 'bug-dynamic-regexp',
    title: 'Dynamic input passed to new RegExp() without escaping',
    category: 'bug',
    severity: 'medium',
    confidence: 0.72,
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs'],
    pattern: /\bnew\s+RegExp\s*\(\s*(?!['"`])[^,)]+/,
    description: 'RegExp is constructed from a dynamic variable, risking invalid pattern crashes or ReDoS.',
    rootCause: 'Unescaped special regex characters or nested quantifiers cause syntax exceptions or catastrophic backtracking.',
    potentialImpact: 'Unhandled runtime SyntaxError or CPU exhaustion on crafted inputs.',
    suggestedFix: 'Escape regex metacharacters before constructing RegExp, or use plain string search (includes/startsWith).',
  },
  {
    id: 'bug-empty-catch',
    title: 'Empty catch block silently swallows errors',
    category: 'bug',
    severity: 'medium',
    confidence: 0.8,
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.java', '.go'],
    pattern: /catch\s*(?:\([^)]*\))?\s*\{\s*\}/,
    description: 'An exception handler catches an error and performs no logging, fallback, or rethrow.',
    rootCause: 'Silenced exceptions hide failures and leave application state potentially inconsistent.',
    potentialImpact: 'Silent runtime bugs become difficult to diagnose and may corrupt user workflows.',
    suggestedFix: 'Log the error safely, surface a user-friendly fallback state, or rethrow when recovery is unsafe.',
  },
  {
    id: 'bug-python-bare-except',
    title: 'Bare except clause catches system-exiting exceptions',
    category: 'bug',
    severity: 'medium',
    confidence: 0.84,
    extensions: ['.py'],
    pattern: /^\s*except\s*:\s*$/,
    description: 'Python bare except: catches KeyboardInterrupt, SystemExit, and unexpected errors indiscriminately.',
    rootCause: 'Omitting an exception type prevents proper propagation of runtime interruptions.',
    potentialImpact: 'Masks real defects and can prevent clean process termination.',
    suggestedFix: 'Catch specific exception classes (e.g., ValueError, OSError) or at minimum Exception with logging.',
  },
  {
    id: 'bug-debugger-statement',
    title: 'Leftover debugger statement in source code',
    category: 'bug',
    severity: 'low',
    confidence: 0.94,
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs'],
    pattern: /^\s*debugger\s*;?\s*$/,
    description: 'A runtime debugger breakpoint statement remains in committed source code.',
    rootCause: 'Debugging statement was left behind before commit.',
    potentialImpact: 'Pauses browser or Node.js execution whenever DevTools/inspector is open.',
    suggestedFix: 'Remove the debugger statement.',
  },
  {
    id: 'perf-sync-fs',
    title: 'Synchronous filesystem I/O may block the event loop',
    category: 'performance',
    severity: 'medium',
    confidence: 0.72,
    extensions: ['.js', '.ts', '.mjs', '.cjs'],
    pattern: /\b(?:readFileSync|writeFileSync|appendFileSync)\s*\(/,
    description: 'Synchronous Node.js filesystem operations block the event loop while waiting on disk I/O.',
    rootCause: 'Using blocking *Sync fs calls instead of async fs/promises.',
    potentialImpact: 'Degrades request concurrency and responsiveness under load.',
    suggestedFix: 'Switch to asynchronous fs/promises (readFile, writeFile) in runtime handlers.',
  },
  {
    id: 'cfg-docker-latest',
    title: 'Dockerfile uses unpinned :latest base image tag',
    category: 'config',
    severity: 'low',
    confidence: 0.9,
    extensions: ['dockerfile'],
    pattern: /^\s*FROM\s+[a-zA-Z0-9._/-]+:latest\b/i,
    description: 'Dockerfile bases the image on a mutable :latest tag.',
    rootCause: 'Unpinned tags change silently over time when upstream maintainers push new releases.',
    potentialImpact: 'Non-reproducible builds and unexpected breaking changes in CI or production.',
    suggestedFix: 'Pin the base image to an explicit version tag or immutable SHA-256 digest.',
  },
  {
    id: 'cfg-docker-root',
    title: 'Container runs without an explicit non-root USER instruction',
    category: 'config',
    severity: 'medium',
    confidence: 0.72,
    extensions: ['dockerfile'],
    pattern: /^\s*FROM\s+/i,
    description: 'Handled in Dockerfile whole-file check below.',
    rootCause: 'Default Docker runtime runs as UID 0.',
    potentialImpact: 'Higher blast radius if an application vulnerability leads to container compromise.',
    suggestedFix: 'Add a dedicated non-root user and switch to it using USER before CMD/ENTRYPOINT.',
  },
  {
    id: 'cfg-workflow-unpinned',
    title: 'CI workflow action references mutable @main or @master branch',
    category: 'config',
    severity: 'medium',
    confidence: 0.88,
    extensions: ['.yml', '.yaml'],
    pattern: /uses:\s*[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@(?:main|master)\b/,
    description: 'GitHub Actions workflow pins an external action by branch name rather than tag or commit SHA.',
    rootCause: 'Branch refs are mutable and can pull unverified upstream changes on future runs.',
    potentialImpact: 'Supply-chain risk or unexpected CI failures when upstream branch updates.',
    suggestedFix: 'Pin the action to a full commit SHA or an explicit immutable release tag.',
  },
  {
    id: 'fe-target-blank-opener',
    title: 'External link with target="_blank" missing rel="noopener noreferrer"',
    category: 'frontend',
    severity: 'low',
    confidence: 0.76,
    extensions: ['.jsx', '.tsx', '.html'],
    pattern: /target=["']_blank["'](?![^>]*rel=["'][^"']*noopener)/,
    description: 'Link opens a new browsing context without rel="noopener".',
    rootCause: 'Explicit rel attribute was omitted on an external anchor tag.',
    potentialImpact: 'Legacy browsers allow reverse tabnabbing via window.opener and leak referrer metadata.',
    suggestedFix: 'Add rel="noopener noreferrer" to links that use target="_blank".',
  },
  {
    id: 'fe-missing-img-alt',
    title: 'Image element missing alt attribute for accessibility',
    category: 'frontend',
    severity: 'low',
    confidence: 0.82,
    extensions: ['.jsx', '.tsx', '.html', '.vue', '.svelte'],
    pattern: /<img\b(?![^>]*\balt\s*=)(?![^>]*\{\.\.\.)[^>]*>/i,
    description: 'An <img> element is rendered without an alt attribute for screen readers and fallback text.',
    rootCause: 'Accessible alternative text was omitted on the image tag.',
    potentialImpact: 'Screen-reader users receive no context and accessibility checks fail.',
    suggestedFix: 'Add descriptive alt="..." text (or alt="" for purely decorative images).',
  },
];

function fileMatchesExtensions(filePath: string, extensions: string[]): boolean {
  const lower = filePath.toLowerCase();
  const baseName = lower.split('/').pop() || lower;
  return extensions.some((ext) => {
    if (ext === 'dockerfile') return baseName === 'dockerfile' || baseName.startsWith('dockerfile.');
    return lower.endsWith(ext);
  });
}

function getSnippet(lines: string[], lineIndex: number, radius = 3): string {
  const start = Math.max(0, lineIndex - radius);
  const end = Math.min(lines.length, lineIndex + radius + 1);
  const raw = lines
    .slice(start, end)
    .map((line, idx) => `${start + idx + 1}: ${line}`)
    .join('\n');
  return redactSecrets(raw).slice(0, 2800);
}

/**
 * Runs deterministic static analysis rules against a real repository file.
 * Secret values are always redacted before returning snippets or evidence.
 */
export function scanFileContent(filePath: string, content: string): ScannedFindingDraft[] {
  const findings: ScannedFindingDraft[] = [];
  const lines = content.split(/\r?\n/);
  const lowerBase = (filePath.split('/').pop() || '').toLowerCase();
  const lowerPath = filePath.toLowerCase();

  // Whole-file Dockerfile non-root USER check
  if (lowerBase === 'dockerfile' || lowerBase.startsWith('dockerfile.')) {
    if (/^\s*FROM\s+/im.test(content) && !/^\s*USER\s+(?!root\b)\S+/im.test(content)) {
      const fromLineIdx = lines.findIndex((l) => /^\s*FROM\s+/i.test(l));
      findings.push({
        title: 'Container runs without an explicit non-root USER instruction',
        category: 'config',
        severity: 'medium',
        confidence: 0.78,
        filePath,
        lineStart: Math.max(1, fromLineIdx + 1),
        lineEnd: Math.max(1, fromLineIdx + 1),
        description: 'No non-root USER directive was found in this Dockerfile, so processes default to root.',
        codeSnippet: getSnippet(lines, Math.max(0, fromLineIdx), 2),
        rootCause: 'Docker defaults the container runtime user to root unless overridden.',
        evidence: `Checked ${lines.length} lines in ${filePath}; found FROM without a subsequent non-root USER instruction.`,
        reproductionSteps: `Inspect ${filePath} for a USER directive specifying a non-root UID or username.`,
        potentialImpact: 'Increased privilege exposure if a process inside the container is compromised.',
        suggestedFix: 'Create an unprivileged user (e.g., USER node or adduser) and switch to it before CMD/ENTRYPOINT.',
        scanner: 'static-config-scanner',
        ruleId: 'cfg-docker-root',
      });
    }
  }

  for (const rule of STATIC_RULES) {
    if (rule.id === 'cfg-docker-root') continue;
    if (rule.id === 'cfg-workflow-unpinned' && !lowerPath.includes('.github/workflows/')) continue;
    if (!fileMatchesExtensions(filePath, rule.extensions)) continue;

    let matchesInFile = 0;
    for (let i = 0; i < lines.length; i++) {
      if (matchesInFile >= 50) break; // inspect the entire file thoroughly
      const line = lines[i];
      if (line.length > 500) continue; // skip minified single lines
      const trimmed = line.trim();
      // Skip single-line comments unless scanning for hardcoded secrets
      if (
        rule.id !== 'sec-hardcoded-secret' &&
        (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('#'))
      ) {
        continue;
      }

      if (rule.pattern.test(line)) {
        matchesInFile++;
        const safeLine = redactSecrets(trimmed).slice(0, 220);
        findings.push({
          title: rule.title,
          category: rule.category,
          severity: rule.severity,
          confidence: rule.confidence,
          filePath,
          lineStart: i + 1,
          lineEnd: i + 1,
          description: rule.description,
          codeSnippet: getSnippet(lines, i, 3),
          rootCause: rule.rootCause,
          evidence: `Rule ${rule.id} matched line ${i + 1}: ${safeLine}`,
          reproductionSteps: `Open ${filePath} at line ${i + 1} and review how external or untrusted inputs interact with this statement.`,
          potentialImpact: rule.potentialImpact,
          suggestedFix: rule.suggestedFix,
          scanner: 'static-rule-scanner',
          ruleId: rule.id,
        });
      }
    }
  }

  // Whole-file context-aware production & runtime checks for JS/TS/React/Next.js files
  if (/\.(?:ts|tsx|js|jsx|mjs|cjs)$/i.test(lowerPath)) {
    const hasUseClient = /^\s*['"]use client['"];?/m.test(lines.slice(0, 12).join('\n'));
    const isNextAppNonApi =
      /(?:^|\/)app\/.+\.(?:tsx|jsx|ts|js)$/i.test(filePath) &&
      !/(?:^|\/)app\/api\//i.test(filePath) &&
      !/(?:^|\/)(?:__tests__|tests?|spec)\//i.test(filePath);

    // 1. React hooks or browser globals inside Next.js App Router Server Component without 'use client'
    if (isNextAppNonApi && !hasUseClient) {
      const hookIdx = lines.findIndex((ln) =>
        /\b(?:useState|useEffect|useReducer|useContext|useRef|useCallback|useMemo|useRouter|usePathname|useSearchParams)\s*\(/.test(ln)
      );
      if (hookIdx >= 0) {
        findings.push({
          title: 'React Client Hook used without "use client" directive in Next.js App Router file',
          category: 'frontend',
          severity: 'critical',
          confidence: 0.94,
          filePath,
          lineStart: hookIdx + 1,
          lineEnd: hookIdx + 1,
          description: 'Next.js App Router treats files under app/ as Server Components by default; calling client hooks without "use client" fails production builds (`next build`).',
          codeSnippet: getSnippet(lines, hookIdx, 3),
          rootCause: 'Client-only React/Next.js hook is invoked in a Server Component module.',
          evidence: `Line ${hookIdx + 1} uses a client hook in ${filePath} without a top-level "use client" directive.`,
          reproductionSteps: `Run next build or inspect line 1 and line ${hookIdx + 1} of ${filePath}.`,
          potentialImpact: 'Production build fails with React Server Component hook compilation errors.',
          suggestedFix: 'Add "use client"; as the first statement or move interactive hook logic into a dedicated client component.',
          scanner: 'nextjs-build-scanner',
          ruleId: 'bug-rsc-missing-use-client',
        });
      }

      const browserIdx = lines.findIndex((ln) => {
        const t = ln.trim();
        if (t.startsWith('//') || t.startsWith('*')) return false;
        if (/typeof\s+(?:window|document|localStorage|sessionStorage)/.test(ln)) return false;
        return /\b(?:window|localStorage|sessionStorage)\s*\./.test(ln);
      });
      if (browserIdx >= 0) {
        findings.push({
          title: 'Unguarded browser global access in Server Component breaks SSR/production build',
          category: 'frontend',
          severity: 'high',
          confidence: 0.88,
          filePath,
          lineStart: browserIdx + 1,
          lineEnd: browserIdx + 1,
          description: 'Direct access to window, localStorage, or sessionStorage without "use client" or typeof window !== "undefined" throws ReferenceError during SSR/prerendering.',
          codeSnippet: getSnippet(lines, browserIdx, 3),
          rootCause: 'Browser DOM/storage global accessed on server-rendered execution path.',
          evidence: `Line ${browserIdx + 1} accesses a browser-only global in ${filePath} without an SSR guard or "use client".`,
          reproductionSteps: `Run next build or server render ${filePath}.`,
          potentialImpact: 'Deployment build fails during static page generation or throws 500 errors at runtime.',
          suggestedFix: 'Guard with typeof window !== "undefined" inside a useEffect or mark the interactive component with "use client".',
          scanner: 'nextjs-build-scanner',
          ruleId: 'bug-ssr-browser-global',
        });
      }
    }

    // 2. Unguarded JSON.parse() calls not wrapped in a nearby try block
    let jsonParseMatches = 0;
    for (let i = 0; i < lines.length; i++) {
      if (jsonParseMatches >= 5) break;
      const ln = lines[i];
      const trimmed = ln.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;
      if (/\bJSON\.parse\s*\(/.test(ln)) {
        const windowAbove = lines.slice(Math.max(0, i - 18), i + 1).join('\n');
        if (!/\btry\s*\{/.test(windowAbove)) {
          jsonParseMatches++;
          findings.push({
            title: 'Unguarded JSON.parse() may throw unhandled SyntaxError on malformed input',
            category: 'bug',
            severity: 'medium',
            confidence: 0.78,
            filePath,
            lineStart: i + 1,
            lineEnd: i + 1,
            description: 'JSON.parse() is called without a surrounding try/catch block.',
            codeSnippet: getSnippet(lines, i, 3),
            rootCause: 'Malformed JSON from requests, storage, or third-party responses throws synchronously.',
            evidence: `Line ${i + 1} calls JSON.parse without a visible try block in preceding scope.`,
            reproductionSteps: `Pass malformed JSON to the input parsed at ${filePath}:${i + 1}.`,
            potentialImpact: 'Crashes request handlers or UI rendering when corrupt/unexpected payloads arrive.',
            suggestedFix: 'Wrap JSON.parse() in a try/catch block and handle invalid input cleanly.',
            scanner: 'static-rule-scanner',
            ruleId: 'bug-unguarded-json-parse',
          });
        }
      }
    }
  }

  return findings;
}

export interface RepoHygieneOptions {
  hasEnvVarUsage?: boolean;
  envVarNames?: string[];
}

/**
 * Checks real repository file paths for missing standard documentation, license, and hygiene files.
 */
export function scanRepoHygiene(
  paths: string[],
  options: RepoHygieneOptions = {}
): ScannedFindingDraft[] {
  const findings: ScannedFindingDraft[] = [];
  const lower = new Set(paths.map((p) => p.toLowerCase()));

  if (!lower.has('readme.md') && !lower.has('readme') && !lower.has('readme.txt')) {
    findings.push({
      title: 'Missing root README.md documentation',
      category: 'documentation',
      severity: 'low',
      confidence: 1.0,
      filePath: 'README.md',
      lineStart: 1,
      lineEnd: 1,
      description: 'No README.md was found at the root of the repository.',
      codeSnippet: '',
      rootCause: 'Repository root lacks an entry documentation file explaining setup and usage.',
      evidence: `Checked ${paths.length} repository file paths; root README.md is absent.`,
      reproductionSteps: 'List files at the repository root branch.',
      potentialImpact: 'Contributors and users lack setup, architecture, and usage instructions.',
      suggestedFix: 'Generate a tailored root README.md covering overview, owner attribution, installation, environment variables, architecture, scripts, and license.',
      scanner: 'doc-hygiene-scanner',
      ruleId: 'doc-missing-readme',
    });
  }

  if (!lower.has('license') && !lower.has('license.md') && !lower.has('license.txt')) {
    findings.push({
      title: 'Missing repository LICENSE file',
      category: 'documentation',
      severity: 'informational',
      confidence: 1.0,
      filePath: 'LICENSE',
      lineStart: 1,
      lineEnd: 1,
      description: 'No standard LICENSE file was detected at the repository root.',
      codeSnippet: '',
      rootCause: 'An explicit open-source or proprietary license file has not been added.',
      evidence: `Checked ${paths.length} repository file paths; LICENSE is absent.`,
      reproductionSteps: 'Inspect root repository files for LICENSE.',
      potentialImpact: 'External contributors cannot determine reuse and contribution terms.',
      suggestedFix: 'Generate a complete LICENSE file matched to the repository package metadata and attributed to the GitHub repository owner.',
      scanner: 'doc-hygiene-scanner',
      ruleId: 'doc-missing-license',
    });
  }

  if (paths.length >= 6 && !lower.has('contributing.md') && !lower.has('.github/contributing.md')) {
    findings.push({
      title: 'Missing CONTRIBUTING.md contributor guide',
      category: 'documentation',
      severity: 'informational',
      confidence: 0.95,
      filePath: 'CONTRIBUTING.md',
      lineStart: 1,
      lineEnd: 1,
      description: 'No CONTRIBUTING.md guide was found to document pull request workflow, coding conventions, and test commands.',
      codeSnippet: '',
      rootCause: 'Repository lacks documented contributor onboarding instructions.',
      evidence: `Checked ${paths.length} repository paths; CONTRIBUTING.md is absent.`,
      reproductionSteps: 'Inspect root and .github/ directory for CONTRIBUTING.md.',
      potentialImpact: 'Contributors may submit PRs with mismatched styles, missing tests, or build failures.',
      suggestedFix: 'Generate a CONTRIBUTING.md tailored to the repo scripts, lint/test setup, and owner preferences.',
      scanner: 'doc-hygiene-scanner',
      ruleId: 'doc-missing-contributing',
    });
  }

  if (paths.length >= 8 && !lower.has('security.md') && !lower.has('.github/security.md')) {
    findings.push({
      title: 'Missing SECURITY.md vulnerability disclosure policy',
      category: 'documentation',
      severity: 'informational',
      confidence: 0.95,
      filePath: 'SECURITY.md',
      lineStart: 1,
      lineEnd: 1,
      description: 'No SECURITY.md file was found telling users how to privately report security vulnerabilities to the maintainer.',
      codeSnippet: '',
      rootCause: 'Repository lacks a coordinated vulnerability disclosure policy.',
      evidence: `Checked ${paths.length} repository paths; SECURITY.md is absent.`,
      reproductionSteps: 'Inspect root and .github/ directory for SECURITY.md.',
      potentialImpact: 'Researchers have no clear private channel to disclose security bugs.',
      suggestedFix: 'Generate a SECURITY.md with supported versions and maintainer reporting instructions from GitHub profile.',
      scanner: 'doc-hygiene-scanner',
      ruleId: 'doc-missing-security',
    });
  }

  if (
    options.hasEnvVarUsage &&
    !lower.has('.env.example') &&
    !lower.has('.env.sample') &&
    !lower.has('.env.template')
  ) {
    const sampleVars = (options.envVarNames || []).slice(0, 8).join(', ');
    findings.push({
      title: 'Missing .env.example template for environment variables',
      category: 'config',
      severity: 'low',
      confidence: 0.92,
      filePath: '.env.example',
      lineStart: 1,
      lineEnd: 1,
      description: `Code references environment variables${sampleVars ? ` (${sampleVars})` : ''}, but no .env.example template exists at the repository root.`,
      codeSnippet: '',
      rootCause: 'Required environment variables are undocumented for local setup and production deployment.',
      evidence: `Detected environment variable references in source code without .env.example in ${paths.length} paths.`,
      reproductionSteps: 'Search source files for process.env / os.environ references and check root directory.',
      potentialImpact: 'Deployments and local development fail due to missing or misnamed environment variables.',
      suggestedFix: 'Generate a safe .env.example documenting every referenced environment variable without any real secret values.',
      scanner: 'doc-hygiene-scanner',
      ruleId: 'doc-missing-env-example',
    });
  }

  const hasTests = paths.some((p) =>
    /(?:^|\/)(?:__tests__|tests?|spec)(?:\/|$)|\.(?:test|spec)\.[jt]sx?$|^test_.*\.py$|_test\.go$/i.test(p)
  );
  if (!hasTests && paths.length >= 5) {
    findings.push({
      title: 'No automated test files detected in repository',
      category: 'testing',
      severity: 'medium',
      confidence: 0.9,
      filePath: paths[0] || '.',
      lineStart: 1,
      lineEnd: 1,
      description: 'Automated scan did not locate standard test directories or *.test.* / test_*.py / *_test.go files.',
      codeSnippet: '',
      rootCause: 'No recognized automated test suite structure is present in the scanned branch.',
      evidence: `Inspected ${paths.length} paths against standard test directory and filename conventions.`,
      reproductionSteps: 'Search the repository tree for test/, __tests__/, *.spec.*, or test_*.py files.',
      potentialImpact: 'Code changes and patches cannot be validated automatically against regressions.',
      suggestedFix: 'Add unit and integration tests for critical workflows using the project native test runner.',
      scanner: 'test-discovery-scanner',
      ruleId: 'test-missing-suite',
    });
  }

  if (lower.has('.env')) {
    findings.push({
      title: 'Committed .env environment file detected in repository',
      category: 'security',
      severity: 'critical',
      confidence: 0.98,
      filePath: '.env',
      lineStart: 1,
      lineEnd: 1,
      description: 'A plain .env file is committed in version control, risking secret and credential exposure.',
      codeSnippet: '',
      rootCause: '.env was not excluded in .gitignore prior to committing.',
      evidence: `Found committed .env path in repository tree (${paths.length} files inspected).`,
      reproductionSteps: 'Check root repository files for tracked .env files.',
      potentialImpact: 'Any API keys, database URLs, or secrets in .env are publicly readable.',
      suggestedFix: 'Remove .env from git tracking, add .env to .gitignore, keep only .env.example, and rotate exposed keys.',
      scanner: 'security-hygiene-scanner',
      ruleId: 'sec-committed-env',
    });
  }

  return findings;
}

/**
 * Classifies a repository file path into a high-level engineering section.
 */
export function classifyFileSection(filePath: string): RepoSectionName {
  const lower = filePath.toLowerCase();
  const base = lower.split('/').pop() || lower;

  if (
    /(?:^|\/)(?:__tests__|tests?|spec)(?:\/|$)|\.(?:test|spec)\.[jt]sx?$|test_.*\.py$|_test\.go$/i.test(lower)
  ) {
    return 'Tests & Quality';
  }
  if (lower.includes('auth') || lower.includes('security') || lower.includes('oauth') || lower.includes('crypto')) {
    return 'Security & Auth';
  }
  if (
    lower.endsWith('.prisma') ||
    lower.endsWith('.sql') ||
    lower.includes('schema') ||
    lower.includes('migration') ||
    lower.includes('/db/') ||
    lower.startsWith('db/') ||
    lower.includes('models/')
  ) {
    return 'Database & Models';
  }
  if (
    base === 'package.json' ||
    base === 'requirements.txt' ||
    base === 'pyproject.toml' ||
    base === 'go.mod' ||
    base === 'cargo.toml' ||
    base === 'pom.xml' ||
    base === 'gemfile'
  ) {
    return 'Dependencies';
  }
  if (
    base === 'dockerfile' ||
    base.startsWith('dockerfile.') ||
    lower.startsWith('.github/') ||
    /\.(?:yml|yaml|toml|env\.example)$/i.test(base) ||
    base.includes('config.') ||
    base === 'tsconfig.json'
  ) {
    return 'Config & CI/CD';
  }
  if (
    base.startsWith('readme') ||
    base.startsWith('license') ||
    lower.endsWith('.md') ||
    lower.startsWith('docs/')
  ) {
    return 'Documentation';
  }
  if (
    lower.includes('/api/') ||
    lower.startsWith('api/') ||
    lower.includes('server') ||
    lower.includes('route.') ||
    lower.includes('controller') ||
    lower.includes('middleware') ||
    lower.endsWith('.py') ||
    lower.endsWith('.go')
  ) {
    return 'Backend & API';
  }
  return 'Frontend & UI';
}

function mapFindingCategoryToSection(finding: ScannedFindingDraft): RepoSectionName {
  if (finding.category === 'security') return 'Security & Auth';
  if (finding.category === 'dependency') return 'Dependencies';
  if (finding.category === 'database') return 'Database & Models';
  if (finding.category === 'api') return 'Backend & API';
  if (finding.category === 'config') return 'Config & CI/CD';
  if (finding.category === 'testing') return 'Tests & Quality';
  if (finding.category === 'documentation') return 'Documentation';
  if (finding.category === 'frontend') return 'Frontend & UI';
  return classifyFileSection(finding.filePath);
}

/**
 * Builds an across-every-section coverage and problem count summary.
 */
export function summarizeRepoSections(
  allPaths: string[],
  checkedPaths: string[],
  findings: ScannedFindingDraft[]
): RepoSectionSummary[] {
  const ordered: RepoSectionName[] = [
    'Security & Auth',
    'Backend & API',
    'Frontend & UI',
    'Database & Models',
    'Dependencies',
    'Config & CI/CD',
    'Tests & Quality',
    'Documentation',
  ];

  const totalMap = new Map<RepoSectionName, number>();
  const checkedMap = new Map<RepoSectionName, number>();
  const issuesMap = new Map<RepoSectionName, number>();
  for (const sec of ordered) {
    totalMap.set(sec, 0);
    checkedMap.set(sec, 0);
    issuesMap.set(sec, 0);
  }

  for (const p of allPaths) {
    const sec = classifyFileSection(p);
    totalMap.set(sec, (totalMap.get(sec) || 0) + 1);
  }
  for (const p of checkedPaths) {
    const sec = classifyFileSection(p);
    checkedMap.set(sec, (checkedMap.get(sec) || 0) + 1);
  }
  for (const f of findings) {
    const sec = mapFindingCategoryToSection(f);
    issuesMap.set(sec, (issuesMap.get(sec) || 0) + 1);
  }

  return ordered.map((section) => ({
    section,
    filesTotal: totalMap.get(section) || 0,
    filesChecked: checkedMap.get(section) || 0,
    issuesCount: issuesMap.get(section) || 0,
  }));
}

/**
 * Parses pinned or semver dependency versions from real package.json content.
 */
export function parsePackageJsonDeps(content: string, manifestPath: string): ParsedDependency[] {
  try {
    const parsed = JSON.parse(content) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const deps: ParsedDependency[] = [];
    const merged = { ...(parsed.dependencies || {}), ...(parsed.devDependencies || {}) };
    for (const [name, rawVer] of Object.entries(merged)) {
      if (typeof rawVer !== 'string') continue;
      // Extract clean semver version for OSV lookup (e.g. "^1.2.3" -> "1.2.3")
      const match = rawVer.match(/(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/);
      if (match) {
        deps.push({ name, version: match[1], ecosystem: 'npm', manifestPath });
      }
    }
    return deps;
  } catch {
    return [];
  }
}

/**
 * Parses pinned dependencies from real Python requirements.txt content.
 */
export function parseRequirementsTxtDeps(content: string, manifestPath: string): ParsedDependency[] {
  const deps: ParsedDependency[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.split('#')[0].trim();
    if (!line || line.startsWith('-')) continue;
    const match = line.match(/^([A-Za-z0-9._-]+)\s*==\s*([0-9][A-Za-z0-9._-]*)/);
    if (match) {
      deps.push({ name: match[1], version: match[2], ecosystem: 'PyPI', manifestPath });
    }
  }
  return deps;
}

/**
 * Extracts basic code symbols (functions, classes, exported declarations, route handlers).
 */
export function extractSymbols(filePath: string, content: string): ExtractedSymbol[] {
  const symbols: ExtractedSymbol[] = [];
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fnMatch = line.match(/^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_]+)/);
    if (fnMatch) {
      symbols.push({ name: fnMatch[1], kind: 'function', filePath, line: i + 1 });
      continue;
    }
    const clsMatch = line.match(/^\s*(?:export\s+)?(?:default\s+)?class\s+([A-Za-z0-9_]+)/);
    if (clsMatch) {
      symbols.push({ name: clsMatch[1], kind: 'class', filePath, line: i + 1 });
      continue;
    }
    const pyDefMatch = line.match(/^\s*(?:async\s+)?def\s+([A-Za-z0-9_]+)\s*\(/);
    if (pyDefMatch) {
      symbols.push({ name: pyDefMatch[1], kind: 'function', filePath, line: i + 1 });
      continue;
    }
    const routeMatch = line.match(/export\s+async\s+function\s+(GET|POST|PUT|PATCH|DELETE)\b/);
    if (routeMatch) {
      symbols.push({ name: `${routeMatch[1]} handler`, kind: 'route', filePath, line: i + 1 });
    }
  }
  return symbols.slice(0, 60);
}

/**
 * Deduplicates findings sharing the same ruleId, filePath, and lineStart.
 */
export function deduplicateFindings(items: ScannedFindingDraft[]): ScannedFindingDraft[] {
  const seen = new Set<string>();
  const result: ScannedFindingDraft[] = [];
  for (const item of items) {
    const key = `${item.ruleId}::${item.filePath}::${item.lineStart}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

export interface ApiRouteEntry {
  method: string;
  path: string;
  filePath: string;
  line: number;
}

export interface DatabaseModelEntry {
  name: string;
  orm: string;
  filePath: string;
  line: number;
}

/**
 * Extracts real module imports from JS/TS and Python source files.
 */
export function extractImports(filePath: string, content: string): string[] {
  const lower = filePath.toLowerCase();
  const imports = new Set<string>();

  if (/\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(lower)) {
    const esm = /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"\n]+)['"]/g;
    let m: RegExpExecArray | null;
    while ((m = esm.exec(content)) !== null) {
      if (m[1]) imports.add(m[1]);
    }
    const cjs = /\brequire\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g;
    while ((m = cjs.exec(content)) !== null) {
      if (m[1]) imports.add(m[1]);
    }
  } else if (lower.endsWith('.py')) {
    for (const line of content.split(/\r?\n/)) {
      const fromMatch = line.match(/^\s*from\s+([A-Za-z0-9_.-]+)\s+import\b/);
      if (fromMatch) {
        imports.add(fromMatch[1]);
        continue;
      }
      const impMatch = line.match(/^\s*import\s+([A-Za-z0-9_.,\s]+)/);
      if (impMatch) {
        for (const part of impMatch[1].split(',')) {
          const pkg = part.trim().split(/\s+as\s+/)[0].trim();
          if (pkg) imports.add(pkg);
        }
      }
    }
  }

  return Array.from(imports).slice(0, 80);
}

/**
 * Detects real HTTP/API route definitions from repository paths and fetched file content.
 */
export function detectApiRoutes(filePath: string, content: string): ApiRouteEntry[] {
  const routes: ApiRouteEntry[] = [];
  const lower = filePath.toLowerCase();
  const lines = content.split(/\r?\n/);

  // Next.js App Router API routes
  const appApiMatch = filePath.match(/(?:^|\/)app\/api\/(.+)\/route\.[jt]sx?$/i);
  if (appApiMatch) {
    const endpoint = `/api/${appApiMatch[1]}`;
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\b/);
      if (m) routes.push({ method: m[1], path: endpoint, filePath, line: i + 1 });
    }
  }

  // Next.js Pages Router API routes
  const pagesApiMatch = filePath.match(/(?:^|\/)pages\/api\/(.+)\.[jt]sx?$/i);
  if (pagesApiMatch) {
    routes.push({ method: 'ANY', path: `/api/${pagesApiMatch[1].replace(/\/index$/i, '')}`, filePath, line: 1 });
  }

  // Express / Fastify / Hono style route handlers
  if (/\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(lower)) {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/\b(?:app|router|server)\.(get|post|put|patch|delete)\s*\(\s*['"]([^'"]+)['"]/i);
      if (m) routes.push({ method: m[1].toUpperCase(), path: m[2], filePath, line: i + 1 });
    }
  }

  // FastAPI / Flask decorators
  if (lower.endsWith('.py')) {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/@(?:app|router|bp)\.(get|post|put|patch|delete|route)\s*\(\s*['"]([^'"]+)['"]/i);
      if (m) routes.push({ method: m[1].toUpperCase(), path: m[2], filePath, line: i + 1 });
    }
  }

  return routes.slice(0, 40);
}

/**
 * Detects real database table/model declarations (Prisma, SQL, Drizzle, SQLAlchemy, Mongoose).
 */
export function detectDatabaseModels(filePath: string, content: string): DatabaseModelEntry[] {
  const models: DatabaseModelEntry[] = [];
  const lower = filePath.toLowerCase();
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (lower.endsWith('.prisma')) {
      const m = line.match(/^\s*model\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{/);
      if (m) models.push({ name: m[1], orm: 'Prisma', filePath, line: i + 1 });
      continue;
    }
    if (lower.endsWith('.sql')) {
      const m = line.match(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"']?([A-Za-z_][A-Za-z0-9_.]*)[`"']?/i);
      if (m) models.push({ name: m[1], orm: 'SQL', filePath, line: i + 1 });
      continue;
    }
    if (lower.endsWith('.py')) {
      const m = line.match(/^\s*class\s+([A-Za-z_][A-Za-z0-9_]*)\s*\([^)]*(?:Base|Model|SQLModel)[^)]*\)/);
      if (m) models.push({ name: m[1], orm: 'SQLAlchemy/ORM', filePath, line: i + 1 });
      continue;
    }
    if (/\.(?:ts|js|mjs|cjs)$/.test(lower)) {
      const drizzle = line.match(/(?:pgTable|mysqlTable|sqliteTable)\s*\(\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]/);
      if (drizzle) {
        models.push({ name: drizzle[1], orm: 'Drizzle', filePath, line: i + 1 });
        continue;
      }
      const mongoose = line.match(/mongoose\.model\s*(?:<[^>]+>)?\s*\(\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]/);
      if (mongoose) models.push({ name: mongoose[1], orm: 'Mongoose', filePath, line: i + 1 });
    }
  }

  return models.slice(0, 40);
}

/**
 * Lists real automated test file paths present in a repository tree.
 */
export function discoverTestFiles(paths: string[]): string[] {
  return paths
    .filter((p) =>
      /(?:^|\/)(?:__tests__|tests?|spec)(?:\/|$)|\.(?:test|spec)\.[jt]sx?$|(?:^|\/)test_.*\.py$|_test\.go$/i.test(p)
    )
    .slice(0, 60);
}
