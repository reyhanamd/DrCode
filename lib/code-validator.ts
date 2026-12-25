import ts from 'typescript';
import { scanFileContent } from './scanner';

export type ValidationSeverity = 'error' | 'warning';

export interface ValidationIssue {
  code:
    | 'syntax'
    | 'duplicate_declaration'
    | 'undefined_variable'
    | 'type_error'
    | 'module_mismatch'
    | 'directive_misplaced'
    | 'ssr_browser_global'
    | 'missing_import_file'
    | 'missing_named_export'
    | 'missing_dependency'
    | 'breaking_export_change'
    | 'issue_unresolved'
    | 'new_security_regression'
    | 'placeholder_code'
    | 'truncation_risk'
    | 'style_mismatch';
  severity: ValidationSeverity;
  file?: string;
  line: number;
  column: number;
  message: string;
  suggestion?: string;
}

export interface CodeStyleProfile {
  indent: 'tab' | '2 spaces' | '4 spaces';
  eol: '\n' | '\r\n';
  trailingNewline: boolean;
  semicolons: boolean;
  quotes: 'single' | 'double';
}

export interface DetailedImport {
  specifier: string;
  named: string[];
  defaultName?: string;
  namespaceName?: string;
  isTypeOnly: boolean;
  line: number;
  isRelative: boolean;
  isAlias: boolean;
}

export interface FileExports {
  named: string[];
  hasDefault: boolean;
  hasStarReExport: boolean;
  reExportSpecifiers: string[];
}

export interface RepoValidationInput {
  filePath: string;
  originalContent: string;
  proposedContent: string;
  allRepoPaths?: string[];
  importedFiles?: Record<string, string>;
  dependentFiles?: Record<string, string>;
  packageJsonContent?: string | null;
  tsconfigJsonContent?: string | null;
  /** Optional full in-memory repository file map for cross-file TypeScript type-checking */
  allRepoFiles?: Record<string, string>;
  /** Repository JS module system from nearest package.json ("type": "module" | "commonjs") */
  moduleFormat?: 'esm' | 'commonjs' | 'unknown';
  relatedFilesRead?: string[];
  buildScripts?: Record<string, string>;
  ciWorkflowsDetected?: string[];
  findingRuleId?: string;
  findingLineStart?: number;
}

export interface RepoValidationReport {
  valid: boolean;
  syntaxPassed: boolean;
  variablesVerified: boolean;
  importsVerified: boolean;
  exportsPreserved: boolean;
  typeCheckPassed: boolean;
  typeCheckRan: boolean;
  originalIssueResolved: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  checksRun: string[];
  codeStyle: CodeStyleProfile;
  repoFilesIndexed: number;
  importedFilesChecked: number;
  dependentFilesChecked: number;
  relatedFilesRead: string[];
  buildScripts: Record<string, string>;
  ciWorkflowsDetected: string[];
  deploymentReady?: boolean;
  deploymentChecks?: string[];
}

const JS_TS_EXT = /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/i;
const TS_ONLY_EXT = /\.(?:ts|tsx|mts|cts)$/i;
const TSX_JSX_EXT = /\.(?:tsx|jsx)$/i;

const NODE_BUILTINS = new Set([
  'assert', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console',
  'constants', 'crypto', 'dgram', 'diagnostics_channel', 'dns', 'domain',
  'events', 'fs', 'http', 'http2', 'https', 'inspector', 'module', 'net',
  'os', 'path', 'perf_hooks', 'process', 'punycode', 'querystring', 'readline',
  'repl', 'stream', 'string_decoder', 'sys', 'timers', 'tls', 'trace_events',
  'tty', 'url', 'util', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib',
]);

const KNOWN_GLOBALS = new Set([
  // ECMAScript
  'Object', 'Function', 'Boolean', 'Symbol', 'Error', 'AggregateError',
  'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError',
  'URIError', 'Number', 'BigInt', 'Math', 'Date', 'String', 'RegExp', 'Array',
  'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array',
  'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', 'BigInt64Array',
  'BigUint64Array', 'Map', 'Set', 'WeakMap', 'WeakSet', 'ArrayBuffer',
  'SharedArrayBuffer', 'Atomics', 'DataView', 'JSON', 'Promise', 'Proxy',
  'Reflect', 'Intl', 'WeakRef', 'FinalizationRegistry', 'Iterator',
  'globalThis', 'undefined', 'NaN', 'Infinity', 'isNaN', 'isFinite',
  'parseFloat', 'parseInt', 'decodeURI', 'decodeURIComponent', 'encodeURI',
  'encodeURIComponent', 'escape', 'unescape', 'eval', 'structuredClone',
  'arguments', 'this', 'super', 'console', 'queueMicrotask',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
  'setImmediate', 'clearImmediate', 'atob', 'btoa',
  // Web / Browser / Fetch APIs
  'window', 'document', 'navigator', 'location', 'history', 'screen', 'self',
  'localStorage', 'sessionStorage', 'indexedDB', 'caches', 'fetch', 'Headers',
  'Request', 'Response', 'FormData', 'URL', 'URLSearchParams', 'Blob', 'File',
  'FileReader', 'FileList', 'AbortController', 'AbortSignal', 'Event',
  'CustomEvent', 'EventTarget', 'MessageChannel', 'MessagePort', 'Worker',
  'SharedWorker', 'ServiceWorker', 'WebSocket', 'EventSource', 'XMLHttpRequest',
  'BroadcastChannel', 'ReadableStream', 'WritableStream', 'TransformStream',
  'TextEncoder', 'TextDecoder', 'CompressionStream', 'DecompressionStream',
  'DOMParser', 'XMLSerializer', 'MutationObserver', 'IntersectionObserver',
  'ResizeObserver', 'Performance', 'performance', 'crypto', 'SubtleCrypto',
  'HTMLElement', 'Element', 'Node', 'NodeList', 'SVGElement', 'CanvasRenderingContext2D',
  'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'HTMLButtonElement',
  'HTMLCanvasElement', 'HTMLDivElement', 'HTMLFormElement', 'HTMLAnchorElement',
  'HTMLImageElement', 'KeyboardEvent', 'MouseEvent', 'PointerEvent', 'ClipboardEvent',
  'DragEvent', 'FocusEvent', 'InputEvent', 'SubmitEvent', 'TouchEvent', 'WheelEvent',
  'alert', 'confirm', 'prompt', 'open', 'close', 'print', 'scrollTo',
  'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'matchMedia',
  'AudioContext', 'webkitAudioContext', 'Image', 'Audio', 'Option', 'Notification',
  'CSS', 'Intl', 'WebAssembly', 'Proxy', 'ClipboardItem', 'DataTransfer',
  // Node.js / CommonJS
  'process', 'Buffer', 'global', 'module', 'exports', 'require',
  '__dirname', '__filename',
  // React / JSX / Testing
  'React', 'JSX', 'Fragment', 'describe', 'it', 'test', 'expect', 'beforeEach',
  'afterEach', 'beforeAll', 'afterAll', 'jest', 'vi', 'vitest',
  // Common Next.js / TS helpers
  'PromiseLike', 'Record', 'Partial', 'Required', 'Readonly', 'Pick', 'Omit',
  'Exclude', 'Extract', 'NonNullable', 'ReturnType', 'Parameters', 'Awaited',
  'NodeJS', 'Express', 'Deno', 'Bun',
]);

function getScriptKind(filePath: string): ts.ScriptKind {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (lower.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (lower.endsWith('.ts') || lower.endsWith('.mts') || lower.endsWith('.cts')) {
    return ts.ScriptKind.TS;
  }
  return ts.ScriptKind.JS;
}

function getLineCol(sf: ts.SourceFile, pos: number): { line: number; column: number } {
  const lc = sf.getLineAndCharacterOfPosition(Math.max(0, Math.min(pos, sf.text.length)));
  return { line: lc.line + 1, column: lc.character + 1 };
}

export function detectCodeStyle(content: string): CodeStyleProfile {
  const eol: '\n' | '\r\n' = content.includes('\r\n') ? '\r\n' : '\n';
  const trailingNewline = content.endsWith('\n');
  const lines = content.split(/\r?\n/);

  let tabLines = 0;
  let twoSpaceLines = 0;
  let fourSpaceLines = 0;
  let semiCount = 0;
  let nonSemiStmt = 0;
  let singleQuotes = 0;
  let doubleQuotes = 0;

  for (const raw of lines.slice(0, 300)) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('#')) {
      continue;
    }
    if (raw.startsWith('\t')) tabLines++;
    else if (/^ {4}\S/.test(raw)) fourSpaceLines++;
    else if (/^ {2}\S/.test(raw)) twoSpaceLines++;

    if (/(?:import|export|const|let|var|return)\b/.test(trimmed)) {
      if (trimmed.endsWith(';')) semiCount++;
      else if (!/[{[(,]$/.test(trimmed)) nonSemiStmt++;
    }
    singleQuotes += (trimmed.match(/'[^'\\]*(?:\\.[^'\\]*)*'/g) || []).length;
    doubleQuotes += (trimmed.match(/"[^"\\]*(?:\\.[^"\\]*)*"/g) || []).length;
  }

  let indent: CodeStyleProfile['indent'] = '2 spaces';
  if (tabLines > twoSpaceLines && tabLines > fourSpaceLines) indent = 'tab';
  else if (fourSpaceLines > twoSpaceLines * 1.5 && fourSpaceLines >= 3) indent = '4 spaces';

  const semicolons = semiCount >= nonSemiStmt;
  const quotes: CodeStyleProfile['quotes'] = singleQuotes >= doubleQuotes ? 'single' : 'double';

  return { indent, eol, trailingNewline, semicolons, quotes };
}

export function normalizeLineEndingsToStyle(proposed: string, original: string): string {
  if (!proposed) return proposed;
  const wantsCrlf = original.includes('\r\n') && !original.replace(/\r\n/g, '').includes('\n');
  let normalized = wantsCrlf
    ? proposed.replace(/\r?\n/g, '\r\n')
    : proposed.replace(/\r\n/g, '\n');

  const hadTrailingNewline = original.endsWith('\n');
  if (hadTrailingNewline && !normalized.endsWith('\n')) {
    normalized += wantsCrlf ? '\r\n' : '\n';
  }
  return normalized;
}

export function parseTsconfigPathAliases(
  tsconfigRaw?: string | null
): Record<string, string[]> {
  if (!tsconfigRaw) return {};
  try {
    // Strip // and /* */ comments and trailing commas safely
    const cleaned = tsconfigRaw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
      .replace(/,\s*([}\]])/g, '$1');
    const parsed = JSON.parse(cleaned) as {
      compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> };
    };
    const paths = parsed?.compilerOptions?.paths;
    if (!paths || typeof paths !== 'object') return {};
    const baseUrl = (parsed?.compilerOptions?.baseUrl || '').replace(/^\.?\//, '').replace(/\/$/, '');
    const out: Record<string, string[]> = {};
    for (const [alias, targets] of Object.entries(paths)) {
      if (!Array.isArray(targets)) continue;
      out[alias] = targets
        .filter((t): t is string => typeof t === 'string')
        .map((t) => {
          const cleanT = t.replace(/^\.?\//, '');
          return baseUrl && baseUrl !== '.' ? `${baseUrl}/${cleanT}` : cleanT;
        });
    }
    return out;
  } catch {
    return {};
  }
}

export function extractImportsDetailed(filePath: string, content: string): DetailedImport[] {
  if (!JS_TS_EXT.test(filePath)) return [];
  const sf = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(filePath)
  );
  const imports: DetailedImport[] = [];

  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const specifier = stmt.moduleSpecifier.text;
      const line = getLineCol(sf, stmt.getStart(sf)).line;
      const clause = stmt.importClause;
      const named: string[] = [];
      let defaultName: string | undefined;
      let namespaceName: string | undefined;
      const isTypeOnly = Boolean(clause?.isTypeOnly);

      if (clause) {
        if (clause.name) defaultName = clause.name.text;
        if (clause.namedBindings) {
          if (ts.isNamespaceImport(clause.namedBindings)) {
            namespaceName = clause.namedBindings.name.text;
          } else if (ts.isNamedImports(clause.namedBindings)) {
            for (const el of clause.namedBindings.elements) {
              if (el.isTypeOnly) continue;
              named.push(el.propertyName ? el.propertyName.text : el.name.text);
            }
          }
        }
      }

      const isRelative = specifier.startsWith('./') || specifier.startsWith('../');
      const isAlias = specifier.startsWith('@/') || specifier.startsWith('~/');
      imports.push({
        specifier,
        named,
        defaultName,
        namespaceName,
        isTypeOnly,
        line,
        isRelative,
        isAlias,
      });
    } else if (
      ts.isExportDeclaration(stmt) &&
      stmt.moduleSpecifier &&
      ts.isStringLiteral(stmt.moduleSpecifier)
    ) {
      const specifier = stmt.moduleSpecifier.text;
      const line = getLineCol(sf, stmt.getStart(sf)).line;
      const named: string[] = [];
      if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
        for (const el of stmt.exportClause.elements) {
          if (el.isTypeOnly) continue;
          named.push(el.propertyName ? el.propertyName.text : el.name.text);
        }
      }
      imports.push({
        specifier,
        named,
        isTypeOnly: Boolean(stmt.isTypeOnly),
        line,
        isRelative: specifier.startsWith('./') || specifier.startsWith('../'),
        isAlias: specifier.startsWith('@/') || specifier.startsWith('~/'),
      });
    }
  }

  return imports;
}

export function extractExports(filePath: string, content: string): FileExports {
  const named = new Set<string>();
  let hasDefault = false;
  let hasStarReExport = false;
  const reExportSpecifiers: string[] = [];

  if (filePath.toLowerCase().endsWith('.py')) {
    const allMatch = content.match(/__all__\s*=\s*\[([\s\S]*?)\]/);
    if (allMatch) {
      for (const m of allMatch[1].matchAll(/['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g)) {
        named.add(m[1]);
      }
    }
    for (const m of content.matchAll(/^(?:async\s+)?def\s+([A-Za-z][A-Za-z0-9_]*)\s*\(/gm)) {
      if (!m[1].startsWith('_')) named.add(m[1]);
    }
    for (const m of content.matchAll(/^class\s+([A-Za-z][A-Za-z0-9_]*)\b/gm)) {
      if (!m[1].startsWith('_')) named.add(m[1]);
    }
    return {
      named: Array.from(named),
      hasDefault: false,
      hasStarReExport: false,
      reExportSpecifiers: [],
    };
  }

  if (!JS_TS_EXT.test(filePath)) {
    return { named: [], hasDefault: false, hasStarReExport: false, reExportSpecifiers: [] };
  }

  const sf = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(filePath)
  );

  const hasModifier = (node: ts.Node, kind: ts.SyntaxKind): boolean =>
    ts.canHaveModifiers(node) && Boolean(ts.getModifiers(node)?.some((m) => m.kind === kind));

  for (const stmt of sf.statements) {
    if (ts.isExportAssignment(stmt)) {
      hasDefault = true;
      continue;
    }

    if (ts.isExportDeclaration(stmt)) {
      if (stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
        reExportSpecifiers.push(stmt.moduleSpecifier.text);
        if (!stmt.exportClause) {
          hasStarReExport = true;
        }
      }
      if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
        for (const el of stmt.exportClause.elements) {
          if (el.name.text === 'default') hasDefault = true;
          else named.add(el.name.text);
        }
      }
      continue;
    }

    const isExported = hasModifier(stmt, ts.SyntaxKind.ExportKeyword);
    const isDefault = hasModifier(stmt, ts.SyntaxKind.DefaultKeyword);
    if (!isExported) continue;

    if (isDefault) hasDefault = true;

    if (ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt)) {
      if (stmt.name) named.add(stmt.name.text);
    } else if (ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt) || ts.isEnumDeclaration(stmt)) {
      named.add(stmt.name.text);
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        collectBindingNames(decl.name, named);
      }
    } else if (ts.isModuleDeclaration(stmt) && ts.isIdentifier(stmt.name)) {
      named.add(stmt.name.text);
    }
  }

  // CommonJS module.exports / exports.foo support
  for (const m of content.matchAll(/\bexports\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=/g)) {
    named.add(m[1]);
  }
  if (/\bmodule\.exports\s*=/.test(content)) {
    hasDefault = true;
  }

  return {
    named: Array.from(named),
    hasDefault,
    hasStarReExport,
    reExportSpecifiers,
  };
}

function normalizePosixPath(p: string): string {
  const parts = p.replace(/\\/g, '/').split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

export function resolveRepoImportPath(
  fromFile: string,
  specifier: string,
  allRepoPaths: Set<string>,
  pathAliases: Record<string, string[]> = {}
): string | null {
  const cleanSpec = specifier.split('?')[0].split('#')[0];
  const candidates: string[] = [];

  if (cleanSpec.startsWith('./') || cleanSpec.startsWith('../')) {
    const dir = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : '';
    candidates.push(normalizePosixPath(dir ? `${dir}/${cleanSpec}` : cleanSpec));
  } else {
    let matchedAlias = false;
    for (const [aliasPattern, targets] of Object.entries(pathAliases)) {
      if (aliasPattern.endsWith('/*')) {
        const prefix = aliasPattern.slice(0, -1);
        if (cleanSpec.startsWith(prefix)) {
          const rest = cleanSpec.slice(prefix.length);
          for (const t of targets) {
            candidates.push(normalizePosixPath(t.replace(/\*$/, rest)));
          }
          matchedAlias = true;
        }
      } else if (aliasPattern === cleanSpec) {
        for (const t of targets) candidates.push(normalizePosixPath(t));
        matchedAlias = true;
      }
    }
    if (!matchedAlias && (cleanSpec.startsWith('@/') || cleanSpec.startsWith('~/'))) {
      const rest = cleanSpec.slice(2);
      candidates.push(normalizePosixPath(rest));
      candidates.push(normalizePosixPath(`src/${rest}`));
    }
  }

  const probeExts = [
    '',
    '.ts',
    '.tsx',
    '.mts',
    '.cts',
    '.js',
    '.jsx',
    '.mjs',
    '.cjs',
    '.json',
    '.css',
    '.scss',
    '/index.ts',
    '/index.tsx',
    '/index.js',
    '/index.jsx',
  ];

  // Handle ESM .js -> .ts mapping (common in TypeScript repos!)
  for (const base of candidates) {
    const expandedBases = [base];
    if (/\.js$/i.test(base)) {
      expandedBases.push(base.replace(/\.js$/i, '.ts'), base.replace(/\.js$/i, '.tsx'));
    } else if (/\.mjs$/i.test(base)) {
      expandedBases.push(base.replace(/\.mjs$/i, '.mts'));
    } else if (/\.cjs$/i.test(base)) {
      expandedBases.push(base.replace(/\.cjs$/i, '.cts'));
    }

    for (const b of expandedBases) {
      for (const ext of probeExts) {
        const full = `${b}${ext}`;
        if (allRepoPaths.has(full)) return full;
      }
    }
  }
  return null;
}

function collectBindingNames(name: ts.BindingName, out: Set<string>): void {
  if (ts.isIdentifier(name)) {
    out.add(name.text);
    return;
  }
  if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
    for (const el of name.elements) {
      if (ts.isBindingElement(el)) {
        collectBindingNames(el.name, out);
      }
    }
  }
}

export interface UndeclaredRef {
  name: string;
  line: number;
  column: number;
}

export function findUndeclaredIdentifiers(filePath: string, content: string): UndeclaredRef[] {
  if (!JS_TS_EXT.test(filePath)) return [];
  const sf = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(filePath)
  );

  // Skip type-level declarations check if file fails hard to parse (syntax check handles it)
  const diagCount = (sf as unknown as { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics?.length || 0;
  if (diagCount > 3) return [];

  const declaredTopLevel = new Set<string>();
  const hoistIntoScope = (node: ts.Node, scope: Set<string>, includeBlockScoped: boolean) => {
    if (ts.isImportDeclaration(node) && node.importClause) {
      if (node.importClause.name) scope.add(node.importClause.name.text);
      const nb = node.importClause.namedBindings;
      if (nb) {
        if (ts.isNamespaceImport(nb)) scope.add(nb.name.text);
        else if (ts.isNamedImports(nb)) {
          for (const el of nb.elements) scope.add(el.name.text);
        }
      }
      return;
    }
    if (ts.isImportEqualsDeclaration(node)) {
      scope.add(node.name.text);
      return;
    }
    if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) {
      if (node.name) scope.add(node.name.text);
      return;
    }
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node) || ts.isModuleDeclaration(node)) {
      if (ts.isIdentifier(node.name)) scope.add(node.name.text);
      return;
    }
    if (ts.isVariableStatement(node)) {
      const isVar = (node.declarationList.flags & ts.NodeFlags.BlockScoped) === 0;
      if (isVar || includeBlockScoped) {
        for (const d of node.declarationList.declarations) {
          collectBindingNames(d.name, scope);
        }
      }
    }
  };

  const hoistNestedVars = (root: ts.Node, scope: Set<string>) => {
    const walk = (n: ts.Node) => {
      if (
        n !== root &&
        (ts.isFunctionDeclaration(n) ||
          ts.isFunctionExpression(n) ||
          ts.isArrowFunction(n) ||
          ts.isMethodDeclaration(n) ||
          ts.isConstructorDeclaration(n) ||
          ts.isModuleBlock(n))
      ) {
        return;
      }
      if (
        ts.isVariableStatement(n) &&
        (n.declarationList.flags & ts.NodeFlags.BlockScoped) === 0
      ) {
        for (const d of n.declarationList.declarations) {
          collectBindingNames(d.name, scope);
        }
      } else if (
        ts.isForStatement(n) &&
        n.initializer &&
        ts.isVariableDeclarationList(n.initializer) &&
        (n.initializer.flags & ts.NodeFlags.BlockScoped) === 0
      ) {
        for (const d of n.initializer.declarations) {
          collectBindingNames(d.name, scope);
        }
      }
      ts.forEachChild(n, walk);
    };
    walk(root);
  };

  for (const stmt of sf.statements) {
    hoistIntoScope(stmt, declaredTopLevel, true);
  }

  const isDeclaredInChain = (name: string, stack: Set<string>[]): boolean => {
    if (KNOWN_GLOBALS.has(name) || declaredTopLevel.has(name)) return true;
    for (let i = stack.length - 1; i >= 0; i--) {
      if (stack[i].has(name)) return true;
    }
    return false;
  };

  const isReferenceIdentifier = (node: ts.Identifier): boolean => {
    const parent = node.parent;
    if (!parent) return false;
    // Declaration names / properties / labels / keys are not variable references
    if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false;
    if (ts.isPropertyAssignment(parent) && parent.name === node) return false;
    if (ts.isPropertySignature(parent) && parent.name === node) return false;
    if (ts.isMethodDeclaration(parent) && parent.name === node) return false;
    if (ts.isMethodSignature(parent) && parent.name === node) return false;
    if (ts.isPropertyDeclaration(parent) && parent.name === node) return false;
    if (ts.isGetAccessorDeclaration(parent) && parent.name === node) return false;
    if (ts.isSetAccessorDeclaration(parent) && parent.name === node) return false;
    if (ts.isVariableDeclaration(parent) && parent.name === node) return false;
    if (ts.isParameter(parent) && parent.name === node) return false;
    if (ts.isBindingElement(parent) && (parent.name === node || parent.propertyName === node)) return false;
    if (ts.isFunctionDeclaration(parent) && parent.name === node) return false;
    if (ts.isFunctionExpression(parent) && parent.name === node) return false;
    if (ts.isClassDeclaration(parent) && parent.name === node) return false;
    if (ts.isClassExpression(parent) && parent.name === node) return false;
    if (ts.isInterfaceDeclaration(parent) && parent.name === node) return false;
    if (ts.isTypeAliasDeclaration(parent) && parent.name === node) return false;
    if (ts.isEnumDeclaration(parent) && parent.name === node) return false;
    if (ts.isEnumMember(parent) && parent.name === node) return false;
    if (ts.isTypeParameterDeclaration(parent) && parent.name === node) return false;
    if (ts.isImportSpecifier(parent) || ts.isImportClause(parent) || ts.isNamespaceImport(parent)) return false;
    if (ts.isExportSpecifier(parent)) return false;
    if (ts.isModuleDeclaration(parent) && parent.name === node) return false;
    if (ts.isLabeledStatement(parent) && parent.label === node) return false;
    if (ts.isBreakOrContinueStatement(parent) && parent.label === node) return false;
    if (ts.isJsxAttribute(parent) && parent.name === node) return false;
    if (ts.isMetaProperty(parent)) return false;
    if (ts.isQualifiedName(parent) && parent.right === node) return false;
    // Lowercase JSX intrinsic elements like <div>, <span>, <svg>
    if (
      (ts.isJsxOpeningElement(parent) || ts.isJsxSelfClosingElement(parent) || ts.isJsxClosingElement(parent)) &&
      parent.tagName === node &&
      /^[a-z]/.test(node.text)
    ) {
      return false;
    }
    // Type-only positions: skip checking type references so external ambient types don't false-positive
    let curr: ts.Node | undefined = node;
    while (curr && curr !== sf) {
      if (ts.isTypeNode(curr) || ts.isTypeParameterDeclaration(curr) || ts.isHeritageClause(curr) && ts.isInterfaceDeclaration(curr.parent)) {
        return false;
      }
      curr = curr.parent;
    }
    // typeof foo is safe even when undeclared
    if (ts.isTypeOfExpression(parent)) return false;

    return true;
  };

  const refs: UndeclaredRef[] = [];
  const seenNames = new Set<string>();
  const scopeStack: Set<string>[] = [new Set<string>()];

  const visit = (node: ts.Node) => {
    let pushedScope = false;

    if (
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isConstructorDeclaration(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node)
    ) {
      const fnScope = new Set<string>();
      if ((ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) && node.name) {
        fnScope.add(node.name.text);
      }
      for (const p of node.parameters) collectBindingNames(p.name, fnScope);
      if (node.body && ts.isBlock(node.body)) {
        for (const s of node.body.statements) hoistIntoScope(s, fnScope, true);
        hoistNestedVars(node.body, fnScope);
      }
      scopeStack.push(fnScope);
      pushedScope = true;
    } else if (ts.isModuleBlock(node)) {
      const nsScope = new Set<string>();
      for (const s of node.statements) hoistIntoScope(s, nsScope, true);
      hoistNestedVars(node, nsScope);
      scopeStack.push(nsScope);
      pushedScope = true;
    } else if (ts.isBlock(node)) {
      const blockScope = new Set<string>();
      for (const s of node.statements) hoistIntoScope(s, blockScope, true);
      scopeStack.push(blockScope);
      pushedScope = true;
    } else if (ts.isCatchClause(node)) {
      const catchScope = new Set<string>();
      if (node.variableDeclaration) collectBindingNames(node.variableDeclaration.name, catchScope);
      scopeStack.push(catchScope);
      pushedScope = true;
    } else if (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) {
      const loopScope = new Set<string>();
      if (node.initializer && ts.isVariableDeclarationList(node.initializer)) {
        for (const d of node.initializer.declarations) collectBindingNames(d.name, loopScope);
      }
      scopeStack.push(loopScope);
      pushedScope = true;
    } else if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      const clsScope = new Set<string>();
      if (node.name) clsScope.add(node.name.text);
      scopeStack.push(clsScope);
      pushedScope = true;
    } else if (ts.isCaseBlock(node)) {
      const caseScope = new Set<string>();
      for (const cl of node.clauses) {
        for (const s of cl.statements) hoistIntoScope(s, caseScope, true);
      }
      scopeStack.push(caseScope);
      pushedScope = true;
    }

    if (ts.isIdentifier(node) && isReferenceIdentifier(node)) {
      const name = node.text;
      if (!isDeclaredInChain(name, scopeStack) && !seenNames.has(name)) {
        // Also ignore identifiers declared inside enclosing property shorthand check already handled
        seenNames.add(name);
        const lc = getLineCol(sf, node.getStart(sf));
        refs.push({ name, line: lc.line, column: lc.column });
      }
    }

    ts.forEachChild(node, visit);
    if (pushedScope) scopeStack.pop();
  };

  visit(sf);
  return refs;
}

function validatePythonSyntax(content: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const lines = content.split(/\r?\n/);
  const stack: Array<{ ch: string; line: number; col: number }> = [];
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

  let hasTabIndent = false;
  let hasSpaceIndent = false;
  let inTripleQuote: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const lineNum = i + 1;

    if (!inTripleQuote) {
      if (/^\t+\S/.test(raw)) hasTabIndent = true;
      else if (/^ +\S/.test(raw)) hasSpaceIndent = true;

      if (/^\t+ +|^\s*\t/.test(raw) && /^ +\t/.test(raw)) {
        issues.push({
          code: 'syntax',
          severity: 'error',
          line: lineNum,
          column: 1,
          message: 'Mixed tabs and spaces in Python indentation (TabError).',
          suggestion: 'Use consistent indentation (spaces or tabs) throughout the file.',
        });
      }
    }

    for (let j = 0; j < raw.length; j++) {
      const ch = raw[j];
      const tri = raw.slice(j, j + 3);
      if (inTripleQuote) {
        if (tri === inTripleQuote) {
          inTripleQuote = null;
          j += 2;
        }
        continue;
      }
      if (ch === '#') break;
      if (tri === '"""' || tri === "'''") {
        inTripleQuote = tri;
        j += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const quote = ch;
        j++;
        while (j < raw.length && raw[j] !== quote) {
          if (raw[j] === '\\') j++;
          j++;
        }
        if (j >= raw.length && !raw.endsWith('\\')) {
          issues.push({
            code: 'syntax',
            severity: 'error',
            line: lineNum,
            column: j,
            message: `Unterminated ${quote} string literal in Python.`,
          });
        }
        continue;
      }
      if (ch === '(' || ch === '[' || ch === '{') {
        stack.push({ ch, line: lineNum, col: j + 1 });
      } else if (ch === ')' || ch === ']' || ch === '}') {
        const top = stack.pop();
        if (!top || top.ch !== pairs[ch]) {
          issues.push({
            code: 'syntax',
            severity: 'error',
            line: lineNum,
            column: j + 1,
            message: `Unmatched closing "${ch}" delimiter in Python.`,
          });
        }
      }
    }

    if (!inTripleQuote && stack.length === 0) {
      const stripped = raw.replace(/#.*$/, '').trim();
      if (
        /^(?:(?:async\s+)?def\s+\w+\s*\([^)]*\)(?:\s*->\s*[^:]+)?|class\s+\w+(?:\([^)]*\))?|if\s+.+|elif\s+.+|else|for\s+.+|while\s+.+|try|except(?:\s+[^:]+)?|finally|with\s+.+)$/.test(
          stripped
        ) &&
        !stripped.endsWith(':') &&
        !stripped.endsWith('\\') &&
        !stripped.includes(':')
      ) {
        issues.push({
          code: 'syntax',
          severity: 'error',
          line: lineNum,
          column: Math.max(1, raw.length),
          message: `Missing trailing colon ":" on Python block header: ${stripped.slice(0, 60)}`,
        });
      }
    }
  }

  if (inTripleQuote) {
    issues.push({
      code: 'syntax',
      severity: 'error',
      line: lines.length,
      column: 1,
      message: `Unclosed triple-quoted string (${inTripleQuote}) in Python file.`,
    });
  }
  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    issues.push({
      code: 'syntax',
      severity: 'error',
      line: unclosed.line,
      column: unclosed.col,
      message: `Unclosed "${unclosed.ch}" delimiter in Python file.`,
    });
  }
  if (hasTabIndent && hasSpaceIndent && issues.length === 0) {
    issues.push({
      code: 'style_mismatch',
      severity: 'warning',
      line: 1,
      column: 1,
      message: 'File mixes tab-indented and space-indented Python lines.',
    });
  }

  return issues.slice(0, 20);
}

function validateJsonSyntax(content: string): ValidationIssue[] {
  try {
    JSON.parse(content);
    return [];
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid JSON syntax';
    const posMatch = msg.match(/position\s+(\d+)/i);
    let line = 1;
    let column = 1;
    if (posMatch) {
      const pos = Number(posMatch[1]);
      const slice = content.slice(0, pos);
      const split = slice.split(/\r?\n/);
      line = split.length;
      column = split[split.length - 1].length + 1;
    }
    return [{ code: 'syntax', severity: 'error', line, column, message: `JSON parse error: ${msg}` }];
  }
}

function validateHtmlSyntax(filePath: string, content: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  // Validate inline <script> blocks using TypeScript AST parser
  const scriptRegex = /<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi;
  for (const match of content.matchAll(scriptRegex)) {
    const attrs = match[1] || '';
    if (/type\s*=\s*['"](?:application\/json|application\/ld\+json|importmap)['"]/i.test(attrs)) {
      const jsonIssues = validateJsonSyntax(match[2]);
      issues.push(...jsonIssues);
      continue;
    }
    const baseLine = content.slice(0, match.index || 0).split(/\r?\n/).length - 1;
    const inlineIssues = validateJsTsSyntax(`${filePath}.inline.js`, match[2]);
    for (const iss of inlineIssues) {
      issues.push({ ...iss, line: iss.line + baseLine });
    }
  }
  return issues.slice(0, 15);
}

function validateCssSyntax(content: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const cleaned = content
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/"[^"\\]*(?:\\.[^"\\]*)*"|'[^'\\]*(?:\\.[^'\\]*)*'/g, (m) => m.replace(/[^\n]/g, ' '));
  let depth = 0;
  let lastOpenLine = 1;
  const lines = cleaned.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    for (let j = 0; j < lines[i].length; j++) {
      if (lines[i][j] === '{') {
        depth++;
        lastOpenLine = i + 1;
      } else if (lines[i][j] === '}') {
        depth--;
        if (depth < 0) {
          issues.push({
            code: 'syntax',
            severity: 'error',
            line: i + 1,
            column: j + 1,
            message: 'Unexpected closing brace "}" in CSS.',
          });
          depth = 0;
        }
      }
    }
  }
  if (depth > 0) {
    issues.push({
      code: 'syntax',
      severity: 'error',
      line: lastOpenLine,
      column: 1,
      message: `Unclosed CSS block (${depth} missing "}").`,
    });
  }
  return issues.slice(0, 10);
}

function validateJsTsSyntax(filePath: string, content: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const sf = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(filePath)
  );

  // Access real compiler parseDiagnostics
  const parseDiags = (sf as unknown as { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics || [];
  for (const diag of parseDiags.slice(0, 15)) {
    const pos = diag.start ?? 0;
    const lc = getLineCol(sf, pos);
    const message = ts.flattenDiagnosticMessageText(diag.messageText, ' ');
    issues.push({
      code: 'syntax',
      severity: 'error',
      line: lc.line,
      column: lc.column,
      message: `Syntax error (TS${diag.code}): ${message}`,
    });
  }

  // Check duplicate top-level const/let/function/class/import declarations
  const topDecls = new Map<string, number>();
  const registerTopDecl = (name: string, pos: number, isOverloadable: boolean) => {
    const lc = getLineCol(sf, pos);
    if (topDecls.has(name) && !isOverloadable) {
      issues.push({
        code: 'duplicate_declaration',
        severity: 'error',
        line: lc.line,
        column: lc.column,
        message: `Duplicate top-level identifier "${name}" (already declared on line ${topDecls.get(name)}).`,
      });
      return;
    }
    if (!topDecls.has(name)) topDecls.set(name, lc.line);
  };

  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && stmt.importClause) {
      if (stmt.importClause.name) registerTopDecl(stmt.importClause.name.text, stmt.getStart(sf), false);
      const nb = stmt.importClause.namedBindings;
      if (nb) {
        if (ts.isNamespaceImport(nb)) registerTopDecl(nb.name.text, nb.getStart(sf), false);
        else if (ts.isNamedImports(nb)) {
          for (const el of nb.elements) {
            registerTopDecl(el.name.text, el.getStart(sf), false);
          }
        }
      }
    } else if (ts.isVariableStatement(stmt)) {
      const isBlockScoped = (stmt.declarationList.flags & ts.NodeFlags.BlockScoped) !== 0;
      if (isBlockScoped) {
        for (const decl of stmt.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) {
            registerTopDecl(decl.name.text, decl.name.getStart(sf), false);
          }
        }
      }
    } else if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      registerTopDecl(stmt.name.text, stmt.name.getStart(sf), false);
    } else if (ts.isClassDeclaration(stmt) && stmt.name) {
      registerTopDecl(stmt.name.text, stmt.name.getStart(sf), false);
    }
  }

  // Also ensure TS/TSX transpiles cleanly without hidden syntax errors when parseDiagnostics was empty
  // Skip .d.ts declaration files because TypeScript emits no JS output for them (throws Debug Failure)
  const isDeclarationFile = /\.d\.[cm]?ts$/i.test(filePath);
  if (
    !isDeclarationFile &&
    parseDiags.length === 0 &&
    (TS_ONLY_EXT.test(filePath) || TSX_JSX_EXT.test(filePath))
  ) {
    try {
      const compilerOptions: ts.CompilerOptions = {
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.ESNext,
        ...(TSX_JSX_EXT.test(filePath) ? { jsx: ts.JsxEmit.Preserve } : {}),
      };
      const res = ts.transpileModule(content, {
        fileName: filePath,
        reportDiagnostics: true,
        compilerOptions,
      });
      for (const d of (res.diagnostics || []).slice(0, 5)) {
        if (d.category !== ts.DiagnosticCategory.Error) continue;
        if (d.code >= 5000 && d.code < 7000) continue;
        const pos = d.start ?? 0;
        const lc = getLineCol(sf, pos);
        const message = ts.flattenDiagnosticMessageText(d.messageText, ' ');
        issues.push({
          code: 'syntax',
          severity: 'error',
          line: lc.line,
          column: lc.column,
          message: `Compile error (TS${d.code}): ${message}`,
        });
      }
    } catch {
      // Rely on parseDiagnostics above if transpileModule fails on an unusual ambient file
    }
  }

  return issues.slice(0, 20);
}

/**
 * Real multi-language syntax validator for JS, JSX, TS, TSX, JSON, Python, HTML, and CSS.
 */
export function validateFileSyntax(filePath: string, content: string): ValidationIssue[] {
  const lower = filePath.toLowerCase();
  if (JS_TS_EXT.test(lower)) return validateJsTsSyntax(filePath, content);
  if (lower.endsWith('.json')) return validateJsonSyntax(content);
  if (lower.endsWith('.py')) return validatePythonSyntax(content);
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return validateHtmlSyntax(filePath, content);
  if (lower.endsWith('.css') || lower.endsWith('.scss')) return validateCssSyntax(content);
  return [];
}

function getPackageName(specifier: string): string {
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier;
  }
  return specifier.split('/')[0];
}

function extractInstalledPackages(packageJsonRaw?: string | null): Set<string> | null {
  if (!packageJsonRaw) return null;
  try {
    const parsed = JSON.parse(packageJsonRaw) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
    };
    const set = new Set<string>();
    for (const group of [
      parsed.dependencies,
      parsed.devDependencies,
      parsed.peerDependencies,
      parsed.optionalDependencies,
    ]) {
      if (!group || typeof group !== 'object') continue;
      for (const pkg of Object.keys(group)) {
        set.add(pkg);
      }
    }
    return set;
  } catch {
    return null;
  }
}

/**
 * Validates a proposed patch against the entire repository:
 * AST syntax, duplicate declarations, newly introduced undeclared variables,
 * relative/alias imports, named exports in sibling files, package.json deps,
 * reverse-dependent export contracts, and static security/bug regressions.
 */
export function validateRepoConsistency(input: RepoValidationInput): RepoValidationReport {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const checksRun: string[] = [];

  const codeStyle = detectCodeStyle(input.originalContent);
  const allPathsSet = new Set(input.allRepoPaths || []);
  const pathAliases = parseTsconfigPathAliases(input.tsconfigJsonContent);
  const installedPackages = extractInstalledPackages(input.packageJsonContent);
  const importedFiles = input.importedFiles || {};
  const dependentFiles = input.dependentFiles || {};

  // 1. Truncation guard
  if (
    input.originalContent.length >= 400 &&
    input.proposedContent.length < input.originalContent.length * 0.45
  ) {
    errors.push({
      code: 'truncation_risk',
      severity: 'error',
      line: 1,
      column: 1,
      message: `Proposed file shrank drastically (${input.originalContent.length} -> ${input.proposedContent.length} chars).`,
      suggestion: 'Preserve all existing code outside the targeted fix.',
    });
  }

  // 2. AST Syntax & Compile check
  checksRun.push('Syntax & AST compilation check');
  const syntaxIssues = validateFileSyntax(input.filePath, input.proposedContent);
  errors.push(...syntaxIssues.filter((i) => i.severity === 'error'));
  warnings.push(...syntaxIssues.filter((i) => i.severity === 'warning'));
  const syntaxPassed = syntaxIssues.filter((i) => i.severity === 'error').length === 0;

  // 3. Newly introduced undeclared variable / identifier check (JS/TS/JSX/TSX)
  let variablesVerified = true;
  if (JS_TS_EXT.test(input.filePath)) {
    checksRun.push('Variables & undeclared identifiers check');
    const origUndeclared = new Set(
      findUndeclaredIdentifiers(input.filePath, input.originalContent).map((r) => r.name)
    );
    const nextUndeclared = findUndeclaredIdentifiers(input.filePath, input.proposedContent);
    for (const ref of nextUndeclared) {
      if (!origUndeclared.has(ref.name)) {
        variablesVerified = false;
        errors.push({
          code: 'undefined_variable',
          severity: 'error',
          line: ref.line,
          column: ref.column,
          message: `Undefined identifier "${ref.name}" is used without being declared or imported.`,
          suggestion: `Import "${ref.name}" from the appropriate module or declare it before use.`,
        });
      }
    }
  }

  // 4. Import paths, named exports, and package.json dependency check
  let importsVerified = true;
  if (JS_TS_EXT.test(input.filePath)) {
    checksRun.push('Cross-repo imports & dependencies check');
    const origImportList = extractImportsDetailed(input.filePath, input.originalContent);
    const origImports = new Set(origImportList.map((i) => i.specifier));
    const origNamedBySpec = new Map<string, Set<string>>();
    for (const oi of origImportList) {
      const s = origNamedBySpec.get(oi.specifier) ?? new Set<string>();
      for (const n of oi.named) s.add(n);
      origNamedBySpec.set(oi.specifier, s);
    }
    const proposedImports = extractImportsDetailed(input.filePath, input.proposedContent);

    for (const imp of proposedImports) {
      if (imp.isRelative || imp.isAlias) {
        if (allPathsSet.size > 0) {
          const resolved = resolveRepoImportPath(
            input.filePath,
            imp.specifier,
            allPathsSet,
            pathAliases
          );
          if (!resolved) {
            // Only error if newly introduced or if file isn't a generated asset/type
            const isNew = !origImports.has(imp.specifier);
            const issue: ValidationIssue = {
              code: 'missing_import_file',
              severity: isNew ? 'error' : 'warning',
              line: imp.line,
              column: 1,
              message: `Import "${imp.specifier}" does not match any file in this repository.`,
              suggestion: 'Verify the relative path or alias matches a real file in the repo.',
            };
            if (isNew) {
              importsVerified = false;
              errors.push(issue);
            } else {
              warnings.push(issue);
            }
          } else if (importedFiles[resolved] && imp.named.length > 0 && !imp.isTypeOnly) {
            const targetExports = extractExports(resolved, importedFiles[resolved]);
            if (!targetExports.hasStarReExport) {
              const exportedSet = new Set(targetExports.named);
              const prevNamed = origNamedBySpec.get(imp.specifier);
              for (const sym of imp.named) {
                if (!exportedSet.has(sym)) {
                  const isNewNamed = !prevNamed || !prevNamed.has(sym);
                  const issue: ValidationIssue = {
                    code: 'missing_named_export',
                    severity: isNewNamed ? 'error' : 'warning',
                    line: imp.line,
                    column: 1,
                    message: `"${sym}" is not exported by "${resolved}" (imported via "${imp.specifier}").`,
                    suggestion:
                      targetExports.named.length > 0
                        ? `Available exports from ${resolved}: ${targetExports.named.slice(0, 10).join(', ')}`
                        : `Check ${resolved} to verify exported names.`,
                  };
                  if (isNewNamed) {
                    importsVerified = false;
                    errors.push(issue);
                  } else {
                    warnings.push(issue);
                  }
                }
              }
            }
          }
        }
      } else if (!imp.isTypeOnly && installedPackages) {
        const cleanSpec = imp.specifier.replace(/^node:/, '');
        const pkgName = getPackageName(cleanSpec);
        if (
          !NODE_BUILTINS.has(pkgName) &&
          !installedPackages.has(pkgName) &&
          !installedPackages.has(`@types/${pkgName.replace(/^@/, '').replace('/', '__')}`) &&
          !imp.specifier.startsWith('node:')
        ) {
          const isNew = !origImports.has(imp.specifier);
          if (isNew) {
            importsVerified = false;
            errors.push({
              code: 'missing_dependency',
              severity: 'error',
              line: imp.line,
              column: 1,
              message: `Added import "${imp.specifier}" references package "${pkgName}" which is not installed in package.json.`,
              suggestion: `Avoid introducing uninstalled packages; use existing dependencies or native APIs.`,
            });
          }
        }
      }
    }
  }

  // 5. Reverse-dependent export contract check
  let exportsPreserved = true;
  if (JS_TS_EXT.test(input.filePath) || input.filePath.toLowerCase().endsWith('.py')) {
    checksRun.push('Repo-wide export contract check');
    const origExports = extractExports(input.filePath, input.originalContent);
    const nextExports = extractExports(input.filePath, input.proposedContent);
    const nextNamedSet = new Set(nextExports.named);
    const removedNamed = origExports.named.filter((n) => !nextNamedSet.has(n));
    const removedDefault = origExports.hasDefault && !nextExports.hasDefault;

    if (removedNamed.length > 0 || removedDefault) {
      for (const [depPath, depContent] of Object.entries(dependentFiles)) {
        const depImports = extractImportsDetailed(depPath, depContent);
        for (const imp of depImports) {
          if (!imp.isRelative && !imp.isAlias) continue;
          const resolved = resolveRepoImportPath(depPath, imp.specifier, allPathsSet, pathAliases);
          if (resolved !== input.filePath) continue;

          if (removedDefault && imp.defaultName) {
            exportsPreserved = false;
            errors.push({
              code: 'breaking_export_change',
              severity: 'error',
              line: 1,
              column: 1,
              message: `Removed default export which is still imported by "${depPath}" (line ${imp.line}).`,
              suggestion: 'Restore the default export to avoid breaking callers across the repository.',
            });
          }
          for (const sym of imp.named) {
            if (removedNamed.includes(sym)) {
              exportsPreserved = false;
              errors.push({
                code: 'breaking_export_change',
                severity: 'error',
                line: 1,
                column: 1,
                message: `Removed/renamed export "${sym}" which is still imported by "${depPath}" (line ${imp.line}).`,
                suggestion: `Keep export "${sym}" intact or preserve backwards compatibility.`,
              });
            }
          }
        }
      }
      if (exportsPreserved && removedNamed.length > 0) {
        warnings.push({
          code: 'breaking_export_change',
          severity: 'warning',
          line: 1,
          column: 1,
          message: `Export(s) removed compared to original file: ${removedNamed.slice(0, 6).join(', ')}.`,
        });
      }
    }
  }

  // 6. Production hygiene / placeholder / truncation-comment guard
  checksRun.push('Production hygiene & completeness check');
  const placeholderIssues = findNewPlaceholderIssues(
    input.filePath,
    input.originalContent,
    input.proposedContent
  );
  errors.push(...placeholderIssues.filter((i) => i.severity === 'error'));
  warnings.push(...placeholderIssues.filter((i) => i.severity === 'warning'));

  // 6b. Module format (ESM vs CommonJS), React directive order, and SSR browser-global checks
  if (JS_TS_EXT.test(input.filePath)) {
    checksRun.push('Module format & framework runtime check');
    const runtimeIssues = findRuntimeCompatibilityIssues({
      filePath: input.filePath,
      originalContent: input.originalContent,
      proposedContent: input.proposedContent,
      moduleFormat: input.moduleFormat,
      packageJsonContent: input.packageJsonContent,
    });
    errors.push(...runtimeIssues.filter((i) => i.severity === 'error'));
    warnings.push(...runtimeIssues.filter((i) => i.severity === 'warning'));
  }

  // 6c. Deployment & production readiness guards (Next.js App Router / client hooks / route exports)
  const deploymentChecks: string[] = [];
  if (JS_TS_EXT.test(input.filePath)) {
    deploymentChecks.push('Module system (ESM/CommonJS) consistency check');
    deploymentChecks.push('Directive order & SSR browser-global check');
    const rscIssues = findNextAppBuildIssues(input.filePath, input.originalContent, input.proposedContent);
    errors.push(...rscIssues.filter((i) => i.severity === 'error'));
    warnings.push(...rscIssues.filter((i) => i.severity === 'warning'));
    if (/(?:^|\/)app\//i.test(input.filePath)) {
      deploymentChecks.push('Next.js App Router production build & route export check');
    }
  } else if (/^(?:license|readme\.md|contributing\.md|security\.md|\.env\.example)$/i.test(input.filePath.split('/').pop() || '')) {
    deploymentChecks.push('Generated documentation & license completeness check');
  }

  // 7. Real in-memory cross-file TypeScript type-check across the ENTIRE repository (baseline vs patched diff)
  let typeCheckPassed = true;
  let typeCheckRan = false;
  if (
    JS_TS_EXT.test(input.filePath) &&
    syntaxPassed &&
    !/\.d\.[cm]?ts$/i.test(input.filePath) &&
    (Object.keys(importedFiles).length > 0 ||
      Object.keys(dependentFiles).length > 0 ||
      (input.allRepoFiles && Object.keys(input.allRepoFiles).length > 0) ||
      TS_ONLY_EXT.test(input.filePath))
  ) {
    const tcResult = runCrossFileTypeCheckDiff({
      filePath: input.filePath,
      originalContent: input.originalContent,
      proposedContent: input.proposedContent,
      allRepoFiles: input.allRepoFiles,
      importedFiles,
      dependentFiles,
      allRepoPaths: input.allRepoPaths || [],
      tsconfigJsonContent: input.tsconfigJsonContent,
    });
    if (tcResult.ran) {
      typeCheckRan = true;
      checksRun.push(
        `Cross-file TypeScript build check (${tcResult.filesChecked} file(s))`
      );
      if (tcResult.newErrors.length > 0) {
        typeCheckPassed = false;
        errors.push(...tcResult.newErrors);
      }
    }
  }

  // 8. Re-scan with static rules to verify original issue is fixed & no new high/critical issues introduced
  checksRun.push('Security & regression static re-scan');
  const origFindings = scanFileContent(input.filePath, input.originalContent);
  const nextFindings = scanFileContent(input.filePath, input.proposedContent);

  let originalIssueResolved = true;
  if (input.findingRuleId && !input.findingRuleId.startsWith('deep-ai-')) {
    const targetLine = input.findingLineStart || 1;
    const stillPresent = nextFindings.find(
      (f) =>
        f.ruleId === input.findingRuleId &&
        Math.abs(f.lineStart - targetLine) <= 8
    );
    if (stillPresent) {
      originalIssueResolved = false;
      errors.push({
        code: 'issue_unresolved',
        severity: 'error',
        file: input.filePath,
        line: stillPresent.lineStart,
        column: 1,
        message: `Original issue (${input.findingRuleId}) still matches line ${stillPresent.lineStart}: ${stillPresent.title}.`,
        suggestion: stillPresent.suggestedFix,
      });
    }
  }

  const origRuleCounts = new Map<string, number>();
  const origLinesByRule = new Map<string, Set<number>>();
  for (const f of origFindings) {
    origRuleCounts.set(f.ruleId, (origRuleCounts.get(f.ruleId) || 0) + 1);
    const set = origLinesByRule.get(f.ruleId) || new Set<number>();
    set.add(f.lineStart);
    origLinesByRule.set(f.ruleId, set);
  }
  const nextRuleCounts = new Map<string, number>();
  for (const f of nextFindings) {
    nextRuleCounts.set(f.ruleId, (nextRuleCounts.get(f.ruleId) || 0) + 1);
  }
  let hasNewSecurityRegression = false;
  for (const [ruleId, count] of nextRuleCounts.entries()) {
    const prevCount = origRuleCounts.get(ruleId) || 0;
    if (count > prevCount) {
      const prevLines = origLinesByRule.get(ruleId) || new Set<number>();
      const sample =
        nextFindings.find((f) => f.ruleId === ruleId && !prevLines.has(f.lineStart)) ||
        nextFindings.find((f) => f.ruleId === ruleId);
      if (sample && (sample.severity === 'critical' || sample.severity === 'high')) {
        hasNewSecurityRegression = true;
        errors.push({
          code: 'new_security_regression',
          severity: 'error',
          file: input.filePath,
          line: sample.lineStart,
          column: 1,
          message: `Patch introduced a new ${sample.severity} issue: ${sample.title} (line ${sample.lineStart}).`,
          suggestion: sample.suggestedFix,
        });
      } else if (sample && sample.severity === 'medium') {
        warnings.push({
          code: 'new_security_regression',
          severity: 'warning',
          file: input.filePath,
          line: sample.lineStart,
          column: 1,
          message: `Patch introduced a new medium safety issue: ${sample.title} (line ${sample.lineStart}).`,
          suggestion: sample.suggestedFix,
        });
      }
    }
  }
  if (!hasNewSecurityRegression) {
    deploymentChecks.push('Production security & regression check');
  }

  return {
    valid: errors.length === 0,
    syntaxPassed,
    variablesVerified,
    importsVerified,
    exportsPreserved,
    typeCheckPassed,
    typeCheckRan,
    originalIssueResolved,
    errors: errors.slice(0, 25),
    warnings: warnings.slice(0, 15),
    checksRun,
    codeStyle,
    repoFilesIndexed: allPathsSet.size,
    importedFilesChecked: Object.keys(importedFiles).length,
    dependentFilesChecked: Object.keys(dependentFiles).length,
    relatedFilesRead: input.relatedFilesRead || [],
    buildScripts: input.buildScripts || {},
    ciWorkflowsDetected: input.ciWorkflowsDetected || [],
    deploymentReady:
      errors.length === 0 &&
      originalIssueResolved &&
      !hasNewSecurityRegression &&
      (!typeCheckRan || typeCheckPassed),
    deploymentChecks,
  };
}

function findNewPlaceholderIssues(
  filePath: string,
  originalContent: string,
  proposedContent: string
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const origLines = new Set(originalContent.split(/\r?\n/).map((l) => l.trim()));
  const nextLines = proposedContent.split(/\r?\n/);

  const placeholderPatterns: Array<{
    re: RegExp;
    severity: ValidationSeverity;
    message: string;
    suggestion: string;
  }> = [
    {
      re: /^\s*(?:\/\/|#|\/\*|\*)\s*\.\.\.\s*(?:rest of|existing|remaining|previous|unchanged|same|other)\b/i,
      severity: 'error',
      message: 'Patch contains an ellipsis placeholder comment that omits existing code.',
      suggestion: 'Keep all original lines intact; never replace code with "// ... existing code ...".',
    },
    {
      re: /^\s*debugger\s*;?\s*$/,
      severity: 'error',
      message: 'Patch introduces a stray "debugger" statement.',
      suggestion: 'Remove the debugger statement before pushing to production.',
    },
    {
      re: /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/,
      severity: 'warning',
      message: 'Patch introduces an empty catch {} block that silently swallows errors.',
      suggestion: 'Handle, rethrow, or explicitly document why the error is ignored.',
    },
    {
      re: /(?:\/\/|#)\s*(?:TODO|FIXME):\s*(?:implement|add later|placeholder|replace this)/i,
      severity: 'error',
      message: 'Patch introduces an unfinished TODO/placeholder stub instead of a complete fix.',
      suggestion: 'Implement the complete working fix before opening a Pull Request.',
    },
  ];

  for (let i = 0; i < nextLines.length; i++) {
    const line = nextLines[i];
    const trimmed = line.trim();
    if (!trimmed || origLines.has(trimmed)) continue;
    for (const pat of placeholderPatterns) {
      if (pat.re.test(line)) {
        issues.push({
          code: 'placeholder_code',
          severity: pat.severity,
          file: filePath,
          line: i + 1,
          column: 1,
          message: pat.message,
          suggestion: pat.suggestion,
        });
        break;
      }
    }
  }

  // Guard generated or updated documentation & license files against empty output or unfilled template placeholders
  const normalizedPath = filePath.replace(/\\/g, '/').toLowerCase();
  const baseLower = (normalizedPath.split('/').pop() || '');
  const isDocOrLicense =
    /^(?:license(?:\.(?:md|txt))?|copying(?:\.(?:md|txt))?|readme(?:\.(?:md|txt))?|contributing(?:\.md)?|security(?:\.md)?|changelog(?:\.md)?|code_of_conduct(?:\.md)?|architecture(?:\.md)?|\.env\.example)$/i.test(
      baseLower
    ) || /(?:^|\/)docs\/[^/]+\.md$/i.test(normalizedPath);

  if (isDocOrLicense) {
    const minChars = baseLower === '.env.example' ? 12 : 40;
    if (proposedContent.trim().length < minChars) {
      issues.push({
        code: 'placeholder_code',
        severity: 'error',
        file: filePath,
        line: 1,
        column: 1,
        message: `Generated ${filePath} file is empty or incomplete.`,
        suggestion:
          'Generate the full repository documentation or license content using real owner and codebase details.',
      });
    }
    const templatePlaceholderRe =
      /\[(year|yyyy|fullname|full name|name of copyright owner|your name|your-username|username|owner name|email|repo-?url|project-?name|insert [^\]]+)\]|<(?:your-?name|your-?email|owner|year|email|username|repo-?url|project-?name)>|\bTODO:\s*fill\b/i;
    for (let i = 0; i < nextLines.length; i++) {
      const m = nextLines[i].match(templatePlaceholderRe);
      if (m) {
        issues.push({
          code: 'placeholder_code',
          severity: 'error',
          file: filePath,
          line: i + 1,
          column: 1,
          message: `Unfilled documentation/license template placeholder "${m[0]}" found.`,
          suggestion:
            'Replace every placeholder with the real GitHub owner name, email/profile link, current year, and repository details.',
        });
        break;
      }
    }
  }

  return issues.slice(0, 8);
}

function findNextAppBuildIssues(
  filePath: string,
  originalContent: string,
  proposedContent: string
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const isNextAppFile =
    /(?:^|\/)app\/.+\.(?:tsx|jsx|ts|js)$/i.test(filePath) &&
    !/(?:^|\/)app\/api\//i.test(filePath) &&
    !/(?:^|\/)(?:__tests__|tests?|spec)\//i.test(filePath);

  if (isNextAppFile) {
    const hasTopClientDirective = (text: string) =>
      /^\s*['"]use client['"];?/m.test(text.split(/\r?\n/).slice(0, 12).join('\n'));
    const nextIsClient = hasTopClientDirective(proposedContent);
    const hookRe =
      /\b(useState|useEffect|useReducer|useContext|useRef|useCallback|useMemo|useRouter|usePathname|useSearchParams)\s*\(/;
    const origHasHook = hookRe.test(originalContent);
    const nextHookMatch = proposedContent.match(hookRe);

    if (!nextIsClient && nextHookMatch && !origHasHook) {
      const line = proposedContent.slice(0, nextHookMatch.index || 0).split(/\r?\n/).length;
      issues.push({
        code: 'directive_misplaced',
        severity: 'error',
        file: filePath,
        line,
        column: 1,
        message: `Used React Client Hook "${nextHookMatch[1]}()" inside a Server Component without "use client".`,
        suggestion: 'Add "use client"; on line 1 or move the hook into a separate client component.',
      });
    }

    if (nextIsClient) {
      const serverOnlyImportRe =
        /^\s*import\s+[\s\S]*?from\s+['"](?:next\/headers|server-only|(?:node:)?(?:fs|fs\/promises|child_process|net|tls|dns))['"]/m;
      const origHadServerImport = serverOnlyImportRe.test(originalContent);
      const nextServerImport = proposedContent.match(serverOnlyImportRe);
      if (nextServerImport && !origHadServerImport) {
        const line = proposedContent.slice(0, nextServerImport.index || 0).split(/\r?\n/).length;
        issues.push({
          code: 'module_mismatch',
          severity: 'error',
          file: filePath,
          line,
          column: 1,
          message: `Imported a server-only module inside a "use client" component, which breaks Next.js production builds.`,
          suggestion: 'Move server-only logic into a Server Component or API route handler.',
        });
      }

      const metadataExportRe = /^\s*export\s+(?:const\s+metadata\b|async\s+function\s+generateMetadata\b|function\s+generateMetadata\b)/m;
      const origHadMetadata = metadataExportRe.test(originalContent);
      const nextMetadata = proposedContent.match(metadataExportRe);
      if (nextMetadata && !origHadMetadata) {
        const line = proposedContent.slice(0, nextMetadata.index || 0).split(/\r?\n/).length;
        issues.push({
          code: 'style_mismatch',
          severity: 'error',
          file: filePath,
          line,
          column: 1,
          message: 'Exported Next.js metadata/generateMetadata from a "use client" file, which fails production builds.',
          suggestion: 'Keep metadata exports in a Server Component layout/page and isolate interactive UI in a child client component.',
        });
      }

      const asyncDefaultRe = /^\s*export\s+default\s+async\s+function\b/m;
      const origHadAsyncDefault = asyncDefaultRe.test(originalContent);
      const nextAsyncDefault = proposedContent.match(asyncDefaultRe);
      if (nextAsyncDefault && !origHadAsyncDefault) {
        const line = proposedContent.slice(0, nextAsyncDefault.index || 0).split(/\r?\n/).length;
        issues.push({
          code: 'directive_misplaced',
          severity: 'error',
          file: filePath,
          line,
          column: 1,
          message: 'Client Component default export cannot be an async function in React/Next.js production builds.',
          suggestion: 'Remove async from the Client Component or fetch data inside a Server Component wrapper.',
        });
      }
    }
  }

  // Next.js App Router route handler export validation (only HTTP methods + route segment config exports allowed)
  if (/(?:^|\/)app\/api\/.+\/route\.[jt]sx?$/i.test(filePath)) {
    const allowedRouteExports = new Set([
      'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS',
      'dynamic', 'dynamicParams', 'revalidate', 'fetchCache', 'runtime',
      'preferredRegion', 'maxDuration', 'generateStaticParams',
    ]);
    const origNamed = new Set(extractExports(filePath, originalContent).named);
    const nextExports = extractExports(filePath, proposedContent);
    for (const sym of nextExports.named) {
      if (!allowedRouteExports.has(sym) && !origNamed.has(sym)) {
        issues.push({
          code: 'style_mismatch',
          severity: 'error',
          file: filePath,
          line: 1,
          column: 1,
          message: `Invalid Next.js Route export "${sym}" in ${filePath}. Non-handler exports fail Next.js production builds.`,
          suggestion: 'Keep shared helpers unexported or move them into /lib/* and export only HTTP methods (GET/POST/etc.).',
        });
        break;
      }
    }
  }

  return issues.slice(0, 6);
}

function findRuntimeCompatibilityIssues(params: {
  filePath: string;
  originalContent: string;
  proposedContent: string;
  moduleFormat?: 'esm' | 'commonjs' | 'unknown';
  packageJsonContent?: string | null;
}): ValidationIssue[] {
  const { filePath, originalContent, proposedContent, moduleFormat, packageJsonContent } = params;
  const issues: ValidationIssue[] = [];
  const lower = filePath.toLowerCase();

  const effectiveModuleFormat: 'esm' | 'commonjs' | 'unknown' = (() => {
    if (/\.(?:mjs|mts)$/i.test(lower)) return 'esm';
    if (/\.(?:cjs|cts)$/i.test(lower)) return 'commonjs';
    if (moduleFormat && moduleFormat !== 'unknown') return moduleFormat;
    if (packageJsonContent) {
      try {
        const parsed = JSON.parse(packageJsonContent) as { type?: string };
        if (parsed.type === 'module') return 'esm';
        if (parsed.type === 'commonjs') return 'commonjs';
      } catch {
        // ignore
      }
    }
    return 'unknown';
  })();

  const origHasEsm = /^\s*(?:import\s+[\s\S]*?\sfrom\s+['"]|export\s+(?:default|const|let|var|function|class|type|interface|\{))/m.test(
    originalContent
  );
  const origHasCjs = /\b(?:module\.exports\s*=|exports\.[A-Za-z_$]|require\s*\(\s*['"])/.test(
    originalContent
  );

  // Detect introducing CommonJS require()/module.exports into pure ESM files
  if (
    !/\.tsx?$/i.test(lower) &&
    (effectiveModuleFormat === 'esm' || (origHasEsm && !origHasCjs))
  ) {
    const cjsMatch = proposedContent.match(
      /^(?!\s*\/\/).*?\b(module\.exports\s*=|require\s*\(\s*['"][^'"]+['"]\s*\))/m
    );
    if (cjsMatch && !originalContent.includes(cjsMatch[1])) {
      const line = proposedContent.slice(0, cjsMatch.index || 0).split(/\r?\n/).length;
      issues.push({
        code: 'module_mismatch',
        severity: 'error',
        file: filePath,
        line,
        column: 1,
        message: `Introduced CommonJS "${cjsMatch[1]}" inside an ES Module file.`,
        suggestion: 'Use ES module import/export syntax matching the rest of this repository.',
      });
    }
  }

  // Detect introducing ESM import/export into pure CommonJS files (.cjs/.js with package type commonjs)
  if (
    !/\.(?:ts|tsx|jsx)$/i.test(lower) &&
    (effectiveModuleFormat === 'commonjs' || (origHasCjs && !origHasEsm))
  ) {
    const esmMatch = proposedContent.match(/^\s*(import\s+(?:[\w*{},\s]+from\s+)?['"][^'"]+['"]|export\s+(?:default\b|const\b|let\b|function\b|class\b|\{))/m);
    if (esmMatch && !origHasEsm) {
      const line = proposedContent.slice(0, esmMatch.index || 0).split(/\r?\n/).length;
      issues.push({
        code: 'module_mismatch',
        severity: 'error',
        file: filePath,
        line,
        column: 1,
        message: `Introduced ES Module syntax "${esmMatch[1].trim()}" inside a CommonJS file.`,
        suggestion: 'Use require() and module.exports to match this file and package.json configuration.',
      });
    }
  }

  // Preserve Next.js / React 'use client' and 'use server' directive position at top of file
  const getLeadingDirective = (text: string): { directive: string; lineIndex: number } | null => {
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < Math.min(lines.length, 30); i++) {
      const trimmed = lines[i].trim();
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) {
        continue;
      }
      if (/^['"]use (?:client|server)['"];?$/.test(trimmed)) {
        return { directive: trimmed.replace(/[;'"]/g, ''), lineIndex: i };
      }
      return null;
    }
    return null;
  };

  const origDirective = getLeadingDirective(originalContent);
  const nextDirective = getLeadingDirective(proposedContent);
  if (origDirective && !nextDirective) {
    const relocated = proposedContent.match(/^\s*['"]use (?:client|server)['"];?/m);
    const line = relocated ? proposedContent.slice(0, relocated.index || 0).split(/\r?\n/).length : 1;
    issues.push({
      code: 'directive_misplaced',
      severity: 'error',
      file: filePath,
      line,
      column: 1,
      message: `Original "${origDirective.directive}" directive was removed or moved below imports/statements.`,
      suggestion: `Keep "${origDirective.directive}"; as the very first statement in ${filePath}.`,
    });
  }

  // Catch newly introduced unguarded browser globals inside Next.js App Router Server Components
  const isNextAppFile =
    /(?:^|\/)app\/.+\.(?:tsx|jsx|ts|js)$/i.test(filePath) &&
    !/(?:^|\/)app\/api\//i.test(filePath);
  if (isNextAppFile && !nextDirective && !origDirective) {
    const origHasBrowserGlobal = /\b(?:window|document|localStorage|sessionStorage)\b/.test(originalContent);
    const nextMatch = proposedContent.match(/\b(window|document|localStorage|sessionStorage)\b\s*\./);
    if (nextMatch && !origHasBrowserGlobal) {
      const line = proposedContent.slice(0, nextMatch.index || 0).split(/\r?\n/).length;
      issues.push({
        code: 'ssr_browser_global',
        severity: 'error',
        file: filePath,
        line,
        column: 1,
        message: `Used browser global "${nextMatch[1]}" inside a Server Component without "use client" or typeof window guard.`,
        suggestion: `Either add "use client" at line 1 or guard with typeof window !== "undefined".`,
      });
    }
  }

  return issues.slice(0, 8);
}

const IGNORED_ENV_TS_CODES = new Set([
  2307, // Cannot find module (handled by repo import & package.json validators)
  2304, // Cannot find name (external globals / ambient libs — handled by AST scope validator)
  2318, // Cannot find global type
  2552, // Cannot find name ... did you mean
  2580, // Cannot find name 'process'/'require'
  2581, // Cannot find name '$'
  2582, // Cannot find name 'describe'/'it'
  2584, // Cannot find name 'console'
  2591, // Cannot find name 'Buffer'
  2592, // Cannot find name 'require'
  2593, // Cannot find name 'test'
  2688, // Cannot find type definition file
  2691, // An import path cannot end with a '.ts' extension
  2792, // Cannot find module under node module resolution
  5095, // Option bundler requires module preserve/esnext
  5097, // An import path can only end with a '.ts' extension when allowImportingTsExtensions
  7016, // Could not find declaration file for module
  7026, // JSX element implicitly has type 'any' (missing @types/react)
  17004, // Cannot use JSX unless --jsx flag is provided
]);

// High-signal real cross-file build/logic/type errors we strictly catch
const STRICT_BUILD_TS_CODES = new Set([
  1117, // Duplicate object literal property
  2305, // Module has no exported member
  2322, // Type X is not assignable to type Y
  2339, // Property X does not exist on type Y
  2345, // Argument type mismatch
  2349, // Expression is not callable
  2353, // Unknown property in object literal
  2355, // Missing return value
  2365, // Operator cannot be applied
  2366, // Function lacks ending return statement
  2367, // Unintentional comparison (no overlap)
  2393, // Duplicate function implementation
  2416, // Property in derived type not assignable
  2420, // Class incorrectly implements interface
  2451, // Cannot redeclare block-scoped variable
  2531, // Object is possibly null
  2532, // Object is possibly undefined
  2551, // Property does not exist (typo suggestion)
  2554, // Expected N arguments, got M
  2555, // Expected at least N arguments
  2613, // Module has no default export
  2614, // Module has no exported member
  2722, // Cannot invoke possibly undefined
  2739, // Type missing properties from target
  2740, // Type missing properties from target
  2741, // Property missing in type
  2769, // No overload matches this call
  2794, // Expected argument in Promise resolve
  2801, // Promise condition always truthy (missing await!)
  18047, // X is possibly null
  18048, // X is possibly undefined
]);

function parseTsconfigCompilerOptions(tsconfigRaw?: string | null): ts.CompilerOptions {
  const defaults: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    allowJs: true,
    checkJs: false,
    strict: true,
    esModuleInterop: true,
    allowSyntheticDefaultImports: true,
    resolveJsonModule: true,
    skipLibCheck: true,
    noEmit: true,
    isolatedModules: true,
  };
  if (!tsconfigRaw) return defaults;
  try {
    const cleaned = tsconfigRaw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
      .replace(/,\s*([}\]])/g, '$1');
    const parsed = JSON.parse(cleaned) as {
      compilerOptions?: Record<string, unknown>;
    };
    const co = parsed?.compilerOptions || {};
    const out: ts.CompilerOptions = { ...defaults };
    if (typeof co.strict === 'boolean') out.strict = co.strict;
    if (typeof co.strictNullChecks === 'boolean') out.strictNullChecks = co.strictNullChecks;
    if (typeof co.noImplicitAny === 'boolean') out.noImplicitAny = co.noImplicitAny;
    if (typeof co.checkJs === 'boolean') out.checkJs = co.checkJs;
    if (typeof co.allowJs === 'boolean') out.allowJs = co.allowJs;
    if (typeof co.baseUrl === 'string') out.baseUrl = co.baseUrl;
    if (co.paths && typeof co.paths === 'object') {
      out.paths = co.paths as ts.MapLike<string[]>;
    }
    return out;
  } catch {
    return defaults;
  }
}

function collectProgramDiagnostics(params: {
  rootFiles: string[];
  virtualFiles: Map<string, string>;
  allPathsSet: Set<string>;
  pathAliases: Record<string, string[]>;
  compilerOptions: ts.CompilerOptions;
  checkFileSet: Set<string>;
}): Array<{ file: string; line: number; column: number; code: number; message: string; sig: string }> {
  const { rootFiles, virtualFiles, allPathsSet, pathAliases, compilerOptions, checkFileSet } = params;
  const virtualPrefix = '/__drcode_virtual__/';

  const toVirtual = (p: string) =>
    p.startsWith(virtualPrefix) ? p : `${virtualPrefix}${p.replace(/^\/+/, '')}`;
  const fromVirtual = (p: string) =>
    p.startsWith(virtualPrefix) ? p.slice(virtualPrefix.length) : p;

  const defaultLibPath = ts.getDefaultLibFilePath(compilerOptions);
  const libDir = defaultLibPath.slice(0, defaultLibPath.lastIndexOf('/'));

  const isAllowedLibFile = (fileName: string): boolean =>
    Boolean(libDir) && fileName.startsWith(`${libDir}/`) && fileName.endsWith('.d.ts');

  const host: ts.CompilerHost = {
    getCurrentDirectory: () => virtualPrefix.slice(0, -1),
    getCanonicalFileName: (f) => f,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    getDefaultLibFileName: () => defaultLibPath,
    writeFile: () => {
      // Strictly read-only in-memory verification
    },
    fileExists: (fileName) => {
      if (fileName.startsWith(virtualPrefix)) {
        return virtualFiles.has(fromVirtual(fileName));
      }
      if (isAllowedLibFile(fileName)) {
        return Boolean(ts.sys?.fileExists?.(fileName));
      }
      return false;
    },
    readFile: (fileName) => {
      if (fileName.startsWith(virtualPrefix)) {
        return virtualFiles.get(fromVirtual(fileName));
      }
      if (isAllowedLibFile(fileName)) {
        return ts.sys?.readFile?.(fileName);
      }
      return undefined;
    },
    getSourceFile: (fileName, languageVersion) => {
      const content = fileName.startsWith(virtualPrefix)
        ? virtualFiles.get(fromVirtual(fileName))
        : isAllowedLibFile(fileName)
        ? ts.sys?.readFile?.(fileName)
        : undefined;
      if (typeof content !== 'string') return undefined;
      return ts.createSourceFile(fileName, content, languageVersion, true);
    },
    resolveModuleNames: (moduleNames, containingFile) => {
      const repoFrom = fromVirtual(containingFile);
      return moduleNames.map((spec) => {
        if (spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('@/') || spec.startsWith('~/')) {
          const resolved = resolveRepoImportPath(repoFrom, spec, allPathsSet, pathAliases);
          if (resolved && virtualFiles.has(resolved)) {
            const lower = resolved.toLowerCase();
            const ext = lower.endsWith('.tsx')
              ? ts.Extension.Tsx
              : lower.endsWith('.ts') || lower.endsWith('.mts') || lower.endsWith('.cts')
              ? ts.Extension.Ts
              : lower.endsWith('.jsx')
              ? ts.Extension.Jsx
              : lower.endsWith('.json')
              ? ts.Extension.Json
              : ts.Extension.Js;
            return {
              resolvedFileName: toVirtual(resolved),
              extension: ext,
              isExternalLibraryImport: false,
            };
          }
        }
        return undefined;
      });
    },
  };

  const virtualRoots = rootFiles.map(toVirtual);
  const program = ts.createProgram({
    rootNames: virtualRoots,
    options: compilerOptions,
    host,
  });

  const out: Array<{
    file: string;
    line: number;
    column: number;
    code: number;
    message: string;
    sig: string;
  }> = [];

  for (const repoFile of checkFileSet) {
    const sf = program.getSourceFile(toVirtual(repoFile));
    if (!sf) continue;
    const diags = program.getSemanticDiagnostics(sf);
    for (const d of diags) {
      if (d.category !== ts.DiagnosticCategory.Error) continue;
      if (IGNORED_ENV_TS_CODES.has(d.code)) continue;
      if (!STRICT_BUILD_TS_CODES.has(d.code)) continue;
      const msg = ts.flattenDiagnosticMessageText(d.messageText, ' ');
      // Skip noise referencing unresolved external 'any' or missing third-party types
      if (/Cannot find name '(?:React|JSX|NodeJS|Buffer|process|global|module|exports|require)'/.test(msg)) {
        continue;
      }
      const lc = getLineCol(sf, d.start ?? 0);
      const normMsg = msg.replace(/\s+/g, ' ').trim();
      out.push({
        file: repoFile,
        line: lc.line,
        column: lc.column,
        code: d.code,
        message: normMsg,
        sig: `${repoFile}::TS${d.code}::${normMsg}`,
      });
    }
  }
  return out;
}

function runCrossFileTypeCheckDiff(params: {
  filePath: string;
  originalContent: string;
  proposedContent: string;
  allRepoFiles?: Record<string, string>;
  importedFiles: Record<string, string>;
  dependentFiles: Record<string, string>;
  allRepoPaths: string[];
  tsconfigJsonContent?: string | null;
}): { ran: boolean; filesChecked: number; newErrors: ValidationIssue[] } {
  try {
    const {
      filePath,
      originalContent,
      proposedContent,
      allRepoFiles,
      importedFiles,
      dependentFiles,
      allRepoPaths,
      tsconfigJsonContent,
    } = params;

    const baseMap = new Map<string, string>();
    if (allRepoFiles) {
      for (const [k, v] of Object.entries(allRepoFiles)) {
        if (JS_TS_EXT.test(k) || k.endsWith('.json')) {
          baseMap.set(k, v);
        }
      }
    }
    for (const [k, v] of Object.entries(importedFiles)) {
      if (!baseMap.has(k)) baseMap.set(k, v);
    }
    for (const [k, v] of Object.entries(dependentFiles)) {
      if (!baseMap.has(k)) baseMap.set(k, v);
    }
    baseMap.set(filePath, originalContent);

    const nextMap = new Map(baseMap);
    nextMap.set(filePath, proposedContent);

    const allPathsSet = new Set([...allRepoPaths, ...baseMap.keys()]);
    const pathAliases = parseTsconfigPathAliases(tsconfigJsonContent);
    const compilerOptions = parseTsconfigCompilerOptions(tsconfigJsonContent);

    // Focus root files on target + imported helpers + reverse-dependent callers + app entry files across repo (cap 120)
    const rootSet = new Set<string>([filePath]);
    for (const p of Object.keys(importedFiles)) {
      if (JS_TS_EXT.test(p)) rootSet.add(p);
    }
    for (const p of Object.keys(dependentFiles)) {
      if (JS_TS_EXT.test(p)) rootSet.add(p);
    }
    for (const p of baseMap.keys()) {
      if (rootSet.size >= 120) break;
      if (TS_ONLY_EXT.test(p) || /(?:index|main|app|page|layout|route|server)\.[jt]sx?$/i.test(p)) {
        rootSet.add(p);
      }
    }
    const rootFiles = Array.from(rootSet).slice(0, 120);

    // Check target file AND all reverse-dependent caller files for newly introduced errors
    const checkFileSet = new Set<string>([filePath]);
    for (const p of Object.keys(dependentFiles)) {
      if (TS_ONLY_EXT.test(p) || compilerOptions.checkJs) {
        checkFileSet.add(p);
      }
    }
    for (const p of rootFiles) {
      if (checkFileSet.size >= 60) break;
      if (TS_ONLY_EXT.test(p)) checkFileSet.add(p);
    }

    const baseDiags = collectProgramDiagnostics({
      rootFiles,
      virtualFiles: baseMap,
      allPathsSet,
      pathAliases,
      compilerOptions,
      checkFileSet,
    });
    const nextDiags = collectProgramDiagnostics({
      rootFiles,
      virtualFiles: nextMap,
      allPathsSet,
      pathAliases,
      compilerOptions,
      checkFileSet,
    });

    const baseCounts = new Map<string, number>();
    for (const d of baseDiags) {
      baseCounts.set(d.sig, (baseCounts.get(d.sig) || 0) + 1);
    }
    const seenNextCounts = new Map<string, number>();
    const newErrors: ValidationIssue[] = [];

    for (const d of nextDiags) {
      const nextCount = (seenNextCounts.get(d.sig) || 0) + 1;
      seenNextCounts.set(d.sig, nextCount);
      const prevCount = baseCounts.get(d.sig) || 0;
      if (nextCount > prevCount) {
        const isOtherFile = d.file !== filePath;
        newErrors.push({
          code: 'type_error',
          severity: 'error',
          file: d.file,
          line: d.line,
          column: d.column,
          message: isOtherFile
            ? `Breaks caller file "${d.file}" (TS${d.code}): ${d.message}`
            : `Type check error (TS${d.code}): ${d.message}`,
          suggestion: isOtherFile
            ? `Keep compatibility with how "${d.file}" calls this module.`
            : 'Match the exact types, arguments, return shape, and null-safety expected by the repo.',
        });
      }
    }

    return {
      ran: true,
      filesChecked: rootFiles.length,
      newErrors: newErrors.slice(0, 12),
    };
  } catch {
    return { ran: false, filesChecked: 0, newErrors: [] };
  }
}

/**
 * Runs an in-memory TypeScript compiler pass across the repository during a scan
 * to uncover real build/type errors across all files before any PR is opened.
 */
export function scanRepoBuildErrors(params: {
  allRepoFiles: Map<string, string> | Record<string, string>;
  allRepoPaths: string[];
  tsconfigJsonContent?: string | null;
  maxRootFiles?: number;
}): Array<{ file: string; line: number; column: number; code: number; message: string }> {
  try {
    const entries =
      params.allRepoFiles instanceof Map
        ? Array.from(params.allRepoFiles.entries())
        : Object.entries(params.allRepoFiles);

    const virtualFiles = new Map<string, string>();
    const rootFiles: string[] = [];
    const maxRoots = params.maxRootFiles ?? 160;
    let totalChars = 0;

    for (const [p, c] of entries) {
      if (!JS_TS_EXT.test(p) && !p.endsWith('.json')) continue;
      if (c.length > 150_000) continue;
      if (totalChars + c.length > 3_200_000) break;
      virtualFiles.set(p, c);
      totalChars += c.length;
      if (
        TS_ONLY_EXT.test(p) &&
        !/\.d\.[cm]?ts$/i.test(p) &&
        !/(?:^|\/)(?:__tests__|tests?|spec)\//i.test(p) &&
        rootFiles.length < maxRoots
      ) {
        rootFiles.push(p);
      }
    }

    if (rootFiles.length === 0) return [];
    const allPathsSet = new Set([...params.allRepoPaths, ...virtualFiles.keys()]);
    const pathAliases = parseTsconfigPathAliases(params.tsconfigJsonContent);
    const compilerOptions = parseTsconfigCompilerOptions(params.tsconfigJsonContent);
    const checkFileSet = new Set(rootFiles);

    const diags = collectProgramDiagnostics({
      rootFiles,
      virtualFiles,
      allPathsSet,
      pathAliases,
      compilerOptions,
      checkFileSet,
    });
    return diags.slice(0, 60).map((d) => ({
      file: d.file,
      line: d.line,
      column: d.column,
      code: d.code,
      message: d.message,
    }));
  } catch {
    return [];
  }
}

export function formatValidationErrorsForAi(report: RepoValidationReport): string {
  const lines: string[] = [];
  for (const err of report.errors) {
    const fileLabel = err.file ? `${err.file}:` : '';
    lines.push(
      `- [${err.code}] ${fileLabel}Line ${err.line}:${err.column}: ${err.message}${
        err.suggestion ? ` (Fix: ${err.suggestion})` : ''
      }`
    );
  }
  return lines.join('\n');
}
