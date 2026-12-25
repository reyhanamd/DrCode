import crypto from 'node:crypto';
import type { GitHubUserInfo } from './types';

export const PRODUCTION_DOMAIN = 'https://drcode03.vercel.app';
export const SHARED_APP_DOMAIN =
  'https://ais-pre-jbbyy2wuz2676d7v275p3f-799205699644.asia-southeast1.run.app';
export const PRODUCTION_CALLBACK_URL = `${PRODUCTION_DOMAIN}/auth/callback`;
export const PRODUCTION_ORIGINS = [
  'https://drcode03.vercel.app',
  'https://www.drcode03.vercel.app',
  SHARED_APP_DOMAIN,
] as const;

export const GITHUB_SESSION_COOKIE = 'drcode_github_session';
export const GITHUB_VAULT_COOKIE = 'drcode_gh_vault';
export const OAUTH_STATE_COOKIE = 'drcode_oauth_state';
export const CRED_COOKIE_NAME = 'drcode_cred_session';
export const SESSION_COOKIE_NAME = 'oauth_session';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface CredentialSessionEntry {
  githubToken?: string;
  githubLogin?: string;
  githubAvatar?: string;
  authSource?: 'oauth' | 'pat';
  githubUser?: GitHubUserInfo;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __credentialSessions?: Map<string, CredentialSessionEntry>;
  __oauthStates?: Map<string, { nonce: string; expiresAt: number }>;
};

const credentialSessions = (globalStore.__credentialSessions ??= new Map());
const oauthStates = (globalStore.__oauthStates ??= new Map());

const HMAC_SECRET =
  process.env.COOKIE_SECRET ||
  process.env.NEXTAUTH_SECRET ||
  process.env.GITHUB_CLIENT_SECRET ||
  'drcode-secure-hmac-secret-key-2026';

const VAULT_KEY = crypto.createHash('sha256').update(`drcode-vault:${HMAC_SECRET}`).digest();

export function encryptCredentialVault(
  entry: Omit<CredentialSessionEntry, 'expiresAt'>,
  ttlMs = SESSION_TTL_MS
): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', VAULT_KEY, iv);
  const payload = JSON.stringify({ ...entry, expiresAt: Date.now() + ttlMs });
  const encrypted = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${authTag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptCredentialVault(
  token: string | undefined | null
): CredentialSessionEntry | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const authTag = Buffer.from(parts[1], 'base64url');
    const ciphertext = Buffer.from(parts[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', VAULT_KEY, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted) as CredentialSessionEntry;
    if (!parsed || typeof parsed.expiresAt !== 'number' || parsed.expiresAt <= Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function buildSessionCookieOptions(req: Request, maxAgeSeconds: number) {
  const forwardedProto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const origin = req.headers.get('origin') || '';
  const urlIsHttps = req.url.startsWith('https://');
  const isLocalHttp =
    !urlIsHttps &&
    forwardedProto !== 'https' &&
    !origin.startsWith('https://');

  if (isLocalHttp) {
    return {
      httpOnly: true,
      secure: false,
      sameSite: 'lax' as const,
      path: '/',
      maxAge: maxAgeSeconds,
    };
  }
  return {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    partitioned: true,
    path: '/',
    maxAge: maxAgeSeconds,
  };
}

export function signSessionValue(val: string): string {
  const hmac = crypto.createHmac('sha256', HMAC_SECRET).update(val).digest('base64url');
  return `${val}.${hmac}`;
}

export function verifySignedSessionValue(signed: string | undefined | null): string | null {
  if (!signed || typeof signed !== 'string') return null;
  const lastDot = signed.lastIndexOf('.');
  if (lastDot === -1) return null;
  const val = signed.slice(0, lastDot);
  const signature = signed.slice(lastDot + 1);
  const expected = crypto.createHmac('sha256', HMAC_SECRET).update(val).digest('base64url');
  if (signature.length !== expected.length) return null;
  try {
    if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  } catch {
    return null;
  }
  return val;
}

export function createSessionId(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function sanitizePostAuthPath(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//')) {
    return '/';
  }
  return raw;
}

export function getAppUrl(): string {
  return PRODUCTION_DOMAIN;
}

export function isAllowedRequestOrigin(origin?: string | null, host?: string | null): boolean {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    const normalized = parsed.origin.toLowerCase();
    if (PRODUCTION_ORIGINS.some((allowed) => allowed.toLowerCase() === normalized)) {
      return true;
    }
    const configuredAppUrl = (process.env['APP_URL'] || process.env['NEXT_PUBLIC_APP_URL'] || '').trim();
    if (configuredAppUrl) {
      try {
        if (new URL(configuredAppUrl).origin.toLowerCase() === normalized) {
          return true;
        }
      } catch {
        // ignore malformed env URL
      }
    }
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
      return true;
    }
    if (host) {
      const candidateHosts = host
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean);
      if (candidateHosts.includes(parsed.host.toLowerCase())) {
        return true;
      }
    }
    // Allow official preview subdomains for drcode03 on Vercel and AI Studio Cloud Run
    const hostname = parsed.hostname.toLowerCase();
    if (
      parsed.protocol === 'https:' &&
      ((hostname.startsWith('drcode03-') && hostname.endsWith('.vercel.app')) ||
        (hostname.startsWith('ais-dev-') && hostname.endsWith('.run.app')) ||
        (hostname.startsWith('ais-pre-') && hostname.endsWith('.run.app')))
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function resolveRedirectUriForRequest(originOrHeaders?: string | { origin?: string | null; host?: string | null } | null | undefined): string {
  const origin = typeof originOrHeaders === 'string' ? originOrHeaders : (originOrHeaders as { origin?: string })?.origin;
  if (origin && (origin.includes('localhost:') || origin.includes('127.0.0.1:'))) {
    return `${origin}/auth/callback`;
  }
  return `${PRODUCTION_DOMAIN}/auth/callback`;
}

export function createOAuthState(nextPath = '/'): { state: string; nonce: string; redirectUri: string } {
  const nonce = crypto.randomBytes(24).toString('hex');
  const payload = Buffer.from(JSON.stringify({ nonce, nextPath }), 'utf8').toString('base64url');
  oauthStates.set(nonce, { nonce, expiresAt: Date.now() + 10 * 60 * 1000 });
  return { state: payload, nonce, redirectUri: `${PRODUCTION_DOMAIN}/auth/callback` };
}

export function consumeOAuthStateWithMeta(stateStr: string | undefined, expectedNonce: string | undefined): { valid: boolean; nextPath: string; redirectUri?: string } {
  if (!stateStr || !expectedNonce) return { valid: false, nextPath: '/' };
  try {
    const decoded = JSON.parse(Buffer.from(stateStr, 'base64url').toString('utf8')) as {
      nonce?: string;
      nextPath?: string;
    };
    if (!decoded.nonce || decoded.nonce !== expectedNonce) {
      return { valid: false, nextPath: '/' };
    }
    const entry = oauthStates.get(expectedNonce);
    if (!entry || entry.expiresAt <= Date.now()) {
      return { valid: false, nextPath: '/' };
    }
    oauthStates.delete(expectedNonce);
    return { valid: true, nextPath: sanitizePostAuthPath(decoded.nextPath), redirectUri: `${PRODUCTION_DOMAIN}/auth/callback` };
  } catch {
    return { valid: false, nextPath: '/' };
  }
}

export function getCredentialSession(credId: string | undefined): CredentialSessionEntry | null {
  if (!credId) return null;
  const entry = credentialSessions.get(credId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    credentialSessions.delete(credId);
    return null;
  }
  return entry;
}

export function getSessionToken(sessionId: string | undefined): string | null {
  return getCredentialSession(sessionId)?.githubToken ?? null;
}

export function parseCookieHeader(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  const parts = header.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return undefined;
}

export function upsertCredentialSession(
  existingCredId: string | undefined,
  updates: Partial<Omit<CredentialSessionEntry, 'expiresAt'>>
): { credId: string; entry: CredentialSessionEntry } {
  const now = Date.now();
  for (const [key, entry] of credentialSessions.entries()) {
    if (entry.expiresAt <= now) credentialSessions.delete(key);
  }
  const credId = existingCredId && /^[a-f0-9]{24,128}$/.test(existingCredId) ? existingCredId : createSessionId();
  const current = credentialSessions.get(credId);
  const next: CredentialSessionEntry = {
    ...(current || {}),
    ...updates,
    expiresAt: now + SESSION_TTL_MS,
  };
  credentialSessions.set(credId, next);
  return { credId, entry: next };
}

export function clearCredentialFields(
  credId: string | undefined,
  fields: Array<'github' | 'githubToken' | 'githubLogin' | 'githubAvatar' | 'authSource' | 'all'>
): void {
  if (!credId) return;
  if (fields.includes('all')) {
    credentialSessions.delete(credId);
    return;
  }
  const current = credentialSessions.get(credId);
  if (!current) return;
  if (fields.includes('github') || fields.includes('githubToken')) {
    delete current.githubToken;
    delete current.githubLogin;
    delete current.githubAvatar;
    delete current.authSource;
    delete current.githubUser;
  }
  if (!current.githubToken) {
    credentialSessions.delete(credId);
  } else {
    credentialSessions.set(credId, current);
  }
}

export function maskSecretHint(secret: string | undefined): string | null {
  const trimmed = secret?.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 6) return '••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function deleteSessionToken(sessionId: string | undefined): void {
  if (sessionId) credentialSessions.delete(sessionId);
}

export function isGitHubOAuthConfigured(): boolean {
  return Boolean(process.env['GITHUB_CLIENT_ID'] && process.env['GITHUB_CLIENT_SECRET']);
}
