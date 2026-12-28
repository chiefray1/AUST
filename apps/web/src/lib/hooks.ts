"use client";

import { useEffect, useState } from "react";

/** Reads a query-string parameter without requiring a Suspense boundary and lets pages update it. */
export function useQueryParam(key: string, fallback: string): [string, (value: string) => void] {
  const [value, setValue] = useState(fallback);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const found = params.get(key);
    if (found) setValue(found);
  }, [key]);

  const update = (next: string) => {
    setValue(next);
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (next && next !== fallback) url.searchParams.set(key, next);
    else url.searchParams.delete(key);
    window.history.replaceState(null, "", url.toString());
  };

  return [value, update];
}

/** Reads a query-string parameter once on mount (e.g. reset tokens, deep links). */
export function useInitialQueryParam(key: string): string {
  const [value, setValue] = useState("");
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setValue(params.get(key) || "");
  }, [key]);
  return value;
}
