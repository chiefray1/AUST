import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { apiFetch, errorMessage } from '../../src/api/client';
import type { Paginated, ProjectBrief } from '../../src/api/types';
import { ProjectCard } from '../../src/components/list-cards';
import {
  Button,
  ChoiceChips,
  EmptyState,
  ErrorState,
  PageHeader,
  Screen,
  SearchInput,
  SkeletonBlock,
} from '../../src/components/ui';
import { hasPermission } from '../../src/lib/status';
import { useAuth } from '../../src/providers/auth-provider';
import { useOffline } from '../../src/providers/offline-provider';
import { colors, radius, spacing, text } from '../../src/theme';

type FilterKey = 'all' | 'active' | 'incubating' | 'completed';

const FILTERS: { value: FilterKey; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'incubating', label: 'Incubating' },
  { value: 'completed', label: 'Completed' },
];

export default function ProjectsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { online, summary: queueSummary } = useOffline();
  const isStudent = Boolean(user?.student_profile);
  const canViewProjects =
    hasPermission(user, 'projects:view_all') ||
    hasPermission(user, 'projects:view_faculty') ||
    hasPermission(user, 'projects:view_assigned') ||
    hasPermission(user, 'projects:view_panel');

  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchText.trim());
      setPage(1);
    }, 400);
    return () => clearTimeout(timer);
  }, [searchText]);

  const query = useQuery({
    queryKey: ['projects', 'list', page, search, filter],
    queryFn: () =>
      apiFetch<Paginated<ProjectBrief>>('/projects', {
        query: {
          page,
          page_size: 10,
          q: search || undefined,
          status: filter === 'active' || filter === 'completed' ? filter : undefined,
          incubation_status: filter === 'incubating' ? 'incubating' : undefined,
        },
      }),
    retry: 0,
  });

  const items = query.data?.items ?? [];
  const total = query.data?.total ?? 0;
  const pages = query.data?.pages ?? 1;

  function onRefresh() {
    queryClient.invalidateQueries({ queryKey: ['projects'] }).catch(() => undefined);
  }

  return (
    <Screen refreshing={query.isRefetching} onRefresh={onRefresh}>
      <PageHeader
        eyebrow="Innovation journey"
        title="Projects"
        subtitle="Every approved idea becomes a 10-stage project workspace with milestones, assignments, AI mentorship and review."
        right={
          isStudent ? (
            <Button title="New idea" icon="add" size="sm" variant="outline" onPress={() => router.push('/idea/new')} />
          ) : undefined
        }
      />

      {!online || queueSummary.outstanding > 0 ? (
        <Pressable
          onPress={() => router.push('/offline')}
          style={({ pressed }) => [
            styles.offlineBanner,
            !online ? { backgroundColor: colors.warnSoft, borderColor: colors.warnBorder } : { backgroundColor: colors.infoSoft, borderColor: colors.infoBorder },
            pressed && { opacity: 0.85 },
          ]}
        >
          <Ionicons
            name={!online ? 'cloud-offline-outline' : 'cloud-upload-outline'}
            size={17}
            color={!online ? colors.warn : colors.info}
          />
          <Text style={[styles.offlineText, { flex: 1, marginLeft: 8 }]}>
            {!online
              ? 'You are offline. Drafts are saved locally; queued submissions sync when you reconnect.'
              : `${queueSummary.outstanding} submission${queueSummary.outstanding === 1 ? '' : 's'} queued for sync. Tap to review.`}
          </Text>
          <Ionicons name="chevron-forward" size={16} color={colors.muted} />
        </Pressable>
      ) : null}

      <SearchInput
        value={searchText}
        onChangeText={setSearchText}
        placeholder="Search projects by title or code…"
        style={{ marginBottom: spacing.md }}
      />

      <ChoiceChips
        options={FILTERS}
        value={filter}
        onChange={(value) => {
          setFilter(value);
          setPage(1);
        }}
        style={{ marginBottom: spacing.md }}
      />

      {!canViewProjects && !isStudent ? (
        <EmptyState
          icon="lock-closed-outline"
          title="Project access is limited"
          description="Your role does not currently include project viewing permissions. If you believe this is a mistake, contact the university administrator."
        />
      ) : query.isLoading ? (
        <View style={{ gap: spacing.sm }}>
          <SkeletonBlock height={132} />
          <SkeletonBlock height={132} />
          <SkeletonBlock height={132} />
        </View>
      ) : query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon="folder-open-outline"
          title={search || filter !== 'all' ? 'No matching projects' : isStudent ? 'No project workspace yet' : 'No projects accessible'}
          description={
            search || filter !== 'all'
              ? 'Try a different search term or clear the filters.'
              : isStudent
                ? 'Register an idea and submit it for review. A project workspace is created automatically so you can begin Stage 1.'
                : 'Projects appear here when students submit ideas within your permission scope.'
          }
          action={
            isStudent && !search && filter === 'all' ? (
              <Button title="Register an idea" icon="bulb-outline" onPress={() => router.push('/idea/new')} />
            ) : search || filter !== 'all' ? (
              <Button
                title="Clear filters"
                variant="outline"
                onPress={() => {
                  setSearchText('');
                  setFilter('all');
                  setPage(1);
                }}
              />
            ) : undefined
          }
        />
      ) : (
        <>
          <Text style={[text.small, { marginBottom: spacing.sm }]}>
            {total} project{total === 1 ? '' : 's'} · page {query.data?.page ?? page} of {pages}
          </Text>
          <View style={{ gap: spacing.sm }}>
            {items.map((project) => (
              <ProjectCard key={project.id} project={project} onPress={() => router.push(`/project/${project.id}`)} />
            ))}
          </View>
          {pages > 1 ? (
            <View style={styles.pager}>
              <Button
                title="Previous"
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onPress={() => setPage((p) => Math.max(1, p - 1))}
              />
              <Text style={text.small}>
                Page {page} of {pages}
              </Text>
              <Button
                title="Next"
                variant="outline"
                size="sm"
                disabled={page >= pages}
                onPress={() => setPage((p) => p + 1)}
              />
            </View>
          ) : null}
        </>
      )}

      <View style={{ height: spacing.xl }} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  offlineText: { fontSize: 12.5, lineHeight: 18, fontWeight: '600', color: colors.text },
  pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.md },
});
