import { NextResponse } from 'next/server';
import {
  STATE_COOKIE_NAME,
  createOAuthState,
  getRedirectUri,
  isGitHubOAuthConfigured,
} from '@/lib/oauth';

const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_OAUTH_SCOPE = 'repo read:user';

export async function GET() {
  const clientId = process.env['GITHUB_CLIENT_ID'];
  if (!clientId || !isGitHubOAuthConfigured()) {
    return NextResponse.json(
      {
        error:
          'GitHub OAuth is not configured yet. Add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in Settings > Secrets.',
        configured: false,
      },
      { status: 500 }
    );
  }

  const { state, nonce } = createOAuthState();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri('/auth/callback'),
    response_type: 'code',
    scope: GITHUB_OAUTH_SCOPE,
    state,
  });

  const response = NextResponse.json({
    url: `${GITHUB_AUTHORIZE_URL}?${params.toString()}`,
    configured: true,
  });
  response.cookies.set(STATE_COOKIE_NAME, nonce, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    path: '/auth/callback',
    maxAge: 600,
  });
  return response;
}
