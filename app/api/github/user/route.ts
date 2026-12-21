import { NextRequest, NextResponse } from 'next/server';
import { getGitHubTokenFromRequest, githubFetchJson } from '@/lib/github-api-server';

export async function GET(req: NextRequest) {
  const token = getGitHubTokenFromRequest(req);
  if (!token) {
    return NextResponse.json({ error: 'Connect your GitHub account to view your repositories.' }, { status: 401 });
  }

  const userRes = await githubFetchJson<{
    login: string;
    name: string | null;
    avatar_url: string;
    html_url: string;
    public_repos: number;
  }>('/user', token);

  if (!userRes.ok || !userRes.data) {
    return NextResponse.json(
      { error: userRes.error || 'GitHub token validation failed.' },
      { status: userRes.status || 401 }
    );
  }

  const reposRes = await githubFetchJson<
    Array<{
      full_name: string;
      name: string;
      owner: { login: string };
      html_url: string;
      description: string | null;
      default_branch: string;
      private: boolean;
      language: string | null;
      stargazers_count: number;
      updated_at: string;
    }>
  >('/user/repos?sort=updated&per_page=30&affiliation=owner,collaborator', token);

  return NextResponse.json({
    user: {
      login: userRes.data.login,
      name: userRes.data.name,
      avatarUrl: userRes.data.avatar_url,
      htmlUrl: userRes.data.html_url,
      publicRepos: userRes.data.public_repos,
      scopes: userRes.scopes || [],
    },
    repositories: (reposRes.data || []).map((r) => ({
      fullName: r.full_name,
      name: r.name,
      owner: r.owner.login,
      htmlUrl: r.html_url,
      description: r.description || '',
      defaultBranch: r.default_branch,
      visibility: r.private ? 'private' : 'public',
      primaryLanguage: r.language || '',
      stars: r.stargazers_count,
      updatedAt: r.updated_at,
    })),
  });
}
