"use client";

import { useAuthStore } from "@/lib/auth-store";

export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api/v1").replace(/\/+$/, "");

export class ApiError extends Error {
  status: number;
  code: string;
  fields?: unknown;

  constructor(status: number, code: string, message: string, fields?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "Something went wrong. Please try again.";
}

function buildUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${API_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

function parseErrorPayload(
  payload: unknown,
  status: number,
  rawText: string,
): { code: string; message: string; fields?: unknown } {
  const fallback = {
    code: status === 0 ? "network_error" : `http_${status}`,
    message: rawText.trim().slice(0, 300) || `Request failed with status ${status}.`,
  };
  if (!payload || typeof payload !== "object") return fallback;
  const record = payload as Record<string, unknown>;
  const detail = record.detail;
  if (detail && typeof detail === "object" && !Array.isArray(detail)) {
    const d = detail as Record<string, unknown>;
    return {
      code: typeof d.code === "string" && d.code ? d.code : fallback.code,
      message: typeof d.message === "string" && d.message ? d.message : fallback.message,
      fields: d.fields,
    };
  }
  if (Array.isArray(detail)) {
    const parts = detail.map((entry) => {
      if (entry && typeof entry === "object") {
        const e = entry as Record<string, unknown>;
        const loc = Array.isArray(e.loc) ? e.loc.filter((part) => part !== "body").join(".") : "";
        const msg = typeof e.msg === "string" ? e.msg : "Invalid value";
        return loc ? `${loc}: ${msg}` : msg;
      }
      return String(entry);
    });
    return { code: "validation_error", message: parts.join("; ") || fallback.message, fields: detail };
  }
  if (typeof detail === "string" && detail) return { ...fallback, message: detail };
  if (typeof record.message === "string" && record.message) return { ...fallback, message: record.message };
  return fallback;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  formData?: FormData;
  auth?: boolean;
  headers?: Record<string, string>;
  allowRefresh?: boolean;
}

let refreshPromise: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  const refreshToken = useAuthStore.getState().refreshToken;
  if (!refreshToken) return null;
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const res = await fetch(buildUrl("/auth/refresh"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refresh_token: refreshToken }),
        });
        if (!res.ok) {
          useAuthStore.getState().clear();
          return null;
        }
        const data = (await res.json()) as {
          access_token: string;
          refresh_token: string;
          user: Parameters<ReturnType<typeof useAuthStore.getState>["setSession"]>[0]["user"];
          mfa_enrollment_required?: boolean;
        };
        useAuthStore.getState().setSession({
          ...data,
          token_type: "bearer",
          expires_in: 0,
        });
        return data.access_token;
      } catch {
        return null;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

async function doFetch(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new ApiError(
      0,
      "network_error",
      "Cannot reach the AUST API. Check that the backend is running and your connection is available.",
    );
  }
}

async function rawFetch(path: string, options: RequestOptions = {}): Promise<Response> {
  const { method = "GET", body, formData, auth = true, headers = {}, allowRefresh = true } = options;
  const url = buildUrl(path);

  const buildInit = (token: string | null): RequestInit => {
    const h: Record<string, string> = { Accept: "application/json", ...headers };
    if (auth && token) h.Authorization = `Bearer ${token}`;
    let requestBody: BodyInit | undefined;
    if (formData) {
      requestBody = formData;
    } else if (body !== undefined) {
      h["Content-Type"] = "application/json";
      requestBody = JSON.stringify(body);
    }
    return { method, headers: h, body: requestBody, cache: "no-store" };
  };

  const token = auth ? useAuthStore.getState().accessToken : null;
  let res = await doFetch(url, buildInit(token));

  if (res.status === 401 && auth && allowRefresh && useAuthStore.getState().refreshToken) {
    const nextToken = await refreshAccessToken();
    if (nextToken) {
      res = await doFetch(url, buildInit(nextToken));
    } else {
      throw new ApiError(401, "session_expired", "Your session has expired. Please sign in again.");
    }
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let payload: unknown = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      payload = null;
    }
    const parsed = parseErrorPayload(payload, res.status, text);
    throw new ApiError(res.status, parsed.code, parsed.message, parsed.fields);
  }
  return res;
}

async function parseJson<T>(res: Response): Promise<T> {
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

interface MethodOptions {
  auth?: boolean;
  headers?: Record<string, string>;
}

export const api = {
  async get<T>(path: string, options: MethodOptions = {}): Promise<T> {
    const res = await rawFetch(path, { method: "GET", ...options });
    return parseJson<T>(res);
  },
  async post<T>(path: string, body?: unknown, options: MethodOptions = {}): Promise<T> {
    const res = await rawFetch(path, { method: "POST", body, ...options });
    return parseJson<T>(res);
  },
  async put<T>(path: string, body?: unknown, options: MethodOptions = {}): Promise<T> {
    const res = await rawFetch(path, { method: "PUT", body, ...options });
    return parseJson<T>(res);
  },
  async patch<T>(path: string, body?: unknown, options: MethodOptions = {}): Promise<T> {
    const res = await rawFetch(path, { method: "PATCH", body, ...options });
    return parseJson<T>(res);
  },
  async delete<T = unknown>(path: string, options: MethodOptions = {}): Promise<T> {
    const res = await rawFetch(path, { method: "DELETE", ...options });
    return parseJson<T>(res);
  },
  async upload<T>(path: string, formData: FormData, options: MethodOptions = {}): Promise<T> {
    const res = await rawFetch(path, { method: "POST", formData, ...options });
    return parseJson<T>(res);
  },
  async blob(path: string): Promise<Blob> {
    const res = await rawFetch(path, { method: "GET" });
    return res.blob();
  },
};

export async function downloadFile(path: string, fallbackName = "download"): Promise<void> {
  const res = await rawFetch(path, { method: "GET" });
  const blob = await res.blob();
  let filename = fallbackName;
  const disposition = res.headers.get("content-disposition") || "";
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  if (match?.[1]) {
    try {
      filename = decodeURIComponent(match[1]);
    } catch {
      filename = match[1];
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function queryString(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}
