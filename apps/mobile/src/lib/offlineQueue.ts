/**
 * Pure offline submission queue + draft logic for the AUST mobile client.
 *
 * This module has **no** React Native / Expo / DOM imports so it can be executed and
 * unit-tested directly in Node (`npm test`). Persistence, network detection and the
 * actual HTTP call live in `OfflineProvider` which supplies an executor callback.
 *
 * State transitions for a queued submission:
 *
 *   enqueue ──▶ pending ──(sync starts)──▶ syncing
 *                                            │
 *              ┌─────────────────────────────┼──────────────────────────────┐
 *              ▼                             ▼                              ▼
 *           synced                        failed                         pending
 *     (server id stored)        (4xx business error;         (network/5xx/429; queue halts,
 *                                 queue continues)              retried on next "Sync now")
 *
 * A queue item in `syncing` state found at rest (app killed mid-request) is recovered as
 * `pending` by `normalizeQueue`, because the server request may never have reached the API.
 */

export type QueueStatus = 'pending' | 'syncing' | 'synced' | 'failed';

export interface SubmissionPayload {
  content?: string;
  repo_url?: string;
  demo_url?: string;
  document_ids?: string[];
}

export interface QueuedSubmission {
  /** Client-generated id, stable for the life of the queue item. */
  id: string;
  assignmentId: string;
  projectId: string;
  assignmentTitle: string | null;
  stageNumber: number | null;
  payload: SubmissionPayload;
  status: QueueStatus;
  /** Last error message (for `failed` items, or the last failed attempt of a `pending` item). */
  error: string | null;
  errorCode: string | null;
  /** Server submission id once `synced`. */
  serverSubmissionId: string | null;
  serverStatus: string | null;
  serverVersion: number | null;
  createdAt: string;
  updatedAt: string;
  /** Number of sync attempts made. */
  attempts: number;
  lastAttemptAt: string | null;
}

export interface SubmissionDraft {
  assignmentId: string;
  content: string;
  repoUrl: string;
  demoUrl: string;
  updatedAt: string;
}

export interface EnqueueInput {
  assignmentId: string;
  projectId: string;
  assignmentTitle?: string | null;
  stageNumber?: number | null;
  payload: SubmissionPayload;
}

export type SubmitOutcome =
  | { ok: true; submissionId: string; status?: string; version?: number }
  | { ok: false; error: string; code?: string; retryable: boolean };

export type SubmitExecutor = (item: QueuedSubmission) => Promise<SubmitOutcome>;

export interface SyncQueueOptions {
  /** Injectable clock for deterministic tests. Defaults to `new Date().toISOString()`. */
  now?: () => string;
  /** Called with the updated queue snapshot after every state transition. */
  onProgress?: (queue: QueuedSubmission[]) => void;
}

export interface SyncQueueResult {
  /** Final queue snapshot produced by this run. */
  queue: QueuedSubmission[];
  synced: QueuedSubmission[];
  failed: QueuedSubmission[];
  /** True when a retryable failure stopped the run before later items were attempted. */
  halted: boolean;
  haltedById: string | null;
  /** Items still awaiting sync after this run (includes the halted item). */
  remaining: number;
}

export interface QueueSummary {
  pending: number;
  syncing: number;
  failed: number;
  synced: number;
  /** Items a user still needs to care about (pending + syncing + failed). */
  outstanding: number;
}

const QUEUE_STATUSES: QueueStatus[] = ['pending', 'syncing', 'synced', 'failed'];

// --------------------------------------------------------------------------- helpers

function isoNow(): string {
  return new Date().toISOString();
}

function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err) return err;
  return 'Network request failed.';
}

function replaceAt<T>(items: T[], index: number, value: T): T[] {
  const next = items.slice();
  next[index] = value;
  return next;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Trims text fields and drops empty values so payloads stay clean and comparable. */
export function normalizePayload(payload: SubmissionPayload | null | undefined): SubmissionPayload {
  const out: SubmissionPayload = {};
  const content = typeof payload?.content === 'string' ? payload.content.trim() : '';
  const repo = typeof payload?.repo_url === 'string' ? payload.repo_url.trim() : '';
  const demo = typeof payload?.demo_url === 'string' ? payload.demo_url.trim() : '';
  const docs = Array.isArray(payload?.document_ids)
    ? payload!.document_ids!.map((d) => String(d).trim()).filter((d) => d.length > 0)
    : [];
  if (content) out.content = content;
  if (repo) out.repo_url = repo;
  if (demo) out.demo_url = demo;
  if (docs.length > 0) out.document_ids = docs;
  return out;
}

/** Client-side mirror of the backend's submission completeness rules. Returns an error or null. */
export function validateSubmissionPayload(payload: SubmissionPayload): string | null {
  const clean = normalizePayload(payload);
  for (const [label, url] of [
    ['Repository URL', clean.repo_url],
    ['Demo URL', clean.demo_url],
  ] as const) {
    if (url && !/^https?:\/\/\S+$/i.test(url)) {
      return `${label} must start with http:// or https://.`;
    }
  }
  const docs = clean.document_ids ?? [];
  if (!clean.content && !clean.repo_url && !clean.demo_url && docs.length === 0) {
    return 'Add a written update (at least 20 characters) or a repository / demo link before submitting.';
  }
  if (clean.content && clean.content.length < 20 && !clean.repo_url && !clean.demo_url && docs.length === 0) {
    return 'Write at least 20 characters, attach a document, or add a working link.';
  }
  return null;
}

// --------------------------------------------------------------------------- drafts

export function upsertDraft(
  drafts: Record<string, SubmissionDraft>,
  assignmentId: string,
  values: { content: string; repoUrl: string; demoUrl: string },
  now: string = isoNow(),
): Record<string, SubmissionDraft> {
  return {
    ...drafts,
    [assignmentId]: {
      assignmentId,
      content: values.content,
      repoUrl: values.repoUrl,
      demoUrl: values.demoUrl,
      updatedAt: now,
    },
  };
}

export function removeDraft(
  drafts: Record<string, SubmissionDraft>,
  assignmentId: string,
): Record<string, SubmissionDraft> {
  if (!(assignmentId in drafts)) return drafts;
  const next = { ...drafts };
  delete next[assignmentId];
  return next;
}

export function draftIsEmpty(draft: { content: string; repoUrl: string; demoUrl: string } | null | undefined): boolean {
  if (!draft) return true;
  return !draft.content.trim() && !draft.repoUrl.trim() && !draft.demoUrl.trim();
}

export function payloadFromDraft(draft: { content: string; repoUrl: string; demoUrl: string }): SubmissionPayload {
  return normalizePayload({
    content: draft.content,
    repo_url: draft.repoUrl,
    demo_url: draft.demoUrl,
  });
}

/** Defensive rehydration of persisted drafts; drops malformed entries. */
export function normalizeDrafts(raw: unknown): Record<string, SubmissionDraft> {
  const out: Record<string, SubmissionDraft> = {};
  const record = asRecord(raw);
  if (!record) return out;
  for (const [key, value] of Object.entries(record)) {
    const item = asRecord(value);
    if (!item) continue;
    const assignmentId = asString(item.assignmentId) ?? key;
    if (!assignmentId) continue;
    out[assignmentId] = {
      assignmentId,
      content: typeof item.content === 'string' ? item.content : '',
      repoUrl: typeof item.repoUrl === 'string' ? item.repoUrl : '',
      demoUrl: typeof item.demoUrl === 'string' ? item.demoUrl : '',
      updatedAt: asString(item.updatedAt) ?? isoNow(),
    };
  }
  return out;
}

// --------------------------------------------------------------------------- queue

/** Defensive rehydration of the persisted queue; recovers interrupted `syncing` items. */
export function normalizeQueue(raw: unknown): QueuedSubmission[] {
  if (!Array.isArray(raw)) return [];
  const out: QueuedSubmission[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const item = asRecord(entry);
    if (!item) continue;
    const id = asString(item.id);
    const assignmentId = asString(item.assignmentId);
    const projectId = asString(item.projectId);
    const status = asString(item.status) as QueueStatus | null;
    const payload = asRecord(item.payload);
    if (!id || !assignmentId || !projectId || !status || !QUEUE_STATUSES.includes(status)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    const createdAt = asString(item.createdAt) ?? isoNow();
    // `syncing` at rest means the app was interrupted mid-request; the server may or may not
    // have accepted it, so it goes back to the queue head as `pending`.
    const recoveredStatus: QueueStatus = status === 'syncing' ? 'pending' : status;
    out.push({
      id,
      assignmentId,
      projectId,
      assignmentTitle: asString(item.assignmentTitle),
      stageNumber: asNumber(item.stageNumber),
      payload: normalizePayload(payload ?? {}),
      status: recoveredStatus,
      error: asString(item.error),
      errorCode: asString(item.errorCode),
      serverSubmissionId: asString(item.serverSubmissionId),
      serverStatus: asString(item.serverStatus),
      serverVersion: asNumber(item.serverVersion),
      createdAt,
      updatedAt: asString(item.updatedAt) ?? createdAt,
      attempts: asNumber(item.attempts) ?? 0,
      lastAttemptAt: asString(item.lastAttemptAt),
    });
  }
  return out;
}

function makeQueueId(now: string): string {
  const stamp = Date.parse(now);
  const base = Number.isFinite(stamp) ? stamp : Date.now();
  return `sq_${base.toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Adds a submission to the queue as `pending` (FIFO — appended at the end).
 *
 * If an unsynced item (pending / failed / syncing) already exists for the same assignment,
 * its payload is replaced in place and it is reset to `pending`. This prevents two queued
 * submissions for one assignment from racing each other against the backend rule that only
 * one submission per assignment may await review. Synced items are never modified.
 */
export function enqueueSubmission(
  queue: QueuedSubmission[],
  input: EnqueueInput,
  options: { now?: string; id?: string } = {},
): QueuedSubmission[] {
  const now = options.now ?? isoNow();
  const payload = normalizePayload(input.payload);
  const existingIndex = queue.findIndex(
    (item) =>
      item.assignmentId === input.assignmentId &&
      (item.status === 'pending' || item.status === 'failed' || item.status === 'syncing'),
  );
  if (existingIndex >= 0) {
    const existing = queue[existingIndex]!;
    const updated: QueuedSubmission = {
      ...existing,
      projectId: input.projectId,
      assignmentTitle: input.assignmentTitle ?? existing.assignmentTitle,
      stageNumber: input.stageNumber ?? existing.stageNumber,
      payload,
      status: 'pending',
      error: null,
      errorCode: null,
      updatedAt: now,
    };
    return replaceAt(queue, existingIndex, updated);
  }
  const item: QueuedSubmission = {
    id: options.id ?? makeQueueId(now),
    assignmentId: input.assignmentId,
    projectId: input.projectId,
    assignmentTitle: input.assignmentTitle ?? null,
    stageNumber: input.stageNumber ?? null,
    payload,
    status: 'pending',
    error: null,
    errorCode: null,
    serverSubmissionId: null,
    serverStatus: null,
    serverVersion: null,
    createdAt: now,
    updatedAt: now,
    attempts: 0,
    lastAttemptAt: null,
  };
  return [...queue, item];
}

export function removeQueueItem(queue: QueuedSubmission[], id: string): QueuedSubmission[] {
  const next = queue.filter((item) => item.id !== id);
  return next.length === queue.length ? queue : next;
}

/** Removes every not-yet-synced item for an assignment (used after a direct online submit succeeds). */
export function clearUnsyncedForAssignment(queue: QueuedSubmission[], assignmentId: string): QueuedSubmission[] {
  const next = queue.filter(
    (item) => !(item.assignmentId === assignmentId && item.status !== 'synced'),
  );
  return next.length === queue.length ? queue : next;
}

/** Moves a `failed` item back to `pending` so the next sync run retries it in place. */
export function retryQueueItem(
  queue: QueuedSubmission[],
  id: string,
  now: string = isoNow(),
): QueuedSubmission[] {
  const index = queue.findIndex((item) => item.id === id);
  if (index < 0) return queue;
  const item = queue[index]!;
  if (item.status !== 'failed') return queue;
  return replaceAt(queue, index, {
    ...item,
    status: 'pending',
    error: null,
    errorCode: null,
    updatedAt: now,
  });
}

/** Removes all successfully synced items; pending / failed items stay untouched. */
export function clearSyncedItems(queue: QueuedSubmission[]): QueuedSubmission[] {
  const next = queue.filter((item) => item.status !== 'synced');
  return next.length === queue.length ? queue : next;
}

export function summarizeQueue(queue: QueuedSubmission[]): QueueSummary {
  const summary: QueueSummary = { pending: 0, syncing: 0, failed: 0, synced: 0, outstanding: 0 };
  for (const item of queue) {
    if (item.status === 'pending') summary.pending += 1;
    else if (item.status === 'syncing') summary.syncing += 1;
    else if (item.status === 'failed') summary.failed += 1;
    else if (item.status === 'synced') summary.synced += 1;
  }
  summary.outstanding = summary.pending + summary.syncing + summary.failed;
  return summary;
}

/** First `pending` item in FIFO order, or null. */
export function nextPendingItem(queue: QueuedSubmission[]): QueuedSubmission | null {
  return queue.find((item) => item.status === 'pending') ?? null;
}

/**
 * Drains the queue in FIFO order.
 *
 * - Success marks the item `synced` with the server submission id and continues.
 * - A non-retryable failure (4xx business/validation error) marks the item `failed` with the
 *   error message/code and continues to the next pending item.
 * - A retryable failure (network error, 429, 5xx, 401 after refresh failed) puts the item back
 *   to `pending` with its error recorded and **halts** the run so ordering is preserved; the
 *   next "Sync now" retries it first.
 * - A thrown executor error is treated as a retryable network failure.
 */
export async function syncQueue(
  queue: QueuedSubmission[],
  executor: SubmitExecutor,
  options: SyncQueueOptions = {},
): Promise<SyncQueueResult> {
  const now = options.now ?? isoNow;
  const synced: QueuedSubmission[] = [];
  const failed: QueuedSubmission[] = [];
  let current = queue;
  let halted = false;
  let haltedById: string | null = null;

  // Snapshot the ids that were pending when the run started. Items enqueued mid-run are not
  // picked up in this pass; the provider's live state keeps them and the next run handles them.
  const pendingAtStart = queue.filter((item) => item.status === 'pending').map((item) => item.id);

  for (const pendingId of pendingAtStart) {
    let index = current.findIndex((item) => item.id === pendingId);
    if (index < 0) continue;
    const item = current[index]!;
    if (item.status !== 'pending') continue;

    const startedAt = now();
    const syncing: QueuedSubmission = {
      ...item,
      status: 'syncing',
      error: null,
      errorCode: null,
      attempts: item.attempts + 1,
      lastAttemptAt: startedAt,
      updatedAt: startedAt,
    };
    current = replaceAt(current, index, syncing);
    options.onProgress?.(current);

    let outcome: SubmitOutcome;
    try {
      outcome = await executor(syncing);
    } catch (err) {
      outcome = { ok: false, error: errorMessage(err), code: 'network_error', retryable: true };
    }

    const finishedAt = now();
    index = current.findIndex((entry) => entry.id === pendingId);
    if (index < 0) {
      // Item was removed while the request was in flight; ignore the outcome.
      continue;
    }
    const active = current[index]!;

    if (outcome.ok) {
      const updated: QueuedSubmission = {
        ...active,
        status: 'synced',
        error: null,
        errorCode: null,
        serverSubmissionId: outcome.submissionId,
        serverStatus: outcome.status ?? 'submitted',
        serverVersion: outcome.version ?? null,
        updatedAt: finishedAt,
      };
      current = replaceAt(current, index, updated);
      synced.push(updated);
      options.onProgress?.(current);
      continue;
    }

    const updated: QueuedSubmission = {
      ...active,
      status: outcome.retryable ? 'pending' : 'failed',
      error: outcome.error,
      errorCode: outcome.code ?? null,
      updatedAt: finishedAt,
    };
    current = replaceAt(current, index, updated);
    if (outcome.retryable) {
      halted = true;
      haltedById = updated.id;
      options.onProgress?.(current);
      break;
    }
    failed.push(updated);
    options.onProgress?.(current);
  }

  return {
    queue: current,
    synced,
    failed,
    halted,
    haltedById,
    remaining: current.filter((item) => item.status === 'pending').length,
  };
}

/** Upserts one item by id into a queue (used to merge per-item sync progress into live state). */
export function upsertQueueItem(queue: QueuedSubmission[], item: QueuedSubmission): QueuedSubmission[] {
  const index = queue.findIndex((entry) => entry.id === item.id);
  if (index < 0) return [...queue, item];
  return replaceAt(queue, index, item);
}
