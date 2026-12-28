import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { apiFetch, errorMessage } from '../../api/client';
import type { Assignment, Milestone, ProjectDetail, Stage, StagesResponse } from '../../api/types';
import { useAction } from '../../hooks/use-action';
import { formatDate, titleCase } from '../../lib/format';
import { hasPermission, statusDisplay } from '../../lib/status';
import { useAuth } from '../../providers/auth-provider';
import { colors, radius, spacing, text, toneColors, type Tone } from '../../theme';
import { Alert, Badge, Button, Card, ErrorState, Field, Loader, SheetModal, TextArea, ToggleRow } from '../ui';

type RoadmapAction =
  | { kind: 'submit-stage'; stage: Stage }
  | { kind: 'approve-stage'; stage: Stage }
  | { kind: 'revise-stage'; stage: Stage }
  | { kind: 'reopen-stage'; stage: Stage }
  | { kind: 'submit-milestone'; milestone: Milestone }
  | { kind: 'approve-milestone'; milestone: Milestone }
  | { kind: 'revise-milestone'; milestone: Milestone };

const ACTION_COPY: Record<RoadmapAction['kind'], { title: string; description: string; confirm: string; requiresNotes: boolean; variant: 'primary' | 'success' | 'danger' | 'outline' }> = {
  'submit-stage': {
    title: 'Submit stage for approval',
    description: 'Your supervisor will review the stage. Make sure every required assignment is approved and every milestone is submitted.',
    confirm: 'Submit stage',
    requiresNotes: false,
    variant: 'primary',
  },
  'approve-stage': {
    title: 'Approve stage',
    description: 'Approving advances the project to the next stage. All milestones should already be approved.',
    confirm: 'Approve stage',
    requiresNotes: false,
    variant: 'success',
  },
  'revise-stage': {
    title: 'Request stage revision',
    description: 'Explain what needs to change. The student team will be notified and can resubmit the stage.',
    confirm: 'Request revision',
    requiresNotes: true,
    variant: 'danger',
  },
  'reopen-stage': {
    title: 'Reopen approved stage',
    description: 'Reopening returns the project to this stage so it can be reassessed. The previous approval remains in the audit history.',
    confirm: 'Reopen stage',
    requiresNotes: false,
    variant: 'outline',
  },
  'submit-milestone': {
    title: 'Submit milestone',
    description: 'Send this milestone to your supervisor for approval. You can add an optional progress note.',
    confirm: 'Submit milestone',
    requiresNotes: false,
    variant: 'primary',
  },
  'approve-milestone': {
    title: 'Approve milestone',
    description: 'Approving marks this milestone complete. You can add an optional note.',
    confirm: 'Approve milestone',
    requiresNotes: false,
    variant: 'success',
  },
  'revise-milestone': {
    title: 'Request milestone revision',
    description: 'Explain what needs to change before this milestone can be approved.',
    confirm: 'Request revision',
    requiresNotes: true,
    variant: 'danger',
  },
};

function stageTone(status: string): Tone {
  switch (status) {
    case 'approved':
      return 'success';
    case 'submitted':
      return 'info';
    case 'revision_requested':
      return 'warn';
    case 'active':
      return 'emerald';
    default:
      return 'neutral';
  }
}

function stageIcon(status: string): keyof typeof Ionicons.glyphMap {
  switch (status) {
    case 'approved':
      return 'checkmark-circle';
    case 'submitted':
      return 'time';
    case 'revision_requested':
      return 'alert-circle';
    case 'active':
      return 'play-circle';
    default:
      return 'lock-closed';
  }
}

function assignmentTone(a: Assignment): { label: string; tone: Tone } {
  const sub = a.latest_submission;
  if (!sub) return { label: 'Not submitted', tone: 'neutral' };
  const display = statusDisplay(sub.status);
  return { label: display.label, tone: display.tone };
}

export function RoadmapTab({
  project,
  onOpenAssignment,
}: {
  project: ProjectDetail;
  onOpenAssignment?: (assignmentId: string) => void;
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { busy, run } = useAction();

  const [selected, setSelected] = useState<number>(project.current_stage);
  const [action, setAction] = useState<RoadmapAction | null>(null);
  const [notes, setNotes] = useState('');
  const [force, setForce] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    setSelected(project.current_stage);
  }, [project.current_stage]);

  const stagesQuery = useQuery({
    queryKey: ['project-stages', project.id],
    queryFn: () => apiFetch<StagesResponse>(`/projects/${project.id}/stages`),
    retry: 0,
  });

  const stages = useMemo(() => stagesQuery.data?.stages ?? [], [stagesQuery.data]);
  const stage = useMemo(
    () => stages.find((s) => s.stage_number === selected) ?? stages.find((s) => s.stage_number === project.current_stage) ?? stages[0],
    [stages, selected, project.current_stage],
  );

  const isMember = project.viewer.is_member;
  const canApprove = hasPermission(user, 'projects:approve_milestone') && !isMember;
  const canOverride = hasPermission(user, 'projects:override_milestone');

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ['project-stages', project.id] });
    await queryClient.invalidateQueries({ queryKey: ['project', project.id] });
    await queryClient.invalidateQueries({ queryKey: ['projects'] });
    await queryClient.invalidateQueries({ queryKey: ['my-summary'] });
  }

  function openAction(next: RoadmapAction) {
    setAction(next);
    setNotes('');
    setForce(false);
    setActionError(null);
  }

  async function confirmAction() {
    if (!action) return;
    setActionError(null);
    const trimmed = notes.trim();
    const copy = ACTION_COPY[action.kind];
    if (copy.requiresNotes && trimmed.length < 3) {
      setActionError('Add a note of at least 3 characters explaining what needs to change.');
      return;
    }
    let request: () => Promise<unknown>;
    let success = 'Done.';
    switch (action.kind) {
      case 'submit-stage':
        request = () => apiFetch(`/projects/${project.id}/stages/${action.stage.stage_number}/submit`, { method: 'POST' });
        success = 'Stage submitted for approval.';
        break;
      case 'approve-stage':
        request = () =>
          apiFetch(`/projects/${project.id}/stages/${action.stage.stage_number}/approve`, {
            method: 'POST',
            body: { notes: trimmed || null, force },
          });
        success = 'Stage approved.';
        break;
      case 'revise-stage':
        request = () =>
          apiFetch(`/projects/${project.id}/stages/${action.stage.stage_number}/request-revision`, {
            method: 'POST',
            body: { notes: trimmed },
          });
        success = 'Revision requested and the team notified.';
        break;
      case 'reopen-stage':
        request = () =>
          apiFetch(`/projects/${project.id}/stages/${action.stage.stage_number}/reopen`, {
            method: 'POST',
            body: { notes: trimmed || null },
          });
        success = 'Stage reopened for reassessment.';
        break;
      case 'submit-milestone':
        request = () =>
          apiFetch(`/milestones/${action.milestone.id}/submit`, {
            method: 'POST',
            body: { note: trimmed || null },
          });
        success = 'Milestone submitted for approval.';
        break;
      case 'approve-milestone':
        request = () =>
          apiFetch(`/milestones/${action.milestone.id}/approve`, {
            method: 'POST',
            body: { note: trimmed || null },
          });
        success = 'Milestone approved.';
        break;
      case 'revise-milestone':
        request = () =>
          apiFetch(`/milestones/${action.milestone.id}/request-revision`, {
            method: 'POST',
            body: { notes: trimmed },
          });
        success = 'Revision requested and the team notified.';
        break;
    }
    const ok = await run(async () => {
      await request();
      await refresh();
    }, success);
    if (ok) setAction(null);
  }

  if (stagesQuery.isLoading) {
    return <Loader label="Loading stage roadmap…" />;
  }
  if (stagesQuery.isError) {
    return <ErrorState message={errorMessage(stagesQuery.error)} onRetry={() => stagesQuery.refetch()} />;
  }
  if (!stage) {
    return <Alert tone="warn" title="Roadmap not configured">No stages exist for this project yet.</Alert>;
  }

  const milestones = stage.milestones ?? [];
  const assignments = stage.assignments ?? [];
  const stageStatus = statusDisplay(stage.is_current ? 'active' : stage.status);
  const canMemberSubmit = isMember && stage.stage_number === project.current_stage && ['active', 'revision_requested'].includes(stage.status);
  const requirements = stage.requirements;
  const copy = action ? ACTION_COPY[action.kind] : null;

  return (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.stageStrip}>
        {stages.map((s) => {
          const active = s.stage_number === stage.stage_number;
          const tone = toneColors(stageTone(s.status));
          return (
            <Pressable
              key={s.id}
              onPress={() => setSelected(s.stage_number)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={[
                styles.stagePill,
                active && { borderColor: colors.navy, backgroundColor: colors.navy },
                !active && { borderColor: tone.border, backgroundColor: colors.card },
              ]}
            >
              <Ionicons
                name={stageIcon(s.status)}
                size={14}
                color={active ? colors.white : tone.fg}
              />
              <View>
                <Text style={[styles.stagePillNum, active && { color: '#BFD3EC' }]}>STAGE {s.stage_number}</Text>
                <Text style={[styles.stagePillName, active && { color: colors.white }]} numberOfLines={1}>
                  {s.name}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>

      <Card style={{ marginTop: spacing.sm }}>
        <View style={styles.rowBetween}>
          <View style={{ flex: 1 }}>
            <Text style={styles.eyebrow}>Stage {stage.stage_number}</Text>
            <Text style={styles.cardTitle}>{stage.name}</Text>
          </View>
          <Badge label={stageStatus.label} tone={stageStatus.tone} />
        </View>
        {stage.description ? <Text style={[text.body, { marginTop: spacing.sm }]}>{stage.description}</Text> : null}
        <View style={styles.metaRow}>
          <Text style={text.small}>Due {formatDate(stage.due_date)}</Text>
          {stage.submitted_at ? <Text style={text.small}>· Submitted {formatDate(stage.submitted_at)}</Text> : null}
          {stage.approved_at ? <Text style={text.small}>· Approved {formatDate(stage.approved_at)}</Text> : null}
        </View>

        {stage.is_locked ? (
          <Alert tone="neutral" title="Stage locked" style={{ marginTop: spacing.sm }}>
            Complete and get approval for earlier stages to unlock this stage.
          </Alert>
        ) : null}
        {stage.revision_notes && stage.status === 'revision_requested' ? (
          <Alert tone="warn" title="Revision requested" style={{ marginTop: spacing.sm }}>
            {stage.revision_notes}
          </Alert>
        ) : null}
        {stage.decision_notes ? (
          <Alert tone="info" title="Supervisor notes" style={{ marginTop: spacing.sm }}>
            {stage.decision_notes}
          </Alert>
        ) : null}

        {stage.learning_objectives.length > 0 ? (
          <View style={{ marginTop: spacing.md }}>
            <Text style={styles.subLabel}>Learning objectives</Text>
            {stage.learning_objectives.map((item, i) => (
              <View key={i} style={styles.bulletRow}>
                <Text style={styles.bullet}>•</Text>
                <Text style={[text.body, { flex: 1 }]}>{item}</Text>
              </View>
            ))}
          </View>
        ) : null}
        {stage.completion_criteria.length > 0 ? (
          <View style={{ marginTop: spacing.md }}>
            <Text style={styles.subLabel}>Completion criteria</Text>
            {stage.completion_criteria.map((item, i) => (
              <View key={i} style={styles.bulletRow}>
                <Ionicons name="checkbox-outline" size={15} color={colors.navyMid} style={{ marginTop: 3 }} />
                <Text style={[text.body, { flex: 1 }]}>{item}</Text>
              </View>
            ))}
          </View>
        ) : null}
        {stage.custom_requirements.length > 0 ? (
          <View style={{ marginTop: spacing.md }}>
            <Text style={styles.subLabel}>Custom requirements</Text>
            {stage.custom_requirements.map((item, i) => (
              <View key={i} style={styles.bulletRow}>
                <Text style={styles.bullet}>•</Text>
                <Text style={[text.body, { flex: 1 }]}>{item}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {canApprove && stage.status === 'submitted' ? (
          <View style={styles.actionRow}>
            <Button
              title="Approve stage"
              icon="checkmark-circle-outline"
              variant="success"
              style={{ flex: 1 }}
              onPress={() => openAction({ kind: 'approve-stage', stage })}
            />
            <Button
              title="Request revision"
              icon="refresh-circle-outline"
              variant="outline"
              style={{ flex: 1 }}
              onPress={() => openAction({ kind: 'revise-stage', stage })}
            />
          </View>
        ) : null}
        {canApprove && stage.status === 'approved' ? (
          <Button
            title="Reopen stage"
            icon="lock-open-outline"
            variant="outline"
            style={{ marginTop: spacing.md }}
            onPress={() => openAction({ kind: 'reopen-stage', stage })}
          />
        ) : null}
      </Card>

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Milestones</Text>
        <Badge label={`${milestones.filter((m) => m.status === 'approved').length}/${milestones.length} approved`} tone="navy" />
      </View>
      {milestones.length === 0 ? (
        <Card>
          <Text style={text.small}>No milestones are defined for this stage.</Text>
        </Card>
      ) : (
        <View style={{ gap: spacing.sm }}>
          {milestones.map((m) => {
            const ms = statusDisplay(m.status);
            const canSubmit = isMember && ['pending', 'revision_requested'].includes(m.status) && m.stage_number <= project.current_stage;
            const canReviewMs = canApprove && m.status === 'submitted';
            return (
              <Card key={m.id}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.milestoneTitle, { flex: 1 }]}>{m.title}</Text>
                  <Badge label={ms.label} tone={ms.tone} />
                </View>
                {m.description ? <Text style={[text.small, { marginTop: spacing.xs }]}>{m.description}</Text> : null}
                <Text style={[text.small, { marginTop: spacing.xs }]}>
                  Due {formatDate(m.due_date)}
                  {m.is_custom ? ' · Custom' : ''}
                </Text>
                {m.submission_note ? (
                  <View style={styles.noteBox}>
                    <Text style={styles.noteLabel}>Submission note</Text>
                    <Text style={[text.body, { marginTop: 2 }]}>{m.submission_note}</Text>
                  </View>
                ) : null}
                {m.revision_notes && m.status === 'revision_requested' ? (
                  <Alert tone="warn" title="Revision requested" style={{ marginTop: spacing.sm }}>
                    {m.revision_notes}
                  </Alert>
                ) : null}
                {canSubmit ? (
                  <Button
                    title={m.status === 'revision_requested' ? 'Resubmit milestone' : 'Submit milestone'}
                    icon="send-outline"
                    size="sm"
                    style={{ marginTop: spacing.sm, alignSelf: 'flex-start' }}
                    onPress={() => openAction({ kind: 'submit-milestone', milestone: m })}
                  />
                ) : null}
                {canReviewMs ? (
                  <View style={[styles.actionRow, { marginTop: spacing.sm }]}>
                    <Button
                      title="Approve"
                      icon="checkmark-circle-outline"
                      variant="success"
                      size="sm"
                      style={{ flex: 1 }}
                      onPress={() => openAction({ kind: 'approve-milestone', milestone: m })}
                    />
                    <Button
                      title="Request revision"
                      icon="refresh-circle-outline"
                      variant="outline"
                      size="sm"
                      style={{ flex: 1 }}
                      onPress={() => openAction({ kind: 'revise-milestone', milestone: m })}
                    />
                  </View>
                ) : null}
              </Card>
            );
          })}
        </View>
      )}

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Stage assignments</Text>
        <Badge label={`${assignments.length}`} tone="navy" />
      </View>
      {assignments.length === 0 ? (
        <Card>
          <Text style={text.small}>No assignments are attached to this stage.</Text>
        </Card>
      ) : (
        <View style={{ gap: spacing.sm }}>
          {assignments.map((a) => {
            const display = assignmentTone(a);
            return (
              <Card key={a.id} onPress={onOpenAssignment ? () => onOpenAssignment(a.id) : undefined}>
                <View style={styles.rowBetween}>
                  <Text style={[text.bodyStrong, { flex: 1 }]} numberOfLines={2}>
                    {a.title}
                  </Text>
                  <Badge label={display.label} tone={display.tone} />
                </View>
                <Text style={[text.small, { marginTop: 4 }]}>
                  Due {formatDate(a.due_date)} · {a.is_required ? 'Required' : 'Optional'}
                </Text>
                {onOpenAssignment ? (
                  <View style={styles.openRow}>
                    <Text style={styles.openText}>Open assignment</Text>
                    <Ionicons name="chevron-forward" size={14} color={colors.emeraldDark} />
                  </View>
                ) : null}
              </Card>
            );
          })}
        </View>
      )}

      {canMemberSubmit ? (
        <Card style={{ marginTop: spacing.md }}>
          <Text style={styles.cardTitle}>Ready to submit this stage?</Text>
          {requirements && (requirements.missing_assignments.length > 0 || requirements.pending_milestones.length > 0) ? (
            <View style={{ marginTop: spacing.sm }}>
              <Alert tone="warn" title="Complete these requirements first">
                {requirements.missing_assignments.length > 0
                  ? `Missing assignments: ${requirements.missing_assignments.join(', ')}. `
                  : ''}
                {requirements.pending_milestones.length > 0
                  ? `Milestones not yet approved: ${requirements.pending_milestones.map((m) => m.title).join(', ')}.`
                  : ''}
              </Alert>
            </View>
          ) : (
            <Text style={[text.small, { marginTop: spacing.xs }]}>
              All stage requirements are met. Submit the stage for supervisor approval; this locks stage editing until it is
              approved or a revision is requested.
            </Text>
          )}
          <Button
            title="Submit stage for approval"
            icon="send-outline"
            size="lg"
            fullWidth
            style={{ marginTop: spacing.md }}
            disabled={!stage.ready_to_submit || (stage.missing_assignment_count ?? 0) > 0}
            onPress={() => openAction({ kind: 'submit-stage', stage })}
          />
          <Text style={[text.small, { marginTop: spacing.sm }]}>
            {stage.approved_milestone_count ?? milestones.filter((m) => m.status === 'approved').length} of {milestones.length}{' '}
            milestones approved.
          </Text>
        </Card>
      ) : null}

      <SheetModal
        visible={Boolean(action && copy)}
        onClose={() => {
          if (!busy) setAction(null);
        }}
        title={copy?.title ?? ''}
        description={copy?.description}
        footer={
          <>
            <Button title="Cancel" variant="outline" disabled={busy} onPress={() => setAction(null)} />
            <Button
              title={copy?.confirm ?? 'Confirm'}
              variant={copy?.variant ?? 'primary'}
              loading={busy}
              onPress={confirmAction}
            />
          </>
        }
      >
        {actionError ? <Alert tone="danger" message={actionError} style={{ marginBottom: spacing.md }} /> : null}
        {action?.kind === 'approve-stage' && canOverride ? (
          <ToggleRow
            label="Override milestone requirement"
            description="Approve the stage even though some milestones are not approved yet. This override is recorded in the audit log."
            value={force}
            onValueChange={setForce}
          />
        ) : null}
        {copy && action?.kind !== 'submit-stage' && action?.kind !== 'reopen-stage' ? (
          <Field
            label={copy.requiresNotes ? 'Revision notes' : 'Note (optional)'}
            required={copy.requiresNotes}
            hint={
              action?.kind === 'submit-milestone'
                ? 'Summarise what you completed and link any evidence for your supervisor.'
                : copy.requiresNotes
                  ? 'Be specific so the team knows exactly what to revise.'
                  : undefined
            }
          >
            <TextArea
              value={notes}
              onChangeText={setNotes}
              placeholder={copy.requiresNotes ? 'Describe what needs to change…' : 'Optional note…'}
              minHeight={100}
            />
          </Field>
        ) : null}
        {action?.kind === 'reopen-stage' ? (
          <Field label="Reason (optional)" hint="Recorded in the project history and audit log.">
            <TextArea value={notes} onChangeText={setNotes} placeholder="Why is this stage being reopened?" minHeight={90} />
          </Field>
        ) : null}
        {action?.kind === 'submit-stage' ? (
          <Text style={text.body}>
            You are submitting Stage {action.stage.stage_number}: {action.stage.name}. Your supervisor will review the stage
            and either approve it or request a revision.
          </Text>
        ) : null}
      </SheetModal>
    </View>
  );
}

const styles = StyleSheet.create({
  stageStrip: { gap: 8, paddingVertical: 2, paddingRight: spacing.lg },
  stagePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 9,
    maxWidth: 176,
  },
  stagePillNum: { fontSize: 9.5, fontWeight: '800', letterSpacing: 0.5, color: colors.muted },
  stagePillName: { fontSize: 12.5, fontWeight: '700', color: colors.ink, marginTop: 1 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  eyebrow: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    color: colors.emeraldDark,
    textTransform: 'uppercase',
    marginBottom: 3,
  },
  cardTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: spacing.sm },
  subLabel: {
    fontSize: 11.5,
    fontWeight: '800',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    color: colors.muted,
    marginBottom: 5,
  },
  bulletRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, marginBottom: 4 },
  bullet: { fontSize: 15, color: colors.navyMid, lineHeight: 20 },
  actionRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.xl,
    marginBottom: spacing.sm,
  },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
  milestoneTitle: { fontSize: 14.5, fontWeight: '800', color: colors.ink, lineHeight: 20 },
  noteBox: {
    marginTop: spacing.sm,
    backgroundColor: colors.navySoft,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  noteLabel: { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.5, color: colors.navyMid, textTransform: 'uppercase' },
  openRow: { flexDirection: 'row', alignItems: 'center', gap: 3, marginTop: spacing.sm },
  openText: { fontSize: 12, fontWeight: '700', color: colors.emeraldDark },
});
