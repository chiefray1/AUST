import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';
import { Alert, Linking, Platform, Pressable, Share, StyleSheet, Text, View } from 'react-native';

import { API_BASE_URL, apiFetch, apiFetchRaw, errorMessage } from '../../src/api/client';
import { getSession } from '../../src/api/session';
import type { DirectoryUser, Passport, PassportEntry } from '../../src/api/types';
import {
  Alert as AlertBox,
  Badge,
  Button,
  Card,
  ChoiceChips,
  EmptyState,
  ErrorState,
  Field,
  Input,
  KeyValue,
  Loader,
  PageHeader,
  Screen,
  SearchInput,
  SegmentedTabs,
  SelectField,
  SheetModal,
  TextArea,
  ToggleRow,
} from '../../src/components/ui';
import { useAction } from '../../src/hooks/use-action';
import { formatDate, formatDateTime, relativeTime, titleCase } from '../../src/lib/format';
import { SELF_ENTRY_TYPES, entryTypeLabel, hasPermission, statusDisplay } from '../../src/lib/status';
import { useAuth } from '../../src/providers/auth-provider';
import { useToast } from '../../src/providers/toast-provider';
import { colors, radius, spacing, text } from '../../src/theme';

const VISIBILITY_OPTIONS = [
  { value: 'private', label: 'Private', description: 'Only you and authorised university staff can see your passport.' },
  { value: 'link', label: 'Unlisted link', description: 'Anyone with your unique share link can view it.' },
  { value: 'public', label: 'Public', description: 'Discoverable via your share link. Never index confidential ideas.' },
];

const STAFF_ENTRY_TYPES = ['award', 'certificate', 'completion', 'leadership', 'competition', 'publication', 'recognition', 'other'];

const STAGE_OPTIONS = [
  { value: '', label: 'Not linked to a stage' },
  ...Array.from({ length: 10 }, (_, i) => ({ value: String(i + 1), label: `Stage ${i + 1}` })),
];

function parseOccurred(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const date = new Date(trimmed.length === 10 ? `${trimmed}T00:00:00` : trimmed);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export default function PassportScreen() {
  const { user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { busy, run } = useAction();

  const isStudent = Boolean(user?.student_profile);
  const canIssue = hasPermission(user, 'passport:issue');
  const [mode, setMode] = useState<'mine' | 'issue'>(!isStudent && canIssue ? 'issue' : 'mine');

  // ---------------------------------------------------------------- own passport state
  const [profileOpen, setProfileOpen] = useState(false);
  const [headline, setHeadline] = useState('');
  const [bio, setBio] = useState('');
  const [visibility, setVisibility] = useState('private');
  const [profileError, setProfileError] = useState<string | null>(null);

  const [entryOpen, setEntryOpen] = useState(false);
  const [entryType, setEntryType] = useState('competition');
  const [entryTitle, setEntryTitle] = useState('');
  const [entryDescription, setEntryDescription] = useState('');
  const [entryDate, setEntryDate] = useState('');
  const [entryPublic, setEntryPublic] = useState(true);
  const [entryError, setEntryError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const passportQuery = useQuery({
    queryKey: ['passport', 'me'],
    queryFn: () => apiFetch<Passport>('/passport/me'),
    enabled: isStudent && mode === 'mine',
    retry: 0,
  });
  const passport = passportQuery.data;
  const entries = passport?.entries ?? [];

  async function refreshOwn() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['passport', 'me'] }),
      queryClient.invalidateQueries({ queryKey: ['my-summary'] }),
    ]);
  }

  function openProfile() {
    if (!passport) return;
    setHeadline(passport.headline ?? '');
    setBio(passport.bio ?? '');
    setVisibility(passport.visibility || 'private');
    setProfileError(null);
    setProfileOpen(true);
  }

  async function saveProfile() {
    setProfileError(null);
    if (headline.trim().length > 300) {
      setProfileError('Headline must be 300 characters or fewer.');
      return;
    }
    const ok = await run(async () => {
      await apiFetch<Passport>('/passport/me', {
        method: 'PUT',
        body: { headline: headline.trim() || null, bio: bio.trim() || null, visibility },
      });
      await refreshOwn();
    }, 'Passport updated.');
    if (ok) setProfileOpen(false);
  }

  function openEntry() {
    setEntryType('competition');
    setEntryTitle('');
    setEntryDescription('');
    setEntryDate('');
    setEntryPublic(true);
    setEntryError(null);
    setEntryOpen(true);
  }

  async function saveEntry() {
    setEntryError(null);
    if (entryTitle.trim().length < 3) {
      setEntryError('Give this entry a title of at least 3 characters.');
      return;
    }
    const occurred = parseOccurred(entryDate);
    if (entryDate.trim() && !occurred) {
      setEntryError('Enter a valid date as YYYY-MM-DD (or an ISO date/time).');
      return;
    }
    const ok = await run(async () => {
      await apiFetch<PassportEntry>('/passport/me/entries', {
        method: 'POST',
        body: {
          entry_type: entryType,
          title: entryTitle.trim(),
          description: entryDescription.trim() || null,
          occurred_on: occurred,
          is_public: entryPublic,
          meta: {},
        },
      });
      await refreshOwn();
    }, 'Self-reported entry added. Verified credentials are issued only by authorised staff.');
    if (ok) setEntryOpen(false);
  }

  async function toggleEntryVisibility(entry: PassportEntry) {
    await run(async () => {
      await apiFetch(`/passport/me/entries/${entry.id}/visibility`, {
        method: 'POST',
        body: { is_public: !entry.is_public },
      });
      await refreshOwn();
    }, !entry.is_public ? 'Entry is now visible on your public share page.' : 'Entry hidden from your share page.');
  }

  function confirmDeleteEntry(entry: PassportEntry) {
    if (entry.verified) {
      toast.info('Verified university-issued entries cannot be deleted. You can only change their visibility.');
      return;
    }
    Alert.alert('Delete entry?', `“${entry.title}” will be permanently removed from your Innovation Passport.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          run(async () => {
            await apiFetch(`/passport/entries/${entry.id}`, { method: 'DELETE' });
            await refreshOwn();
          }, 'Entry deleted.').catch(() => undefined);
        },
      },
    ]);
  }

  async function sharePassport() {
    if (!passport) return;
    if (passport.visibility === 'private') {
      toast.info('Set your passport visibility to “Unlisted link” or “Public” before sharing.');
      return;
    }
    const url = passport.share_url || (passport.share_token ? `${API_BASE_URL.replace(/\/api\/v1$/, '')}/p/${passport.share_token}` : null);
    if (!url) {
      toast.error('No share link is available yet.');
      return;
    }
    try {
      await Share.share({ message: `My AUST Innovation Passport: ${url}`, url });
    } catch {
      // The user dismissed the share sheet.
    }
  }

  async function downloadPdf() {
    if (!passport || downloading) return;
    setDownloading(true);
    try {
      if (Platform.OS === 'web') {
        const response = await apiFetchRaw('/passport/me/pdf');
        const blob = await response.blob();
        const g = globalThis as unknown as {
          URL?: { createObjectURL(b: Blob): string; revokeObjectURL(u: string): void };
          document?: {
            createElement(tag: string): { href: string; download: string; rel: string; click(): void };
            body?: { appendChild(el: unknown): void; removeChild(el: unknown): void };
          };
        };
        if (!g.URL || !g.document) throw new Error('PDF download is not supported in this browser.');
        const objectUrl = g.URL.createObjectURL(blob);
        const link = g.document.createElement('a');
        link.href = objectUrl;
        link.download = `AUST-Innovation-Passport-${passport.passport_number}.pdf`;
        link.rel = 'noopener';
        g.document.body?.appendChild(link);
        link.click();
        g.document.body?.removeChild(link);
        g.URL.revokeObjectURL(objectUrl);
        toast.success('Passport PDF downloaded.');
        return;
      }
      const token = getSession()?.accessToken;
      const target = `${FileSystem.cacheDirectory ?? ''}AUST-Innovation-Passport-${passport.passport_number}.pdf`;
      const result = await FileSystem.downloadAsync(`${API_BASE_URL}/passport/me/pdf`, target, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (result.status !== 200) {
        throw new Error('The server could not generate your passport PDF. Please try again.');
      }
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(result.uri, {
          mimeType: 'application/pdf',
          UTI: 'com.adobe.pdf',
          dialogTitle: 'Innovation Passport PDF',
        });
      } else {
        await Linking.openURL(result.uri);
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDownloading(false);
    }
  }

  // ---------------------------------------------------------------- staff issuing state
  const [studentSearch, setStudentSearch] = useState('');
  const [studentId, setStudentId] = useState('');
  const [staffType, setStaffType] = useState('award');
  const [staffTitle, setStaffTitle] = useState('');
  const [staffDescription, setStaffDescription] = useState('');
  const [staffDate, setStaffDate] = useState('');
  const [staffStage, setStaffStage] = useState('');
  const [staffPublic, setStaffPublic] = useState(true);
  const [staffError, setStaffError] = useState<string | null>(null);
  const [issuedCount, setIssuedCount] = useState(0);

  const directoryQuery = useQuery({
    queryKey: ['directory', 'students', studentSearch],
    queryFn: () =>
      apiFetch<DirectoryUser[]>('/directory/users', {
        query: { role: 'student', q: studentSearch.trim() || undefined, limit: 25 },
      }),
    enabled: canIssue && mode === 'issue',
    retry: 0,
  });

  async function issueEntry() {
    setStaffError(null);
    if (!studentId) {
      setStaffError('Select the student who should receive this verified entry.');
      return;
    }
    if (staffTitle.trim().length < 3) {
      setStaffError('Give the credential a title of at least 3 characters.');
      return;
    }
    const occurred = parseOccurred(staffDate);
    if (staffDate.trim() && !occurred) {
      setStaffError('Enter a valid date as YYYY-MM-DD (or an ISO date/time).');
      return;
    }
    const ok = await run(async () => {
      await apiFetch<PassportEntry>(`/passport/students/${studentId}/entries`, {
        method: 'POST',
        body: {
          entry_type: staffType,
          title: staffTitle.trim(),
          description: staffDescription.trim() || null,
          occurred_on: occurred,
          stage_number: staffStage ? Number(staffStage) : null,
          is_public: staffPublic,
          meta: {},
        },
      });
      setStaffTitle('');
      setStaffDescription('');
      setStaffDate('');
      setStaffStage('');
      setIssuedCount((c) => c + 1);
      await queryClient.invalidateQueries({ queryKey: ['passport'] });
    }, 'Verified entry issued and the student notified.');
    if (ok) setStaffError(null);
  }

  // ---------------------------------------------------------------- render
  if (!isStudent && !canIssue) {
    return (
      <Screen>
        <PageHeader
          eyebrow="Innovation Passport"
          title="Passport"
          subtitle="The Innovation Passport is AUST's verifiable record of student innovation activity."
        />
        <EmptyState
          icon="id-card-outline"
          title="Student passport available to students"
          description="Your account does not hold a student profile. Staff with passport issuing rights can add verified entries from the mobile app or web portal."
        />
      </Screen>
    );
  }

  const modeTabs = [
    { value: 'mine' as const, label: 'My passport', hidden: !isStudent },
    { value: 'issue' as const, label: 'Issue entry', hidden: !canIssue },
  ];

  const showTabs = isStudent && canIssue;

  return (
    <Screen
      refreshing={isStudent && mode === 'mine' ? passportQuery.isRefetching : false}
      onRefresh={
        isStudent && mode === 'mine'
          ? () => {
              passportQuery.refetch().catch(() => undefined);
            }
          : undefined
      }
    >
      <PageHeader
        eyebrow="Innovation Passport"
        title={mode === 'issue' ? 'Issue verified entry' : 'My passport'}
        subtitle={
          mode === 'issue'
            ? 'Award verified credentials that appear on a student’s shareable Innovation Passport with a public verification code.'
            : 'A verified, shareable record of your innovation journey, projects and credentials at AUST.'
        }
        right={
          mode === 'mine' && passport ? (
            <Badge label={titleCase(passport.visibility)} tone={passport.visibility === 'public' ? 'success' : passport.visibility === 'link' ? 'info' : 'neutral'} icon="eye-outline" />
          ) : undefined
        }
      />

      {showTabs ? (
        <SegmentedTabs items={modeTabs} value={mode} onChange={(next) => setMode(next)} />
      ) : null}

      {mode === 'issue' && canIssue ? (
        <>
          <Card>
            <Text style={styles.cardTitle}>1. Select a student</Text>
            <Text style={[text.small, { marginTop: 2 }]}>
              Search the university directory by name or email. Only accounts with a student profile can receive passport entries.
            </Text>
            <View style={{ marginTop: spacing.md }}>
              <SearchInput
                value={studentSearch}
                onChangeText={setStudentSearch}
                placeholder="Search students…"
              />
            </View>
            {directoryQuery.isLoading ? (
              <Loader label="Searching directory…" style={{ paddingVertical: spacing.lg }} />
            ) : directoryQuery.isError ? (
              <Text style={[text.small, { color: colors.danger, marginTop: spacing.sm }]}>
                {errorMessage(directoryQuery.error)}
              </Text>
            ) : (directoryQuery.data ?? []).length === 0 ? (
              <Text style={[text.small, { marginTop: spacing.md }]}>
                {studentSearch.trim() ? 'No students match that search.' : 'No students found in the directory.'}
              </Text>
            ) : (
              <View style={{ gap: 6, marginTop: spacing.md }}>
                {(directoryQuery.data ?? []).map((student) => {
                  const selected = student.id === studentId;
                  return (
                    <Pressable
                      key={student.id}
                      onPress={() => setStudentId(student.id)}
                      style={[styles.studentRow, selected && styles.studentRowSelected]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={[text.bodyStrong, selected && { color: colors.navy }]}>{student.full_name}</Text>
                        <Text style={text.small} numberOfLines={1}>
                          {student.email}
                          {student.department ? ` · ${student.department}` : ''}
                        </Text>
                      </View>
                      {selected ? <Ionicons name="checkmark-circle" size={20} color={colors.emerald} /> : null}
                    </Pressable>
                  );
                })}
              </View>
            )}
          </Card>

          <Card style={{ marginTop: spacing.md }}>
            <Text style={styles.cardTitle}>2. Credential details</Text>
            {issuedCount > 0 ? (
              <AlertBox tone="success" title="Entries issued this session" style={{ marginTop: spacing.sm }}>
                {issuedCount} verified {issuedCount === 1 ? 'entry has' : 'entries have'} been issued. The student was notified and can see the
                entry in their passport immediately.
              </AlertBox>
            ) : null}
            {staffError ? <AlertBox tone="danger" message={staffError} style={{ marginTop: spacing.md }} /> : null}
            <View style={{ marginTop: spacing.md }}>
              <SelectField
                label="Credential type"
                required
                value={staffType}
                onChange={setStaffType}
                options={STAFF_ENTRY_TYPES.map((t) => ({ value: t, label: entryTypeLabel(t) }))}
                modalTitle="Credential type"
              />
              <Field label="Title" required hint="e.g. Winner — AUST Innovation Challenge 2026">
                <Input
                  value={staffTitle}
                  onChangeText={setStaffTitle}
                  placeholder="Award or credential title"
                  maxLength={300}
                />
              </Field>
              <Field label="Description">
                <TextArea
                  value={staffDescription}
                  onChangeText={setStaffDescription}
                  placeholder="What was awarded, for what, and by whom…"
                  minHeight={90}
                />
              </Field>
              <Field label="Awarded on" hint="Optional. Format: YYYY-MM-DD.">
                <Input
                  value={staffDate}
                  onChangeText={setStaffDate}
                  placeholder="2026-12-28"
                  keyboardType="numbers-and-punctuation"
                  autoCapitalize="none"
                />
              </Field>
              <SelectField
                label="Link to journey stage"
                value={staffStage}
                onChange={setStaffStage}
                options={STAGE_OPTIONS}
                modalTitle="Journey stage"
              />
              <View style={styles.toggleBox}>
                <ToggleRow
                  label="Publicly visible"
                  description="Shown on the student's public passport page when their passport visibility allows it."
                  value={staffPublic}
                  onValueChange={setStaffPublic}
                />
              </View>
            </View>
            <Button
              title="Issue verified entry"
              icon="shield-checkmark-outline"
              variant="success"
              size="lg"
              fullWidth
              loading={busy}
              disabled={!studentId || busy}
              onPress={issueEntry}
            />
            <Text style={[text.small, { marginTop: spacing.sm }]}>
              Issuing a verified entry is recorded in the audit log and sends the student an in-app and email notification.
              AI can never issue or verify credentials.
            </Text>
          </Card>
          <View style={{ height: spacing.xl }} />
        </>
      ) : passportQuery.isLoading ? (
        <Loader label="Loading your passport…" />
      ) : passportQuery.isError || !passport ? (
        <ErrorState message={errorMessage(passportQuery.error)} onRetry={() => passportQuery.refetch()} />
      ) : (
        <>
          <Card>
            <View style={styles.passportTop}>
              <View style={styles.passportIcon}>
                <Ionicons name="id-card" size={24} color={colors.emeraldLight} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.passportName}>{passport.holder.full_name}</Text>
                <Text style={styles.passportNumber}>{passport.passport_number}</Text>
                {passport.issued_at ? (
                  <Text style={[text.small, { marginTop: 2 }]}>Issued {formatDate(passport.issued_at)}</Text>
                ) : null}
              </View>
            </View>

            {passport.holder.matric_number || passport.holder.programme ? (
              <View style={{ marginTop: spacing.md }}>
                {passport.holder.matric_number ? (
                  <KeyValue label="Matric number" value={passport.holder.matric_number} icon="barcode-outline" />
                ) : null}
                {passport.holder.programme ? (
                  <KeyValue label="Programme" value={passport.holder.programme} icon="school-outline" />
                ) : null}
                {passport.holder.department ? (
                  <KeyValue label="Department" value={passport.holder.department} icon="business-outline" />
                ) : null}
                {passport.holder.level ? (
                  <KeyValue label="Level" value={passport.holder.level} icon="layers-outline" />
                ) : null}
              </View>
            ) : null}

            {passport.headline ? (
              <Text style={styles.headline}>{passport.headline}</Text>
            ) : (
              <Text style={[text.small, { marginTop: spacing.md, fontStyle: 'italic' }]}>
                No headline yet. Add a short professional headline to introduce your passport.
              </Text>
            )}
            {passport.bio ? <Text style={[text.body, { marginTop: spacing.sm }]}>{passport.bio}</Text> : null}

            <View style={styles.statRow}>
              <View style={styles.statBox}>
                <Text style={styles.statValue}>{passport.stats.verified_credentials ?? 0}</Text>
                <Text style={styles.statLabel}>Verified</Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statValue}>{passport.stats.total_entries ?? entries.length}</Text>
                <Text style={styles.statLabel}>Total entries</Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statValue}>{passport.projects?.length ?? 0}</Text>
                <Text style={styles.statLabel}>Projects</Text>
              </View>
            </View>

            {passport.visibility !== 'private' && passport.share_url ? (
              <View style={styles.shareBox}>
                <Text style={styles.shareLabel}>Public share link</Text>
                <Text style={styles.shareUrl} numberOfLines={1}>
                  {passport.share_url}
                </Text>
              </View>
            ) : null}

            <View style={styles.actionRow}>
              <Button title="Edit profile" icon="create-outline" variant="outline" size="sm" style={{ flex: 1 }} onPress={openProfile} />
              <Button title="Share" icon="share-social-outline" variant="outline" size="sm" style={{ flex: 1 }} onPress={sharePassport} />
              <Button
                title={downloading ? 'Preparing…' : 'PDF'}
                icon="download-outline"
                variant="navy"
                size="sm"
                loading={downloading}
                style={{ flex: 1 }}
                onPress={downloadPdf}
              />
            </View>
          </Card>

          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Passport entries</Text>
            <Button title="Add entry" icon="add" size="sm" onPress={openEntry} />
          </View>

          {entries.length === 0 ? (
            <EmptyState
              icon="ribbon-outline"
              title="No passport entries yet"
              description="Verified awards, certificates and project milestones issued by AUST staff appear here. You can also self-report competitions, publications, courses and events — these are clearly marked as self-reported."
              action={<Button title="Add a self-reported entry" icon="add" onPress={openEntry} />}
            />
          ) : (
            <View style={{ gap: spacing.sm }}>
              {entries.map((entry) => (
                <Card key={entry.id}>
                  <View style={styles.entryTop}>
                    <View style={styles.entryBadgeRow}>
                      <Badge label={entryTypeLabel(entry.entry_type)} tone="navy" />
                      {entry.verified ? (
                        <Badge label="Verified" tone="success" icon="shield-checkmark" />
                      ) : (
                        <Badge label="Self-reported" tone="neutral" icon="person-outline" />
                      )}
                      {entry.is_public ? (
                        <Badge label="Public" tone="info" icon="eye-outline" />
                      ) : (
                        <Badge label="Private" tone="neutral" icon="eye-off-outline" />
                      )}
                    </View>
                  </View>
                  <Text style={styles.entryTitle}>{entry.title}</Text>
                  {entry.description ? <Text style={[text.body, { marginTop: 4 }]}>{entry.description}</Text> : null}
                  <Text style={[text.small, { marginTop: spacing.sm }]}>
                    {formatDate(entry.occurred_on)}
                    {entry.stage_number ? ` · Stage ${entry.stage_number}` : ''}
                    {entry.verification_code ? ` · Code ${entry.verification_code}` : ''}
                  </Text>

                  <View style={styles.entryActions}>
                    <Pressable
                      onPress={() => toggleEntryVisibility(entry)}
                      style={styles.entryActionBtn}
                      accessibilityRole="button"
                      accessibilityLabel={entry.is_public ? 'Hide entry from public page' : 'Show entry on public page'}
                    >
                      <Ionicons name={entry.is_public ? 'eye-off-outline' : 'eye-outline'} size={15} color={colors.navyMid} />
                      <Text style={styles.entryActionText}>{entry.is_public ? 'Hide' : 'Show'}</Text>
                    </Pressable>
                    {!entry.verified ? (
                      <Pressable
                        onPress={() => confirmDeleteEntry(entry)}
                        style={styles.entryActionBtn}
                        accessibilityRole="button"
                        accessibilityLabel={`Delete ${entry.title}`}
                      >
                        <Ionicons name="trash-outline" size={15} color={colors.danger} />
                        <Text style={[styles.entryActionText, { color: colors.danger }]}>Delete</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </Card>
              ))}
            </View>
          )}

          {(passport.projects ?? []).length > 0 ? (
            <>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Innovation projects</Text>
              </View>
              <Card>
                {(passport.projects ?? []).map((p) => {
                  const display = statusDisplay(p.status);
                  return (
                    <View key={p.id} style={styles.projectRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={text.bodyStrong} numberOfLines={2}>
                          {p.title}
                        </Text>
                        <Text style={[text.small, { marginTop: 2 }]}>
                          {p.project_code} · Stage {p.current_stage} · {Math.round(p.progress_percent ?? 0)}% complete
                        </Text>
                      </View>
                      <Badge label={display.label} tone={display.tone} />
                    </View>
                  );
                })}
              </Card>
            </>
          ) : null}

          {(passport.grades ?? []).length > 0 ? (
            <>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Published academic results</Text>
              </View>
              <Card>
                {(passport.grades ?? []).map((g) => (
                  <View key={g.id} style={styles.projectRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={text.bodyStrong}>{g.project_title ?? 'Project'}</Text>
                      <Text style={[text.small, { marginTop: 2 }]}>
                        {g.percentage !== null && g.percentage !== undefined ? `${Number(g.percentage).toFixed(1)}%` : '—'}
                        {g.letter_grade ? ` · ${g.letter_grade}` : ''} · Published {formatDate(g.published_at)}
                      </Text>
                    </View>
                    <Badge label={titleCase(g.status)} tone="success" />
                  </View>
                ))}
              </Card>
              <Text style={[text.small, { marginTop: spacing.sm }]}>
                Only officially published results appear here. AI evaluations are advisory and never count as grades.
              </Text>
            </>
          ) : null}

          <Text style={[text.small, { marginTop: spacing.lg, textAlign: 'center' }]}>
            Updated {relativeTime(passportQuery.dataUpdatedAt ? new Date(passportQuery.dataUpdatedAt).toISOString() : null)}
          </Text>
          <View style={{ height: spacing.xl }} />
        </>
      )}

      {/* ---------------------------------------------------------- edit profile sheet */}
      <SheetModal
        visible={profileOpen}
        onClose={() => {
          if (!busy) setProfileOpen(false);
        }}
        title="Edit passport profile"
        description="Your headline and bio appear on your public passport page."
        footer={
          <>
            <Button title="Cancel" variant="outline" disabled={busy} onPress={() => setProfileOpen(false)} />
            <Button title="Save" icon="save-outline" loading={busy} onPress={saveProfile} />
          </>
        }
      >
        {profileError ? <AlertBox tone="danger" message={profileError} style={{ marginBottom: spacing.md }} /> : null}
        <Field label="Headline" hint="Short introduction, up to 300 characters.">
          <Input value={headline} onChangeText={setHeadline} placeholder="e.g. Software engineer · Startup founder" maxLength={300} />
        </Field>
        <Field label="Bio" hint="Tell visitors about your innovation journey, skills and ambitions.">
          <TextArea value={bio} onChangeText={setBio} placeholder="Short biography…" minHeight={120} maxLength={5000} />
        </Field>
        <SelectField
          label="Passport visibility"
          value={visibility}
          onChange={setVisibility}
          options={VISIBILITY_OPTIONS}
          modalTitle="Passport visibility"
        />
        <AlertBox tone="info" title="Privacy reminder">
          Private passports are visible only to you and authorised staff. Public or unlisted passports still hide confidential
          project ideas; only entries you mark as public are shown.
        </AlertBox>
      </SheetModal>

      {/* ---------------------------------------------------------- add entry sheet */}
      <SheetModal
        visible={entryOpen}
        onClose={() => {
          if (!busy) setEntryOpen(false);
        }}
        title="Add self-reported entry"
        description="Self-reported achievements are marked as unverified until confirmed by AUST staff."
        footer={
          <>
            <Button title="Cancel" variant="outline" disabled={busy} onPress={() => setEntryOpen(false)} />
            <Button title="Add entry" icon="add" loading={busy} onPress={saveEntry} />
          </>
        }
      >
        {entryError ? <AlertBox tone="danger" message={entryError} style={{ marginBottom: spacing.md }} /> : null}
        <SelectField
          label="Entry type"
          required
          value={entryType}
          onChange={setEntryType}
          options={SELF_ENTRY_TYPES.map((t) => ({ value: t, label: entryTypeLabel(t) }))}
          modalTitle="Entry type"
        />
        <Field label="Title" required>
          <Input value={entryTitle} onChangeText={setEntryTitle} placeholder="e.g. Hackathon finalist" maxLength={300} />
        </Field>
        <Field label="Description">
          <TextArea
            value={entryDescription}
            onChangeText={setEntryDescription}
            placeholder="What happened, when, and what did you contribute?"
            minHeight={100}
          />
        </Field>
        <Field label="Occurred on" hint="Optional. Format: YYYY-MM-DD.">
          <Input
            value={entryDate}
            onChangeText={setEntryDate}
            placeholder="2026-12-28"
            keyboardType="numbers-and-punctuation"
            autoCapitalize="none"
          />
        </Field>
        <View style={styles.toggleBox}>
          <ToggleRow
            label="Show on public passport page"
            description="Can be changed at any time."
            value={entryPublic}
            onValueChange={setEntryPublic}
          />
        </View>
        <Text style={[text.small, { marginTop: spacing.sm }]}>
          Verified awards and certificates are issued only by authorised university staff, never self-reported or generated by AI.
        </Text>
      </SheetModal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  cardTitle: { fontSize: 15.5, fontWeight: '800', color: colors.ink },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.xl,
    marginBottom: spacing.sm,
    gap: spacing.sm,
  },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
  passportTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  passportIcon: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: colors.navy,
    alignItems: 'center',
    justifyContent: 'center',
  },
  passportName: { fontSize: 19, fontWeight: '800', color: colors.ink, letterSpacing: -0.2 },
  passportNumber: { fontSize: 12.5, fontWeight: '700', color: colors.emeraldDark, marginTop: 2, letterSpacing: 0.4 },
  headline: { fontSize: 15, fontWeight: '700', color: colors.navy, marginTop: spacing.md, lineHeight: 21 },
  statRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.lg },
  statBox: {
    flex: 1,
    backgroundColor: colors.bg,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  statValue: { fontSize: 21, fontWeight: '800', color: colors.ink },
  statLabel: { fontSize: 10.5, fontWeight: '700', color: colors.muted, textTransform: 'uppercase', letterSpacing: 0.4, marginTop: 2 },
  shareBox: {
    marginTop: spacing.md,
    backgroundColor: colors.emeraldTint,
    borderColor: colors.emeraldBorder,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  shareLabel: { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.5, textTransform: 'uppercase', color: colors.emeraldDark },
  shareUrl: { fontSize: 12.5, color: colors.ink, marginTop: 2, fontWeight: '600' },
  actionRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  entryTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: spacing.sm },
  entryBadgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, flex: 1 },
  entryTitle: { fontSize: 15.5, fontWeight: '800', color: colors.ink, marginTop: spacing.sm, lineHeight: 21 },
  entryActions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  entryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: radius.sm,
    backgroundColor: colors.bg,
  },
  entryActionText: { fontSize: 12.5, fontWeight: '700', color: colors.navyMid },
  projectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  studentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  studentRowSelected: { borderColor: colors.navy, backgroundColor: colors.navySoft },
  toggleBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.md,
  },
});
