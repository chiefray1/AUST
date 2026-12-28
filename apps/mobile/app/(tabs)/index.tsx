import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { apiFetch, errorMessage } from '../../src/api/client';
import type {
  CalendarResponse,
  Idea,
  MySummary,
  NotificationsPage,
  Paginated,
  ProjectBrief,
} from '../../src/api/types';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  IconButton,
  PageHeader,
  ProgressBar,
  Screen,
  SectionHeader,
  SkeletonBlock,
  StatCard,
} from '../../src/components/ui';
import { useAuth } from '../../src/providers/auth-provider';
import { useOffline } from '../../src/providers/offline-provider';
import {
  formatDate,
  formatDateTime,
  greetingForHour,
  relativeTime,
  titleCase,
} from '../../src/lib/format';
import { hasPermission, projectStatusDisplay, statusDisplay } from '../../src/lib/status';
import { colors, radius, spacing, text, toneColors } from '../../src/theme';

const DAY_MS = 86_400_000;

export default function DashboardScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { online, summary: queueSummary } = useOffline();

  const canOwn = hasPermission(user, 'analytics:view_own');
  const canReviewIdeas = hasPermission(user, 'projects:review');
  const canViewProjects =
    hasPermission(user, 'projects:view_all') ||
    hasPermission(user, 'projects:view_faculty') ||
    hasPermission(user, 'projects:view_assigned') ||
    hasPermission(user, 'projects:view_panel');

  const range = useMemo(() => {
    const now = Date.now();
    return {
      start: new Date(now - DAY_MS).toISOString(),
      end: new Date(now + 45 * DAY_MS).toISOString(),
    };
  }, []);

  const summaryQuery = useQuery({
    queryKey: ['my-summary'],
    queryFn: () => apiFetch<MySummary>('/analytics/my-summary'),
    enabled: canOwn,
    retry: 0,
  });
  const notificationsQuery = useQuery({
    queryKey: ['notifications', 'dashboard'],
    queryFn: () => apiFetch<NotificationsPage>('/notifications', { query: { page_size: 5 } }),
    retry: 0,
  });
  const calendarQuery = useQuery({
    queryKey: ['calendar', 'dashboard'],
    queryFn: () => apiFetch<CalendarResponse>('/me/calendar', { query: range }),
    retry: 0,
  });
  const projectsQuery = useQuery({
    queryKey: ['projects', 'dashboard'],
    queryFn: () => apiFetch<Paginated<ProjectBrief>>('/projects', { query: { page_size: 6 } }),
    enabled: !canOwn && canViewProjects,
    retry: 0,
  });
  const pendingIdeasQuery = useQuery({
    queryKey: ['ideas', 'pending', 'dashboard'],
    queryFn: () => apiFetch<Paginated<Idea>>('/ideas', { query: { status: 'submitted', page_size: 5 } }),
    enabled: canReviewIdeas,
    retry: 0,
  });

  const summary = summaryQuery.data;
  const notifications = notificationsQuery.data;
  const calendar = calendarQuery.data;
  const upcoming = (calendar?.items ?? []).slice(0, 5);
  const pendingIdeas = pendingIdeasQuery.data?.items ?? [];
  const recentProjects = projectsQuery.data?.items ?? [];
  const firstName = (user?.full_name || 'Innovator').split(' ')[0];

  const refreshing =
    summaryQuery.isRefetching ||
    notificationsQuery.isRefetching ||
    calendarQuery.isRefetching ||
    projectsQuery.isRefetching ||
    pendingIdeasQuery.isRefetching;

  function onRefresh() {
    queryClient.invalidateQueries().catch(() => undefined);
  }

  const pendingWork = summary
    ? summary.projects.reduce((acc, p) => acc + p.pending_required_assignments + p.pending_milestones, 0)
    : 0;

  return (
    <Screen refreshing={refreshing} onRefresh={onRefresh}>
      <PageHeader
        eyebrow={greetingForHour()}
        title={`Welcome back, ${firstName}`}
        subtitle="Your ideas, projects, deadlines and reviews in one place."
        right={
          <>
            {user?.student_profile ? (
              <IconButton
                icon="add"
                tone="success"
                accessibilityLabel="Create new idea"
                onPress={() => router.push('/idea/new')}
              />
            ) : null}
            <IconButton
              icon="notifications-outline"
              accessibilityLabel="Notifications"
              badge={notifications?.unread_count}
              onPress={() => router.push('/notifications')}
            />
          </>
        }
      />

      {!online || queueSummary.outstanding > 0 ? (
        <Pressable
          onPress={() => router.push('/offline')}
          style={({ pressed }) => [
            styles.offlineBanner,
            !online ? styles.offlineBannerWarn : styles.offlineBannerInfo,
            pressed && { opacity: 0.85 },
          ]}
        >
          <Ionicons
            name={!online ? 'cloud-offline-outline' : 'cloud-upload-outline'}
            size={18}
            color={!online ? colors.warn : colors.info}
          />
          <View style={[styles.flex, { marginLeft: 8 }]}>
            <Text style={styles.offlineTitle}>
              {!online ? 'You are offline' : `${queueSummary.outstanding} queued submission${queueSummary.outstanding === 1 ? '' : 's'}`}
            </Text>
            <Text style={[text.small, { marginTop: 1 }]}>
              {!online
                ? 'Saved drafts and queued work sync automatically when you reconnect.'
                : 'Pending, failed or syncing assignments awaiting upload.'}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={17} color={colors.muted} />
        </Pressable>
      ) : null}

      {canOwn ? (
        summaryQuery.isLoading ? (
          <View style={styles.statsGrid}>
            {[0, 1, 2, 3].map((i) => (
              <View key={i} style={styles.statCell}>
                <SkeletonBlock height={104} />
              </View>
            ))}
          </View>
        ) : summaryQuery.isError ? (
          <Alert
            tone="danger"
            title="Could not load your summary"
            message={errorMessage(summaryQuery.error)}
            action={<Button title="Retry" size="sm" variant="outline" icon="refresh" onPress={() => summaryQuery.refetch()} />}
          />
        ) : summary ? (
          <>
            <View style={styles.statsGrid}>
              <View style={styles.statCell}>
                <StatCard
                  label="Active projects"
                  value={summary.projects_count}
                  hint={summary.projects[0]?.current_stage_name ?? 'Approved ideas create a workspace'}
                  icon="folder-open-outline"
                  tone="navy"
                />
              </View>
              <View style={styles.statCell}>
                <StatCard
                  label="Pending tasks"
                  value={pendingWork}
                  hint="Assignments & milestones awaiting action"
                  icon="time-outline"
                  tone={pendingWork > 0 ? 'warn' : 'success'}
                />
              </View>
              <View style={styles.statCell}>
                <StatCard
                  label="Published grades"
                  value={summary.published_grades_count}
                  hint={
                    summary.average_published_percentage !== null
                      ? `Average ${summary.average_published_percentage.toFixed(1)}%`
                      : 'No official grades yet'
                  }
                  icon="school-outline"
                  tone="purple"
                />
              </View>
              <View style={styles.statCell}>
                <StatCard
                  label="Passport credentials"
                  value={summary.passport?.verified_entries ?? 0}
                  hint={summary.passport ? `${summary.passport.entries_total} total entries` : 'Open your passport to begin'}
                  icon="ribbon-outline"
                  tone="emerald"
                />
              </View>
            </View>

            <SectionHeader
              title="Your innovation projects"
              subtitle="Track stage progress, pending work and submissions."
              style={{ marginTop: spacing.xl }}
              right={
                <Button title="All" size="sm" variant="ghost" onPress={() => router.push('/(tabs)/projects')} />
              }
            />
            {summary.projects.length === 0 ? (
              <EmptyState
                icon="bulb-outline"
                title="You have no active project yet"
                description="Register an idea, complete the core fields and submit it. Once approved, a 10-stage project workspace is created for you."
                action={
                  <Button title="Create your first idea" icon="add" onPress={() => router.push('/idea/new')} />
                }
              />
            ) : (
              <View style={{ gap: spacing.md }}>
                {summary.projects.map((item) => {
                  const p = item.project;
                  const status = projectStatusDisplay(p.status);
                  const pendingCount = item.pending_required_assignments + item.pending_milestones;
                  return (
                    <Card key={p.id} onPress={() => router.push(`/project/${p.id}`)}>
                      <View style={styles.rowBetween}>
                        <Badge label={p.project_code} tone="navy" />
                        <Badge label={status.label} tone={status.tone} />
                      </View>
                      <Text style={styles.cardTitle}>{p.title}</Text>
                      <Text style={[text.small, { marginTop: 4 }]}>
                        Stage {p.current_stage} of 10 · {item.current_stage_name ?? 'In progress'} ·{' '}
                        {item.stages_approved}/{item.stages_total} approved
                      </Text>
                      <View style={styles.progressRow}>
                        <ProgressBar value={p.progress_percent} style={styles.flex} />
                        <Text style={styles.progressLabel}>{Math.round(p.progress_percent ?? 0)}%</Text>
                      </View>
                      {pendingCount > 0 ? (
                        <View style={styles.pendingRow}>
                          {item.pending_required_assignments > 0 ? (
                            <Badge
                              label={`${item.pending_required_assignments} assignment${item.pending_required_assignments === 1 ? '' : 's'} pending`}
                              tone="warn"
                            />
                          ) : null}
                          {item.pending_milestones > 0 ? (
                            <Badge label={`${item.pending_milestones} milestone${item.pending_milestones === 1 ? '' : 's'} pending`} tone="warn" />
                          ) : null}
                        </View>
                      ) : (
                        <View style={styles.allClearRow}>
                          <Ionicons name="checkmark-circle" size={14} color={colors.emeraldDark} />
                          <Text style={styles.allClearText}>All current requirements submitted</Text>
                        </View>
                      )}
                    </Card>
                  );
                })}
              </View>
            )}
          </>
        ) : null
      ) : (
        <>
          <View style={styles.statsGrid}>
            <View style={styles.statCell}>
              <StatCard
                label="Accessible projects"
                value={projectsQuery.data?.total ?? '—'}
                hint="Scoped to your role and assignments"
                icon="folder-open-outline"
                tone="navy"
              />
            </View>
            <View style={styles.statCell}>
              <StatCard
                label="Ideas to review"
                value={canReviewIdeas ? pendingIdeasQuery.data?.total ?? '—' : '—'}
                hint={canReviewIdeas ? 'Submitted ideas in your scope' : 'Not available for your role'}
                icon="bulb-outline"
                tone="warn"
              />
            </View>
            <View style={styles.statCell}>
              <StatCard
                label="Upcoming deadlines"
                value={calendar?.count ?? 0}
                hint="Next 45 days across accessible projects"
                icon="calendar-outline"
                tone="emerald"
              />
            </View>
            <View style={styles.statCell}>
              <StatCard
                label="Unread notifications"
                value={notifications?.unread_count ?? 0}
                hint="Items needing your attention"
                icon="notifications-outline"
                tone="purple"
              />
            </View>
          </View>

          {canReviewIdeas ? (
            <>
              <SectionHeader
                title="Ideas awaiting review"
                subtitle="Submitted ideas within your permission scope."
                style={{ marginTop: spacing.xl }}
                right={
                  <Button title="Review queue" size="sm" variant="outline" onPress={() => router.push('/(tabs)/ideas')} />
                }
              />
              {pendingIdeasQuery.isLoading ? (
                <SkeletonBlock height={110} />
              ) : pendingIdeas.length === 0 ? (
                <Card>
                  <Text style={text.small}>No ideas are waiting for review right now.</Text>
                </Card>
              ) : (
                <View style={{ gap: spacing.sm }}>
                  {pendingIdeas.map((idea) => (
                    <Card key={idea.id} onPress={() => router.push(`/idea/${idea.id}`)}>
                      <View style={styles.rowBetween}>
                        <Text style={[styles.cardTitle, { flex: 1, marginTop: 0 }]} numberOfLines={2}>
                          {idea.title}
                        </Text>
                        <Ionicons name="chevron-forward" size={18} color={colors.faint} />
                      </View>
                      <Text style={[text.small, { marginTop: 4 }]}>
                        {idea.submitted_by?.full_name ?? 'Student'} · {idea.category?.name ?? 'Uncategorised'} ·{' '}
                        {relativeTime(idea.submitted_at)}
                      </Text>
                    </Card>
                  ))}
                </View>
              )}
            </>
          ) : null}

          <SectionHeader title="Recent projects" subtitle="Accessible to your role." style={{ marginTop: spacing.xl }} />
          {projectsQuery.isLoading ? (
            <SkeletonBlock height={120} />
          ) : projectsQuery.isError ? (
            <ErrorState message={errorMessage(projectsQuery.error)} onRetry={() => projectsQuery.refetch()} />
          ) : recentProjects.length === 0 ? (
            <Card>
              <Text style={text.small}>
                {canViewProjects
                  ? 'No projects are accessible to your account yet.'
                  : 'Your role does not have project viewing permissions.'}
              </Text>
            </Card>
          ) : (
            <View style={{ gap: spacing.sm }}>
              {recentProjects.map((p) => {
                const status = projectStatusDisplay(p.status);
                return (
                  <Card key={p.id} onPress={() => router.push(`/project/${p.id}`)}>
                    <View style={styles.rowBetween}>
                      <Badge label={p.project_code} tone="navy" />
                      <Badge label={status.label} tone={status.tone} />
                    </View>
                    <Text style={styles.cardTitle}>{p.title}</Text>
                    <Text style={[text.small, { marginTop: 4 }]}>
                      {p.owner?.full_name ?? 'Unassigned'} · Stage {p.current_stage} · {p.department?.name ?? 'No department'}
                    </Text>
                  </Card>
                );
              })}
            </View>
          )}
        </>
      )}

      <SectionHeader
        title="Upcoming deadlines"
        subtitle="Across your accessible projects in the next 45 days."
        style={{ marginTop: spacing.xl }}
      />
      {calendarQuery.isLoading ? (
        <SkeletonBlock height={120} />
      ) : calendarQuery.isError ? (
        <Alert tone="danger" message={errorMessage(calendarQuery.error)} />
      ) : upcoming.length === 0 ? (
        <Card>
          <Text style={text.small}>Nothing scheduled in the next 45 days.</Text>
        </Card>
      ) : (
        <Card padded={false}>
          {upcoming.map((item, index) => {
            const content = (
              <View style={[styles.deadlineRow, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }]}>
                <View style={styles.deadlineIcon}>
                  <Ionicons
                    name={
                      item.kind === 'assignment'
                        ? 'document-text-outline'
                        : item.kind === 'funding_deadline'
                          ? 'rocket-outline'
                          : item.kind === 'stage_deadline'
                            ? 'flag-outline'
                            : 'time-outline'
                    }
                    size={16}
                    color={colors.navyMid}
                  />
                </View>
                <View style={styles.flex}>
                  <Text style={styles.deadlineTitle} numberOfLines={2}>
                    {item.title}
                  </Text>
                  <Text style={text.small}>
                    {titleCase(item.kind)} · {formatDate(item.due_at)}
                    {item.project_code ? ` · ${item.project_code}` : ''}
                  </Text>
                </View>
                {item.project_id ? <Ionicons name="chevron-forward" size={16} color={colors.faint} /> : null}
              </View>
            );
            if (!item.project_id) return <View key={`${item.kind}-${item.id}`}>{content}</View>;
            return (
              <Pressable
                key={`${item.kind}-${item.id}`}
                onPress={() => router.push(`/project/${item.project_id}`)}
                style={({ pressed }) => (pressed ? { opacity: 0.75 } : undefined)}
              >
                {content}
              </Pressable>
            );
          })}
        </Card>
      )}

      <SectionHeader
        title="Recent notifications"
        style={{ marginTop: spacing.xl }}
        right={<Button title="View all" size="sm" variant="ghost" onPress={() => router.push('/notifications')} />}
      />
      {notificationsQuery.isLoading ? (
        <SkeletonBlock height={100} />
      ) : (notifications?.items ?? []).length === 0 ? (
        <Card>
          <Text style={text.small}>You have no notifications yet.</Text>
        </Card>
      ) : (
        <View style={{ gap: spacing.sm }}>
          {(notifications?.items ?? []).slice(0, 4).map((n) => {
            const c = n.is_read ? null : toneColors('emerald');
            return (
              <Pressable
                key={n.id}
                onPress={() => router.push('/notifications')}
                style={({ pressed }) => [
                  styles.notifRow,
                  c ? { backgroundColor: colors.emeraldTint, borderColor: colors.emeraldBorder } : null,
                  pressed && { opacity: 0.85 },
                ]}
              >
                <View style={[styles.notifDot, { backgroundColor: n.is_read ? colors.line : colors.emerald }]} />
                <View style={styles.flex}>
                  <Text style={styles.notifTitle} numberOfLines={1}>
                    {n.title}
                  </Text>
                  {n.body ? (
                    <Text style={[text.small, { marginTop: 1 }]} numberOfLines={2}>
                      {n.body}
                    </Text>
                  ) : null}
                  <Text style={styles.notifTime}>{formatDateTime(n.created_at)}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      )}

      <View style={{ height: spacing.xl }} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -5 },
  statCell: { width: '50%', paddingHorizontal: 5, paddingBottom: 10 },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  offlineBannerWarn: { backgroundColor: colors.warnSoft, borderColor: colors.warnBorder },
  offlineBannerInfo: { backgroundColor: colors.infoSoft, borderColor: colors.infoBorder },
  offlineTitle: { fontSize: 13.5, fontWeight: '800', color: colors.ink },
  cardTitle: { fontSize: 15.5, fontWeight: '800', color: colors.ink, marginTop: 8, lineHeight: 21 },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: spacing.md },
  progressLabel: { fontSize: 12, fontWeight: '800', color: colors.text, width: 38, textAlign: 'right' },
  pendingRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: spacing.sm },
  allClearRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: spacing.sm },
  allClearText: { fontSize: 11.5, fontWeight: '700', color: colors.emeraldDark },
  deadlineRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: spacing.md, paddingVertical: spacing.md },
  deadlineIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.navySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deadlineTitle: { fontSize: 13.5, fontWeight: '700', color: colors.ink, lineHeight: 18 },
  notifRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  notifDot: { width: 8, height: 8, borderRadius: 4, marginTop: 5 },
  notifTitle: { fontSize: 13.5, fontWeight: '700', color: colors.ink },
  notifTime: { fontSize: 11, color: colors.faint, marginTop: 3 },
});
