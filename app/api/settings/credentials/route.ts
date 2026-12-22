import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  buildGitHubHeaders,
  getCredentialSessionFromRequest,
} from '@/lib/github-api-server';
import {
  CRED_COOKIE_NAME,
  GITHUB_SESSION_COOKIE,
  GITHUB_VAULT_COOKIE,
  buildSessionCookieOptions,
  clearCredentialFields,
  createSessionId,
  encryptCredentialVault,
  maskSecretHint,
  parseCookieHeader,
  signSessionValue,
  upsertCredentialSession,
  verifySignedSessionValue,
} from '@/lib/oauth';
import type { GitHubUserInfo } from '@/lib/types';

const savePatSchema = z.object({
  githubToken: z.string().min(10).max(260),
});

export async function GET(req: NextRequest) {
  const session = getCredentialSessionFromRequest(req);
  const envToken = (process.env['GITHUB_TOKEN'] || '').trim();
  const effectiveToken = session?.githubToken || envToken || '';

  const vaultToken = session?.githubToken
    ? encryptCredentialVault({
        githubToken: session.githubToken,
        githubLogin: session.githubLogin,
        githubAvatar: session.githubAvatar,
        githubUser: session.githubUser,
        authSource: session.authSource || 'pat',
      })
    : undefined;

  return NextResponse.json({
    hasGithubToken: Boolean(effectiveToken),
    githubTokenHint: maskSecretHint(effectiveToken),
    githubMethod: session?.authSource || (envToken ? 'env' : 'none'),
    githubUser:
      session?.githubUser ||
      (session?.githubLogin
        ? {
            login: session.githubLogin,
            name: null,
            avatarUrl: session.githubAvatar || '',
            htmlUrl: `https://github.com/${session.githubLogin}`,
            publicRepos: 0,
            scopes: [],
          }
        : null),
    vaultToken,
  });
}

export async function POST(req: NextRequest) {
  let input: z.infer<typeof savePatSchema>;
  try {
    input = savePatSchema.parse(await req.json());
  } catch {
    return NextResponse.json(
      { error: 'Enter a valid GitHub Personal Access Token.' },
      { status: 400 }
    );
  }

  const token = input.githubToken.trim();
  const verifyRes = await fetch('https://api.github.com/user', {
    headers: buildGitHubHeaders(token),
    cache: 'no-store',
  });

  if (!verifyRes.ok) {
    return NextResponse.json(
      { error: 'GitHub rejected this token. Check scopes (repo) and expiration.' },
      { status: 401 }
    );
  }

  const scopesHeader = verifyRes.headers.get('x-oauth-scopes');
  const scopes = scopesHeader
    ? scopesHeader.split(',').map((s) => s.trim()).filter(Boolean)
    : [];

  const viewer = (await verifyRes.json()) as {
    login?: string;
    name?: string | null;
    avatar_url?: string;
    html_url?: string;
    public_repos?: number;
  };
  if (!viewer.login) {
    return NextResponse.json(
      { error: 'Unable to verify GitHub account for this token.' },
      { status: 401 }
    );
  }

  const githubUser: GitHubUserInfo = {
    login: viewer.login,
    name: viewer.name ?? null,
    avatarUrl: viewer.avatar_url || '',
    htmlUrl: viewer.html_url || `https://github.com/${viewer.login}`,
    publicRepos: viewer.public_repos || 0,
    scopes,
  };

  const sessionPayload = {
    githubToken: token,
    githubLogin: githubUser.login,
    githubAvatar: githubUser.avatarUrl,
    githubUser,
    authSource: 'pat' as const,
  };

  const cookieHeader = req.headers.get('cookie');
  const existingId =
    parseCookieHeader(cookieHeader, CRED_COOKIE_NAME) ||
    verifySignedSessionValue(parseCookieHeader(cookieHeader, GITHUB_SESSION_COOKIE)) ||
    createSessionId();

  const { credId } = upsertCredentialSession(existingId, sessionPayload);
  const vaultValue = encryptCredentialVault(sessionPayload);
  const cookieOpts = buildSessionCookieOptions(req, 60 * 60 * 24 * 30);

  const res = NextResponse.json({
    hasGithubToken: true,
    githubTokenHint: maskSecretHint(token),
    githubMethod: 'pat',
    githubUser,
    vaultToken: vaultValue,
  });
  res.cookies.set(GITHUB_VAULT_COOKIE, vaultValue, cookieOpts);
  res.cookies.set(CRED_COOKIE_NAME, credId, cookieOpts);
  res.cookies.set(GITHUB_SESSION_COOKIE, signSessionValue(credId), cookieOpts);
  return res;
}

export async function DELETE(req: NextRequest) {
  const cookieHeader = req.headers.get('cookie');
  const credId = parseCookieHeader(cookieHeader, CRED_COOKIE_NAME);
  const signedId = verifySignedSessionValue(parseCookieHeader(cookieHeader, GITHUB_SESSION_COOKIE));

  if (credId) {
    clearCredentialFields(credId, ['github', 'githubToken', 'githubLogin', 'githubAvatar', 'authSource']);
  }
  if (signedId && signedId !== credId) {
    clearCredentialFields(signedId, ['github', 'githubToken', 'githubLogin', 'githubAvatar', 'authSource']);
  }

  const clearOpts = buildSessionCookieOptions(req, 0);

  const res = NextResponse.json({ cleared: true });
  res.cookies.set(GITHUB_VAULT_COOKIE, '', clearOpts);
  res.cookies.set(CRED_COOKIE_NAME, '', clearOpts);
  res.cookies.set(GITHUB_SESSION_COOKIE, '', clearOpts);
  return res;
}
