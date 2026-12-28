import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { apiFetch, errorMessage } from '../../src/api/client';
import type { Category, Idea, SubmitIdeaResponse } from '../../src/api/types';
import {
  IdeaFormFields,
  ideaFormToPayload,
  ideaToFormValues,
  validateIdeaForSubmit,
  type IdeaFormValues,
} from '../../src/components/idea-form';
import {
  Alert,
  Badge,
  Button,
  Card,
  ErrorState,
  Field,
  KeyValue,
  Loader,
  PageHeader,
  Screen,
  SheetModal,
  TextArea,
} from '../../src/components/ui';
import { useAction } from '../../src/hooks/use-action';
import { formatDateTime, relativeTime, titleCase } from '../../src/lib/format';
import { firstParam } from '../../src/lib/misc';
import { hasPermission, statusDisplay } from '../../src/lib/status';
import { useAuth } from '../../src/providers/auth-provider';
import { colors, spacing, text } from '../../src/theme';

const CORE_FIELDS: { key: keyof Idea; label: string }[] = [
  { key: 'problem_statement', label: 'Problem statement' },
  { key: 'proposed_solution', label: 'Proposed solution' },
  { key: 'target_audience', label: 'Target audience' },
  { key: 'expected_impact', label: 'Expected impact' },
  { key: 'differentiation', label: 'Differentiation' },
];

const EXTRA_FIELDS: { key: keyof Idea; label: string }[] = [
  { key: 'existing_alternatives', label: 'Existing alternatives' },
  { key: 'required_resources', label: 'Required resources' },
  { key: 'technical_requirements', label: 'Technical requirements' },
  { key: 'expected_timeline', label: 'Expected timeline' },
];

function Section({ title, value }: { title: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <Text style={text.body}>{value}</Text>
    </View>
  );
}

export default function IdeaDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();
  const id = firstParam(params.id);
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { busy, run } = useAction();

  const [editOpen, setEditOpen] = useState(false);
  const [editValues, setEditValues] = useState<IdeaFormValues | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [submitResult, setSubmitResult] = useState<SubmitIdeaResponse | null>(null);

  const ideaQuery = useQuery({
    queryKey: ['idea', id],
    queryFn: () => apiFetch<Idea>(`/ideas/${id}`),
    enabled: Boolean(id),
    retry: 0,
  });
  const idea = ideaQuery.data;

  const isOwner = Boolean(idea && user && idea.submitted_by?.id === user.id);
  const canEdit = Boolean(isOwner && idea && ['draft', 'changes_requested'].includes(idea.status));
  const canReview = Boolean(
    idea && hasPermission(user, 'projects:review') && ['submitted', 'under_review'].includes(idea.status),
  );

  const categoriesQuery = useQuery({
    queryKey: ['categories'],
    queryFn: () => apiFetch<Category[]>('/university/categories'),
    enabled: editOpen,
    retry: 0,
  });

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ['idea', id] });
    await queryClient.invalidateQueries({ queryKey: ['ideas'] });
  }

  function openEdit() {
    if (!idea) return;
    setEditError(null);
    setEditValues(ideaToFormValues(idea));
    setEditOpen(true);
  }

  async function saveEdit() {
    if (!editValues) return;
    setEditError(null);
    if (editValues.title.trim().length < 4) {
      setEditError('Give your idea a title of at least 4 characters.');
      return;
    }
    if (!editValues.category_id) {
      setEditError('Select a category.');
      return;
    }
    const ok = await run(async () => {
      await apiFetch<Idea>(`/ideas/${id}`, {
        method: 'PATCH',
        body: ideaFormToPayload(editValues),
      });
      await refresh();
    }, 'Idea updated.');
    if (ok) setEditOpen(false);
  }

  async function submitIdea() {
    if (!idea) return;
    const invalid = validateIdeaForSubmit(ideaToFormValues(idea));
    if (invalid) {
      setReviewError(null);
      setEditError(invalid);
      // Surface validation immediately via the edit sheet so the student can finish the core fields.
      openEdit();
      return;
    }
    await run(async () => {
      const res = await apiFetch<SubmitIdeaResponse>(`/ideas/${id}/submit`, { method: 'POST' });
      await refresh();
      setSubmitResult(res);
    }, 'Idea submitted for review.');
  }

  async function review(decision: 'approved' | 'changes_requested') {
    setReviewError(null);
    const notes = reviewNotes.trim();
    if (decision === 'changes_requested' && notes.length < 3) {
      setReviewError('Explain what changes are needed so the student knows what to revise.');
      return;
    }
    const ok = await run(async () => {
      await apiFetch<Idea>(`/ideas/${id}/review`, {
        method: 'POST',
        body: { decision, notes: notes || null },
      });
      setReviewNotes('');
      await refresh();
    }, decision === 'approved' ? 'Idea approved.' : 'Changes requested and the student notified.');
    if (ok) setReviewError(null);
  }

  if (!id) {
    return (
      <Screen>
        <PageHeader title="Idea" onBack={() => router.back()} />
        <Alert tone="danger">Missing idea identifier.</Alert>
      </Screen>
    );
  }

  if (ideaQuery.isLoading) {
    return (
      <Screen>
        <PageHeader title="Idea" onBack={() => router.back()} />
        <Loader label="Loading idea…" />
      </Screen>
    );
  }

  if (ideaQuery.isError || !idea) {
    return (
      <Screen>
        <PageHeader title="Idea" onBack={() => router.back()} />
        <ErrorState message={errorMessage(ideaQuery.error)} onRetry={() => ideaQuery.refetch()} />
      </Screen>
    );
  }

  const status = statusDisplay(idea.status);
  const project = submitResult?.project ?? idea.project;
  const projectId = project && 'id' in project ? project.id : null;
  const projectCode = project && 'project_code' in project ? project.project_code : null;

  return (
    <Screen>
      <PageHeader
        eyebrow={idea.category?.name ?? 'Idea'}
        title={idea.title}
        subtitle={`By ${idea.submitted_by?.full_name ?? 'Student'} · created ${relativeTime(idea.created_at)}`}
        onBack={() => router.back()}
        right={
          canEdit ? (
            <Button title="Edit" icon="create-outline" variant="outline" size="sm" onPress={openEdit} />
          ) : undefined
        }
      />

      <View style={styles.badgeRow}>
        <Badge label={status.label} tone={status.tone} />
        <Badge label={titleCase(idea.visibility)} tone="navy" icon="eye-outline" />
        <Badge
          label={titleCase(idea.confidentiality_level)}
          tone={idea.confidentiality_level === 'standard' ? 'neutral' : 'warn'}
          icon={idea.confidentiality_level === 'standard' ? undefined : 'lock-closed-outline'}
        />
        {idea.is_team ? <Badge label="Team idea" tone="info" icon="people-outline" /> : null}
      </View>

      {idea.review_notes ? (
        <Alert
          tone={idea.status === 'changes_requested' ? 'warn' : idea.status === 'approved' ? 'success' : 'info'}
          title={`Reviewer notes${idea.reviewed_at ? ` · ${formatDateTime(idea.reviewed_at)}` : ''}`}
          style={{ marginTop: spacing.md }}
        >
          {idea.review_notes}
        </Alert>
      ) : null}

      {idea.status === 'draft' ? (
        <Alert tone="info" title="Draft" style={{ marginTop: spacing.md }}>
          This idea is saved as a draft. Complete the five core fields (at least 20 characters each) and confirm the IP
          declaration before submitting for review.
        </Alert>
      ) : null}

      {projectId ? (
        <Card style={{ marginTop: spacing.md }}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Project workspace</Text>
              <Text style={[text.small, { marginTop: 2 }]}>
                {projectCode ? `${projectCode} · ` : ''}Your idea became a 10-stage innovation project at submission.
              </Text>
            </View>
          </View>
          <Button
            title="Open project workspace"
            icon="folder-open-outline"
            variant="navy"
            style={{ marginTop: spacing.md }}
            onPress={() => router.push(`/project/${projectId}`)}
          />
        </Card>
      ) : null}

      <Card style={{ marginTop: spacing.md }}>
        <Text style={styles.cardTitle}>Core idea</Text>
        {CORE_FIELDS.map((f) => (
          <Section key={f.key} title={f.label} value={typeof idea[f.key] === 'string' ? (idea[f.key] as string) : null} />
        ))}
        {CORE_FIELDS.every((f) => !idea[f.key]) ? (
          <Text style={[text.small, { marginTop: spacing.sm }]}>No core fields have been completed yet.</Text>
        ) : null}
      </Card>

      <Card style={{ marginTop: spacing.md }}>
        <Text style={styles.cardTitle}>Research & feasibility</Text>
        {EXTRA_FIELDS.map((f) => (
          <Section key={f.key} title={f.label} value={typeof idea[f.key] === 'string' ? (idea[f.key] as string) : null} />
        ))}
        {EXTRA_FIELDS.every((f) => !idea[f.key]) ? (
          <Text style={[text.small, { marginTop: spacing.sm }]}>No additional research details provided.</Text>
        ) : null}
        <View style={{ marginTop: spacing.md }}>
          <KeyValue
            label="IP declaration"
            value={idea.ip_declaration ? 'Confirmed by student' : 'Not confirmed'}
            icon="shield-checkmark-outline"
          />
          <KeyValue label="Supporting documents" value={String(idea.supporting_document_ids?.length ?? 0)} icon="attach-outline" />
          {idea.submitted_at ? <KeyValue label="Submitted" value={formatDateTime(idea.submitted_at)} icon="send-outline" /> : null}
        </View>
      </Card>

      {canEdit ? (
        <Card style={{ marginTop: spacing.md }}>
          <Text style={styles.cardTitle}>Submit for review</Text>
          <Text style={[text.small, { marginTop: spacing.xs }]}>
            Submitting locks editing until a reviewer responds. A project workspace at Stage 1 is created immediately, and
            staff supervisors are notified. AI analysis is advisory only.
          </Text>
          <Button
            title="Submit idea for review"
            icon="send-outline"
            variant="success"
            size="lg"
            fullWidth
            loading={busy}
            style={{ marginTop: spacing.md }}
            onPress={submitIdea}
          />
        </Card>
      ) : null}

      {editError && !editOpen ? (
        <Alert tone="danger" message={editError} style={{ marginTop: spacing.md }} />
      ) : null}

      {canReview ? (
        <Card style={{ marginTop: spacing.md }}>
          <View style={styles.reviewHeader}>
            <Ionicons name="shield-checkmark-outline" size={18} color={colors.navyMid} />
            <Text style={styles.cardTitle}>Reviewer decision</Text>
          </View>
          <Text style={[text.small, { marginTop: spacing.xs }]}>
            Reviewing notifies the student. Approving confirms the idea; requesting changes unlocks editing so the student
            can revise and resubmit.
          </Text>
          {reviewError ? <Alert tone="danger" message={reviewError} style={{ marginTop: spacing.sm }} /> : null}
          <Field label="Review notes" hint="Required when requesting changes." style={{ marginTop: spacing.md }}>
            <TextArea
              value={reviewNotes}
              onChangeText={setReviewNotes}
              placeholder="Feedback for the student…"
              minHeight={88}
            />
          </Field>
          <Button
            title="Approve idea"
            icon="checkmark-circle-outline"
            variant="success"
            fullWidth
            loading={busy}
            onPress={() => review('approved')}
          />
          <Button
            title="Request changes"
            icon="refresh-circle-outline"
            variant="outline"
            fullWidth
            loading={busy}
            style={{ marginTop: spacing.sm }}
            onPress={() => review('changes_requested')}
          />
        </Card>
      ) : null}

      <SheetModal
        visible={editOpen}
        onClose={() => setEditOpen(false)}
        title="Edit idea"
        description="Update your draft or revised idea. Changes are only allowed while in draft or after changes are requested."
        footer={
          <>
            <Button title="Cancel" variant="outline" onPress={() => setEditOpen(false)} disabled={busy} />
            <Button title="Save changes" icon="save-outline" loading={busy} onPress={saveEdit} />
          </>
        }
      >
        {editError ? <Alert tone="danger" message={editError} style={{ marginBottom: spacing.md }} /> : null}
        {editValues ? (
          <IdeaFormFields
            values={editValues}
            onChange={(patch) => setEditValues((current) => (current ? { ...current, ...patch } : current))}
            categories={categoriesQuery.data ?? []}
            categoriesLoading={categoriesQuery.isLoading}
          />
        ) : null}
      </SheetModal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  cardTitle: { fontSize: 15.5, fontWeight: '800', color: colors.ink },
  section: { marginTop: spacing.md },
  sectionTitle: {
    fontSize: 11.5,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: colors.muted,
    marginBottom: 4,
  },
  reviewHeader: { flexDirection: 'row', alignItems: 'center', gap: 7 },
});
