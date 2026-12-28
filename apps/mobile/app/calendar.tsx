import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { apiFetch, errorMessage } from '../src/api/client';
import type { CalendarItem, CalendarResponse } from '../src/api/types';
import {
  Badge,
  Button,
  Card,
  ChoiceChips,
  EmptyState,
  ErrorState,
  Loader,
  PageHeader,
  Screen,
} from '../src/components/ui';
import { formatDayLabel, formatDateTime, isOverdue, relativeTime, titleCase } from '../src/lib/format';
import { statusDisplay } from '../src/lib/status';
import { colors, radius, spacing, text, type Tone } from '../src/theme';

const KIND_META: Record<string, { label: string; icon: keyof typeof Ionicons.glyphMap; tone: Tone }> = {
  assignment: { label: 'Assignment', icon: 'document-text-outline', tone: 'info' },
  milestone: { label: 'Milestone', icon: 'flag-outline', tone: 'warn' },
  stage_deadline: { label: 'Stage deadline', icon: 'hourglass-outline', tone: 'navy' },
  task: { label: 'Task', icon: 'checkbox-outline', tone: 'neutral' },
  mentorship_session: { label: 'Mentorship', icon: 'people-outline', tone: 'purple' },
  funding_deadline: { label: 'Funding', icon: 'cash-outline', tone: 'emerald' },
};

function kindMeta(kind: string) {
  return KIND_META[kind] ?? { label: titleCase(kind), icon: 'calendar-outline' as const, tone: 'neutral' as Tone };
}

function calendarRoute(item: CalendarItem): string | null {
  const link = item.link ?? '';
  const match = link.match(/\/app\/projects\/([0-9a-fA-F-]{36})/);
  if (match) {
    const tabMatch = link.match(/[?&]tab=([a-z]+)/);
    const tab = tabMatch && ['overview', 'roadmap', 'assignments', 'ai'].includes(tabMatch[1]!)
      ? tabMatch[1]!
      : 'overview';
    return `/project/${match[1]}?tab=${tab}`;
  }
  if (item.project_id) return `/project/${item.project_id}`;
  return null;
}

export default function CalendarScreen() {
  const router = useRouter();
  const [kind, setKind] = useState('all');

  const calendarQuery = useQuery({
    queryKey: ['calendar', 'me'],
    queryFn: () => apiFetch<CalendarResponse>('/me/calendar', { query: { include_funding: true } }),
    retry: 0,
  });

  const items = calendarQuery.data?.items ?? [];
  const counts = calendarQuery.data?.counts ?? {};

  const visible = useMemo(() => {
    const filtered = kind === 'all' ? items : items.filter((i) => i.kind === kind);
    return [...filtered].sort((a, b) => (a.due_at < b.due_at ? -1 : a.due_at > b.due_at ? 1 : 0));
  }, [items, kind]);

  const grouped = useMemo(() => {
    const groups: { key: string; label: string; items: CalendarItem[] }[] = [];
    for (const item of visible) {
      const d = new Date(item.due_at);
      const key = Number.isNaN(d.getTime()) ? item.due_at : `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      const last = groups[groups.length - 1];
      if (last && last.key === key) last.items.push(item);
      else groups.push({ key, label: formatDayLabel(item.due_at), items: [item] });
    }
    return groups;
  }, [visible]);

  const kindOptions = useMemo(() => {
    const present = Array.from(new Set(items.map((i) => i.kind)));
    const order = ['assignment', 'milestone', 'stage_deadline', 'mentorship_session', 'funding_deadline', 'task'];
    const sorted = present.sort((a, b) => {
      const ai = order.indexOf(a);
      const bi = order.indexOf(b);
      return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
    });
    return [
      { value: 'all', label: `All (${items.length})` },
      ...sorted.map((k) => ({ value: k, label: `${kindMeta(k).label} (${counts[k] ?? items.filter((i) => i.kind === k).length})` })),
    ];
  }, [items, counts]);

  return (
    <Screen
      refreshing={calendarQuery.isRefetching}
      onRefresh={() => calendarQuery.refetch().catch(() => undefined)}
    >
      <PageHeader
        eyebrow="Schedule"
        title="Calendar & deadlines"
        subtitle="Upcoming assignment deadlines, milestones, stage reviews, mentorship sessions, tasks and funding opportunities."
        onBack={() => router.back()}
        right={
          calendarQuery.data ? (
            <Badge label={`${calendarQuery.data.count} item${calendarQuery.data.count === 1 ? '' : 's'}`} tone="navy" />
          ) : undefined
        }
      />

      {calendarQuery.isLoading ? (
        <Loader label="Loading your calendar…" />
      ) : calendarQuery.isError ? (
        <ErrorState message={errorMessage(calendarQuery.error)} onRetry={() => calendarQuery.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon="calendar-outline"
          title="Nothing scheduled"
          description="Deadlines appear here when you join an innovation project, receive assignments or schedule a mentorship session. Open funding opportunities are included automatically."
          action={<Button title="Browse projects" variant="outline" onPress={() => router.push('/(tabs)/projects' as never)} />}
        />
      ) : (
        <>
          <ChoiceChips
            options={kindOptions}
            value={kind}
            onChange={setKind}
            style={{ marginBottom: spacing.md }}
          />

          {grouped.length === 0 ? (
            <EmptyState
              icon="funnel-outline"
              title="No items of this type"
              description="Try another category or view all calendar items."
              action={<Button title="Show all" variant="outline" onPress={() => setKind('all')} />}
            />
          ) : (
            grouped.map((group) => (
              <View key={group.key} style={{ marginBottom: spacing.lg }}>
                <View style={styles.dayHeader}>
                  <Text style={styles.dayLabel}>{group.label}</Text>
                  <View style={styles.dayLine} />
                  <Text style={text.small}>
                    {group.items.length} item{group.items.length === 1 ? '' : 's'}
                  </Text>
                </View>
                <View style={{ gap: spacing.sm }}>
                  {group.items.map((item) => {
                    const meta = kindMeta(item.kind);
                    const overdue = isOverdue(item.due_at);
                    const status = item.status ? statusDisplay(item.status) : null;
                    const route = calendarRoute(item);
                    return (
                      <Card
                        key={`${item.kind}-${item.id}`}
                        onPress={route ? () => router.push(route as never) : undefined}
                      >
                        <View style={styles.itemRow}>
                          <View style={[styles.kindIcon, { backgroundColor: overdue ? colors.dangerSoft : colors.navySoft }]}>
                            <Ionicons
                              name={meta.icon}
                              size={17}
                              color={overdue ? colors.danger : colors.navyMid}
                            />
                          </View>
                          <View style={{ flex: 1 }}>
                            <View style={styles.itemTop}>
                              <Text style={styles.itemKind}>{meta.label}</Text>
                              {overdue ? <Badge label="Overdue" tone="danger" /> : null}
                              {!overdue && status ? <Badge label={status.label} tone={status.tone} /> : null}
                            </View>
                            <Text style={styles.itemTitle} numberOfLines={2}>
                              {item.title}
                            </Text>
                            <Text style={[text.small, { marginTop: 3 }]}>
                              {formatDateTime(item.due_at)}
                              {item.project_code ? ` · ${item.project_code}` : ''} · {relativeTime(item.due_at)}
                            </Text>
                            {item.project_title ? (
                              <Text style={[text.small, { marginTop: 1 }]} numberOfLines={1}>
                                {item.project_title}
                              </Text>
                            ) : null}
                          </View>
                          {route ? <Ionicons name="chevron-forward" size={17} color={colors.faint} /> : null}
                        </View>
                        {typeof item.meta?.priority === 'string' && item.meta.priority ? (
                          <Text style={[text.small, { marginTop: spacing.sm }]}>
                            Priority: {titleCase(item.meta.priority)}
                          </Text>
                        ) : null}
                      </Card>
                    );
                  })}
                </View>
              </View>
            ))
          )}

          <Text style={[text.small, { textAlign: 'center' }]}>
            Calendar generated {relativeTime(calendarQuery.data?.generated_at)}
            {calendarQuery.data?.range?.start || calendarQuery.data?.range?.end ? ' · filtered range applied' : ''}
          </Text>
        </>
      )}
      <View style={{ height: spacing.xl }} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  dayHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
  dayLabel: { fontSize: 13, fontWeight: '800', color: colors.navy, letterSpacing: 0.2 },
  dayLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  kindIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemTop: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  itemKind: {
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: colors.muted,
  },
  itemTitle: { fontSize: 14.5, fontWeight: '800', color: colors.ink, marginTop: 3, lineHeight: 19.5 },
});
