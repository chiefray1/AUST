import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { apiFetch, errorMessage } from '../../src/api/client';
import type { Category, Idea, SubmitIdeaResponse } from '../../src/api/types';
import {
  EMPTY_IDEA_FORM,
  IdeaFormFields,
  ideaFormToPayload,
  validateIdeaForSubmit,
  type IdeaFormValues,
} from '../../src/components/idea-form';
import { Alert, Button, Card, PageHeader, Screen } from '../../src/components/ui';
import { useAuth } from '../../src/providers/auth-provider';
import { useToast } from '../../src/providers/toast-provider';
import { spacing, text } from '../../src/theme';

export default function NewIdeaScreen() {
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const isStudent = Boolean(user?.student_profile);

  const [values, setValues] = useState<IdeaFormValues>(EMPTY_IDEA_FORM);
  const [busy, setBusy] = useState<'draft' | 'submit' | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const categoriesQuery = useQuery({
    queryKey: ['categories'],
    queryFn: () => apiFetch<Category[]>('/university/categories'),
    retry: 0,
  });
  const categories = categoriesQuery.data ?? [];

  function patch(next: Partial<IdeaFormValues>) {
    setValues((current) => ({ ...current, ...next }));
  }

  async function save(publishNow: boolean) {
    setServerError(null);
    if (values.title.trim().length < 4) {
      setServerError('Give your idea a title of at least 4 characters.');
      return;
    }
    if (!values.category_id) {
      setServerError('Select a category for your idea.');
      return;
    }
    if (publishNow) {
      const invalid = validateIdeaForSubmit(values);
      if (invalid) {
        setServerError(invalid);
        return;
      }
    }
    setBusy(publishNow ? 'submit' : 'draft');
    try {
      const created = await apiFetch<Idea>('/ideas', {
        method: 'POST',
        body: ideaFormToPayload(values),
      });
      if (publishNow) {
        try {
          const res = await apiFetch<SubmitIdeaResponse>(`/ideas/${created.id}/submit`, { method: 'POST' });
          toast.success(
            res.project
              ? `Idea submitted. Project ${res.project.project_code} is ready for review.`
              : 'Idea submitted for review. A project workspace will be created when it is approved.',
          );
        } catch (err) {
          toast.error(`Draft saved, but submission failed: ${errorMessage(err)}`);
        }
      } else {
        toast.success('Draft saved.');
      }
      queryClient.invalidateQueries({ queryKey: ['ideas'] }).catch(() => undefined);
      router.replace(`/idea/${created.id}`);
    } catch (err) {
      const message = errorMessage(err);
      setServerError(message);
      toast.error(message);
    } finally {
      setBusy(null);
    }
  }

  if (!isStudent) {
    return (
      <Screen>
        <PageHeader title="New idea" onBack={() => router.back()} />
        <Alert tone="warn" title="Student account required">
          Only students can register innovation ideas. Staff accounts review ideas in the review queue.
        </Alert>
      </Screen>
    );
  }

  return (
    <Screen>
      <PageHeader
        eyebrow="New idea"
        title="Register an innovation idea"
        subtitle="Describe the problem, your proposed solution and why it is different. Save a draft at any time; submitting requires at least 20 characters in each core field."
        onBack={() => router.back()}
      />

      {serverError ? <Alert tone="danger" message={serverError} style={{ marginBottom: spacing.md }} /> : null}
      {categoriesQuery.isError ? (
        <Alert tone="danger" title="Could not load categories" style={{ marginBottom: spacing.md }}>
          {errorMessage(categoriesQuery.error)}
        </Alert>
      ) : null}

      <Card>
        <IdeaFormFields
          values={values}
          onChange={patch}
          categories={categories}
          categoriesLoading={categoriesQuery.isLoading}
        />
      </Card>

      <Card style={{ marginTop: spacing.md }}>
        <Button
          title={busy === 'draft' ? 'Saving draft…' : 'Save draft'}
          icon="save-outline"
          size="lg"
          fullWidth
          loading={busy === 'draft'}
          disabled={busy !== null || categories.length === 0}
          onPress={() => save(false)}
        />
        <Button
          title={busy === 'submit' ? 'Submitting…' : 'Save & submit for review'}
          icon="send-outline"
          variant="success"
          size="lg"
          fullWidth
          loading={busy === 'submit'}
          disabled={busy !== null || categories.length === 0}
          style={{ marginTop: spacing.sm }}
          onPress={() => save(true)}
        />
        <View style={{ marginTop: spacing.md }}>
          <Button
            title="Cancel"
            variant="ghost"
            fullWidth
            disabled={busy !== null}
            onPress={() => router.back()}
          />
        </View>
        <Text style={[text.small, { marginTop: spacing.sm }]}>
          Submitting locks editing until a reviewer responds. If changes are requested, you can edit and resubmit. Your
          idea stays private or confidential according to the visibility settings you choose.
        </Text>
      </Card>
    </Screen>
  );
}
