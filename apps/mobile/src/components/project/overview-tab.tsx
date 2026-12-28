import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';

import type { ProjectDetail } from '../../api/types';
import { formatDate, titleCase } from '../../lib/format';
import { projectStatusDisplay, statusDisplay } from '../../lib/status';
import { colors, radius, spacing, text } from '../../theme';
import { Alert, Badge, Button, Card, KeyValue } from '../ui';

function MemberRow({
  name,
  email,
  role,
  icon,
}: {
  name: string;
  email?: string | null;
  role: string;
  icon: keyof typeof Ionicons.glyphMap;
}) {
  return (
    <View style={styles.memberRow}>
      <View style={styles.memberIcon}>
        <Ionicons name={icon} size={16} color={colors.navyMid} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={text.bodyStrong} numberOfLines={1}>
          {name}
        </Text>
        {email ? (
          <Text style={[text.small, { marginTop: 1 }]} numberOfLines={1}>
            {email}
          </Text>
        ) : null}
      </View>
      <Badge label={titleCase(role)} tone="neutral" />
    </View>
  );
}

export function OverviewTab({
  project,
  onOpenTab,
}: {
  project: ProjectDetail;
  onOpenTab: (tab: 'roadmap' | 'assignments' | 'ai') => void;
}) {
  const status = projectStatusDisplay(project.status);
  const stageStatus = project.current_stage_detail ? statusDisplay(project.current_stage_detail.status) : null;
  const activeMembers = project.members.filter((m) => m.is_active);
  const stage = project.current_stage_detail;

  return (
    <View>
      <Card>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>About this project</Text>
          <Badge label={status.label} tone={status.tone} />
        </View>
        <Text style={[text.body, { marginTop: spacing.sm }]}>
          {project.summary || project.idea?.proposed_solution || 'No project summary has been provided yet.'}
        </Text>
        {project.idea?.problem_statement ? (
          <View style={{ marginTop: spacing.md }}>
            <Text style={styles.subLabel}>Problem being solved</Text>
            <Text style={text.body}>{project.idea.problem_statement}</Text>
          </View>
        ) : null}
        <View style={{ marginTop: spacing.md }}>
          <KeyValue label="Project code" value={project.project_code} icon="barcode-outline" />
          <KeyValue label="Category" value={project.category?.name ?? '—'} icon="pricetag-outline" />
          <KeyValue label="Department" value={project.department?.name ?? '—'} icon="business-outline" />
          <KeyValue label="Faculty" value={project.faculty?.name ?? '—'} icon="school-outline" />
          <KeyValue label="Start date" value={formatDate(project.start_date)} icon="calendar-outline" />
          <KeyValue label="Target end" value={formatDate(project.target_end_date)} icon="flag-outline" />
          <KeyValue
            label="Incubation"
            value={titleCase(project.incubation_status || 'none')}
            icon="rocket-outline"
          />
        </View>
      </Card>

      {stage ? (
        <Card style={{ marginTop: spacing.md }}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text style={styles.eyebrow}>Current stage</Text>
              <Text style={styles.cardTitle}>
                Stage {stage.stage_number}: {stage.name}
              </Text>
            </View>
            {stageStatus ? <Badge label={stageStatus.label} tone={stageStatus.tone} /> : null}
          </View>
          {stage.description ? <Text style={[text.body, { marginTop: spacing.sm }]}>{stage.description}</Text> : null}
          <View style={{ marginTop: spacing.sm }}>
            <KeyValue label="Due date" value={formatDate(stage.due_date)} icon="time-outline" />
            <KeyValue label="Stages approved" value={`${project.stages_summary.approved} of ${project.stages_summary.total}`} icon="checkmark-done-outline" />
          </View>
          {stage.revision_notes ? (
            <Alert tone="warn" title="Revision requested" style={{ marginTop: spacing.sm }}>
              {stage.revision_notes}
            </Alert>
          ) : null}
          <View style={styles.actionRow}>
            <Button title="View roadmap" icon="map-outline" variant="outline" size="sm" onPress={() => onOpenTab('roadmap')} style={{ flex: 1 }} />
            <Button title="Assignments" icon="document-text-outline" variant="outline" size="sm" onPress={() => onOpenTab('assignments')} style={{ flex: 1 }} />
            <Button title="AI mentor" icon="sparkles-outline" variant="navy" size="sm" onPress={() => onOpenTab('ai')} style={{ flex: 1 }} />
          </View>
        </Card>
      ) : null}

      <Card style={{ marginTop: spacing.md }}>
        <Text style={styles.cardTitle}>Team & supervision</Text>
        {activeMembers.length === 0 && project.supervisors.length === 0 && project.mentors.length === 0 ? (
          <Text style={[text.small, { marginTop: spacing.sm }]}>No team members or supervisors have been assigned yet.</Text>
        ) : null}
        {activeMembers.map((m) => (
          <MemberRow
            key={m.id}
            name={m.user?.full_name ?? 'Team member'}
            email={m.user?.email}
            role={m.role === 'lead' ? 'Team lead' : m.role}
            icon="person-outline"
          />
        ))}
        {project.supervisors
          .filter((s) => s.is_active)
          .map((s) => (
            <MemberRow
              key={s.id}
              name={s.supervisor?.full_name ?? 'Supervisor'}
              email={s.supervisor?.email}
              role="Supervisor"
              icon="shield-checkmark-outline"
            />
          ))}
        {project.mentors
          .filter((m) => m.is_active)
          .map((m) => (
            <MemberRow
              key={m.id}
              name={m.mentor?.full_name ?? 'Mentor'}
              email={m.mentor?.email}
              role="Mentor"
              icon="people-outline"
            />
          ))}
      </Card>

      <Card style={{ marginTop: spacing.md }}>
        <Text style={styles.cardTitle}>Intellectual property & ownership</Text>
        {project.ownership ? (
          <View style={{ marginTop: spacing.sm }}>
            <KeyValue label="Ownership model" value={titleCase(project.ownership.owner_type)} icon="document-lock-outline" />
            {project.ownership.student_share !== null ? (
              <KeyValue label="Student share" value={`${project.ownership.student_share}%`} icon="person-outline" />
            ) : null}
            {project.ownership.university_share !== null ? (
              <KeyValue label="University share" value={`${project.ownership.university_share}%`} icon="business-outline" />
            ) : null}
            {project.ownership.ip_notes ? (
              <Text style={[text.small, { marginTop: spacing.sm }]}>{project.ownership.ip_notes}</Text>
            ) : null}
          </View>
        ) : (
          <Text style={[text.small, { marginTop: spacing.sm }]}>
            Ownership terms have not been recorded yet. AUST ownership and IP arrangements are agreed with your supervisors
            before incubation.
          </Text>
        )}
      </Card>

      <Alert tone="info" title="Academic integrity" style={{ marginTop: spacing.md }}>
        AI mentors and AI evaluations are advisory only. Official grades are published exclusively by authorised academic
        staff and appear on your Grades screen once released.
      </Alert>
    </View>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  cardTitle: { fontSize: 15.5, fontWeight: '800', color: colors.ink },
  eyebrow: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    color: colors.emeraldDark,
    textTransform: 'uppercase',
    marginBottom: 3,
  },
  subLabel: {
    fontSize: 11.5,
    fontWeight: '800',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    color: colors.muted,
    marginBottom: 3,
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  memberIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.navySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
});
