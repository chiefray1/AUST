"use client";

import { useCallback, useState } from "react";

import { useToast } from "@/components/toast";
import { errorMessage } from "@/lib/api";

/**
 * Wraps an async UI action with a busy flag, success toast and consistent error toasts.
 * Returns true when the action succeeded.
 */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const run = useCallback(
    async (fn: () => Promise<void>, successMessage?: string): Promise<boolean> => {
      setBusy(true);
      try {
        await fn();
        if (successMessage) toast.success(successMessage);
        return true;
      } catch (err) {
        toast.error(errorMessage(err));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [toast],
  );
  return { busy, run };
}

export function formDataOf(event: { currentTarget: HTMLFormElement }): FormData {
  return new FormData(event.currentTarget);
}

export function fieldText(fd: FormData, key: string): string {
  const value = fd.get(key);
  return typeof value === "string" ? value.trim() : "";
}

export function fieldNumber(fd: FormData, key: string): number | null {
  const value = fieldText(fd, key);
  if (!value) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function fieldBool(fd: FormData, key: string): boolean {
  return fd.get(key) === "on" || fd.get(key) === "true";
}
