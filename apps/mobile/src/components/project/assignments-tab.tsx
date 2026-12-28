import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { apiFetch, apiUpload, errorMessage, isOfflineLikeError } from '../../api/client';
import type {
  AssessmentSummary,
  Assignment,
  AssignmentDetail,
  DocumentOut,
  ProjectDetail,
  Submission,
  SubmissionDecision,
} from '../../api/types';
import { useAction } from '../../hooks/use-action';
import { formatDate, formatDateTime, titleCase } from '../../lib/format';
import { externalUrl, shortId } from '../../lib/misc';
import { validateSubmissionPayload } from '../../lib/offlineQueue';
import { statusDisplay } from '../../lib/status';
import { useOffline } from '../../providers/offline-provider';
import { useToast } from '../../providers/toast-provider';
import { colors, radius, spacing, text } from '../../theme';
import {
  Alert,
  Badge,
  Button,
  Card,
  ChoiceChips,
  EmptyState,
  ErrorState,
  Field,
  Loader,
  SheetModal,
  TextArea,
} from '../ui';

function latestOf(subs: Submission[]): Submission | null {
  return subs.length > 0 ? subs[0]! : null;
}

export function AssignmentsTab({
  project,
  initialAssignmentId,
  onInitialConsumed,
}: {
  project: ProjectDetail;
  initialAssignmentId?: string | null;
  onInitialConsumed?: () => void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { online, drafts, saveDraft, clearDraft, enqueue, clearUnsynced, queue, syncing, syncNow } = useOffline();
  const { busy: actionBusy, run } = useAction();
  const isMember = project.viewer.is_member;
  const canReview = project.viewer.can_review;
  const canUseAi = isMember || canReview;

  const [selectedId, setSelectedId] = useState<string | null>(initialAssignmentId ?? null);
  const [content, setContent] = useState('');
  const [repoUrl, setRepoUrl] = useState('');
  const [demoUrl, setDemoUrl] = useState('');
  const [attachedDocs, setAttachedDocs] = useState<DocumentOut[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [reviewing, setReviewing] = useState<Submission | null>(null);
  const [decision, setDecision] = useState<SubmissionDecision>('approved');
  const [reviewNotes, setReviewNotes] = useState('');
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [aiBusyId, setAiBusyId] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<AssessmentSummary | null>(null);

  const loadedDraftFor = useRef<string | null>(null);

  useEffect(() => {
    if (initialAssignmentId) {
      setSelectedId(initialAssignmentId);
      onInitialConsumed?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialAssignmentId]);

  const assignmentsQuery = useQuery({
    queryKey: ['project-assignments', project.id],
    queryFn: () => apiFetch<Assignment[]>(`/projects/${project.id}/assignments`),
    retry: 0,
  });

  const assignments = useMemo(() => assignmentsQuery.data ?? [], [assignmentsQuery.data]);
  const selectedSummary = assignments.find((a) => a.id === selectedId) ?? null;

  const detailQuery = useQuery({
    queryKey: ['assignment', selectedId],
    queryFn: () => apiFetch<AssignmentDetail>(`/assignments/${selectedId}`),
    enabled: Boolean(selectedId),
    retry: 0,
  });

  const submissionsQuery = useQuery({
    queryKey: ['submissions', selectedId],
    queryFn: () => apiFetch<Submission[]>(`/assignments/${selectedId}/submissions`),
    enabled: Boolean(selectedId),
    retry: 0,
  });

  const detail = detailQuery.data ?? null;
  const submissions = useMemo(() => submissionsQuery.data ?? [], [submissionsQuery.data]);
  const latest = latestOf(submissions);
  const queuedItem = selectedId
    ? queue.find((q) => q.assignmentId === selectedId && (q.status === 'pending' || q.status === 'failed' || q.status === 'syncing')) ?? null
    : null;

  // Hydrate the composer from a locally saved draft when an assignment is opened.
  useEffect(() => {
    if (!selectedId) {
      loadedDraftFor.current = null;
      return;
    }
    if (loadedDraftFor.current === selectedId) return;
    loadedDraftFor.current = selectedId;
    const draft = drafts[selectedId];
    setContent(draft?.content ?? '');
    setRepoUrl(draft?.repoUrl ?? '');
    setDemoUrl(draft?.demoUrl ?? '');
    setAttachedDocs([]);
    setFormError(null);
  }, [selectedId, drafts]);

  async function refreshAll() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['project-assignments', project.id] }),
      queryClient.invalidateQueries({ queryKey: ['assignment', selectedId] }),
      queryClient.invalidateQueries({ queryKey: ['submissions', selectedId] }),
      queryClient.invalidateQueries({ queryKey: ['project-stages', project.id] }),
      queryClient.invalidateQueries({ queryKey: ['project', project.id] }),
      queryClient.invalidateQueries({ queryKey: ['my-summary'] }),
    ]);
  }

  function openAssignment(id: string) {
    setSelectedId(id);
  }

  function closeAssignment() {
    setSelectedId(null);
  }

  function patchDraft(next: { content?: string; repoUrl?: string; demoUrl?: string }) {
    const merged = {
      content: next.content ?? content,
      repoUrl: next.repoUrl ?? repoUrl,
      demoUrl: next.demoUrl ?? demoUrl,
    };
    if (next.content !== undefined) setContent(next.content);
    if (next.repoUrl !== undefined) setRepoUrl(next.repoUrl);
    if (next.demoUrl !== undefined) setDemoUrl(next.demoUrl);
    if (selectedId) saveDraft(selectedId, merged);
  }

  function resetComposer() {
    setContent('');
    setRepoUrl('');
    setDemoUrl('');
    setAttachedDocs([]);
    setFormError(null);
    if (selectedId) clearDraft(selectedId);
  }

  function currentPayload() {
    return {
      content: content.trim(),
      repo_url: repoUrl.trim(),
      demo_url: demoUrl.trim(),
      document_ids: attachedDocs.map((d) => d.id),
    };
  }

  function queuePayload() {
    const p = currentPayload();
    return {
      content: p.content || undefined,
      repo_url: p.repo_url || undefined,
      demo_url: p.demo_url || undefined,
      document_ids: p.document_ids.length > 0 ? p.document_ids : undefined,
    };
  }

  function enqueueCurrent(reason: string) {
    if (!selectedId || !detail) return;
    enqueue({
      assignmentId: selectedId,
      projectId: project.id,
      assignmentTitle: detail.title,
      stageNumber: detail.stage_number,
      payload: queuePayload(),
    });
    resetComposer();
    toast.info(reason);
    if (online) syncNow().catch(() => undefined);
  }

  async function submitCurrent() {
    if (!selectedId || !detail) return;
    setFormError(null);
    const payload = currentPayload();
    const invalid = validateSubmissionPayload({
      content: payload.content || undefined,
      repo_url: payload.repo_url || undefined,
      demo_url: payload.demo_url || undefined,
      document_ids: payload.document_ids,
    });
    if (invalid) {
      setFormError(invalid);
      return;
    }
    if (!online) {
      enqueueCurrent('Offline — submission saved to the queue and will sync when you reconnect.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<Submission>(`/assignments/${selectedId}/submissions`, {
        method: 'POST',
        body: {
          content: payload.content || null,
          repo_url: payload.repo_url || null,
          demo_url: payload.demo_url || null,
          document_ids: payload.document_ids,
        },
      });
      clearUnsynced(selectedId);
      resetComposer();
      toast.success(
        res.ai_evaluation_queued
          ? 'Submission sent. AI feedback is being prepared — it is advisory only, never an official grade.'
          : 'Submission sent for review.',
      );
      await refreshAll();
    } catch (err) {
      if (isOfflineLikeError(err)) {
        enqueueCurrent('Connection lost — submission saved to the queue and will sync automatically.');
      } else {
        const message = errorMessage(err);
        setFormError(message);
        toast.error(message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function pickDocument() {
    if (!detail) {
      toast.error('Open an assignment before attaching documents.');
      return;
    }
    if (!online) {
      toast.error('Documents can only be uploaded while online. You can still queue text and links.');
      return;
    }
    setUploading(true);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'image/png', 'image/jpeg', 'text/plain'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets || result.assets.length === 0) return;
      const asset = result.assets[0]!;
      const form = new FormData();
      form.append('title', asset.name.slice(0, 200));
      form.append('category', 'general');
      form.append('visibility', 'supervisors');
      form.append('project_id', project.id);
      form.append('stage_number', String(detail.stage_number));
      if (Platform.OS === 'web') {
        const blob = asset.file ?? (await (await fetch(asset.uri)).blob());
        form.append('file', blob, asset.name);
      } else {
        form.append('file', {
          uri: asset.uri,
          name: asset.name,
          type: asset.mimeType || 'application/octet-stream',
        } as unknown as Blob);
      }
      const doc = await apiUpload<DocumentOut>('/documents', form);
      setAttachedDocs((current) => [...current, doc]);
      toast.success(`Attached ${doc.title}.`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  function openReview(sub: Submission) {
    setReviewing(sub);
    setDecision('approved');
    setReviewNotes('');
    setReviewError(null);
  }

  async function submitReview() {
    if (!reviewing) return;
    setReviewError(null);
    const notes = reviewNotes.trim();
    if (decision !== 'approved' && notes.length < 3) {
      setReviewError('Explain what needs to change when requesting a revision or rejecting a submission.');
      return;
    }
    const ok = await run(async () => {
      await apiFetch(`/submissions/${reviewing.id}/review`, {
        method: 'POST',
        body: { decision, notes: notes || null },
      });
      await refreshAll();
    }, decision === 'approved' ? 'Submission approved.' : 'Review recorded and the team notified.');
    if (ok) setReviewing(null);
  }

  async function runAiEvaluate(sub: Submission) {
    setAiBusyId(sub.id);
    try {
      const res = await apiFetch<AssessmentSummary>(`/submissions/${sub.id}/ai-evaluate`, { method: 'POST' });
      setAiResult(res);
      await refreshAll();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setAiBusyId(null);
    }
  }

  // ---------------------------------------------------------------- list view
  if (!selectedId) {
    if (assignmentsQuery.isLoading) return <Loader label="Loading assignments…" />;
    if (assignmentsQuery.isError) {
      return <ErrorState message={errorMessage(assignmentsQuery.error)} onRetry={() => assignmentsQuery.refetch()} />;
    }
    if (assignments.length === 0) {
      return (
        <EmptyState
          icon="document-text-outline"
          title="No assignments yet"
          description="Assignments for the ten stages will appear here when configured for this project."
        />
      );
    }
    return (
      <View>
        {!online ? (
          <Alert tone="warn" title="You are offline" style={{ marginBottom: spacing.md }}>
            Drafts are saved on this device. Valid submissions will be queued and sync automatically when you reconnect.
          </Alert>
        ) : null}
        <View style={{ gap: spacing.sm }}>
          {assignments.map((a) => {
            const display = a.latest_submission ? statusDisplay(a.latest_submission.status) : null;
            return (
              <Card key={a.id} onPress={() => openAssignment(a.id)}>
                <View style={styles.rowBetween}>
                  <Badge label={`Stage ${a.stage_number}`} tone="navy" />
                  {display ? (
                    <Badge label={display.label} tone={display.tone} />
                  ) : (
                    <Badge label={a.is_required ? 'Not submitted' : 'Optional'} tone={a.is_required ? 'warn' : 'neutral'} />
                  )}
                </View>
                <Text style={styles.cardTitle}>{a.title}</Text>
                {a.description ? (
                  <Text style={[text.small, { marginTop: 4 }]} numberOfLines={2}>
                    {a.description}
                  </Text>
                ) : null}
                <View style={styles.metaRow}>
                  <Ionicons name="time-outline" size={13} color={colors.faint} />
                  <Text style={text.small}>Due {formatDate(a.due_date)}</Text>
                  {a.required_documents.length > 0 ? (
                    <>
                      <Ionicons name="attach-outline" size={13} color={colors.faint} style={{ marginLeft: 8 }} />
                      <Text style={text.small}>
                        {a.required_documents.length} document{a.required_documents.length === 1 ? '' : 's'} expected
                      </Text>
                    </>
                  ) : null}
                </View>
              </Card>
            );
          })}
        </View>
      </View>
    );
  }

  // ---------------------------------------------------------------- detail view
  const loading = detailQuery.isLoading || submissionsQuery.isLoading;
  if (loading) {
    return (
      <View>
        <Button title="All assignments" icon="chevron-back" variant="ghost" size="sm" onPress={closeAssignment} />
        <Loader label="Loading assignment…" />
      </View>
    );
  }
  if (detailQuery.isError || !detail) {
    return (
      <View>
        <Button title="All assignments" icon="chevron-back" variant="ghost" size="sm" onPress={closeAssignment} />
        <ErrorState message={errorMessage(detailQuery.error)} onRetry={() => detailQuery.refetch()} />
      </View>
    );
  }

  const latestDisplay = latest ? statusDisplay(latest.status) : null;
  const projectClosed = ['completed', 'archived', 'withdrawn'].includes(project.status);
  const stageLocked = detail.stage_number > project.current_stage;
  const awaitingOrApproved = latest ? ['submitted', 'under_review', 'approved'].includes(latest.status) : false;
  const canSubmit = isMember && !projectClosed && !stageLocked && !awaitingOrApproved && !detailQuery.isError;

  return (
    <View>
      <Pressable onPress={closeAssignment} style={styles.backRow} accessibilityRole="button">
        <Ionicons name="chevron-back" size={16} color={colors.navyMid} />
        <Text style={styles.backText}>All assignments</Text>
      </Pressable>

      <Card>
        <View style={styles.rowBetween}>
          <Badge label={`Stage ${detail.stage_number}`} tone="navy" />
          {latestDisplay ? (
            <Badge label={`Latest: ${latestDisplay.label}`} tone={latestDisplay.tone} />
          ) : (
            <Badge label={detail.is_required ? 'Not submitted' : 'Optional'} tone={detail.is_required ? 'warn' : 'neutral'} />
          )}
        </View>
        <Text style={[styles.cardTitle, { fontSize: 18, marginTop: spacing.sm }]}>{detail.title}</Text>
        {detail.description ? <Text style={[text.body, { marginTop: spacing.sm }]}>{detail.description}</Text> : null}
        {detail.instructions ? (
          <View style={styles.instructions}>
            <Text style={styles.subLabel}>Instructions</Text>
            <Text style={text.body}>{detail.instructions}</Text>
          </View>
        ) : null}
        <View style={styles.metaRow}>
          <Ionicons name="time-outline" size={13} color={colors.faint} />
          <Text style={text.small}>Due {formatDate(detail.due_date)}</Text>
          <Ionicons name="scale-outline" size={13} color={colors.faint} style={{ marginLeft: 8 }} />
          <Text style={text.small}>
            {detail.is_required ? 'Required' : 'Optional'} · weight {detail.weight}
          </Text>
        </View>
        {detail.required_documents.length > 0 ? (
          <View style={{ marginTop: spacing.sm }}>
            <Text style={styles.subLabel}>Expected documents</Text>
            <View style={styles.chipRow}>
              {detail.required_documents.map((d, i) => (
                <Badge key={i} label={d} tone="neutral" icon="attach-outline" />
              ))}
            </View>
          </View>
        ) : null}
        {detail.criterion_keys.length > 0 ? (
          <View style={{ marginTop: spacing.sm }}>
            <Text style={styles.subLabel}>Assessment criteria</Text>
            <View style={styles.chipRow}>
              {detail.criterion_keys.map((k) => (
                <Badge key={k} label={titleCase(k)} tone="info" />
              ))}
            </View>
          </View>
        ) : null}
      </Card>

      {queuedItem ? (
        <Alert
          tone={queuedItem.status === 'failed' ? 'danger' : 'info'}
          title={
            queuedItem.status === 'failed'
              ? 'Queued submission needs attention'
              : queuedItem.status === 'syncing'
                ? 'Syncing queued submission…'
                : 'Submission queued offline'
          }
          style={{ marginTop: spacing.md }}
          action={
            queuedItem.status === 'failed' ? (
              <Button
                title="Details"
                size="sm"
                variant="outline"
                onPress={() => toast.info(queuedItem.error ?? 'Open the Offline queue screen from More to retry.')}
              />
            ) : undefined
          }
        >
          {queuedItem.status === 'failed'
            ? queuedItem.error ?? 'The server rejected this queued submission. Open it from the Offline queue to review or edit.'
            : `Saved locally ${formatDateTime(queuedItem.createdAt)}. It will be sent automatically when you are online${syncing ? ' (syncing now)…' : '.'}`}
        </Alert>
      ) : null}

      {latest ? (
        <View style={{ marginTop: spacing.lg }}>
          <Text style={styles.sectionTitle}>Submissions</Text>
          <Text style={[text.small, { marginTop: 2, marginBottom: spacing.sm }]}>
            {submissions.length} version{submissions.length === 1 ? '' : 's'} · newest first
          </Text>
          <View style={{ gap: spacing.md }}>
            {submissions.map((sub) => {
              const display = statusDisplay(sub.status);
              const openForReview = ['submitted', 'under_review'].includes(sub.status);
              return (
                <Card key={sub.id}>
                  <View style={styles.rowBetween}>
                    <View style={styles.chipRow}>
                      <Badge label={`v${sub.version}`} tone="navy" />
                      <Badge label={display.label} tone={display.tone} />
                      {sub.is_late ? <Badge label="Late" tone="warn" /> : null}
                    </View>
                    <Text style={text.small}>{formatDateTime(sub.submitted_at)}</Text>
                  </View>
                  <Text style={[text.small, { marginTop: 5 }]}>
                    {sub.submitter?.full_name ?? 'Student'} · {shortId(sub.id)}
                  </Text>

                  {sub.content ? <Text style={[text.body, { marginTop: spacing.sm }]}>{sub.content}</Text> : null}

                  {sub.repo_url || sub.demo_url ? (
                    <View style={{ marginTop: spacing.sm, gap: 6 }}>
                      {sub.repo_url ? (
                        <Pressable
                          onPress={() => {
                            const url = externalUrl(sub.repo_url);
                            if (url) Linking.openURL(url).catch(() => toast.error('Could not open link.'));
                          }}
                          style={styles.linkRow}
                        >
                          <Ionicons name="logo-github" size={15} color={colors.navyMid} />
                          <Text style={styles.linkText} numberOfLines={1}>
                            {sub.repo_url}
                          </Text>
                          <Ionicons name="open-outline" size={13} color={colors.faint} />
                        </Pressable>
                      ) : null}
                      {sub.demo_url ? (
                        <Pressable
                          onPress={() => {
                            const url = externalUrl(sub.demo_url);
                            if (url) Linking.openURL(url).catch(() => toast.error('Could not open link.'));
                          }}
                          style={styles.linkRow}
                        >
                          <Ionicons name="globe-outline" size={15} color={colors.navyMid} />
                          <Text style={styles.linkText} numberOfLines={1}>
                            {sub.demo_url}
                          </Text>
                          <Ionicons name="open-outline" size={13} color={colors.faint} />
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}

                  {sub.documents.length > 0 ? (
                    <View style={{ marginTop: spacing.sm }}>
                      <Text style={styles.subLabel}>Attached documents</Text>
                      {sub.documents.map((d) => (
                        <View key={d.id} style={styles.docRow}>
                          <Ionicons name="document-attach-outline" size={15} color={colors.navyMid} />
                          <Text style={[text.small, { flex: 1, color: colors.text }]} numberOfLines={1}>
                            {d.title} · {d.filename}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}

                  {sub.reviewed_at ? (
                    <View style={styles.reviewBox}>
                      <Text style={styles.subLabel}>Supervisor review</Text>
                      <Text style={[text.small, { marginBottom: 4 }]}>
                        {sub.reviewer?.full_name ?? 'Reviewer'} · {formatDateTime(sub.reviewed_at)}
                      </Text>
                      {sub.review_notes ? (
                        <Text style={text.body}>{sub.review_notes}</Text>
                      ) : (
                        <Text style={text.small}>No written feedback was added.</Text>
                      )}
                    </View>
                  ) : null}

                  {sub.ai_evaluation ? (
                    <View style={styles.aiBox}>
                      <View style={styles.chipRow}>
                        <Badge label="AI advisory" tone="purple" icon="sparkles-outline" />
                        {sub.ai_evaluation.percentage !== null && sub.ai_evaluation.percentage !== undefined ? (
                          <Text style={styles.aiScore}>{sub.ai_evaluation.percentage.toFixed(1)}% suggestion</Text>
                        ) : null}
                      </View>
                      {sub.ai_evaluation.summary ? (
                        <Text style={[text.small, { marginTop: 5, color: colors.ink }]}>{sub.ai_evaluation.summary}</Text>
                      ) : null}
                      {(sub.ai_evaluation.integrity_flags ?? []).length > 0 ? (
                        <Text style={[text.small, { marginTop: 5, color: colors.warn }]}>
                          Integrity notes: {(sub.ai_evaluation.integrity_flags ?? []).join('; ')}
                        </Text>
                      ) : null}
                      <Text style={styles.aiDisclaimer}>
                        AI feedback is advisory only and is never an official grade. Official results are published separately by
                        authorised staff.
                      </Text>
                    </View>
                  ) : null}

                  {openForReview && canUseAi ? (
                    <View style={styles.actionRow}>
                      {canReview ? (
                        <Button
                          title="Review"
                          icon="shield-checkmark-outline"
                          size="sm"
                          style={{ flex: 1 }}
                          onPress={() => openReview(sub)}
                        />
                      ) : null}
                      <Button
                        title={aiBusyId === sub.id ? 'Analysing…' : 'AI check'}
                        icon="sparkles-outline"
                        variant="outline"
                        size="sm"
                        loading={aiBusyId === sub.id}
                        disabled={aiBusyId !== null}
                        style={{ flex: 1 }}
                        onPress={() => runAiEvaluate(sub)}
                      />
                    </View>
                  ) : null}
                </Card>
              );
            })}
          </View>
        </View>
      ) : (
        <View style={{ marginTop: spacing.lg }}>
          <Text style={styles.sectionTitle}>Submissions</Text>
          <Card style={{ marginTop: spacing.sm }}>
            <Text style={text.small}>No submission has been made for this assignment yet.</Text>
          </Card>
        </View>
      )}

      {/* ---------------------------------------------------------- composer / status */}
      {canSubmit ? (
        <Card style={{ marginTop: spacing.lg }}>
          <Text style={styles.sectionTitle}>
            {latest && ['revision_requested', 'rejected'].includes(latest.status) ? 'Submit a revision' : 'Submit your work'}
          </Text>
          <Text style={[text.small, { marginTop: 2, marginBottom: spacing.md }]}>
            Write at least 20 characters, attach a document, or add a repository/demo link. Drafts save automatically on this
            device; submissions made offline are queued and synced automatically.
          </Text>

          {formError ? <Alert tone="danger" message={formError} style={{ marginBottom: spacing.md }} /> : null}

          <Field label="Written update" hint="Summarise your progress, decisions, evidence and next steps.">
            <TextArea
              value={content}
              onChangeText={(v) => patchDraft({ content: v })}
              placeholder="Describe what you completed and how it meets the assignment…"
              minHeight={130}
              maxLength={20000}
              editable={!submitting}
            />
          </Field>
          <Field label="Repository URL">
            <TextArea
              value={repoUrl}
              onChangeText={(v) => patchDraft({ repoUrl: v })}
              placeholder="https://github.com/…"
              minHeight={44}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              editable={!submitting}
            />
          </Field>
          <Field label="Demo / prototype URL">
            <TextArea
              value={demoUrl}
              onChangeText={(v) => patchDraft({ demoUrl: v })}
              placeholder="https://…"
              minHeight={44}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              editable={!submitting}
            />
          </Field>

          <Text style={styles.subLabel}>Documents</Text>
          {attachedDocs.length > 0 ? (
            <View style={{ gap: 6, marginBottom: spacing.sm }}>
              {attachedDocs.map((doc) => (
                <View key={doc.id} style={styles.attachedRow}>
                  <Ionicons name="document-attach-outline" size={16} color={colors.navyMid} />
                  <Text style={[text.small, { flex: 1, color: colors.text }]} numberOfLines={1}>
                    {doc.title}
                  </Text>
                  <Pressable
                    onPress={() => setAttachedDocs((current) => current.filter((d) => d.id !== doc.id))}
                    hitSlop={8}
                    accessibilityLabel={`Remove ${doc.title}`}
                  >
                    <Ionicons name="close-circle" size={19} color={colors.faint} />
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}
          <Button
            title={uploading ? 'Uploading…' : 'Attach a document'}
            icon="attach-outline"
            variant="outline"
            size="sm"
            loading={uploading}
            disabled={uploading || submitting || !online}
            onPress={pickDocument}
            style={{ alignSelf: 'flex-start' }}
          />
          {!online ? (
            <Text style={[text.small, { marginTop: 6 }]}>
              Document uploads need a connection. You can still queue your written update and links.
            </Text>
          ) : null}

          <Button
            title={
              submitting
                ? 'Submitting…'
                : !online
                  ? 'Queue submission for sync'
                  : latest && ['revision_requested', 'rejected'].includes(latest.status)
                    ? 'Submit revision'
                    : 'Submit assignment'
            }
            icon={!online ? 'cloud-upload-outline' : 'send-outline'}
            size="lg"
            fullWidth
            variant="success"
            loading={submitting}
            disabled={submitting || uploading}
            style={{ marginTop: spacing.lg }}
            onPress={submitCurrent}
          />
          <Text style={[text.small, { marginTop: spacing.sm }]}>
            AI feedback may be generated for your submission. It is advisory and never counts as an official grade.
          </Text>
        </Card>
      ) : (
        <View style={{ marginTop: spacing.lg }}>
          {latest?.status === 'approved' ? (
            <Alert tone="success" title="Assignment approved">
              This assignment has been approved. No further submission is needed unless a supervisor reopens it.
            </Alert>
          ) : latest && ['submitted', 'under_review'].includes(latest.status) ? (
            <Alert tone="info" title="Awaiting review">
              Your submission is with your reviewer. You will be notified when it is approved or a revision is requested.
            </Alert>
          ) : stageLocked ? (
            <Alert tone="neutral" title="Stage locked">
              This assignment belongs to Stage {detail.stage_number}. It unlocks when the project reaches that stage.
            </Alert>
          ) : projectClosed ? (
            <Alert tone="neutral" title="Project closed">
              Submissions are closed for projects with status “{titleCase(project.status)}”.
            </Alert>
          ) : !isMember ? (
            <Alert tone="info" title="Reviewer view">
              Only active project members can submit this assignment. You can review submissions when they are awaiting review
              {canReview ? ' using the Review button above.' : ' if you have review rights on this project.'}
            </Alert>
          ) : null}
        </View>
      )}

      {/* ---------------------------------------------------------- review modal */}
      <SheetModal
        visible={Boolean(reviewing)}
        onClose={() => {
          if (!actionBusy) setReviewing(null);
        }}
        title="Review submission"
        description={reviewing ? `${reviewing.submitter?.full_name ?? 'Student'} · version ${reviewing.version}` : undefined}
        footer={
          <>
            <Button title="Cancel" variant="outline" disabled={actionBusy} onPress={() => setReviewing(null)} />
            <Button
              title={decision === 'approved' ? 'Approve submission' : decision === 'rejected' ? 'Reject submission' : 'Request revision'}
              variant={decision === 'approved' ? 'success' : decision === 'rejected' ? 'danger' : 'primary'}
              loading={actionBusy}
              onPress={submitReview}
            />
          </>
        }
      >
        {reviewError ? <Alert tone="danger" message={reviewError} style={{ marginBottom: spacing.md }} /> : null}
        <Text style={styles.subLabel}>Decision</Text>
        <ChoiceChips
          options={[
            { value: 'approved', label: 'Approve' },
            { value: 'revision_requested', label: 'Request revision' },
            { value: 'rejected', label: 'Reject' },
          ]}
          value={decision}
          onChange={(v) => setDecision(v)}
          style={{ marginBottom: spacing.md }}
        />
        <Field
          label="Feedback to the team"
          required={decision !== 'approved'}
          hint="Required for revisions and rejections. Shared as supervisor feedback and shown to the team."
        >
          <TextArea
            value={reviewNotes}
            onChangeText={setReviewNotes}
            placeholder="What was done well? What must change?"
            minHeight={110}
          />
        </Field>
        <Text style={[text.small, { marginTop: spacing.sm }]}>
          Review decisions are final for this submission version. Approving is an academic judgement by an authorised
          reviewer; AI suggestions are advisory only.
        </Text>
      </SheetModal>

      {/* ---------------------------------------------------------- AI result modal */}
      <SheetModal
        visible={Boolean(aiResult)}
        onClose={() => setAiResult(null)}
        title="AI advisory evaluation"
        description="Provisional automated suggestion — never an official grade."
        footer={<Button title="Close" variant="outline" onPress={() => setAiResult(null)} />}
      >
        {aiResult ? (
          <View>
            <View style={styles.chipRow}>
              <Badge label="AI advisory only" tone="purple" icon="sparkles-outline" />
              {aiResult.percentage !== null && aiResult.percentage !== undefined ? (
                <Badge label={`${Number(aiResult.percentage).toFixed(1)}%`} tone="purple" />
              ) : null}
              {aiResult.mode ? <Badge label={titleCase(aiResult.mode)} tone="neutral" /> : null}
            </View>
            {aiResult.comments ? <Text style={[text.body, { marginTop: spacing.md }]}>{aiResult.comments}</Text> : null}
            {aiResult.strengths ? (
              <View style={{ marginTop: spacing.md }}>
                <Text style={styles.subLabel}>Strengths</Text>
                <Text style={text.body}>{aiResult.strengths}</Text>
              </View>
            ) : null}
            {aiResult.weaknesses ? (
              <View style={{ marginTop: spacing.md }}>
                <Text style={styles.subLabel}>Weaknesses</Text>
                <Text style={text.body}>{aiResult.weaknesses}</Text>
              </View>
            ) : null}
            {aiResult.recommendations ? (
              <View style={{ marginTop: spacing.md }}>
                <Text style={styles.subLabel}>Recommendations</Text>
                <Text style={text.body}>{aiResult.recommendations}</Text>
              </View>
            ) : null}
            {(aiResult.missing_requirements ?? []).length > 0 ? (
              <View style={{ marginTop: spacing.md }}>
                <Text style={styles.subLabel}>Possibly missing requirements</Text>
                {(aiResult.missing_requirements ?? []).map((m, i) => (
                  <Text key={i} style={text.body}>
                    • {m}
                  </Text>
                ))}
              </View>
            ) : null}
            <Alert tone="info" style={{ marginTop: spacing.md }}>
              {aiResult.disclaimer ??
                'AI analysis is advisory only. It does not assign marks, cannot fail a student, and never replaces supervisor judgement.'}
            </Alert>
          </View>
        ) : null}
      </SheetModal>
    </View>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  cardTitle: { fontSize: 15.5, fontWeight: '800', color: colors.ink, marginTop: spacing.sm, lineHeight: 21 },
  metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5, marginTop: spacing.sm },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  subLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    color: colors.muted,
    marginBottom: 4,
  },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
  instructions: {
    marginTop: spacing.md,
    backgroundColor: colors.bg,
    borderRadius: radius.sm,
    padding: spacing.md,
  },
  backRow: { flexDirection: 'row', alignItems: 'center', gap: 3, marginBottom: spacing.sm, alignSelf: 'flex-start' },
  backText: { fontSize: 13.5, fontWeight: '700', color: colors.navyMid },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: colors.bg,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  linkText: { flex: 1, fontSize: 12.5, color: colors.navyMid, fontWeight: '600' },
  docRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 3 },
  attachedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.bg,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  reviewBox: {
    marginTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    paddingTop: spacing.sm,
  },
  aiBox: {
    marginTop: spacing.sm,
    backgroundColor: colors.purpleSoft,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: '#DDD6FE',
    padding: spacing.md,
  },
  aiScore: { fontSize: 12.5, fontWeight: '800', color: colors.purple },
  aiDisclaimer: { fontSize: 11, lineHeight: 15.5, color: colors.purple, fontStyle: 'italic', marginTop: 6 },
  actionRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
});
