import AsyncStorage from '@react-native-async-storage/async-storage';

import type { SessionUser } from './types';

export const SESSION_STORAGE_KEY = 'aust.mobile.session.v1';

export interface Session {
  accessToken: string;
  refreshToken: string;
  user: SessionUser;
  /** True when the backend requires the user to enrol TOTP MFA for their privileged role. */
  mfaEnrollmentRequired: boolean;
}

type SessionListener = (session: Session | null) => void;

let currentSession: Session | null = null;
const listeners = new Set<SessionListener>();

function emit(): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener(currentSession);
    } catch {
      // Listener errors must never break auth state propagation.
    }
  }
}

/** In-memory session (tokens + user). `null` when signed out. */
export function getSession(): Session | null {
  return currentSession;
}

export function subscribeSession(listener: SessionListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function parseStoredSession(raw: string): Session | null {
  try {
    const parsed = JSON.parse(raw) as Partial<Session> | null;
    if (
      !parsed ||
      typeof parsed.accessToken !== 'string' ||
      typeof parsed.refreshToken !== 'string' ||
      !parsed.user ||
      typeof parsed.user !== 'object' ||
      typeof parsed.user.id !== 'string'
    ) {
      return null;
    }
    return {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken,
      user: parsed.user as SessionUser,
      mfaEnrollmentRequired: Boolean(parsed.mfaEnrollmentRequired),
    };
  } catch {
    return null;
  }
}

/** Rehydrates the persisted session on launch. Corrupt entries are discarded. */
export async function loadStoredSession(): Promise<Session | null> {
  try {
    const raw = await AsyncStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) {
      currentSession = null;
      return null;
    }
    const parsed = parseStoredSession(raw);
    if (!parsed) {
      await AsyncStorage.removeItem(SESSION_STORAGE_KEY);
      currentSession = null;
      return null;
    }
    currentSession = parsed;
  } catch {
    currentSession = null;
  }
  return currentSession;
}

/** Updates the in-memory session and persists it. Listeners are notified immediately. */
export async function persistSession(next: Session): Promise<void> {
  currentSession = next;
  emit();
  try {
    await AsyncStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Persisting the session is best-effort; the in-memory session keeps working this run.
  }
}

export async function updateSessionUser(user: SessionUser): Promise<void> {
  const session = currentSession;
  if (!session) return;
  await persistSession({ ...session, user });
}

/** Clears the session from memory and storage. Notifies listeners if a session existed. */
export async function clearStoredSession(): Promise<void> {
  const hadSession = currentSession !== null;
  currentSession = null;
  try {
    await AsyncStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // ignore storage errors on sign-out
  }
  if (hadSession) emit();
}
