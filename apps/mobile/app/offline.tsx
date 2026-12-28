import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { Badge, Button, Card, EmptyState, PageHeader, Screen, StatCard } from '../src/components/ui';
import { formatDateTime, relativeTime, titleCase } from '../src/lib/format';
import { shortId } from '../src/lib/misc';
import { statusDisplay } from '../src/lib/status';
import { useOffline } from '../src/providers/offline-provider';
import { useToast } from '../src/providers/toast-provider';
import { colors, radius, spacing, text, toneColors } from '../src/theme';

export default function OfflineScreen() {
  const router = useRouter();
  const toast = useToast();
  const {
    ready,
    online,
    queue,
    drafts,
    syncing,
    summary,
    lastSyncAt,
    lastSyncResult,
    syncNow,
    retryItem,
    removeItem,
    clearSynced,
    clearDraft,
    refreshOnline,
  } = useOffline();

  const draftList = Object.values(drafts).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  const outstanding = queue
    .filter((item) => item.status !== 'synced')
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const synced = queue.filter((item) => item.status === 'synced');

  async function runSync() {
    const wasOnline = await refreshOnline();
    if (!wasOnline) {
      toast.error('Still offline. Connect to the internet and try again.');
      return;
    }
    const result = await syncNow();
    if (!result) {
      toast.info('Nothing pending to sync.');
      return;
    }
    if (result.synced.length > 0 && result.failed.length === 0 && !result.halted) {
      toast.success(`Synced ${result.synced.length} queued submission${result.synced.length === 1 ? '' : 's'}.`);
    } else if (result.synced.length > 0) {
      toast.info(
        `Synced ${result.synced.length}; ${result.remaining} item${result.remaining === 1 ? '' : 's'} still need attention.`,
      );
    } else if (result.halted) {
      toast.error('Connection problem. The remaining submissions will retry when you are online.');
    } else if (result.failed.length > 0) {
      toast.error(`${result.failed.length} queued submission${result.failed.length === 1 ? '' : 's'} were rejected. Review them below.`);
    }
  }

  function confirmRemove(id: string, title: string) {
    Alert.alert('Discard queued submission?', `“${title}” has not been sent to the server and will be lost.`, [
      { text: 'Keep', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => removeItem(id) },
    ]);
  }

  function confirmClearSynced() {
    Alert.alert('Clear synced items?', 'This removes completed items from your local queue. Your submissions remain on the server.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear', onPress: () => clearSynced() },
    ]);
  }

  if (!ready) {
    return (
      <Screen>
        <PageHeader title="Offline queue" onBack={() => router.back()} />
        <Text style={text.small}>Loading your local data…</Text>
      </Screen>
    );
  }

  return (
    <Screen
      refreshing={syncing}
      onRefresh={() => {
        refreshOnline()
          .then((isOnline) => (isOnline ? syncNow() : null))
          .catch(() => undefined);
      }}
    >
      <PageHeader
        eyebrow="Sync centre"
        title="Offline queue"
        subtitle="Assignment drafts and queued submissions are stored on this device only. They sync automatically when you are online."
        onBack={() => router.back()}
      />

      <View
        style={[
          styles.statusBanner,
          online
            ? { backgroundColor: colors.emeraldTint, borderColor: colors.emeraldBorder }
            : { backgroundColor: colors.warnSoft, borderColor: colors.warnBorder },
        ]}
      >
        <Ionicons
          name={online ? 'cloud-done-outline' : 'cloud-offline-outline'}
          size={20}
          color={online ? colors.emeraldDark : colors.warn}
        />
        <View style={{ flex: 1, marginLeft: spacing.sm }}>
          <Text style={[styles.bannerTitle, { color: online ? colors.emeraldDark : colors.warn }]}>
            {online ? 'Connected' : 'Offline'}
          </Text>
          <Text style={[text.small, { marginTop: 1 }]}>
            {online
              ? lastSyncAt
                ? `Last synced ${relativeTime(lastSyncAt)} (${formatDateTime(lastSyncAt)}).`
                : 'Queued submissions will sync automatically.'
              : 'New submissions will be queued locally and sent when you reconnect.'}
          </Text>
        </View>
        <Button
          title={syncing ? 'Syncing…' : 'Sync now'}
          icon="sync-outline"
          size="sm"
          variant="navy"
          loading={syncing}
          disabled={syncing || !online || summary.pending === 0}
          onPress={runSync}
        />
      </View>

      <View style={styles.statsRow}>
        <StatCard label="Pending" value={summary.pending} icon="time-outline" tone="info" />
        <StatCard label="Failed" value={summary.failed} icon="alert-circle-outline" tone="danger" />
      </View>
      <View style={[styles.statsRow, { marginTop: spacing.sm }]}>
        <StatCard label="Drafts" value={draftList.length} icon="create-outline" tone="navy" />
        <StatCard label="Synced" value={summary.synced} icon="checkmark-done-outline" tone="success" />
      </View>

      {lastSyncResult && (lastSyncResult.synced.length > 0 || lastSyncResult.failed.length > 0) ? (
        <Card style={{ marginTop: spacing.md }}>
          <Text style={styles.cardTitle}>Last sync result</Text>
          <Text style={[text.small, { marginTop: 2 }]}>
            {lastSyncResult.synced.length} synced · {lastSyncResult.failed.length} rejected
            {lastSyncResult.halted ? ' · stopped early due to connection issue' : ''}
          </Text>
        </Card>
      ) : null}

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Queued submissions</Text>
        {synced.length > 0 ? (
          <Button title="Clear synced" variant="ghost" size="sm" onPress={confirmClearSynced} />
        ) : null}
      </View>

      {outstanding.length === 0 && synced.length === 0 ? (
        <EmptyState
          icon="cloud-upload-outline"
          title="No queued submissions"
          description="If you submit an assignment while offline, it is saved here and sent automatically once you reconnect."
        />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {[...outstanding, ...synced].map((item) => {
            const display = statusDisplay(item.status);
            const tone = toneColors(display.tone);
            const title = item.assignmentTitle || `Assignment ${shortId(item.assignmentId)}`;
            const payloadBits: string[] = [];
            if (item.payload.content) payloadBits.push('written update');
            if (item.payload.repo_url) payloadBits.push('repository link');
            if (item.payload.demo_url) payloadBits.push('demo link');
            if (item.payload.document_ids && item.payload.document_ids.length > 0) {
              payloadBits.push(`${item.payload.document_ids.length} document${item.payload.document_ids.length === 1 ? '' : 's'}`);
            }
            return (
              <Card key={item.id}>
                <View style={styles.rowBetween}>
                  <View style={[styles.statusPill, { backgroundColor: tone.bg, borderColor: tone.border }]}>
                    <Ionicons
                      name={
                        item.status === 'synced'
                          ? 'checkmark-circle'
                          : item.status === 'failed'
                            ? 'alert-circle'
                            : item.status === 'syncing'
                              ? 'sync'
                              : 'time'
                      }
                      size={13}
                      color={tone.fg}
                    />
                    <Text style={[styles.statusPillText, { color: tone.fg }]}>{display.label}</Text>
                  </View>
                  {item.stageNumber ? <Badge label={`Stage ${item.stageNumber}`} tone="navy" /> : null}
                </View>

                <Text style={styles.itemTitle}>{title}</Text>
                <Text style={[text.small, { marginTop: 3 }]}>
                  Queued {formatDateTime(item.createdAt)} · attempts {item.attempts}
                  {item.serverVersion ? ` · server version ${item.serverVersion}` : ''}
                </Text>

                {item.payload.content ? (
                  <Text style={[text.body, { marginTop: spacing.sm }]} numberOfLines={4}>
                    {item.payload.content}
                  </Text>
                ) : null}
                {payloadBits.length > 0 ? (
                  <Text style={[text.small, { marginTop: spacing.sm }]}>
                    Includes: {payloadBits.join(' · ')}
                  </Text>
                ) : null}

                {item.status === 'failed' && item.error ? (
                  <View style={styles.errorBox}>
                    <Ionicons name="close-circle" size={15} color={colors.danger} />
                    <Text style={styles.errorText}>{item.error}</Text>
                  </View>
                ) : item.status === 'pending' && item.error ? (
                  <Text style={[text.small, { marginTop: spacing.sm, color: colors.warn }]}>
                    Last attempt: {item.error}
                  </Text>
                ) : null}

                {item.status === 'synced' ? (
                  <Text style={[text.small, { marginTop: spacing.sm, color: colors.success }]}>
                    Sent to the server as version {item.serverVersion ?? '—'} (submission {shortId(item.serverSubmissionId)}).{' '}
                    {item.serverStatus ? `Status: ${titleCase(item.serverStatus)}.` : ''}
                  </Text>
                ) : (
                  <View style={styles.actionRow}>
                    {item.status === 'failed' ? (
                      <Button
                        title="Retry sync"
                        icon="refresh-outline"
                        size="sm"
                        variant="outline"
                        style={{ flex: 1 }}
                        disabled={!online || syncing}
                        onPress={() => {
                          retryItem(item.id);
                          toast.info('Moved back to pending. Tap Sync now or wait for reconnection.');
                        }}
                      />
                    ) : item.status === 'pending' ? (
                      <Button
                        title="Send now"
                        icon="cloud-upload-outline"
                        size="sm"
                        variant="outline"
                        style={{ flex: 1 }}
                        disabled={!online || syncing}
                        onPress={runSync}
                      />
                    ) : null}
                    {item.status !== 'syncing' ? (
                      <Pressable
                        onPress={() => confirmRemove(item.id, title)}
                        style={styles.discardBtn}
                        accessibilityRole="button"
                        accessibilityLabel="Discard queued submission"
                      >
                        <Ionicons name="trash-outline" size={15} color={colors.danger} />
                        <Text style={styles.discardText}>Discard</Text>
                      </Pressable>
                    ) : null}
                  </View>
                )}
              </Card>
            );
          })}
        </View>
      )}

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Saved drafts</Text>
      </View>

      {draftList.length === 0 ? (
        <EmptyState
          icon="create-outline"
          title="No saved drafts"
          description="Drafts of assignment submissions are saved automatically on this device as you type."
        />
      ) : (
        <View style={{ gap: spacing.sm }}>
          {draftList.map((draft) => (
            <Card key={draft.assignmentId}>
              <View style={styles.rowBetween}>
                <Badge label={`Assignment ${shortId(draft.assignmentId)}`} tone="navy" />
                <Text style={text.small}>Updated {relativeTime(draft.updatedAt)}</Text>
              </View>
              {draft.content ? (
                <Text style={[text.body, { marginTop: spacing.sm }]} numberOfLines={3}>
                  {draft.content}
                </Text>
              ) : (
                <Text style={[text.small, { marginTop: spacing.sm }]}>No written text yet — only links are saved.</Text>
              )}
              <View style={styles.actionRow}>
                <Button
                  title="Open project"
                  icon="folder-open-outline"
                  size="sm"
                  variant="outline"
                  style={{ flex: 1 }}
                  onPress={() => router.push('/(tabs)/projects' as never)}
                />
                <Button
                  title="Discard draft"
                  icon="trash-outline"
                  size="sm"
                  variant="ghost"
                  style={{ flex: 1 }}
                  onPress={() => {
                    clearDraft(draft.assignmentId);
                    toast.info('Draft discarded.');
                  }}
                />
              </View>
            </Card>
          ))}
        </View>
      )}

      <View style={styles.noteBox}>
        <Ionicons name="shield-checkmark-outline" size={16} color={colors.navyMid} />
        <Text style={[text.small, { flex: 1 }]}>
          Local drafts and the queue are stored per user on this device and cleared on sign-out. They never include your
          password, and files cannot be uploaded while offline.
        </Text>
      </View>
      <View style={{ height: spacing.xl }} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  bannerTitle: { fontSize: 14, fontWeight: '800' },
  statsRow: { flexDirection: 'row', gap: spacing.sm },
  cardTitle: { fontSize: 15, fontWeight: '800', color: colors.ink },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.xl,
    marginBottom: spacing.sm,
    gap: spacing.sm,
  },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  statusPillText: { fontSize: 11.5, fontWeight: '800' },
  itemTitle: { fontSize: 15, fontWeight: '800', color: colors.ink, marginTop: spacing.sm, lineHeight: 20 },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    marginTop: spacing.sm,
    backgroundColor: colors.dangerSoft,
    borderColor: colors.dangerBorder,
    borderWidth: 1,
    borderRadius: radius.sm,
    padding: spacing.sm,
  },
  errorText: { flex: 1, fontSize: 12.5, lineHeight: 17.5, color: colors.danger, fontWeight: '600' },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md },
  discardBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 36,
    paddingHorizontal: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    backgroundColor: colors.card,
  },
  discardText: { fontSize: 13, fontWeight: '700', color: colors.danger },
  noteBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    marginTop: spacing.xl,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.navySoft,
    borderWidth: 1,
    borderColor: colors.navyBorder,
  },
});
