import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  OAUTH_STATE_COOKIE,
  PRODUCTION_CALLBACK_URL,
  buildSessionCookieOptions,
  resolveRedirectUriForRequest,
  sanitizePostAuthPath,
  signSessionValue,
} from '@/lib/oauth';

export async function GET(req: NextRequest) {
  const clientId = (process.env.GITHUB_CLIENT_ID || '').trim();
  const nextPath = sanitizePostAuthPath(req.nextUrl.searchParams.get('next'));
  const originHeader = req.headers.get('x-forwarded-host')
    ? `https://${req.headers.get('x-forwarded-host')}`
    : req.nextUrl.origin;

  const callbackUrl = resolveRedirectUriForRequest(originHeader);
  if (!clientId) {
    return NextResponse.json(
      {
        configured: false,
        productionCallbackUrl: PRODUCTION_CALLBACK_URL,
        error: 'GitHub OAuth client ID is not configured. Use a GitHub Personal Access Token in Settings or configure GITHUB_CLIENT_ID.',
      },
      { status: 400 }
    );
  }

  const nonce = crypto.randomBytes(16).toString('hex');
  const payload = JSON.stringify({ nonce, nextPath });
  const encodedState = Buffer.from(payload, 'utf8').toString('base64url');

  const authorizeUrl = new URL('https://github.com/login/oauth/authorize');
  authorizeUrl.searchParams.set('client_id', clientId);
  authorizeUrl.searchParams.set('redirect_uri', callbackUrl);
  authorizeUrl.searchParams.set('scope', 'repo read:user');
  authorizeUrl.searchParams.set('state', encodedState);

  const res = NextResponse.json({
    configured: true,
    url: authorizeUrl.toString(),
    productionCallbackUrl: PRODUCTION_CALLBACK_URL,
  });
  res.cookies.set(OAUTH_STATE_COOKIE, signSessionValue(nonce), buildSessionCookieOptions(req, 600));
  return res;
}
