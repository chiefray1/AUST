import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { apiFetch, errorMessage } from '../../src/api/client';
import type { ProjectDetail } from '../../src/api/types';
import { AiTab } from '../../src/components/project/ai-tab';
import { AssignmentsTab } from '../../src/components/project/assignments-tab';
import { OverviewTab } from '../../src/components/project/overview-tab';
import { RoadmapTab } from '../../src/components/project/roadmap-tab';
import { Alert, Badge, ErrorState, Loader, PageHeader, Screen, SegmentedTabs } from '../../src/components/ui';
import { relativeTime } from '../../src/lib/format';
import { firstParam } from '../../src/lib/misc';
import { projectStatusDisplay } from '../../src/lib/status';
import { spacing, text } from '../../src/theme';

type ProjectTab = 'overview' | 'roadmap' | 'assignments' | 'ai';

const VALID_TABS: ProjectTab[] = ['overview', 'roadmap', 'assignments', 'ai'];

export default function ProjectDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string; tab?: string }>();
  const id = firstParam(params.id);
  const initialTabParam = firstParam(params.tab);
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<ProjectTab>(
    VALID_TABS.includes(initialTabParam as ProjectTab) ? (initialTabParam as ProjectTab) : 'overview',
  );
  const [assignmentId, setAssignmentId] = useState<string | null>(null);

  useEffect(() => {
    if (VALID_TABS.includes(initialTabParam as ProjectTab)) setTab(initialTabParam as ProjectTab);
  }, [initialTabParam]);

  const projectQuery = useQuery({
    queryKey: ['project', id],
    queryFn: () => apiFetch<ProjectDetail>(`/projects/${id}`),
    enabled: Boolean(id),
    retry: 0,
  });

  const project = projectQuery.data;

  function onRefresh() {
    queryClient.invalidateQueries({ queryKey: ['project', id] }).catch(() => undefined);
    queryClient.invalidateQueries({ queryKey: ['project-stages', id] }).catch(() => undefined);
    queryClient.invalidateQueries({ queryKey: ['project-assignments', id] }).catch(() => undefined);
  }

  function openAssignment(assignmentIdToOpen: string) {
    setAssignmentId(assignmentIdToOpen);
    setTab('assignments');
  }

  if (!id) {
    return (
      <Screen>
        <PageHeader title="Project" onBack={() => router.back()} />
        <Alert tone="danger">Missing project identifier.</Alert>
      </Screen>
    );
  }

  if (projectQuery.isLoading) {
    return (
      <Screen>
        <PageHeader title="Project" onBack={() => router.back()} />
        <Loader label="Loading project workspace…" />
      </Screen>
    );
  }

  if (projectQuery.isError || !project) {
    return (
      <Screen>
        <PageHeader title="Project" onBack={() => router.back()} />
        <ErrorState message={errorMessage(projectQuery.error)} onRetry={() => projectQuery.refetch()} />
      </Screen>
    );
  }

  const status = projectStatusDisplay(project.status);

  return (
    <Screen refreshing={projectQuery.isRefetching} onRefresh={onRefresh}>
      <PageHeader
        eyebrow={`${project.project_code} · Stage ${project.current_stage} of 10`}
        title={project.title}
        subtitle={`Owner ${project.owner?.full_name ?? 'unassigned'} · updated ${relativeTime(project.updated_at)}`}
        onBack={() => router.back()}
      />

      <View style={styles.badgeRow}>
        <Badge label={status.label} tone={status.tone} />
        {project.viewer.is_member ? <Badge label="Team member" tone="emerald" icon="people-outline" /> : null}
        {project.viewer.is_supervisor ? <Badge label="Supervisor" tone="navy" icon="shield-checkmark-outline" /> : null}
        {project.viewer.is_mentor ? <Badge label="Mentor" tone="purple" icon="bulb-outline" /> : null}
        {project.viewer.can_review && !project.viewer.is_member ? (
          <Badge label="Reviewer" tone="info" icon="checkmark-done-outline" />
        ) : null}
        {project.is_startup ? <Badge label="Startup" tone="purple" icon="rocket-outline" /> : null}
      </View>

      <SegmentedTabs<ProjectTab>
        style={{ marginTop: spacing.md }}
        value={tab}
        onChange={(next) => setTab(next)}
        items={[
          { value: 'overview', label: 'Overview' },
          { value: 'roadmap', label: 'Roadmap' },
          { value: 'assignments', label: 'Assignments' },
          { value: 'ai', label: 'AI Mentor' },
        ]}
      />

      {tab === 'overview' ? <OverviewTab project={project} onOpenTab={(next) => setTab(next)} /> : null}
      {tab === 'roadmap' ? <RoadmapTab project={project} onOpenAssignment={openAssignment} /> : null}
      {tab === 'assignments' ? (
        <AssignmentsTab
          project={project}
          initialAssignmentId={assignmentId}
          onInitialConsumed={() => setAssignmentId(null)}
        />
      ) : null}
      {tab === 'ai' ? <AiTab project={project} /> : null}

      <Text style={[text.small, { marginTop: spacing.xl, textAlign: 'center' }]}>
        Confidential project data is only visible to authorised team members, supervisors, mentors and reviewers.
      </Text>
      <View style={{ height: spacing.xl }} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
});
