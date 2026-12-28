import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { apiFetch, errorMessage } from '../../src/api/client';
import type { Idea, Paginated } from '../../src/api/types';
import { IdeaCard } from '../../src/components/list-cards';
import {
  Alert,
  Button,
  Card,
  ChoiceChips,
  EmptyState,
  ErrorState,
  IconButton,
  PageHeader,
  Screen,
  SegmentedTabs,
  SkeletonBlock,
} from '../../src/components/ui';
import { relativeTime } from '../../src/lib/format';
import { hasPermission } from '../../src/lib/status';
import { useAuth } from '../../src/providers/auth-provider';
import { spacing, text } from '../../src/theme';

type Mode = 'mine' | 'review';

const REVIEW_STATUSES = [
  { value: 'submitted', label: 'Submitted' },
  { value: 'under_review', label: 'Under review' },
  { value: 'approved', label: 'Approved' },
  { value: 'changes_requested', label: 'Changes requested' },
];

export default function IdeasScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string }>();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const canReview = hasPermission(user, 'projects:review');
  const isStudent = Boolean(user?.student_profile);

  const [mode, setMode] = useState<Mode>(canReview && params.tab === 'review' ? 'review' : 'mine');
  const [reviewStatus, setReviewStatus] = useState('submitted');
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (canReview && params.tab === 'review') setMode('review');
  }, [canReview, params.tab]);

  const mineQuery = useQuery({
    queryKey: ['ideas', 'mine'],
    queryFn: () => apiFetch<Idea[]>('/ideas/mine'),
    enabled: mode === 'mine',
    retry: 0,
  });

  const reviewQuery = useQuery({
    queryKey: ['ideas', 'review', reviewStatus, page],
    queryFn: () =>
      apiFetch<Paginated<Idea>>('/ideas', {
        query: { status: reviewStatus, page, page_size: 10 },
      }),
    enabled: canReview && mode === 'review',
    retry: 0,
  });

  const mineIdeas = useMemo(() => mineQuery.data ?? [], [mineQuery.data]);
  const reviewIdeas = reviewQuery.data?.items ?? [];

  const refreshing = mode === 'mine' ? mineQuery.isRefetching : reviewQuery.isRefetching;
  function onRefresh() {
    if (mode === 'mine') mineQuery.refetch().catch(() => undefined);
    else reviewQuery.refetch().catch(() => undefined);
  }

  const tabs = [
    { value: 'mine' as Mode, label: 'My ideas', count: mineIdeas.length },
    { value: 'review' as Mode, label: 'Review queue', hidden: !canReview },
  ];

  return (
    <Screen refreshing={refreshing} onRefresh={onRefresh}>
      <PageHeader
        eyebrow="Innovation pipeline"
        title="Ideas"
        subtitle="Register ideas, track reviews and submit approved concepts into a 10-stage project workspace."
        right={
          isStudent ? (
            <IconButton
              icon="add"
              tone="success"
              accessibilityLabel="Create new idea"
              onPress={() => router.push('/idea/new')}
            />
          ) : undefined
        }
      />

      {canReview ? (
        <SegmentedTabs items={tabs} value={mode} onChange={(next) => setMode(next)} />
      ) : null}

      {mode === 'mine' ? (
        <>
          {isStudent && mineIdeas.length > 0 && !mineQuery.isLoading ? (
            <Button
              title="Register a new idea"
              icon="bulb-outline"
              variant="outline"
              fullWidth
              style={{ marginBottom: spacing.md }}
              onPress={() => router.push('/idea/new')}
            />
          ) : null}

          {mineQuery.isLoading ? (
            <View style={{ gap: spacing.sm }}>
              <SkeletonBlock height={118} />
              <SkeletonBlock height={118} />
            </View>
          ) : mineQuery.isError ? (
            <ErrorState message={errorMessage(mineQuery.error)} onRetry={() => mineQuery.refetch()} />
          ) : mineIdeas.length === 0 ? (
            <EmptyState
              icon="bulb-outline"
              title={isStudent ? 'No ideas yet' : 'No ideas to show'}
              description={
                isStudent
                  ? 'Start with the problem you want to solve. Save a draft and complete the core fields when you are ready to submit for review.'
                  : 'Only students can register ideas. Ideas you submit for review appear in the review queue if your role has permission.'
              }
              action={
                isStudent ? (
                  <Button title="Create your first idea" icon="add" onPress={() => router.push('/idea/new')} />
                ) : undefined
              }
            />
          ) : (
            <View style={{ gap: spacing.sm }}>
              {mineIdeas.map((idea) => (
                <IdeaCard key={idea.id} idea={idea} onPress={() => router.push(`/idea/${idea.id}`)} />
              ))}
            </View>
          )}
        </>
      ) : (
        <>
          <ChoiceChips
            options={REVIEW_STATUSES}
            value={reviewStatus}
            onChange={(value) => {
              setReviewStatus(value);
              setPage(1);
            }}
            style={{ marginBottom: spacing.md }}
          />

          {reviewQuery.isLoading ? (
            <View style={{ gap: spacing.sm }}>
              <SkeletonBlock height={118} />
              <SkeletonBlock height={118} />
            </View>
          ) : reviewQuery.isError ? (
            <ErrorState message={errorMessage(reviewQuery.error)} onRetry={() => reviewQuery.refetch()} />
          ) : reviewIdeas.length === 0 ? (
            <EmptyState
              icon="checkmark-done-outline"
              title="Nothing in this queue"
              description={`No ideas with status "${reviewStatus.replace(/_/g, ' ')}" are awaiting your review right now.`}
            />
          ) : (
            <>
              <Text style={[text.small, { marginBottom: spacing.sm }]}>
                {reviewQuery.data?.total ?? reviewIdeas.length} idea
                {(reviewQuery.data?.total ?? reviewIdeas.length) === 1 ? '' : 's'} · page {reviewQuery.data?.page ?? page} of{' '}
                {reviewQuery.data?.pages ?? 1}
              </Text>
              <View style={{ gap: spacing.sm }}>
                {reviewIdeas.map((idea) => (
                  <IdeaCard
                    key={idea.id}
                    idea={idea}
                    showSubmitter
                    onPress={() => router.push(`/idea/${idea.id}`)}
                  />
                ))}
              </View>
              {(reviewQuery.data?.pages ?? 1) > 1 ? (
                <View style={styles.pager}>
                  <Button
                    title="Previous"
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onPress={() => setPage((p) => Math.max(1, p - 1))}
                  />
                  <Text style={text.small}>
                    Page {page} of {reviewQuery.data?.pages ?? 1}
                  </Text>
                  <Button
                    title="Next"
                    variant="outline"
                    size="sm"
                    disabled={page >= (reviewQuery.data?.pages ?? 1)}
                    onPress={() => setPage((p) => p + 1)}
                  />
                </View>
              ) : null}
            </>
          )}
        </>
      )}

      {mode === 'review' && canReview ? (
        <Alert
          tone="info"
          title="Confidential ideas stay private"
          style={{ marginTop: spacing.lg }}
        >
          Ideas marked confidential or highly confidential are never published to the public showcase, regardless of review
          outcome. AI analysis is advisory and never replaces reviewer judgement.
        </Alert>
      ) : null}

      {mode === 'mine' && mineIdeas.length > 0 ? (
        <Text style={[text.small, { marginTop: spacing.lg, textAlign: 'center' }]}>
          Last updated {relativeTime(mineQuery.dataUpdatedAt ? new Date(mineQuery.dataUpdatedAt).toISOString() : null)}
        </Text>
      ) : null}

      <View style={{ height: spacing.xl }} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.md },
});
