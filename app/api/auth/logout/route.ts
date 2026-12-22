import { NextRequest, NextResponse } from 'next/server';
import {
  CRED_COOKIE_NAME,
  GITHUB_SESSION_COOKIE,
  GITHUB_VAULT_COOKIE,
  SESSION_COOKIE_NAME,
  buildSessionCookieOptions,
  clearCredentialFields,
  parseCookieHeader,
  verifySignedSessionValue,
} from '@/lib/oauth';

export async function POST(req: NextRequest) {
  const cookieHeader = req.headers.get('cookie');
  const credId = parseCookieHeader(cookieHeader, CRED_COOKIE_NAME);
  const signedId = verifySignedSessionValue(parseCookieHeader(cookieHeader, GITHUB_SESSION_COOKIE));
  const oauthId = parseCookieHeader(cookieHeader, SESSION_COOKIE_NAME);

  for (const id of new Set([credId, signedId, oauthId].filter((v): v is string => Boolean(v)))) {
    clearCredentialFields(id, ['github', 'githubToken', 'githubLogin', 'githubAvatar', 'authSource']);
  }

  const clearOpts = buildSessionCookieOptions(req, 0);

  const res = NextResponse.json({ loggedOut: true });
  res.cookies.set(GITHUB_VAULT_COOKIE, '', clearOpts);
  res.cookies.set(CRED_COOKIE_NAME, '', clearOpts);
  res.cookies.set(GITHUB_SESSION_COOKIE, '', clearOpts);
  res.cookies.set(SESSION_COOKIE_NAME, '', clearOpts);
  return res;
}
