'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, googleProvider } from '@/lib/firebase';
import {
  clearUserGitHubVault,
  getUserProfile,
  listRepositories,
  updateUserGitHubVault,
  upsertUserProfile,
} from '@/lib/firestore-data';
import {
  clearClientVaultToken,
  getClientVaultToken,
  getVaultHeaders,
  setClientVaultToken,
} from '@/lib/github-vault-client';
import type { GitHubUserInfo, RepositoryRecord } from '@/lib/types';

interface AppContextValue {
  user: User | null;
  authReady: boolean;
  authError: string | null;
  signIn: () => Promise<User | null>;
  logOut: () => Promise<void>;
  // Server-managed GitHub OAuth session (no tokens ever exposed to browser)
  githubConnected: boolean;
  githubOAuthConfigured: boolean;
  githubUser: GitHubUserInfo | null;
  refreshGitHubStatus: () => Promise<void>;
  disconnectGitHub: () => Promise<void>;
  // Shared repository context
  repositories: RepositoryRecord[];
  reposLoading: boolean;
  activeRepoId: string | null;
  setActiveRepoId: (id: string | null) => void;
  refreshRepositories: () => Promise<RepositoryRecord[]>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProviders({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [githubConnected, setGithubConnected] = useState(false);
  const [githubOAuthConfigured, setGithubOAuthConfigured] = useState(true);
  const [githubUser, setGithubUser] = useState<GitHubUserInfo | null>(null);

  const [repositories, setRepositories] = useState<RepositoryRecord[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const [activeRepoId, setActiveRepoId] = useState<string | null>(null);

  const refreshGitHubStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/status', {
        credentials: 'include',
        cache: 'no-store',
        headers: getVaultHeaders(),
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        connected?: boolean;
        configured?: boolean;
        user?: GitHubUserInfo | null;
        vaultToken?: string;
      };
      if (data.vaultToken) {
        setClientVaultToken(data.vaultToken);
        const currentUid = auth.currentUser?.uid;
        if (currentUid) {
          void updateUserGitHubVault(currentUid, {
            githubVaultToken: data.vaultToken,
            githubLogin: data.user?.login || '',
            githubMethod: 'pat',
          }).catch(() => {});
        }
      }
      setGithubConnected(Boolean(data.connected));
      setGithubOAuthConfigured(data.configured !== false);
      setGithubUser(data.user ?? null);
    } catch {
      // Keep public read-only browsing working even if status probe fails transiently
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/status', {
      credentials: 'include',
      cache: 'no-store',
      headers: getVaultHeaders(),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        if (data.vaultToken) {
          setClientVaultToken(data.vaultToken);
        }
        setGithubConnected(Boolean(data.connected));
        setGithubOAuthConfigured(data.configured !== false);
        setGithubUser(data.user ?? null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          await upsertUserProfile(nextUser.uid, {
            email: nextUser.email || '',
            displayName: nextUser.displayName || nextUser.email?.split('@')[0] || 'Developer',
            photoURL: nextUser.photoURL || '',
          });
          const profile = await getUserProfile(nextUser.uid);
          const localVault = getClientVaultToken();
          if (!localVault && profile?.githubVaultToken) {
            setClientVaultToken(profile.githubVaultToken);
            void refreshGitHubStatus();
          } else if (localVault && !profile?.githubVaultToken) {
            void updateUserGitHubVault(nextUser.uid, {
              githubVaultToken: localVault,
              githubLogin: profile?.githubLogin || '',
              githubTokenHint: profile?.githubTokenHint || '',
              githubMethod: profile?.githubMethod || 'pat',
            }).catch(() => {});
          }
        } catch (err) {
          console.error('Could not sync user profile:', err);
        }
      } else {
        setRepositories([]);
        setActiveRepoId(null);
      }
    });
    return unsubscribe;
  }, [refreshGitHubStatus]);

  const refreshRepositories = useCallback(async (): Promise<RepositoryRecord[]> => {
    const uid = auth.currentUser?.uid;
    if (!uid) {
      setRepositories([]);
      return [];
    }
    setReposLoading(true);
    try {
      const list = await listRepositories(uid);
      setRepositories(list);
      setActiveRepoId((prev) => {
        if (prev && list.some((r) => r.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
      return list;
    } catch (err) {
      console.error('Failed to load repositories:', err);
      return [];
    } finally {
      setReposLoading(false);
    }
  }, []);

  const uid = user?.uid;
  useEffect(() => {
    if (!authReady || !uid) return;
    let active = true;
    listRepositories(uid)
      .then((list) => {
        if (!active) return;
        setRepositories(list);
        setActiveRepoId((prev) => {
          if (prev && list.some((r) => r.id === prev)) return prev;
          return list[0]?.id ?? null;
        });
      })
      .catch((err) => {
        if (active) console.error('Failed to load repositories:', err);
      })
      .finally(() => {
        if (active) setReposLoading(false);
      });
    return () => {
      active = false;
    };
  }, [authReady, uid]);

  const signIn = useCallback(async (): Promise<User | null> => {
    setAuthError(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      return cred.user ?? auth.currentUser ?? null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in failed.';
      setAuthError(msg);
      throw err;
    }
  }, []);

  const disconnectGitHub = useCallback(async () => {
    const vaultHeaders = getVaultHeaders();
    clearClientVaultToken();
    const currentUid = auth.currentUser?.uid;
    if (currentUid) {
      await clearUserGitHubVault(currentUid).catch(() => {});
    }
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: vaultHeaders,
      });
    } catch {
      // ignore network failure during logout cleanup
    }
    setGithubConnected(false);
    setGithubUser(null);
  }, []);

  const logOut = useCallback(async () => {
    // Keep the user's encrypted GitHub token and connection intact across logout/login
    await signOut(auth);
  }, []);

  return (
    <AppContext.Provider
      value={{
        user,
        authReady,
        authError,
        signIn,
        logOut,
        githubConnected,
        githubOAuthConfigured,
        githubUser,
        refreshGitHubStatus,
        disconnectGitHub,
        repositories,
        reposLoading,
        activeRepoId,
        setActiveRepoId,
        refreshRepositories,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProviders');
  return ctx;
}
