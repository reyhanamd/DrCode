'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, googleProvider } from '@/lib/firebase';
import { listRepositories, upsertUserProfile } from '@/lib/firestore-data';
import type { GitHubUserInfo, RepositoryRecord } from '@/lib/types';

interface AppContextValue {
  user: User | null;
  authReady: boolean;
  authError: string | null;
  signIn: () => Promise<void>;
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
      const res = await fetch('/api/auth/status', { credentials: 'include', cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        connected?: boolean;
        configured?: boolean;
        user?: GitHubUserInfo | null;
      };
      setGithubConnected(Boolean(data.connected));
      setGithubOAuthConfigured(data.configured !== false);
      setGithubUser(data.user ?? null);
    } catch {
      // Keep public read-only browsing working even if status probe fails transiently
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/status', { credentials: 'include', cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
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
        } catch (err) {
          console.error('Could not sync user profile:', err);
        }
      } else {
        setRepositories([]);
        setActiveRepoId(null);
      }
    });
    return unsubscribe;
  }, []);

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

  const signIn = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in failed.';
      setAuthError(msg);
      throw err;
    }
  }, []);

  const disconnectGitHub = useCallback(async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
    } catch {
      // ignore network failure during logout cleanup
    }
    setGithubConnected(false);
    setGithubUser(null);
  }, []);

  const logOut = useCallback(async () => {
    await disconnectGitHub();
    await signOut(auth);
  }, [disconnectGitHub]);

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
