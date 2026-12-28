import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { apiFetch, onSessionExpired } from '../api/client';
import {
  clearStoredSession,
  getSession,
  loadStoredSession,
  persistSession,
  subscribeSession,
  updateSessionUser,
  type Session,
} from '../api/session';
import type { AuthTokensResponse, SessionUser } from '../api/types';

interface AuthContextValue {
  /** True after the persisted session has been read from storage. */
  hydrated: boolean;
  session: Session | null;
  user: SessionUser | null;
  signIn: (tokens: AuthTokensResponse) => Promise<void>;
  signOut: () => Promise<void>;
  /** Re-fetches `/auth/me` and updates the cached session user. */
  refreshUser: () => Promise<void>;
  setUser: (user: SessionUser) => Promise<void>;
  /** Clears the forced MFA-enrolment flag after the user enables TOTP. */
  completeMfaEnrollment: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeSession((next) => {
      if (active) setSession(next);
    });
    const unsubscribeExpired = onSessionExpired(() => {
      if (active) setSession(null);
    });
    loadStoredSession()
      .then((stored) => {
        if (!active) return;
        setSession(stored);
      })
      .finally(() => {
        if (active) setHydrated(true);
      });
    return () => {
      active = false;
      unsubscribe();
      unsubscribeExpired();
    };
  }, []);

  const signIn = useCallback(async (tokens: AuthTokensResponse) => {
    await persistSession({
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      user: tokens.user,
      mfaEnrollmentRequired: Boolean(tokens.mfa_enrollment_required),
    });
  }, []);

  const signOut = useCallback(async () => {
    const current = session;
    if (current?.refreshToken) {
      try {
        await apiFetch('/auth/logout', {
          method: 'POST',
          body: { refresh_token: current.refreshToken },
          auth: false,
          timeoutMs: 6000,
        });
      } catch {
        // Best-effort revocation: local sign-out must still succeed offline.
      }
    }
    await clearStoredSession();
    queryClient.clear();
  }, [queryClient, session]);

  const refreshUser = useCallback(async () => {
    const me = await apiFetch<SessionUser>('/auth/me');
    await updateSessionUser(me);
  }, []);

  const setUser = useCallback(async (user: SessionUser) => {
    await updateSessionUser(user);
  }, []);

  const completeMfaEnrollment = useCallback(async () => {
    const me = await apiFetch<SessionUser>('/auth/me');
    const current = getSession();
    if (!current) return;
    await persistSession({ ...current, user: me, mfaEnrollmentRequired: false });
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      hydrated,
      session,
      user: session?.user ?? null,
      signIn,
      signOut,
      refreshUser,
      setUser,
      completeMfaEnrollment,
    }),
    [hydrated, session, signIn, signOut, refreshUser, setUser, completeMfaEnrollment],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
