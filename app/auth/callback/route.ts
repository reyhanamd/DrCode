import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  getRedirectUri,
  renderOAuthCallbackHtml,
  saveSessionToken,
} from '@/lib/oauth';
import { githubFetchJson } from '@/lib/github-api-server';
import type { GitHubUserInfo } from '@/lib/types';

const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code') ?? undefined;
  const state = request.nextUrl.searchParams.get('state') ?? undefined;
  const error = request.nextUrl.searchParams.get('error') ?? undefined;
  const errorDescription = request.nextUrl.searchParams.get('error_description') ?? undefined;
  const stateNonce = request.cookies.get(STATE_COOKIE_NAME)?.value;

  const clearStateCookie = (resp: NextResponse) => {
    resp.cookies.set(STATE_COOKIE_NAME, '', {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/auth/callback',
      maxAge: 0,
    });
    return resp;
  };

  if (error || !code || !consumeOAuthState(state, stateNonce)) {
    const message = errorDescription || error || 'Invalid or expired OAuth state. Please try connecting again.';
    return clearStateCookie(
      new NextResponse(renderOAuthCallbackHtml(false, message), {
        status: 400,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      })
    );
  }

  try {
    const tokenResp = await fetch(GITHUB_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: process.env['GITHUB_CLIENT_ID'] || '',
        client_secret: process.env['GITHUB_CLIENT_SECRET'] || '',
        code,
        redirect_uri: getRedirectUri('/auth/callback'),
      }),
      cache: 'no-store',
    });

    const rawText = await tokenResp.text();
    let tokenData: { access_token?: string; error?: string; error_description?: string } = {};
    try {
      tokenData = JSON.parse(rawText) as typeof tokenData;
    } catch {
      throw new Error('Unexpected non-JSON response from GitHub token endpoint.');
    }

    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || tokenData.error || 'GitHub token exchange failed.');
    }

    let userInfo: GitHubUserInfo | undefined;
    const userRes = await githubFetchJson<{
      login: string;
      name: string | null;
      avatar_url: string;
      html_url: string;
      public_repos: number;
    }>('/user', tokenData.access_token);
    if (userRes.ok && userRes.data) {
      userInfo = {
        login: userRes.data.login,
        name: userRes.data.name,
        avatarUrl: userRes.data.avatar_url,
        htmlUrl: userRes.data.html_url,
        publicRepos: userRes.data.public_repos,
        scopes: userRes.scopes || [],
      };
    }

    const sessionId = crypto.randomBytes(32).toString('hex');
    saveSessionToken(sessionId, tokenData.access_token, userInfo);

    const response = new NextResponse(renderOAuthCallbackHtml(true), {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
    response.cookies.set(SESSION_COOKIE_NAME, sessionId, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });
    return clearStateCookie(response);
  } catch (err) {
    console.error('GitHub OAuth callback error:', err);
    return clearStateCookie(
      new NextResponse(
        renderOAuthCallbackHtml(
          false,
          err instanceof Error ? err.message : 'GitHub token exchange failed.'
        ),
        {
          status: 500,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }
      )
    );
  }
}
