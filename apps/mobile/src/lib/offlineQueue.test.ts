import test from 'node:test';
import assert from 'node:assert/strict';

import {
  clearSyncedItems,
  clearUnsyncedForAssignment,
  draftIsEmpty,
  enqueueSubmission,
  nextPendingItem,
  normalizeDrafts,
  normalizePayload,
  normalizeQueue,
  payloadFromDraft,
  removeDraft,
  removeQueueItem,
  retryQueueItem,
  summarizeQueue,
  syncQueue,
  upsertDraft,
  upsertQueueItem,
  validateSubmissionPayload,
  type QueuedSubmission,
  type SubmissionPayload,
  type SubmitExecutor,
  type SubmitOutcome,
} from './offlineQueue';

function clock(start = Date.parse('2026-01-01T08:00:00.000Z')) {
  let t = start;
  return () => {
    t += 1000;
    return new Date(t).toISOString();
  };
}

const VALID_CONTENT = 'Implemented the onboarding flow and documented the API.';

function add(
  queue: QueuedSubmission[],
  overrides: { assignmentId?: string; projectId?: string; title?: string; payload?: SubmissionPayload; now?: string; id?: string } = {},
): QueuedSubmission[] {
  return enqueueSubmission(
    queue,
    {
      assignmentId: overrides.assignmentId ?? 'a1',
      projectId: overrides.projectId ?? 'p1',
      assignmentTitle: overrides.title ?? 'Assignment one',
      stageNumber: 1,
      payload: overrides.payload ?? { content: VALID_CONTENT },
    },
    { now: overrides.now ?? '2026-01-01T08:00:00.000Z', id: overrides.id },
  );
}

test('enqueue creates a pending FIFO item with a normalized payload', () => {
  const queue = add([], {
    payload: { content: '  Some progress update text  ', repo_url: '  ', demo_url: ' https://demo.example.com ' },
    id: 'q1',
  });
  assert.equal(queue.length, 1);
  const item = queue[0]!;
  assert.equal(item.id, 'q1');
  assert.equal(item.status, 'pending');
  assert.equal(item.attempts, 0);
  assert.equal(item.error, null);
  assert.deepEqual(item.payload, { content: 'Some progress update text', demo_url: 'https://demo.example.com' });
  assert.equal(item.serverSubmissionId, null);
  assert.equal(item.assignmentTitle, 'Assignment one');

  const later = add(queue, { assignmentId: 'a2', id: 'q2' });
  assert.deepEqual(later.map((i) => i.id), ['q1', 'q2'], 'new items append at the end (FIFO)');
});

test('enqueue replaces an unsynced item for the same assignment instead of duplicating it', () => {
  const queue = add(add([], { assignmentId: 'a1', id: 'q1' }), { assignmentId: 'a2', id: 'q2' });
  const updated = add(queue, {
    assignmentId: 'a1',
    id: 'ignored',
    payload: { content: 'Revised text that replaces the old payload.' },
    now: '2026-01-02T00:00:00.000Z',
  });
  assert.equal(updated.length, 2);
  assert.deepEqual(updated.map((i) => i.id), ['q1', 'q2'], 'position and id are preserved');
  assert.equal(updated[0]!.payload.content, 'Revised text that replaces the old payload.');
  assert.equal(updated[0]!.createdAt, '2026-01-01T08:00:00.000Z');
  assert.equal(updated[0]!.updatedAt, '2026-01-02T00:00:00.000Z');
});

test('enqueue resets a failed item for the same assignment back to pending and keeps synced history', () => {
  let queue = add([], { assignmentId: 'a1', id: 'q1' });
  queue = queue.map((i) => ({ ...i, status: 'failed' as const, error: 'bad', errorCode: 'submission_empty' }));
  const retried = add(queue, { assignmentId: 'a1', id: 'ignored', payload: { content: 'Fresh payload for the retry attempt.' } });
  assert.equal(retried.length, 1);
  assert.equal(retried[0]!.status, 'pending');
  assert.equal(retried[0]!.error, null);
  assert.equal(retried[0]!.errorCode, null);

  const synced = add([], { assignmentId: 'a1', id: 'q1' }).map((i) => ({
    ...i,
    status: 'synced' as const,
    serverSubmissionId: 'sub-1',
  }));
  const next = add(synced, { assignmentId: 'a1', id: 'q2', payload: { content: 'A new version after review.' } });
  assert.deepEqual(next.map((i) => i.id), ['q1', 'q2']);
  assert.equal(next[0]!.status, 'synced');
  assert.equal(next[1]!.status, 'pending');
});

test('syncQueue drains pending items in FIFO order and records server ids', async () => {
  const queue = add(add([], { assignmentId: 'a1', id: 'q1' }), { assignmentId: 'a2', id: 'q2' });
  const order: string[] = [];
  const executor: SubmitExecutor = async (item) => {
    order.push(item.assignmentId);
    assert.equal(item.status, 'syncing');
    return { ok: true, submissionId: `sub-${item.assignmentId}`, status: 'submitted', version: 1 };
  };
  const result = await syncQueue(queue, executor, { now: clock() });

  assert.deepEqual(order, ['a1', 'a2']);
  assert.equal(result.halted, false);
  assert.equal(result.remaining, 0);
  assert.equal(result.synced.length, 2);
  assert.equal(result.failed.length, 0);
  assert.deepEqual(result.queue.map((i) => i.status), ['synced', 'synced']);
  assert.equal(result.queue[0]!.serverSubmissionId, 'sub-a1');
  assert.equal(result.queue[1]!.serverSubmissionId, 'sub-a2');
  assert.equal(result.queue[0]!.serverStatus, 'submitted');
  assert.equal(result.queue[0]!.serverVersion, 1);
  assert.equal(result.queue[0]!.attempts, 1);
  assert.equal(result.queue[0]!.error, null);
  assert.notEqual(result.queue[0]!.lastAttemptAt, null);
});

test('a retryable failure halts the queue and keeps ordering for the next attempt', async () => {
  const queue = add(add([], { assignmentId: 'a1', id: 'q1' }), { assignmentId: 'a2', id: 'q2' });
  const attempted: string[] = [];
  let failFirst = true;
  const executor: SubmitExecutor = async (item) => {
    attempted.push(item.assignmentId);
    if (item.assignmentId === 'a1' && failFirst) {
      return { ok: false, error: 'Network request failed.', code: 'network_error', retryable: true };
    }
    return { ok: true, submissionId: `sub-${item.assignmentId}` };
  };

  const first = await syncQueue(queue, executor, { now: clock() });
  assert.deepEqual(attempted, ['a1'], 'later items are not attempted after a retryable failure');
  assert.equal(first.halted, true);
  assert.equal(first.haltedById, 'q1');
  assert.equal(first.remaining, 2);
  assert.equal(first.synced.length, 0);
  assert.equal(first.failed.length, 0);
  assert.equal(first.queue[0]!.status, 'pending');
  assert.equal(first.queue[0]!.error, 'Network request failed.');
  assert.equal(first.queue[0]!.errorCode, 'network_error');
  assert.equal(first.queue[0]!.attempts, 1);
  assert.equal(first.queue[1]!.status, 'pending');
  assert.equal(first.queue[1]!.error, null);

  failFirst = false;
  const second = await syncQueue(first.queue, executor, { now: clock() });
  assert.deepEqual(attempted, ['a1', 'a1', 'a2']);
  assert.equal(second.halted, false);
  assert.equal(second.remaining, 0);
  assert.deepEqual(second.queue.map((i) => i.status), ['synced', 'synced']);
  assert.equal(second.queue[0]!.error, null);
  assert.equal(second.queue[0]!.attempts, 2);
  assert.equal(second.queue[1]!.attempts, 1);
});

test('a non-retryable failure marks the item failed and continues with the next item', async () => {
  const queue = add(add([], { assignmentId: 'a1', id: 'q1' }), { assignmentId: 'a2', id: 'q2' });
  const attempted: string[] = [];
  const executor: SubmitExecutor = async (item) => {
    attempted.push(item.assignmentId);
    if (item.assignmentId === 'a1') {
      return { ok: false, error: 'A submission is already awaiting review.', code: 'submission_pending_or_approved', retryable: false };
    }
    return { ok: true, submissionId: 'sub-a2' };
  };
  const result = await syncQueue(queue, executor, { now: clock() });

  assert.deepEqual(attempted, ['a1', 'a2']);
  assert.equal(result.halted, false);
  assert.equal(result.remaining, 0);
  assert.equal(result.failed.length, 1);
  assert.equal(result.synced.length, 1);
  assert.equal(result.queue[0]!.status, 'failed');
  assert.equal(result.queue[0]!.error, 'A submission is already awaiting review.');
  assert.equal(result.queue[0]!.errorCode, 'submission_pending_or_approved');
  assert.equal(result.queue[1]!.status, 'synced');
  assert.equal(result.queue[1]!.serverSubmissionId, 'sub-a2');
});

test('a thrown executor error is treated as a retryable network failure', async () => {
  const queue = add(add([], { assignmentId: 'a1', id: 'q1' }), { assignmentId: 'a2', id: 'q2' });
  const attempted: string[] = [];
  const executor: SubmitExecutor = async (item) => {
    attempted.push(item.assignmentId);
    throw new TypeError('Network request failed');
  };
  const result = await syncQueue(queue, executor, { now: clock() });
  assert.deepEqual(attempted, ['a1']);
  assert.equal(result.halted, true);
  assert.equal(result.queue[0]!.status, 'pending');
  assert.equal(result.queue[0]!.error, 'Network request failed');
  assert.equal(result.queue[0]!.errorCode, 'network_error');
  assert.equal(result.queue[1]!.status, 'pending');
  assert.equal(result.remaining, 2);
});

test('mixed run: failed item does not block synced items, then a retryable failure halts the rest', async () => {
  let queue = add([], { assignmentId: 'a1', id: 'q1' });
  queue = add(queue, { assignmentId: 'a2', id: 'q2' });
  queue = add(queue, { assignmentId: 'a3', id: 'q3' });
  queue = add(queue, { assignmentId: 'a4', id: 'q4' });

  const outcomes: Record<string, SubmitOutcome> = {
    a1: { ok: false, error: 'Validation failed', code: 'submission_empty', retryable: false },
    a2: { ok: true, submissionId: 'sub-a2', status: 'submitted' },
    a3: { ok: false, error: 'Service unavailable', code: 'http_503', retryable: true },
    a4: { ok: true, submissionId: 'sub-a4' },
  };
  const attempted: string[] = [];
  const executor: SubmitExecutor = async (item) => {
    attempted.push(item.assignmentId);
    return outcomes[item.assignmentId]!;
  };

  const result = await syncQueue(queue, executor, { now: clock() });
  assert.deepEqual(attempted, ['a1', 'a2', 'a3']);
  assert.equal(result.halted, true);
  assert.equal(result.haltedById, 'q3');
  assert.deepEqual(result.failed.map((i) => i.id), ['q1']);
  assert.deepEqual(result.synced.map((i) => i.id), ['q2']);
  assert.deepEqual(result.queue.map((i) => i.status), ['failed', 'synced', 'pending', 'pending']);
  assert.equal(result.remaining, 2);
});

test('syncQueue only processes pending items and leaves synced/failed items untouched', async () => {
  let queue = add([], { assignmentId: 'a1', id: 'q1' });
  queue = add(queue, { assignmentId: 'a2', id: 'q2' });
  queue = add(queue, { assignmentId: 'a3', id: 'q3' });
  queue = queue.map((item) =>
    item.id === 'q1'
      ? { ...item, status: 'synced' as const, serverSubmissionId: 'sub-old' }
      : item.id === 'q2'
        ? { ...item, status: 'failed' as const, error: 'Nope', errorCode: 'forbidden' }
        : item,
  );
  const attempted: string[] = [];
  const result = await syncQueue(
    queue,
    async (item) => {
      attempted.push(item.id);
      return { ok: true, submissionId: 'sub-q3' };
    },
    { now: clock() },
  );
  assert.deepEqual(attempted, ['q3']);
  assert.equal(result.queue[0]!.serverSubmissionId, 'sub-old');
  assert.equal(result.queue[1]!.status, 'failed');
  assert.equal(result.queue[2]!.status, 'synced');
  assert.equal(result.remaining, 0);
});

test('syncQueue calls onProgress for every transition', async () => {
  const queue = add([], { assignmentId: 'a1', id: 'q1' });
  const seen: string[] = [];
  await syncQueue(queue, async () => ({ ok: true, submissionId: 'sub-1' }), {
    now: clock(),
    onProgress: (snapshot) => {
      seen.push(snapshot[0]!.status);
    },
  });
  assert.deepEqual(seen, ['syncing', 'synced']);
});

test('retryQueueItem moves failed items back to pending and ignores other statuses', () => {
  const queue = add(add([], { assignmentId: 'a1', id: 'q1' }), { assignmentId: 'a2', id: 'q2' }).map((item, idx) =>
    idx === 0 ? { ...item, status: 'failed' as const, error: 'Bad request', errorCode: 'submission_empty', attempts: 2 } : item,
  );

  const retried = retryQueueItem(queue, 'q1', '2026-01-03T00:00:00.000Z');
  assert.equal(retried[0]!.status, 'pending');
  assert.equal(retried[0]!.error, null);
  assert.equal(retried[0]!.errorCode, null);
  assert.equal(retried[0]!.attempts, 2, 'attempt counter is kept');
  assert.equal(retried[0]!.updatedAt, '2026-01-03T00:00:00.000Z');
  assert.equal(retried[1]!.status, 'pending');

  // A pending item cannot be "retried" (no-op) and unknown ids are ignored.
  assert.equal(retryQueueItem(queue, 'q2'), queue);
  assert.equal(retryQueueItem(queue, 'missing'), queue);
});

test('removeQueueItem, clearSyncedItems and clearUnsyncedForAssignment', () => {
  let queue = add([], { assignmentId: 'a1', id: 'q1' });
  queue = add(queue, { assignmentId: 'a2', id: 'q2' });
  queue = add(queue, { assignmentId: 'a3', id: 'q3' });
  queue = queue.map((item) => (item.id === 'q1' ? { ...item, status: 'synced' as const, serverSubmissionId: 's1' } : item));

  assert.deepEqual(removeQueueItem(queue, 'q2').map((i) => i.id), ['q1', 'q3']);
  assert.equal(removeQueueItem(queue, 'nope'), queue);

  assert.deepEqual(clearSyncedItems(queue).map((i) => i.id), ['q2', 'q3']);

  // Direct online submit for a2 succeeded: its pending item is dropped, synced history for a1 is kept.
  assert.deepEqual(clearUnsyncedForAssignment(queue, 'a2').map((i) => i.id), ['q1', 'q3']);
  assert.equal(clearUnsyncedForAssignment(queue, 'a1'), queue);
});

test('summarizeQueue and nextPendingItem', () => {
  let queue = add([], { assignmentId: 'a1', id: 'q1' });
  queue = add(queue, { assignmentId: 'a2', id: 'q2' });
  queue = add(queue, { assignmentId: 'a3', id: 'q3' });
  queue = add(queue, { assignmentId: 'a4', id: 'q4' });
  queue = queue.map((item) =>
    item.id === 'q1'
      ? { ...item, status: 'synced' as const }
      : item.id === 'q2'
        ? { ...item, status: 'failed' as const }
        : item.id === 'q3'
          ? { ...item, status: 'syncing' as const }
          : item,
  );
  assert.deepEqual(summarizeQueue(queue), { pending: 1, syncing: 1, failed: 1, synced: 1, outstanding: 3 });
  assert.equal(nextPendingItem(queue)?.id, 'q4');
  assert.equal(nextPendingItem([]), null);
  assert.equal(nextPendingItem(queue.filter((i) => i.status !== 'pending')), null);
});

test('normalizeQueue recovers interrupted syncing items and drops corrupt entries', () => {
  const raw = [
    {
      id: 'q1',
      assignmentId: 'a1',
      projectId: 'p1',
      payload: { content: '  keeps content  ' },
      status: 'syncing',
      attempts: 2,
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    { id: 'bad-status', assignmentId: 'a1', projectId: 'p1', payload: {}, status: 'weird' },
    { id: 'no-assignment', projectId: 'p1', payload: {}, status: 'pending' },
    'garbage',
    null,
    { id: 'q1', assignmentId: 'dup', projectId: 'p1', payload: {}, status: 'pending' },
    { id: 'q2', assignmentId: 'a2', projectId: 'p1', payload: { repo_url: 'https://github.com/x/y' }, status: 'synced', serverSubmissionId: 'sub-9', serverVersion: 2 },
  ];
  const queue = normalizeQueue(raw);
  assert.equal(queue.length, 2);
  assert.equal(queue[0]!.id, 'q1');
  assert.equal(queue[0]!.status, 'pending', 'syncing at rest is recovered as pending');
  assert.deepEqual(queue[0]!.payload, { content: 'keeps content' });
  assert.equal(queue[0]!.attempts, 2);
  assert.equal(queue[0]!.error, null);
  assert.equal(queue[0]!.assignmentTitle, null);
  assert.equal(queue[1]!.status, 'synced');
  assert.equal(queue[1]!.serverSubmissionId, 'sub-9');
  assert.equal(queue[1]!.serverVersion, 2);

  assert.deepEqual(normalizeQueue(null), []);
  assert.deepEqual(normalizeQueue({ not: 'an array' }), []);
  assert.deepEqual(normalizeQueue('nope'), []);
});

test('upsertQueueItem merges a changed item into the live queue without touching others', () => {
  const queue = add(add([], { assignmentId: 'a1', id: 'q1' }), { assignmentId: 'a2', id: 'q2' });
  const changed: QueuedSubmission = { ...queue[0]!, status: 'synced', serverSubmissionId: 'sub-1' };
  const merged = upsertQueueItem(queue, changed);
  assert.equal(merged.length, 2);
  assert.equal(merged[0]!.status, 'synced');
  assert.equal(merged[1]!.status, 'pending');

  const appended = upsertQueueItem(queue, { ...queue[1]!, id: 'q3' });
  assert.deepEqual(appended.map((i) => i.id), ['q1', 'q2', 'q3']);
});

test('payload helpers normalize and validate like the backend', () => {
  assert.deepEqual(normalizePayload({ content: '  hi  ', repo_url: '', demo_url: '  ', document_ids: [' d1 ', ''] }), {
    content: 'hi',
    document_ids: ['d1'],
  });

  assert.match(validateSubmissionPayload({}) ?? '', /Add a written update/);
  assert.match(validateSubmissionPayload({ content: 'too short' }) ?? '', /at least 20 characters/);
  assert.equal(validateSubmissionPayload({ content: VALID_CONTENT }), null);
  assert.equal(validateSubmissionPayload({ content: 'short', repo_url: 'https://github.com/team/repo' }), null);
  assert.equal(validateSubmissionPayload({ repo_url: 'https://github.com/team/repo' }), null);
  assert.equal(validateSubmissionPayload({ demo_url: 'not-a-url' }), 'Demo URL must start with http:// or https://.');
  assert.equal(validateSubmissionPayload({ repo_url: 'ftp://example.com/repo' }), 'Repository URL must start with http:// or https://.');
});

test('drafts are persisted, normalized and converted to payloads', () => {
  const draft = { content: 'Draft text', repoUrl: 'https://github.com/team/repo', demoUrl: '' };
  assert.equal(draftIsEmpty(draft), false);
  assert.equal(draftIsEmpty(null), true);
  assert.equal(draftIsEmpty({ content: '  ', repoUrl: '', demoUrl: '\n' }), true);

  assert.deepEqual(payloadFromDraft(draft), { content: 'Draft text', repo_url: 'https://github.com/team/repo' });

  let drafts = upsertDraft({}, 'a1', draft, '2026-01-01T10:00:00.000Z');
  assert.equal(drafts.a1!.content, 'Draft text');
  assert.equal(drafts.a1!.updatedAt, '2026-01-01T10:00:00.000Z');

  drafts = upsertDraft(drafts, 'a1', { content: 'Draft text 2', repoUrl: '', demoUrl: '' }, '2026-01-01T11:00:00.000Z');
  assert.equal(drafts.a1!.content, 'Draft text 2');

  drafts = upsertDraft(drafts, 'a2', { content: 'Other', repoUrl: '', demoUrl: '' });
  assert.deepEqual(Object.keys(drafts).sort(), ['a1', 'a2']);

  drafts = removeDraft(drafts, 'a1');
  assert.deepEqual(Object.keys(drafts), ['a2']);
  assert.equal(removeDraft(drafts, 'missing'), drafts);

  const normalized = normalizeDrafts({
    a1: { assignmentId: 'a1', content: 'x', repoUrl: 'r', demoUrl: 'd', updatedAt: '2026-01-01T10:00:00.000Z' },
    a2: { content: 123, updatedAt: 5 },
    bad: 'nope',
  });
  assert.equal(normalized.a1!.content, 'x');
  assert.equal(normalized.a2!.content, '', 'non-string content falls back to empty string');
  assert.equal(normalized.a2!.repoUrl, '');
  assert.equal('bad' in normalized, false);
  assert.deepEqual(normalizeDrafts(null), {});
});
