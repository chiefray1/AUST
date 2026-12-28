import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQueryClient } from '@tanstack/react-query';
import * as Network from 'expo-network';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';

import { ApiError, apiFetch, errorMessage, isOfflineLikeError } from '../api/client';
import type { Submission } from '../api/types';
import {
  clearSyncedItems,
  clearUnsyncedForAssignment,
  draftIsEmpty,
  enqueueSubmission,
  normalizeDrafts,
  normalizeQueue,
  removeDraft,
  removeQueueItem,
  retryQueueItem,
  summarizeQueue,
  syncQueue,
  type EnqueueInput,
  type QueueSummary,
  type QueuedSubmission,
  type SubmissionDraft,
  type SyncQueueResult,
} from '../lib/offlineQueue';
import { useAuth } from './auth-provider';

const QUEUE_KEY_PREFIX = 'aust.mobile.submissionQueue.v1';
const DRAFTS_KEY_PREFIX = 'aust.mobile.submissionDrafts.v1';

function queueKey(userId: string): string {
  return `${QUEUE_KEY_PREFIX}.${userId}`;
}
function draftsKey(userId: string): string {
  return `${DRAFTS_KEY_PREFIX}.${userId}`;
}

interface OfflineContextValue {
  /** True once the signed-in user's queue and drafts have been loaded from storage. */
  ready: boolean;
  online: boolean;
  queue: QueuedSubmission[];
  drafts: Record<string, SubmissionDraft>;
  syncing: boolean;
  summary: QueueSummary;
  lastSyncAt: string | null;
  lastSyncResult: SyncQueueResult | null;
  saveDraft: (assignmentId: string, values: { content: string; repoUrl: string; demoUrl: string }) => void;
  clearDraft: (assignmentId: string) => void;
  /** Drops any not-yet-synced queue entries for an assignment (e.g. after a direct online submit). */
  clearUnsynced: (assignmentId: string) => void;
  enqueue: (input: EnqueueInput) => void;
  removeItem: (id: string) => void;
  retryItem: (id: string) => void;
  clearSynced: () => void;
  syncNow: () => Promise<SyncQueueResult | null>;
  refreshOnline: () => Promise<boolean>;
}

const OfflineContext = createContext<OfflineContextValue | null>(null);

export function useOffline(): OfflineContextValue {
  const ctx = useContext(OfflineContext);
  if (!ctx) throw new Error('useOffline must be used inside OfflineProvider');
  return ctx;
}

function parseJson(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function deriveOnline(state: Network.NetworkState | null | undefined): boolean {
  if (!state) return true;
  if (state.isConnected === false) return false;
  if (state.isInternetReachable === false) return false;
  return true;
}

export function OfflineProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const userId = user?.id ?? null;

  const [ready, setReady] = useState(false);
  const [online, setOnline] = useState(true);
  const [queue, setQueue] = useState<QueuedSubmission[]>([]);
  const [drafts, setDrafts] = useState<Record<string, SubmissionDraft>>({});
  const [syncing, setSyncing] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [lastSyncResult, setLastSyncResult] = useState<SyncQueueResult | null>(null);

  const queueRef = useRef<QueuedSubmission[]>([]);
  const draftsRef = useRef<Record<string, SubmissionDraft>>({});
  const syncingRef = useRef(false);
  const readyRef = useRef(false);
  const onlineRef = useRef(true);
  const userIdRef = useRef<string | null>(userId);
  const loadTokenRef = useRef(0);

  const persistQueue = useCallback((uid: string | null, next: QueuedSubmission[]) => {
    if (!uid) return;
    AsyncStorage.setItem(queueKey(uid), JSON.stringify(next)).catch(() => undefined);
  }, []);

  const persistDrafts = useCallback((uid: string | null, next: Record<string, SubmissionDraft>) => {
    if (!uid) return;
    AsyncStorage.setItem(draftsKey(uid), JSON.stringify(next)).catch(() => undefined);
  }, []);

  /** Applies a queue snapshot while preserving items enqueued/removed since the snapshot was taken. */
  const applyQueue = useCallback(
    (next: QueuedSubmission[], persist = true) => {
      queueRef.current = next;
      setQueue(next);
      if (persist) persistQueue(userIdRef.current, next);
    },
    [persistQueue],
  );

  const applyDrafts = useCallback(
    (next: Record<string, SubmissionDraft>) => {
      draftsRef.current = next;
      setDrafts(next);
      persistDrafts(userIdRef.current, next);
    },
    [persistDrafts],
  );

  /** Merges status updates from a sync snapshot into the live queue without clobbering concurrent edits. */
  const mergeSnapshot = useCallback(
    (snapshot: QueuedSubmission[]): QueuedSubmission[] => {
      const byId = new Map(snapshot.map((item) => [item.id, item]));
      return queueRef.current.map((item) => byId.get(item.id) ?? item);
    },
    [],
  );

  // ---------------------------------------------------------------- per-user storage hydration
  useEffect(() => {
    userIdRef.current = userId;
    readyRef.current = false;
    setReady(false);
    setLastSyncResult(null);
    setLastSyncAt(null);
    const token = ++loadTokenRef.current;

    if (!userId) {
      queueRef.current = [];
      draftsRef.current = {};
      setQueue([]);
      setDrafts({});
      return;
    }

    (async () => {
      let storedQueue: QueuedSubmission[] = [];
      let storedDrafts: Record<string, SubmissionDraft> = {};
      try {
        const [rawQueue, rawDrafts] = await Promise.all([
          AsyncStorage.getItem(queueKey(userId)),
          AsyncStorage.getItem(draftsKey(userId)),
        ]);
        storedQueue = normalizeQueue(parseJson(rawQueue));
        storedDrafts = normalizeDrafts(parseJson(rawDrafts));
      } catch {
        // Storage may be unavailable (web private mode); continue with empty state.
      }
      if (loadTokenRef.current !== token) return;
      queueRef.current = storedQueue;
      draftsRef.current = storedDrafts;
      setQueue(storedQueue);
      setDrafts(storedDrafts);
      readyRef.current = true;
      setReady(true);
    })().catch(() => {
      if (loadTokenRef.current === token) {
        readyRef.current = true;
        setReady(true);
      }
    });
  }, [userId]);

  // ---------------------------------------------------------------- network status
  const refreshOnline = useCallback(async (): Promise<boolean> => {
    try {
      const state = await Network.getNetworkStateAsync();
      const next = deriveOnline(state);
      onlineRef.current = next;
      setOnline(next);
      return next;
    } catch {
      // If network state cannot be read, assume online and let requests fail naturally.
      return onlineRef.current;
    }
  }, []);

  useEffect(() => {
    refreshOnline().catch(() => undefined);
    let subscription: { remove: () => void } | null = null;
    try {
      subscription = Network.addNetworkStateListener((event) => {
        const next = deriveOnline(event);
        onlineRef.current = next;
        setOnline(next);
      });
    } catch {
      // Listener unsupported on this platform; periodic refresh on foreground still works.
    }
    return () => {
      subscription?.remove();
    };
  }, [refreshOnline]);

  // ---------------------------------------------------------------- sync engine
  const syncNow = useCallback(async (): Promise<SyncQueueResult | null> => {
    if (!userIdRef.current) return null;
    if (syncingRef.current) return null;
    const current = queueRef.current;
    if (!current.some((item) => item.status === 'pending')) return null;

    syncingRef.current = true;
    setSyncing(true);
    try {
      const executor = async (item: QueuedSubmission) => {
        try {
          const res = await apiFetch<Submission>(`/assignments/${item.assignmentId}/submissions`, {
            method: 'POST',
            body: {
              content: item.payload.content ?? null,
              repo_url: item.payload.repo_url ?? null,
              demo_url: item.payload.demo_url ?? null,
              document_ids: item.payload.document_ids ?? [],
            },
          });
          return { ok: true as const, submissionId: res.id, status: res.status, version: res.version };
        } catch (err) {
          const retryable =
            isOfflineLikeError(err) ||
            (err instanceof ApiError && (err.retryable || err.status === 401 || err.status === 408 || err.status === 429));
          return {
            ok: false as const,
            error: errorMessage(err),
            code: err instanceof ApiError ? err.code : undefined,
            retryable,
          };
        }
      };

      const result = await syncQueue(queueRef.current, executor, {
        onProgress: (snapshot) => {
          applyQueue(mergeSnapshot(snapshot));
        },
      });

      applyQueue(mergeSnapshot(result.queue));
      const finishedAt = new Date().toISOString();
      setLastSyncAt(finishedAt);
      setLastSyncResult(result);

      if (result.synced.length > 0) {
        queryClient.invalidateQueries().catch(() => undefined);
      }
      return result;
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [applyQueue, mergeSnapshot, queryClient]);

  // Auto-sync when connectivity returns or after the queue is first hydrated while online.
  useEffect(() => {
    if (!ready || !online) return;
    if (!queueRef.current.some((item) => item.status === 'pending')) return;
    syncNow().catch(() => undefined);
  }, [ready, online, syncNow]);

  // Auto-sync when the app returns to the foreground.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      refreshOnline()
        .then((isOnline) => {
          if (isOnline && readyRef.current && queueRef.current.some((item) => item.status === 'pending')) {
            return syncNow();
          }
          return null;
        })
        .catch(() => undefined);
    });
    return () => subscription.remove();
  }, [refreshOnline, syncNow]);

  // ---------------------------------------------------------------- public actions
  const saveDraft = useCallback(
    (assignmentId: string, values: { content: string; repoUrl: string; demoUrl: string }) => {
      if (!userIdRef.current) return;
      const next =
        draftIsEmpty(values) && draftsRef.current[assignmentId]
          ? removeDraft(draftsRef.current, assignmentId)
          : {
              ...draftsRef.current,
              [assignmentId]: {
                assignmentId,
                content: values.content,
                repoUrl: values.repoUrl,
                demoUrl: values.demoUrl,
                updatedAt: new Date().toISOString(),
              },
            };
      applyDrafts(next);
    },
    [applyDrafts],
  );

  const clearDraft = useCallback(
    (assignmentId: string) => {
      if (!userIdRef.current) return;
      const next = removeDraft(draftsRef.current, assignmentId);
      if (next !== draftsRef.current) applyDrafts(next);
    },
    [applyDrafts],
  );

  const clearUnsynced = useCallback(
    (assignmentId: string) => {
      const next = clearUnsyncedForAssignment(queueRef.current, assignmentId);
      if (next !== queueRef.current) applyQueue(next);
    },
    [applyQueue],
  );

  const enqueue = useCallback(
    (input: EnqueueInput) => {
      if (!userIdRef.current) return;
      const next = enqueueSubmission(queueRef.current, input);
      applyQueue(next);
    },
    [applyQueue],
  );

  const removeItem = useCallback(
    (id: string) => {
      const next = removeQueueItem(queueRef.current, id);
      if (next !== queueRef.current) applyQueue(next);
    },
    [applyQueue],
  );

  const retryItem = useCallback(
    (id: string) => {
      const next = retryQueueItem(queueRef.current, id);
      if (next !== queueRef.current) applyQueue(next);
    },
    [applyQueue],
  );

  const clearSynced = useCallback(() => {
    const next = clearSyncedItems(queueRef.current);
    if (next !== queueRef.current) applyQueue(next);
  }, [applyQueue]);

  const summary = useMemo(() => summarizeQueue(queue), [queue]);

  const value = useMemo<OfflineContextValue>(
    () => ({
      ready,
      online,
      queue,
      drafts,
      syncing,
      summary,
      lastSyncAt,
      lastSyncResult,
      saveDraft,
      clearDraft,
      clearUnsynced,
      enqueue,
      removeItem,
      retryItem,
      clearSynced,
      syncNow,
      refreshOnline,
    }),
    [
      ready,
      online,
      queue,
      drafts,
      syncing,
      summary,
      lastSyncAt,
      lastSyncResult,
      saveDraft,
      clearDraft,
      clearUnsynced,
      enqueue,
      removeItem,
      retryItem,
      clearSynced,
      syncNow,
      refreshOnline,
    ],
  );

  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
}
