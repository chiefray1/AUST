import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { apiFetch, errorMessage } from '../src/api/client';
import type { MySummary } from '../src/api/types';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  KeyValue,
  Loader,
  PageHeader,
  ProgressBar,
  Screen,
  StatCard,
} from '../src/components/ui';
import { formatDate, formatDateTime, relativeTime, titleCase } from '../src/lib/format';
import { hasPermission } from '../src/lib/status';
import { useAuth } from '../src/providers/auth-provider';
import { colors, radius, spacing, text } from '../src/theme';

export default function GradesScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const canView = hasPermission(user, 'analytics:view_own');

  const summaryQuery = useQuery({
    queryKey: ['my-summary'],
    queryFn: () => apiFetch<MySummary>('/analytics/my-summary'),
    enabled: canView,
    retry: 0,
  });

  const summary = summaryQuery.data;

  return (
    <Screen
      refreshing={summaryQuery.isRefetching}
      onRefresh={
        canView
          ? () => {
              summaryQuery.refetch().catch(() => undefined);
            }
          : undefined
      }
    >
      <PageHeader
        eyebrow="Academic record"
        title="Grades & progress"
        subtitle="Official grades published by authorised academic staff, plus a summary of your innovation project progress."
        onBack={() => router.back()}
      />

      {!canView ? (
        <EmptyState
          icon="school-outline"
          title="Grades are available to students"
          description="Your account does not include access to a personal academic summary. Staff can view gradebooks inside the web assessment workspace."
          action={<Button title="Go back" variant="outline" onPress={() => router.back()} />}
        />
      ) : summaryQuery.isLoading ? (
        <Loader label="Loading your academic summary…" />
      ) : summaryQuery.isError || !summary ? (
        <ErrorState message={errorMessage(summaryQuery.error)} onRetry={() => summaryQuery.refetch()} />
      ) : (
        <>
          <Alert tone="info" title="Official grades only">
            Every result shown here has been published by an authorised member of academic staff. AI mentor feedback and AI
            evaluations are advisory only and never appear as official grades.
          </Alert>

          <View style={styles.statsRow}>
            <StatCard
              label="Published grades"
              value={summary.published_grades_count}
              icon="ribbon-outline"
              tone="navy"
            />
            <StatCard
              label="Average"
              value={
                summary.average_published_percentage !== null && summary.average_published_percentage !== undefined
                  ? `${Number(summary.average_published_percentage).toFixed(1)}%`
                  : '—'
              }
              icon="trending-up-outline"
              tone="success"
            />
          </View>
          <View style={[styles.statsRow, { marginTop: spacing.sm }]}>
            <StatCard label="Projects" value={summary.projects_count} icon="folder-open-outline" tone="info" />
            <StatCard
              label="Verified passport entries"
              value={summary.passport?.verified_entries ?? 0}
              icon="shield-checkmark-outline"
              tone="purple"
            />
          </View>

          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Published results</Text>
          </View>

          {summary.grades.length === 0 ? (
            <EmptyState
              icon="document-text-outline"
              title="No published grades yet"
              description="Grades appear here once your supervisor or assessment panel publishes official results for a stage or project. You will receive a notification when a grade is published."
            />
          ) : (
            <View style={{ gap: spacing.sm }}>
              {summary.grades.map((grade) => {
                const project = summary.projects.find((p) => p.project.id === grade.project_id)?.project;
                return (
                  <Card key={grade.id}>
                    <View style={styles.rowBetween}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.gradeTitle} numberOfLines={2}>
                          {project?.title ?? 'Innovation project'}
                        </Text>
                        <Text style={[text.small, { marginTop: 2 }]}>
                          {project?.project_code ? `${project.project_code} · ` : ''}Published{' '}
                          {formatDate(grade.published_at)}
                        </Text>
                      </View>
                      <View style={styles.gradeScore}>
                        <Text style={styles.gradePercent}>
                          {grade.percentage !== null && grade.percentage !== undefined
                            ? `${Number(grade.percentage).toFixed(1)}%`
                            : '—'}
                        </Text>
                        <Text style={styles.gradeLetter}>{grade.letter_grade ?? '—'}</Text>
                      </View>
                    </View>
                    <View style={styles.gradeMeta}>
                      <Badge label={titleCase(grade.status)} tone="success" icon="checkmark-circle-outline" />
                      {grade.total_score !== null && grade.total_score !== undefined ? (
                        <Badge label={`Score ${Number(grade.total_score).toFixed(1)}`} tone="neutral" />
                      ) : null}
                      {grade.grade_point !== null && grade.grade_point !== undefined ? (
                        <Badge label={`Grade point ${Number(grade.grade_point).toFixed(2)}`} tone="navy" />
                      ) : null}
                    </View>
                    {project ? (
                      <Button
                        title="Open project"
                        icon="folder-open-outline"
                        variant="outline"
                        size="sm"
                        style={{ marginTop: spacing.md, alignSelf: 'flex-start' }}
                        onPress={() => router.push(`/project/${project.id}` as never)}
                      />
                    ) : null}
                  </Card>
                );
              })}
            </View>
          )}

          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>My innovation projects</Text>
          </View>

          {summary.projects.length === 0 ? (
            <EmptyState
              icon="folder-open-outline"
              title="No projects yet"
              description="Submit an innovation idea to start your 10-stage journey. Your projects and their progress will appear here."
              action={<Button title="Go to ideas" icon="bulb-outline" onPress={() => router.push('/(tabs)/ideas' as never)} />}
            />
          ) : (
            <View style={{ gap: spacing.sm }}>
              {summary.projects.map((entry) => {
                const p = entry.project;
                return (
                  <Card key={p.id} onPress={() => router.push(`/project/${p.id}` as never)}>
                    <View style={styles.rowBetween}>
                      <Badge label={p.project_code} tone="navy" />
                      <Badge label={titleCase(entry.role)} tone="neutral" />
                    </View>
                    <Text style={styles.gradeTitle} numberOfLines={2}>
                      {p.title}
                    </Text>
                    <Text style={[text.small, { marginTop: 3 }]}>
                      Stage {p.current_stage} of 10
                      {entry.current_stage_name ? ` · ${entry.current_stage_name}` : ''}
                    </Text>
                    <View style={styles.progressRow}>
                      <ProgressBar value={p.progress_percent} style={{ flex: 1 }} />
                      <Text style={styles.progressValue}>{Math.round(p.progress_percent ?? 0)}%</Text>
                    </View>
                    <View style={{ marginTop: spacing.sm }}>
                      <KeyValue
                        label="Stages approved"
                        value={`${entry.stages_approved} of ${entry.stages_total}`}
                        icon="checkmark-done-outline"
                      />
                      <KeyValue
                        label="Pending assignments"
                        value={String(entry.pending_required_assignments)}
                        icon="document-text-outline"
                      />
                      <KeyValue
                        label="Pending milestones"
                        value={String(entry.pending_milestones)}
                        icon="flag-outline"
                      />
                    </View>
                  </Card>
                );
              })}
            </View>
          )}

          {summary.student ? (
            <Card style={{ marginTop: spacing.lg }}>
              <Text style={styles.sectionTitle}>Student record</Text>
              <View style={{ marginTop: spacing.sm }}>
                <KeyValue label="Matric number" value={summary.student.matric_number} icon="barcode-outline" />
                <KeyValue label="Programme" value={summary.student.programme ?? '—'} icon="school-outline" />
                <KeyValue label="Department" value={summary.student.department ?? '—'} icon="business-outline" />
                <KeyValue label="Level" value={summary.student.level} icon="layers-outline" />
                <KeyValue label="Status" value={titleCase(summary.student.status)} icon="checkmark-circle-outline" />
              </View>
            </Card>
          ) : null}

          <Text style={[text.small, { marginTop: spacing.lg, textAlign: 'center' }]}>
            Summary generated {formatDateTime(summary.generated_at)} ({relativeTime(summary.generated_at)})
          </Text>
        </>
      )}
      <View style={{ height: spacing.xl }} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  statsRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  sectionHeader: { marginTop: spacing.xl, marginBottom: spacing.sm },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  gradeTitle: { fontSize: 15, fontWeight: '800', color: colors.ink, lineHeight: 20, marginTop: 4 },
  gradeScore: { alignItems: 'flex-end' },
  gradePercent: { fontSize: 18, fontWeight: '800', color: colors.emeraldDark },
  gradeLetter: { fontSize: 12.5, fontWeight: '800', color: colors.ink, marginTop: 1 },
  gradeMeta: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: spacing.md },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: spacing.sm },
  progressValue: { fontSize: 12, fontWeight: '800', color: colors.text, width: 40, textAlign: 'right' },
});
