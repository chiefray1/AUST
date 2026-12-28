import { clearStoredSession, getSession, persistSession } from './session';
import type { AuthTokensResponse } from './types';

/**
 * Base URL of the FastAPI backend, including the `/api/v1` prefix.
 *
 * Configure via `EXPO_PUBLIC_API_URL` in `apps/mobile/.env`:
 *   - Web / iOS simulator : http://localhost:8000/api/v1
 *   - Android emulator    : http://10.0.2.2:8000/api/v1
 *   - Physical device     : http://<LAN-IP>:8000/api/v1
 */
const DEFAULT_API_URL = 'http://localhost:8000/api/v1';

export const API_BASE_URL = (process.env.EXPO_PUBLIC_API_URL || DEFAULT_API_URL).replace(/\/+$/, '');

const DEFAULT_TIMEOUT_MS = 30_000;
/** AI mentor replies can take longer than regular CRUD requests. */
export const AI_TIMEOUT_MS = 120_000;

export type QueryValue = string | number | boolean | null | undefined;

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, QueryValue>;
  /** Attach `Authorization: Bearer` and refresh on 401. Defaults to true. */
  auth?: boolean;
  timeoutMs?: number;
  headers?: Record<string, string>;
}

/** Normalised error for every API failure (HTTP error envelope or network failure). */
export class ApiError extends Error {
  status: number;
  code: string;
  fields?: unknown;
  /** True for transient failures worth retrying (network, 408, 429, 5xx). */
  retryable: boolean;
  /** True when the request never received an HTTP response. */
  isNetworkError: boolean;

  constructor(params: {
    status: number;
    code: string;
    message: string;
    fields?: unknown;
    retryable?: boolean;
    isNetworkError?: boolean;
  }) {
    super(params.message);
    this.name = 'ApiError';
    this.status = params.status;
    this.code = params.code;
    this.fields = params.fields;
    this.retryable = params.retryable ?? false;
    this.isNetworkError = params.isNetworkError ?? false;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Something went wrong. Please try again.';
}

/** True when a failed request can be treated as "offline / unreachable" rather than a server rejection. */
export function isOfflineLikeError(error: unknown): boolean {
  return error instanceof ApiError && (error.isNetworkError || error.status === 0);
}

// --------------------------------------------------------------------------- URL / envelope helpers

export function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const base = /^https?:\/\//i.test(path) ? path : `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
  if (!query) return base;
  const parts: string[] = [];
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  if (parts.length === 0) return base;
  return `${base}${base.includes('?') ? '&' : '?'}${parts.join('&')}`;
}

export interface ParsedErrorEnvelope {
  code: string;
  message: string;
  fields?: unknown;
}

/**
 * Parses the backend error envelope `{ detail: { code, message, fields? } }`.
 * Also tolerates plain `{ detail: "..." }`, legacy FastAPI validation lists and non-JSON bodies.
 */
export function parseErrorEnvelope(status: number, text: string): ParsedErrorEnvelope {
  const fallback: ParsedErrorEnvelope = {
    code: status === 0 ? 'network_error' : `http_${status}`,
    message: status === 0 ? 'Request failed.' : `Request failed with status ${status}.`,
  };
  if (!text) return fallback;
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return { code: fallback.code, message: text.trim().slice(0, 300) || fallback.message };
  }
  if (!payload || typeof payload !== 'object') return fallback;
  const record = payload as Record<string, unknown>;
  const detail = record.detail;
  if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
    const d = detail as Record<string, unknown>;
    return {
      code: typeof d.code === 'string' && d.code ? d.code : fallback.code,
      message: typeof d.message === 'string' && d.message ? d.message : fallback.message,
      fields: d.fields,
    };
  }
  if (Array.isArray(detail)) {
    const parts = detail.map((entry) => {
      if (entry && typeof entry === 'object') {
        const e = entry as Record<string, unknown>;
        const loc = Array.isArray(e.loc) ? e.loc.filter((part) => part !== 'body').join('.') : '';
        const msg = typeof e.msg === 'string' ? e.msg : 'Invalid value';
        return loc ? `${loc}: ${msg}` : msg;
      }
      return String(entry);
    });
    return { code: 'validation_error', message: parts.join('; ') || 'Request validation failed.', fields: detail };
  }
  if (typeof detail === 'string' && detail) return { code: fallback.code, message: detail };
  if (typeof record.message === 'string' && record.message) return { code: fallback.code, message: record.message };
  return fallback;
}

// --------------------------------------------------------------------------- session expiry listeners

type SessionExpiredListener = () => void;
const sessionExpiredListeners = new Set<SessionExpiredListener>();

/** Registers a callback invoked when the refresh token is definitively rejected (client-side logout). */
export function onSessionExpired(listener: SessionExpiredListener): () => void {
  sessionExpiredListeners.add(listener);
  return () => {
    sessionExpiredListeners.delete(listener);
  };
}

async function expireSession(): Promise<void> {
  await clearStoredSession();
  for (const listener of Array.from(sessionExpiredListeners)) {
    try {
      listener();
    } catch {
      // ignore cleanup failures
    }
  }
}

// --------------------------------------------------------------------------- fetch core

function networkError(cause: unknown): ApiError {
  const aborted = cause instanceof Error && (cause.name === 'AbortError' || /abort/i.test(cause.message));
  return new ApiError({
    status: 0,
    code: aborted ? 'timeout' : 'network_error',
    message: aborted
      ? 'The request timed out. Check your connection and try again.'
      : 'Cannot reach the AUST server. Check your connection and try again.',
    retryable: true,
    isNetworkError: true,
  });
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function safeText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return '';
  }
}

// --------------------------------------------------------------------------- token refresh (single-flight)

let refreshInFlight: Promise<string | null> | null = null;

/**
 * Refreshes the access token using the stored refresh token.
 *
 * - Concurrent callers share one in-flight request (refresh tokens rotate and are single-use).
 * - A 401/403 from `/auth/refresh` is definitive: the session is cleared and listeners fire.
 * - A network failure / 5xx preserves the session (the user may simply be offline) and throws.
 */
export function refreshAccessToken(): Promise<string | null> {
  if (!refreshInFlight) {
    refreshInFlight = performRefresh().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

async function performRefresh(): Promise<string | null> {
  const session = getSession();
  if (!session?.refreshToken) {
    await expireSession();
    return null;
  }
  let response: Response;
  try {
    response = await fetchWithTimeout(
      buildUrl('/auth/refresh'),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ refresh_token: session.refreshToken }),
      },
      DEFAULT_TIMEOUT_MS,
    );
  } catch (cause) {
    throw networkError(cause);
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      await expireSession();
      return null;
    }
    // Transient server-side problem: keep the session and let the caller retry later.
    const text = await safeText(response);
    const env = parseErrorEnvelope(response.status, text);
    throw new ApiError({
      status: response.status,
      code: env.code,
      message: env.message,
      fields: env.fields,
      retryable: response.status === 408 || response.status === 429 || response.status >= 500,
    });
  }

  let data: AuthTokensResponse;
  try {
    data = (await response.json()) as AuthTokensResponse;
  } catch {
    throw new ApiError({
      status: response.status,
      code: 'invalid_response',
      message: 'The server returned an unexpected session response.',
      retryable: true,
    });
  }
  if (!data || typeof data.access_token !== 'string' || typeof data.refresh_token !== 'string') {
    throw new ApiError({
      status: response.status,
      code: 'invalid_response',
      message: 'The server returned an incomplete session response.',
      retryable: false,
    });
  }
  const current = getSession();
  // If the user signed out while the refresh was in flight, do not resurrect the session.
  if (!current) return null;
  await persistSession({
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    user: data.user ?? current.user,
    mfaEnrollmentRequired: Boolean(data.mfa_enrollment_required),
  });
  return data.access_token;
}

async function performRequest(
  url: string,
  init: RequestInit,
  options: { auth: boolean; timeoutMs: number },
): Promise<Response> {
  const attempt = async (token: string | null): Promise<Response> => {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...((init.headers as Record<string, string> | undefined) ?? {}),
    };
    if (options.auth && token) headers.Authorization = `Bearer ${token}`;
    try {
      return await fetchWithTimeout(url, { ...init, headers }, options.timeoutMs);
    } catch (cause) {
      throw networkError(cause);
    }
  };

  let response = await attempt(options.auth ? getSession()?.accessToken ?? null : null);

  if (response.status === 401 && options.auth) {
    // Drain the body so the connection can be reused, then attempt one single-flight refresh.
    await safeText(response);
    const refreshed = await refreshAccessToken();
    if (!refreshed) {
      throw new ApiError({
        status: 401,
        code: 'session_expired',
        message: 'Your session has expired. Please sign in again.',
        retryable: false,
      });
    }
    response = await attempt(refreshed);
  }

  return response;
}

async function throwForResponse(response: Response): Promise<never> {
  const text = await safeText(response);
  const env = parseErrorEnvelope(response.status, text);
  throw new ApiError({
    status: response.status,
    code: env.code,
    message: env.message,
    fields: env.fields,
    retryable: response.status === 408 || response.status === 429 || response.status >= 500,
  });
}

/**
 * Performs a JSON API request and parses the JSON response.
 * Throws `ApiError` for HTTP error envelopes, refresh failures and network errors.
 */
export async function apiFetch<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const { method = 'GET', body, query, auth = true, timeoutMs = DEFAULT_TIMEOUT_MS, headers } = options;
  const url = buildUrl(path, query);
  const init: RequestInit = {
    method,
    headers: { ...(headers ?? {}) },
  };
  if (body !== undefined) {
    (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const response = await performRequest(url, init, { auth, timeoutMs });
  if (!response.ok) await throwForResponse(response);
  if (response.status === 204) return undefined as T;
  const text = await safeText(response);
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError({
      status: response.status,
      code: 'invalid_response',
      message: 'The server returned an unexpected response.',
      retryable: false,
    });
  }
}

/**
 * Uploads a `multipart/form-data` body (e.g. `FormData` with a document file).
 * Uses the same bearer token + single-flight refresh flow as `apiFetch`.
 * Do not set the `Content-Type` header manually — fetch adds the multipart boundary.
 */
export async function apiUpload<T>(path: string, formData: FormData, timeoutMs = 90_000): Promise<T> {
  const response = await performRequest(
    buildUrl(path),
    { method: 'POST', body: formData },
    { auth: true, timeoutMs },
  );
  if (!response.ok) await throwForResponse(response);
  const text = await safeText(response);
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError({
      status: response.status,
      code: 'invalid_response',
      message: 'The server returned an unexpected response.',
      retryable: false,
    });
  }
}

/** Same auth/refresh handling as `apiFetch` but returns the raw `Response` (for file downloads on web). */
export async function apiFetchRaw(path: string, options: ApiRequestOptions = {}): Promise<Response> {
  const { method = 'GET', query, auth = true, timeoutMs = DEFAULT_TIMEOUT_MS, headers, body } = options;
  const url = buildUrl(path, query);
  const init: RequestInit = { method, headers: { ...(headers ?? {}) } };
  if (body !== undefined) {
    (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const response = await performRequest(url, init, { auth, timeoutMs });
  if (!response.ok) await throwForResponse(response);
  return response;
}
