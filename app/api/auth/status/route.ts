import { NextRequest, NextResponse } from 'next/server';
import {
  PRODUCTION_CALLBACK_URL,
  encryptCredentialVault,
  isGitHubOAuthConfigured,
} from '@/lib/oauth';
import {
  getCredentialSessionFromRequest,
  getGitHubTokenFromRequest,
  githubFetchJson,
} from '@/lib/github-api-server';
import type { GitHubUserInfo } from '@/lib/types';

export async function GET(req: NextRequest) {
  const session = getCredentialSessionFromRequest(req);
  const token = getGitHubTokenFromRequest(req);
  const envToken = (process.env['GITHUB_TOKEN'] || '').trim();
  const effectiveToken = token || envToken || null;
  const oauthConfigured = isGitHubOAuthConfigured();

  let user: GitHubUserInfo | null = session?.githubUser || null;
  if (!user && session?.githubLogin) {
    user = {
      login: session.githubLogin,
      name: null,
      avatarUrl: session.githubAvatar || '',
      htmlUrl: `https://github.com/${session.githubLogin}`,
      publicRepos: 0,
      scopes: [],
    };
  }

  if (effectiveToken && !user) {
    const viewerRes = await githubFetchJson<{
      login: string;
      name: string | null;
      avatar_url: string;
      html_url: string;
      public_repos: number;
    }>('/user', effectiveToken);
    if (viewerRes.ok && viewerRes.data?.login) {
      user = {
        login: viewerRes.data.login,
        name: viewerRes.data.name,
        avatarUrl: viewerRes.data.avatar_url,
        htmlUrl: viewerRes.data.html_url,
        publicRepos: viewerRes.data.public_repos,
        scopes: viewerRes.scopes || [],
      };
    }
  }

  const vaultToken = session?.githubToken
    ? encryptCredentialVault({
        githubToken: session.githubToken,
        githubLogin: session.githubLogin || user?.login,
        githubAvatar: session.githubAvatar || user?.avatarUrl,
        githubUser: user || undefined,
        authSource: session.authSource || 'pat',
      })
    : undefined;

  return NextResponse.json({
    connected: Boolean(effectiveToken),
    configured: oauthConfigured,
    method: session?.authSource || (envToken ? 'env' : 'none'),
    user,
    vaultToken,
    productionCallbackUrl: PRODUCTION_CALLBACK_URL,
  });
}
