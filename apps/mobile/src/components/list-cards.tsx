import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';

import type { Idea, ProjectBrief } from '../api/types';
import { relativeTime } from '../lib/format';
import { projectStatusDisplay, statusDisplay } from '../lib/status';
import { colors, spacing, text } from '../theme';
import { Badge, Card, ProgressBar } from './ui';

export function IdeaCard({
  idea,
  showSubmitter = false,
  onPress,
}: {
  idea: Idea;
  showSubmitter?: boolean;
  onPress: () => void;
}) {
  const status = statusDisplay(idea.status);
  const project = idea.project as { id?: string; project_code?: string; title?: string } | null | undefined;
  const confidence =
    idea.confidentiality_level && idea.confidentiality_level !== 'standard' ? 'Confidential' : null;
  return (
    <Card onPress={onPress}>
      <View style={styles.rowBetween}>
        <View style={styles.badgeRow}>
          <Badge label={status.label} tone={status.tone} />
          {confidence ? <Badge label={confidence} tone="warn" icon="lock-closed-outline" /> : null}
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.faint} />
      </View>
      <Text style={styles.title} numberOfLines={2}>
        {idea.title}
      </Text>
      <Text style={[text.small, { marginTop: 5 }]} numberOfLines={1}>
        {showSubmitter && idea.submitted_by ? `${idea.submitted_by.full_name} · ` : ''}
        {idea.category?.name ?? 'Uncategorised'} ·{' '}
        {idea.submitted_at ? `Submitted ${relativeTime(idea.submitted_at)}` : `Updated ${relativeTime(idea.updated_at ?? idea.created_at)}`}
      </Text>
      {idea.review_notes ? (
        <View style={styles.noteBox}>
          <Ionicons name="chatbox-ellipses-outline" size={13} color={colors.navyMid} />
          <Text style={styles.noteText} numberOfLines={2}>
            {idea.review_notes}
          </Text>
        </View>
      ) : null}
      {project?.project_code ? (
        <Text style={styles.projectRef}>
          <Ionicons name="folder-open-outline" size={12} color={colors.emeraldDark} /> {project.project_code}
        </Text>
      ) : null}
    </Card>
  );
}

export function ProjectCard({ project, onPress }: { project: ProjectBrief; onPress: () => void }) {
  const status = projectStatusDisplay(project.status);
  return (
    <Card onPress={onPress}>
      <View style={styles.rowBetween}>
        <Badge label={project.project_code} tone="navy" />
        <Badge label={status.label} tone={status.tone} />
      </View>
      <Text style={styles.title} numberOfLines={2}>
        {project.title}
      </Text>
      <Text style={[text.small, { marginTop: 5 }]} numberOfLines={1}>
        {project.owner?.full_name ?? 'Unassigned'} · Stage {project.current_stage} of 10
        {project.department?.name ? ` · ${project.department.name}` : ''}
      </Text>
      <View style={styles.progressRow}>
        <ProgressBar value={project.progress_percent} style={{ flex: 1 }} />
        <Text style={styles.progressLabel}>{Math.round(project.progress_percent ?? 0)}%</Text>
      </View>
      {project.incubation_status && project.incubation_status !== 'none' ? (
        <View style={[styles.badgeRow, { marginTop: spacing.sm }]}>
          <Badge
            label={project.incubation_status.replace(/_/g, ' ')}
            tone={project.incubation_status === 'incubating' ? 'purple' : 'info'}
            icon="rocket-outline"
          />
          {project.is_startup ? <Badge label="Startup" tone="purple" /> : null}
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, flexShrink: 1 },
  title: { fontSize: 15.5, fontWeight: '800', color: colors.ink, marginTop: 8, lineHeight: 21 },
  noteBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    marginTop: spacing.sm,
    backgroundColor: colors.navySoft,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 7,
  },
  noteText: { flex: 1, fontSize: 12.5, lineHeight: 17.5, color: colors.navyMid },
  projectRef: { fontSize: 11.5, fontWeight: '700', color: colors.emeraldDark, marginTop: spacing.sm },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: spacing.md },
  progressLabel: { fontSize: 12, fontWeight: '800', color: colors.text, width: 38, textAlign: 'right' },
});
