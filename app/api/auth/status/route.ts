import { NextRequest, NextResponse } from 'next/server';
import {
  SESSION_COOKIE_NAME,
  getSessionEntry,
  isGitHubOAuthConfigured,
  updateSessionUser,
} from '@/lib/oauth';
import { githubFetchJson } from '@/lib/github-api-server';
import type { GitHubUserInfo } from '@/lib/types';

export async function GET(request: NextRequest) {
  const configured = isGitHubOAuthConfigured();
  const sessionId = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const entry = getSessionEntry(sessionId);

  if (!entry || !sessionId) {
    return NextResponse.json({
      connected: false,
      configured,
      user: null,
    });
  }

  let user: GitHubUserInfo | null = entry.user ?? null;
  if (!user) {
    const userRes = await githubFetchJson<{
      login: string;
      name: string | null;
      avatar_url: string;
      html_url: string;
      public_repos: number;
    }>('/user', entry.accessToken);
    if (userRes.ok && userRes.data) {
      user = {
        login: userRes.data.login,
        name: userRes.data.name,
        avatarUrl: userRes.data.avatar_url,
        htmlUrl: userRes.data.html_url,
        publicRepos: userRes.data.public_repos,
        scopes: userRes.scopes || [],
      };
      updateSessionUser(sessionId, user);
    } else if (userRes.status === 401) {
      return NextResponse.json({
        connected: false,
        configured,
        user: null,
      });
    }
  }

  return NextResponse.json({
    connected: true,
    configured,
    user,
  });
}
