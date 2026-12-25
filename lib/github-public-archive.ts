import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { isSafeBranchName } from './github-parse';

const MAX_COMPRESSED_BYTES = 45 * 1024 * 1024; // 45 MB compressed archive cap
const MAX_DECOMPRESSED_BYTES = 160 * 1024 * 1024; // 160 MB gunzipped tar cap
const MAX_TEXT_FILE_BYTES = 500_000; // 500 KB per-file inspection cap
const SKIP_DIRS_RE = /(?:^|\/)(?:node_modules|\.git|dist|build|\.next|out|coverage|vendor|__pycache__|target|\.venv|venv)\//i;

const ARCHIVE_CACHE_TTL_MS = 90_000; // 90 seconds short TTL
const MAX_CACHE_ENTRIES = 3;
const archiveCache = new Map<string, { expiresAt: number; result: TarballArchiveResult }>();

export interface SmartHttpRefsResult {
  ok: boolean;
  status: number;
  defaultBranch: string;
  activeBranch: string;
  headSha: string;
  branches: Array<{ name: string; sha: string }>;
  error?: string;
}

export interface TarballArchiveResult {
  ok: boolean;
  status: number;
  allPaths: string[];
  fileContents: Map<string, string>;
  error?: string;
}

/**
 * Parses Git Smart HTTP (`git-upload-pack`) pkt-line ref advertisement without
 * consuming GitHub REST API rate limits.
 */
export function parsePktLineRefs(raw: string): {
  defaultBranch: string;
  headSha: string;
  branches: Array<{ name: string; sha: string }>;
} {
  let offset = 0;
  let defaultBranch = '';
  let headSymSha = '';
  const branches: Array<{ name: string; sha: string }> = [];

  while (offset + 4 <= raw.length) {
    const lenHex = raw.slice(offset, offset + 4);
    if (!/^[0-9a-f]{4}$/i.test(lenHex)) {
      break;
    }
    const len = parseInt(lenHex, 16);
    if (len === 0) {
      offset += 4; // flush packet 0000
      continue;
    }
    if (len < 4 || offset + len > raw.length) {
      break;
    }
    const payload = raw.slice(offset + 4, offset + len).replace(/\r?\n$/, '');
    offset += len;

    if (payload.startsWith('#')) continue;

    const nulIdx = payload.indexOf('\0');
    const refPart = nulIdx >= 0 ? payload.slice(0, nulIdx) : payload;
    const capsPart = nulIdx >= 0 ? payload.slice(nulIdx + 1) : '';

    if (capsPart) {
      const symMatch = capsPart.match(/\bsymref=HEAD:refs\/heads\/([^\s]+)/);
      if (symMatch?.[1]) {
        defaultBranch = symMatch[1];
      }
    }

    const spaceIdx = refPart.indexOf(' ');
    if (spaceIdx !== 40) continue;
    const sha = refPart.slice(0, 40);
    const refName = refPart.slice(41).trim();
    if (!/^[0-9a-f]{40}$/i.test(sha)) continue;

    if (refName === 'HEAD') {
      headSymSha = sha;
    } else if (refName.startsWith('refs/heads/')) {
      const branchName = refName.slice('refs/heads/'.length);
      branches.push({ name: branchName, sha });
    }
  }

  if (!defaultBranch) {
    const matchMain =
      branches.find((b) => b.name === 'main') ||
      branches.find((b) => b.name === 'master') ||
      branches[0];
    defaultBranch = matchMain?.name || 'main';
  }
  const matchedDefault = branches.find((b) => b.name === defaultBranch);
  const headSha = matchedDefault?.sha || headSymSha || branches[0]?.sha || 'HEAD';

  return { defaultBranch, headSha, branches };
}

function readTarString(buf: Uint8Array, start: number, len: number): string {
  let end = start;
  const max = Math.min(buf.length, start + len);
  while (end < max && buf[end] !== 0) end++;
  return Buffer.from(buf.subarray(start, end)).toString('utf8');
}

function parsePaxRecords(data: Uint8Array): Record<string, string> {
  const text = Buffer.from(data).toString('utf8');
  const records: Record<string, string> = {};
  let idx = 0;
  while (idx < text.length) {
    const sp = text.indexOf(' ', idx);
    if (sp === -1) break;
    const recLen = parseInt(text.slice(idx, sp), 10);
    if (!Number.isFinite(recLen) || recLen <= 0 || idx + recLen > text.length) break;
    const line = text.slice(sp + 1, idx + recLen).replace(/\n$/, '');
    const eq = line.indexOf('=');
    if (eq !== -1) {
      records[line.slice(0, eq)] = line.slice(eq + 1);
    }
    idx += recLen;
  }
  return records;
}

function looksBinary(slice: Uint8Array): boolean {
  const inspectLen = Math.min(slice.length, 2048);
  for (let i = 0; i < inspectLen; i++) {
    if (slice[i] === 0) return true;
  }
  return false;
}

/**
 * Unpacks an uncompressed POSIX/USTAR tar buffer in memory (stripping GitHub's
 * top-level `<repo>-<ref>/` directory prefix and ignoring binary/vendor blobs).
 */
export function parseTarArchive(tarBuf: Uint8Array): {
  allPaths: string[];
  fileContents: Map<string, string>;
} {
  const allPaths: string[] = [];
  const fileContents = new Map<string, string>();
  let offset = 0;
  let nextPaxPath: string | null = null;
  let nextGnuLongName: string | null = null;

  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const namePart = readTarString(header, 0, 100);
    const sizeOctal = readTarString(header, 124, 12).trim();
    const size = sizeOctal ? parseInt(sizeOctal, 8) || 0 : 0;
    const typeByte = header[156];
    const typeChar = typeByte === 0 ? '0' : String.fromCharCode(typeByte);
    const prefixPart = readTarString(header, 345, 155);

    const dataStart = offset + 512;
    const dataEnd = Math.min(tarBuf.length, dataStart + size);
    const paddedSize = Math.ceil(size / 512) * 512;
    offset = dataStart + paddedSize;

    const bodySlice = tarBuf.subarray(dataStart, dataEnd);

    if (typeChar === 'x') {
      const pax = parsePaxRecords(bodySlice);
      if (pax.path) nextPaxPath = pax.path;
      continue;
    }
    if (typeChar === 'g') {
      continue;
    }
    if (typeChar === 'L') {
      nextGnuLongName = Buffer.from(bodySlice).toString('utf8').replace(/\0+$/, '');
      continue;
    }

    const rawPath = nextPaxPath || nextGnuLongName || (prefixPart ? `${prefixPart}/${namePart}` : namePart);
    nextPaxPath = null;
    nextGnuLongName = null;

    if (typeChar !== '0') continue;

    const slashIdx = rawPath.indexOf('/');
    const cleanPath = slashIdx >= 0 ? rawPath.slice(slashIdx + 1) : rawPath;
    if (!cleanPath || SKIP_DIRS_RE.test(cleanPath)) continue;

    allPaths.push(cleanPath);

    if (size <= MAX_TEXT_FILE_BYTES && !looksBinary(bodySlice)) {
      fileContents.set(cleanPath, Buffer.from(bodySlice).toString('utf8'));
    }
  }

  return { allPaths, fileContents };
}

export async function fetchGitRefsOverSmartHttp(
  owner: string,
  repo: string,
  requestedBranch?: string
): Promise<SmartHttpRefsResult> {
  if (requestedBranch && !isSafeBranchName(requestedBranch)) {
    return {
      ok: false,
      status: 400,
      defaultBranch: 'main',
      activeBranch: requestedBranch,
      headSha: '',
      branches: [],
      error: 'Invalid branch name.',
    };
  }

  const url = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}.git/info/refs?service=git-upload-pack`;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'git/2.40.0' },
      cache: 'no-store',
    });

    if (res.status === 401 || res.status === 403 || res.status === 404) {
      return {
        ok: false,
        status: res.status,
        defaultBranch: 'main',
        activeBranch: requestedBranch || 'main',
        headSha: '',
        branches: [],
        error:
          res.status === 404
            ? 'Repository not found on GitHub.'
            : 'Repository is private or requires GitHub connection.',
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        defaultBranch: 'main',
        activeBranch: requestedBranch || 'main',
        headSha: '',
        branches: [],
        error: `Could not query repository refs (HTTP ${res.status}).`,
      };
    }

    const rawText = await res.text();
    const parsed = parsePktLineRefs(rawText);
    const activeBranch = requestedBranch || parsed.defaultBranch;
    const activeBranchEntry = parsed.branches.find((b) => b.name === activeBranch);
    const headSha = activeBranchEntry?.sha || (requestedBranch ? requestedBranch : parsed.headSha);

    if (requestedBranch && !activeBranchEntry && parsed.branches.length > 0) {
      return {
        ok: false,
        status: 404,
        defaultBranch: parsed.defaultBranch,
        activeBranch,
        headSha: '',
        branches: parsed.branches,
        error: `Branch "${requestedBranch}" was not found in this repository.`,
      };
    }

    return {
      ok: true,
      status: 200,
      defaultBranch: parsed.defaultBranch,
      activeBranch,
      headSha,
      branches: parsed.branches,
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      defaultBranch: 'main',
      activeBranch: requestedBranch || 'main',
      headSha: '',
      branches: [],
      error: err instanceof Error ? err.message : 'Network error connecting to GitHub.',
    };
  }
}

async function downloadAndExtractTarball(
  url: string,
  headers: Record<string, string>
): Promise<TarballArchiveResult> {
  try {
    const res = await fetch(url, {
      headers,
      cache: 'no-store',
      redirect: 'follow',
    });

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        allPaths: [],
        fileContents: new Map(),
        error:
          res.status === 404
            ? 'Repository archive not found.'
            : `Could not download repository archive (${res.status}).`,
      };
    }

    const contentLen = Number(res.headers.get('content-length') || 0);
    if (contentLen > MAX_COMPRESSED_BYTES) {
      return {
        ok: false,
        status: 413,
        allPaths: [],
        fileContents: new Map(),
        error: 'Repository archive exceeds 45 MB limit.',
      };
    }

    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_COMPRESSED_BYTES) {
            await reader.cancel().catch(() => {});
            return {
              ok: false,
              status: 413,
              allPaths: [],
              fileContents: new Map(),
              error: 'Repository archive exceeds 45 MB limit.',
            };
          }
          chunks.push(value);
        }
      }
    } else {
      const ab = await res.arrayBuffer();
      if (ab.byteLength > MAX_COMPRESSED_BYTES) {
        return {
          ok: false,
          status: 413,
          allPaths: [],
          fileContents: new Map(),
          error: 'Repository archive exceeds 45 MB limit.',
        };
      }
      chunks.push(new Uint8Array(ab));
    }

    const compressedBuf = Buffer.concat(chunks);
    const tarBuf = zlib.gunzipSync(compressedBuf, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
    const { allPaths, fileContents } = parseTarArchive(tarBuf);

    return {
      ok: true,
      status: 200,
      allPaths,
      fileContents,
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      allPaths: [],
      fileContents: new Map(),
      error: err instanceof Error ? err.message : 'Failed to extract repository archive.',
    };
  }
}

function getCacheKey(owner: string, repo: string, ref: string, token?: string | null): string {
  const tokenScope = token
    ? crypto.createHash('sha256').update(token).digest('hex').slice(0, 16)
    : 'public';
  return `${owner.toLowerCase()}/${repo.toLowerCase()}@${ref}:${tokenScope}`;
}

function saveArchiveCache(key: string, result: TarballArchiveResult): void {
  if (!result.ok) return;
  const now = Date.now();
  for (const [k, entry] of archiveCache.entries()) {
    if (entry.expiresAt <= now) archiveCache.delete(k);
  }
  while (archiveCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = archiveCache.keys().next().value;
    if (!oldest) break;
    archiveCache.delete(oldest);
  }
  archiveCache.set(key, { expiresAt: now + ARCHIVE_CACHE_TTL_MS, result });
}

export async function fetchPublicRepoArchive(
  owner: string,
  repo: string,
  ref: string
): Promise<TarballArchiveResult> {
  if (!isSafeBranchName(ref) && !/^[0-9a-f]{7,40}$/i.test(ref)) {
    return {
      ok: false,
      status: 400,
      allPaths: [],
      fileContents: new Map(),
      error: 'Invalid branch or commit ref.',
    };
  }

  const key = getCacheKey(owner, repo, ref, null);
  const cached = archiveCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  const url = `https://codeload.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tar.gz/${encodeURIComponent(ref)}`;
  const result = await downloadAndExtractTarball(url, { 'User-Agent': 'DrCode-Platform' });
  saveArchiveCache(key, result);
  return result;
}

/**
 * Loads the complete repository tarball into memory (supports both private and
 * public repos via GitHub token, falling back to public codeload archive).
 * Cache entries are isolated by SHA-256 hash of the token so private repo data
 * is never shared across different users.
 */
export async function fetchRepoArchiveWithAuth(
  owner: string,
  repo: string,
  ref: string,
  token?: string | null
): Promise<TarballArchiveResult> {
  if (!isSafeBranchName(ref) && !/^[0-9a-f]{7,40}$/i.test(ref)) {
    return {
      ok: false,
      status: 400,
      allPaths: [],
      fileContents: new Map(),
      error: 'Invalid branch or commit ref.',
    };
  }

  if (token && token.trim()) {
    const cleanToken = token.trim();
    const authKey = getCacheKey(owner, repo, ref, cleanToken);
    const cached = archiveCache.get(authKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }

    const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tarball/${encodeURIComponent(ref)}`;
    const authResult = await downloadAndExtractTarball(apiUrl, {
      'User-Agent': 'DrCode-Platform',
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${cleanToken}`,
      'X-GitHub-Api-Version': '2022-11-28',
    });
    if (authResult.ok) {
      saveArchiveCache(authKey, authResult);
      return authResult;
    }
    // If token lacked scope or failed for a public repo, try codeload fallback
    if (authResult.status === 401 || authResult.status === 403 || authResult.status === 404) {
      const publicResult = await fetchPublicRepoArchive(owner, repo, ref);
      if (publicResult.ok) return publicResult;
    }
    return authResult;
  }

  return fetchPublicRepoArchive(owner, repo, ref);
}
