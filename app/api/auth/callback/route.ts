import { NextRequest, NextResponse } from 'next/server';
import { buildGitHubHeaders } from '@/lib/github-api';
import {
  CRED_COOKIE_NAME,
  GITHUB_SESSION_COOKIE,
  GITHUB_VAULT_COOKIE,
  OAUTH_STATE_COOKIE,
  buildSessionCookieOptions,
  createSessionId,
  encryptCredentialVault,
  parseCookieHeader,
  resolveRedirectUriForRequest,
  sanitizePostAuthPath,
  signSessionValue,
  upsertCredentialSession,
  verifySignedSessionValue,
} from '@/lib/oauth';

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get('code') || '';
  const rawState = req.nextUrl.searchParams.get('state') || '';
  const expectedNonce = verifySignedSessionValue(req.cookies.get(OAUTH_STATE_COOKIE)?.value);

  const baseOrigin =
    (process.env.APP_URL || '').trim().replace(/\/+$/, '') || req.nextUrl.origin;

  if (!code || !rawState || !expectedNonce) {
    return NextResponse.redirect(`${baseOrigin}/integrations?oauth_error=missing_state`);
  }

  let nextPath = '/';
  try {
    const decoded = JSON.parse(Buffer.from(rawState, 'base64url').toString('utf8')) as {
      nonce?: string;
      nextPath?: string;
    };
    if (!decoded.nonce || decoded.nonce !== expectedNonce) {
      return NextResponse.redirect(`${baseOrigin}/integrations?oauth_error=invalid_state`);
    }
    nextPath = sanitizePostAuthPath(decoded.nextPath);
  } catch {
    return NextResponse.redirect(`${baseOrigin}/integrations?oauth_error=invalid_state`);
  }

  const clientId = (process.env.GITHUB_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GITHUB_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    return NextResponse.redirect(`${baseOrigin}/integrations?oauth_error=not_configured`);
  }

  const redirectUri = resolveRedirectUriForRequest(req.nextUrl.origin);
  const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
    }),
  });

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenRes.ok || !tokenData.access_token) {
    return NextResponse.redirect(`${baseOrigin}/integrations?oauth_error=exchange_failed`);
  }

  const userRes = await fetch('https://api.github.com/user', {
    headers: buildGitHubHeaders(tokenData.access_token),
  });
  const scopesHeader = userRes.headers.get('x-oauth-scopes');
  const scopes = scopesHeader
    ? scopesHeader.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  const userData = (await userRes.json()) as {
    login?: string;
    name?: string | null;
    avatar_url?: string;
    html_url?: string;
    public_repos?: number;
  };
  const login = userData.login || 'github-user';

  const sessionPayload = {
    githubToken: tokenData.access_token,
    githubLogin: login,
    githubAvatar: userData.avatar_url || '',
    githubUser: {
      login,
      name: userData.name ?? null,
      avatarUrl: userData.avatar_url || '',
      htmlUrl: userData.html_url || `https://github.com/${login}`,
      publicRepos: userData.public_repos || 0,
      scopes,
    },
    authSource: 'oauth' as const,
  };

  const cookieHeader = req.headers.get('cookie');
  const sessionId =
    parseCookieHeader(cookieHeader, CRED_COOKIE_NAME) ||
    verifySignedSessionValue(parseCookieHeader(cookieHeader, GITHUB_SESSION_COOKIE)) ||
    createSessionId();

  const { credId } = upsertCredentialSession(sessionId, sessionPayload);
  const vaultValue = encryptCredentialVault(sessionPayload);
  const cookieOpts = buildSessionCookieOptions(req, 60 * 60 * 24 * 30);
  const clearOpts = buildSessionCookieOptions(req, 0);

  const res = NextResponse.redirect(`${baseOrigin}${nextPath}`);
  res.cookies.set(GITHUB_VAULT_COOKIE, vaultValue, cookieOpts);
  res.cookies.set(CRED_COOKIE_NAME, credId, cookieOpts);
  res.cookies.set(GITHUB_SESSION_COOKIE, signSessionValue(credId), cookieOpts);
  res.cookies.set(OAUTH_STATE_COOKIE, '', clearOpts);
  return res;
}
