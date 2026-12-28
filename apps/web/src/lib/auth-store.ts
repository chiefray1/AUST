"use client";

import { create } from "zustand";

import type { TokenResponse, User } from "@/lib/types";

const STORAGE_KEY = "aust.web.session.v1";

interface StoredSession {
  accessToken: string;
  refreshToken: string;
  user: User;
  mfaEnrollmentRequired: boolean;
}

interface AuthState {
  user: User | null;
  accessToken: string | null;
  refreshToken: string | null;
  hydrated: boolean;
  mfaEnrollmentRequired: boolean;
  hydrate: () => void;
  setSession: (payload: TokenResponse) => void;
  setUser: (user: User) => void;
  clear: () => void;
  clearMfaEnrollmentRequired: () => void;
}

function readStored(): StoredSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSession> | null;
    if (!parsed || typeof parsed.accessToken !== "string" || typeof parsed.refreshToken !== "string" || !parsed.user?.id) {
      window.localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken,
      user: parsed.user as User,
      mfaEnrollmentRequired: Boolean(parsed.mfaEnrollmentRequired),
    };
  } catch {
    return null;
  }
}

function writeStored(session: StoredSession | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!session) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Storage may be unavailable (private mode). Keep the in-memory session.
  }
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  accessToken: null,
  refreshToken: null,
  hydrated: false,
  mfaEnrollmentRequired: false,
  hydrate: () => {
    const stored = readStored();
    if (stored) {
      set({
        user: stored.user,
        accessToken: stored.accessToken,
        refreshToken: stored.refreshToken,
        mfaEnrollmentRequired: stored.mfaEnrollmentRequired,
        hydrated: true,
      });
    } else {
      set({ hydrated: true });
    }
  },
  setSession: (payload) => {
    const next: StoredSession = {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token,
      user: payload.user,
      mfaEnrollmentRequired: Boolean(payload.mfa_enrollment_required),
    };
    writeStored(next);
    set({
      user: next.user,
      accessToken: next.accessToken,
      refreshToken: next.refreshToken,
      mfaEnrollmentRequired: next.mfaEnrollmentRequired,
    });
  },
  setUser: (user) => {
    const state = get();
    if (state.accessToken && state.refreshToken) {
      writeStored({
        accessToken: state.accessToken,
        refreshToken: state.refreshToken,
        user,
        mfaEnrollmentRequired: state.mfaEnrollmentRequired && !user.mfa_enabled,
      });
    }
    set({ user, mfaEnrollmentRequired: state.mfaEnrollmentRequired && !user.mfa_enabled });
  },
  clear: () => {
    writeStored(null);
    set({ user: null, accessToken: null, refreshToken: null, mfaEnrollmentRequired: false });
  },
  clearMfaEnrollmentRequired: () => {
    const state = get();
    if (state.accessToken && state.refreshToken && state.user) {
      writeStored({
        accessToken: state.accessToken,
        refreshToken: state.refreshToken,
        user: state.user,
        mfaEnrollmentRequired: false,
      });
    }
    set({ mfaEnrollmentRequired: false });
  },
}));

export function hasPerm(user: User | null | undefined, perm: string): boolean {
  if (!user) return false;
  return user.permissions.includes("*") || user.permissions.includes(perm);
}

export function hasAnyPerm(user: User | null | undefined, perms: string[]): boolean {
  return perms.some((p) => hasPerm(user, p));
}

export function primaryRoleLabel(user: User | null | undefined): string {
  if (!user) return "";
  return user.roles?.[0]?.label ?? (user.role ? user.role.replace(/_/g, " ") : "Member");
}

export function isStudent(user: User | null | undefined): boolean {
  return Boolean(user?.student_profile);
}
