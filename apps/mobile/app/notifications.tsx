import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { apiFetch, errorMessage } from '../src/api/client';
import type {
  Device,
  DevicesResponse,
  NotificationItem,
  NotificationPreferences,
  NotificationsPage,
} from '../src/api/types';
import {
  Alert,
  Badge,
  Button,
  Card,
  ChoiceChips,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Loader,
  PageHeader,
  Screen,
  SegmentedTabs,
  SkeletonBlock,
  ToggleRow,
} from '../src/components/ui';
import { useAction } from '../src/hooks/use-action';
import { formatDateTime, relativeTime, titleCase } from '../src/lib/format';
import { mapNotificationLink } from '../src/lib/status';
import { useOffline } from '../src/providers/offline-provider';
import { useToast } from '../src/providers/toast-provider';
import { colors, radius, spacing, text } from '../src/theme';

type Tab = 'inbox' | 'preferences' | 'devices';

const NOTIFICATION_TYPES = [
  'idea_reviewed',
  'stage_approved',
  'stage_revision_requested',
  'assignment_submitted',
  'submission_reviewed',
  'mentorship_session',
  'grade_published',
  'incubation_decision',
  'funding_decision',
  'message',
  'passport_entry_issued',
  'announcement',
];

const TYPE_LABELS: Record<string, string> = {
  idea_reviewed: 'Idea reviews',
  idea_submitted: 'Idea submissions',
  stage_approved: 'Stage approvals',
  stage_revision_requested: 'Stage revisions',
  assignment_submitted: 'Assignment submissions',
  submission_reviewed: 'Submission reviews',
  mentorship_session: 'Mentorship sessions',
  grade_published: 'Published grades',
  incubation_decision: 'Incubation decisions',
  funding_decision: 'Funding decisions',
  message: 'Messages',
  passport_entry_issued: 'Passport entries',
  announcement: 'Announcements',
};

function typeIcon(type: string): keyof typeof Ionicons.glyphMap {
  if (type.includes('grade')) return 'school-outline';
  if (type.includes('passport')) return 'ribbon-outline';
  if (type.includes('stage') || type.includes('assignment') || type.includes('submission')) return 'checkbox-outline';
  if (type.includes('mentor') || type.includes('session')) return 'people-outline';
  if (type.includes('incubation') || type.includes('funding')) return 'rocket-outline';
  if (type.includes('message')) return 'chatbubble-outline';
  if (type.includes('idea')) return 'bulb-outline';
  return 'notifications-outline';
}

export default function NotificationsScreen() {
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { online } = useOffline();
  const { busy, run } = useAction();

  const [tab, setTab] = useState<Tab>('inbox');

  // ---------------------------------------------------------------- inbox state
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [typeFilter, setTypeFilter] = useState('');
  const [page, setPage] = useState(1);

  const inboxQuery = useQuery({
    queryKey: ['notifications', 'list', unreadOnly, typeFilter, page],
    queryFn: () =>
      apiFetch<NotificationsPage>('/notifications', {
        query: {
          page,
          page_size: 20,
          unread_only: unreadOnly || undefined,
          type: typeFilter || undefined,
        },
      }),
    enabled: tab === 'inbox',
    retry: 0,
  });

  const items = inboxQuery.data?.items ?? [];
  const unreadCount = inboxQuery.data?.unread_count ?? 0;
  const pages = inboxQuery.data?.pages ?? 0;

  function refreshInbox() {
    queryClient.invalidateQueries({ queryKey: ['notifications'] }).catch(() => undefined);
  }

  async function markRead(item: NotificationItem) {
    if (item.is_read) return;
    await apiFetch(`/notifications/${item.id}/read`, { method: 'POST' });
    refreshInbox();
  }

  async function markAllRead() {
    await run(async () => {
      await apiFetch('/notifications/read-all', { method: 'POST' });
      refreshInbox();
    }, 'All notifications marked as read.');
  }

  async function openNotification(item: NotificationItem) {
    try {
      await markRead(item);
    } catch {
      // Opening should not be blocked by a failed read receipt; it will be retried next refresh.
    }
    const route = mapNotificationLink(item.link);
    if (route) router.push(route as never);
    else toast.info(item.body || item.title);
  }

  // ---------------------------------------------------------------- preferences state
  const prefsQuery = useQuery({
    queryKey: ['notifications', 'preferences'],
    queryFn: () => apiFetch<NotificationPreferences>('/notifications/preferences'),
    enabled: tab === 'preferences',
    retry: 0,
  });
  const [inApp, setInApp] = useState(true);
  const [email, setEmail] = useState(true);
  const [push, setPush] = useState(true);
  const [muted, setMuted] = useState<string[]>([]);
  const [prefsSynced, setPrefsSynced] = useState(false);

  useEffect(() => {
    if (prefsQuery.data && !prefsSynced) {
      setInApp(prefsQuery.data.in_app_enabled);
      setEmail(prefsQuery.data.email_enabled);
      setPush(prefsQuery.data.push_enabled);
      setMuted(prefsQuery.data.muted_types ?? []);
      setPrefsSynced(true);
    }
  }, [prefsQuery.data, prefsSynced]);

  function toggleMuted(type: string) {
    setMuted((current) => (current.includes(type) ? current.filter((t) => t !== type) : [...current, type]));
  }

  async function savePreferences() {
    await run(async () => {
      await apiFetch<NotificationPreferences>('/notifications/preferences', {
        method: 'PUT',
        body: {
          in_app_enabled: inApp,
          email_enabled: email,
          push_enabled: push,
          muted_types: muted,
        },
      });
      await queryClient.invalidateQueries({ queryKey: ['notifications', 'preferences'] });
      setPrefsSynced(false);
    }, 'Notification preferences saved.');
  }

  // ---------------------------------------------------------------- devices state
  const devicesQuery = useQuery({
    queryKey: ['devices'],
    queryFn: () => apiFetch<DevicesResponse>('/devices'),
    enabled: tab === 'devices',
    retry: 0,
  });
  const devices: Device[] = devicesQuery.data?.devices ?? [];
  const pushConfigured = Boolean(devicesQuery.data?.push_configured);
  const [deviceName, setDeviceName] = useState('');
  const [registering, setRegistering] = useState(false);

  const platform: 'android' | 'ios' = Platform.OS === 'ios' ? 'ios' : 'android';

  async function registerDevice() {
    if (Platform.OS === 'web') {
      toast.info('Push notifications are supported in the iOS and Android apps, not the web build.');
      return;
    }
    setRegistering(true);
    try {
      const projectId =
        (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ??
        Constants.easConfig?.projectId;
      if (!projectId) {
        throw new Error(
          'Push registration needs an EAS project ID (set expo.extra.eas.projectId in app.json or run eas init).',
        );
      }
      const existing = await Notifications.getPermissionsAsync();
      let status = existing.status;
      if (status !== 'granted') {
        const requested = await Notifications.requestPermissionsAsync();
        status = requested.status;
      }
      if (status !== 'granted') {
        throw new Error('Notification permission was not granted on this device.');
      }
      const tokenResponse = await Notifications.getExpoPushTokenAsync({ projectId });
      const token = tokenResponse.data;
      await apiFetch<Device>('/devices', {
        method: 'POST',
        body: {
          token,
          platform,
          device_name: deviceName.trim() || `${Platform.OS === 'ios' ? 'iOS' : 'Android'} device`,
        },
      });
      setDeviceName('');
      await queryClient.invalidateQueries({ queryKey: ['devices'] });
      toast.success(
        pushConfigured
          ? 'This device is registered for push notifications.'
          : 'Device registered. The server will deliver pushes once PUSH_PROVIDER is configured.',
      );
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRegistering(false);
    }
  }

  async function removeDevice(device: Device) {
    await run(async () => {
      await apiFetch(`/devices/${encodeURIComponent(device.token)}`, { method: 'DELETE' });
      await queryClient.invalidateQueries({ queryKey: ['devices'] });
    }, 'Device removed. It will no longer receive push notifications.');
  }

  return (
    <Screen
      refreshing={tab === 'inbox' ? inboxQuery.isRefetching : false}
      onRefresh={tab === 'inbox' ? () => inboxQuery.refetch().catch(() => undefined) : undefined}
    >
      <PageHeader
        eyebrow="Notifications"
        title="Notifications"
        subtitle="Review activity across your ideas, projects, reviews and Innovation Passport."
        onBack={() => router.back()}
        right={
          tab === 'inbox' && unreadCount > 0 ? (
            <Button title="Mark all read" icon="checkmark-done-outline" variant="outline" size="sm" loading={busy} onPress={markAllRead} />
          ) : undefined
        }
      />

      <SegmentedTabs<Tab>
        value={tab}
        onChange={setTab}
        items={[
          { value: 'inbox', label: 'Inbox', count: unreadCount },
          { value: 'preferences', label: 'Preferences' },
          { value: 'devices', label: 'Devices' },
        ]}
      />

      {tab === 'inbox' ? (
        <>
          {!online ? (
            <Alert tone="warn" title="You are offline" style={{ marginBottom: spacing.md }}>
              Showing the last loaded notifications. Actions like marking as read will work again when you reconnect.
            </Alert>
          ) : null}

          <View style={styles.filterRow}>
            <ChoiceChips
              options={[
                { value: 'all', label: 'All' },
                { value: 'unread', label: 'Unread' },
              ]}
              value={unreadOnly ? 'unread' : 'all'}
              onChange={(v) => {
                setUnreadOnly(v === 'unread');
                setPage(1);
              }}
            />
            <ChoiceChips
              options={[
                { value: '', label: 'All types' },
                ...NOTIFICATION_TYPES.slice(0, 5).map((t) => ({ value: t, label: TYPE_LABELS[t] ?? titleCase(t) })),
              ]}
              value={typeFilter}
              onChange={(v) => {
                setTypeFilter(v);
                setPage(1);
              }}
              style={{ marginTop: spacing.sm }}
            />
          </View>

          {inboxQuery.isLoading ? (
            <View style={{ gap: spacing.sm }}>
              <SkeletonBlock height={86} />
              <SkeletonBlock height={86} />
              <SkeletonBlock height={86} />
            </View>
          ) : inboxQuery.isError ? (
            <ErrorState message={errorMessage(inboxQuery.error)} onRetry={() => inboxQuery.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState
              icon="notifications-off-outline"
              title={unreadOnly ? 'You are all caught up' : 'No notifications yet'}
              description={
                unreadOnly
                  ? 'There are no unread notifications right now.'
                  : 'Updates about your ideas, stage reviews, assignments, grades and passport entries will appear here.'
              }
              action={
                unreadOnly || typeFilter ? (
                  <Button
                    title="Clear filters"
                    variant="outline"
                    onPress={() => {
                      setUnreadOnly(false);
                      setTypeFilter('');
                      setPage(1);
                    }}
                  />
                ) : undefined
              }
            />
          ) : (
            <>
              <View style={{ gap: spacing.sm }}>
                {items.map((item) => (
                  <Pressable
                    key={item.id}
                    onPress={() => openNotification(item)}
                    style={({ pressed }) => [styles.notifCard, !item.is_read && styles.notifUnread, pressed && { opacity: 0.85 }]}
                  >
                    <View style={[styles.notifIcon, !item.is_read && { backgroundColor: colors.navy }]}>
                      <Ionicons
                        name={typeIcon(item.type)}
                        size={17}
                        color={!item.is_read ? colors.emeraldLight : colors.navyMid}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <View style={styles.notifTitleRow}>
                        <Text style={[styles.notifTitle, !item.is_read && { fontWeight: '800' }]} numberOfLines={2}>
                          {item.title}
                        </Text>
                        {!item.is_read ? <View style={styles.unreadDot} /> : null}
                      </View>
                      {item.body ? (
                        <Text style={[text.small, { marginTop: 3 }]} numberOfLines={3}>
                          {item.body}
                        </Text>
                      ) : null}
                      <View style={styles.notifMeta}>
                        <Text style={styles.notifTime}>{relativeTime(item.created_at)}</Text>
                        {item.link ? (
                          <Text style={styles.notifOpen}>
                            Open <Ionicons name="arrow-forward" size={11} color={colors.emeraldDark} />
                          </Text>
                        ) : null}
                      </View>
                    </View>
                  </Pressable>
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
        </>
      ) : null}

      {tab === 'preferences' ? (
        prefsQuery.isLoading ? (
          <Loader label="Loading preferences…" />
        ) : prefsQuery.isError ? (
          <ErrorState message={errorMessage(prefsQuery.error)} onRetry={() => prefsQuery.refetch()} />
        ) : (
          <>
            <Card>
              <Text style={styles.cardTitle}>Delivery channels</Text>
              <Text style={[text.small, { marginTop: 2, marginBottom: spacing.sm }]}>
                Choose how you want to hear about updates. In-app notifications are always stored in your inbox.
              </Text>
              <ToggleRow
                label="In-app notifications"
                description="Show notifications in your AUST inbox."
                value={inApp}
                onValueChange={setInApp}
              />
              <ToggleRow
                label="Email notifications"
                description={
                  prefsQuery.data?.notes?.email ??
                  'Email is delivered only when the university has configured SMTP.'
                }
                value={email}
                onValueChange={setEmail}
              />
              <ToggleRow
                label="Push notifications"
                description={
                  prefsQuery.data?.notes?.push ??
                  'Push is delivered only when the university has configured a push provider and you have registered a device.'
                }
                value={push}
                onValueChange={setPush}
              />
            </Card>

            <Card style={{ marginTop: spacing.md }}>
              <Text style={styles.cardTitle}>Muted notification types</Text>
              <Text style={[text.small, { marginTop: 2, marginBottom: spacing.md }]}>
                Tap a type to mute or unmute it. Muted types are still recorded but will not alert you.
              </Text>
              <View style={styles.muteWrap}>
                {NOTIFICATION_TYPES.map((t) => {
                  const isMuted = muted.includes(t);
                  return (
                    <Pressable
                      key={t}
                      onPress={() => toggleMuted(t)}
                      style={[styles.muteChip, isMuted && styles.muteChipOn]}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isMuted }}
                    >
                      <Ionicons
                        name={isMuted ? 'notifications-off-outline' : 'notifications-outline'}
                        size={13}
                        color={isMuted ? colors.danger : colors.navyMid}
                      />
                      <Text style={[styles.muteChipText, isMuted && { color: colors.danger }]}>
                        {TYPE_LABELS[t] ?? titleCase(t)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {muted.length > 0 ? (
                <Text style={[text.small, { marginTop: spacing.md }]}>
                  Muted: {muted.map((t) => TYPE_LABELS[t] ?? titleCase(t)).join(', ')}
                </Text>
              ) : null}
            </Card>

            <Button
              title="Save preferences"
              icon="save-outline"
              size="lg"
              fullWidth
              loading={busy}
              style={{ marginTop: spacing.md }}
              onPress={savePreferences}
            />
            <Text style={[text.small, { marginTop: spacing.sm }]}>
              Critical account and security emails (password resets, verification) are always sent regardless of these
              preferences.
            </Text>
            <View style={{ height: spacing.xl }} />
          </>
        )
      ) : null}

      {tab === 'devices' ? (
        devicesQuery.isLoading ? (
          <Loader label="Loading devices…" />
        ) : devicesQuery.isError ? (
          <ErrorState message={errorMessage(devicesQuery.error)} onRetry={() => devicesQuery.refetch()} />
        ) : (
          <>
            {!pushConfigured ? (
              <Alert tone="warn" title="Push delivery is not configured on the server" style={{ marginBottom: spacing.md }}>
                You can register this device now, but notifications will only be delivered by push once a university
                administrator configures a push provider on the backend. In-app notifications always work.
              </Alert>
            ) : (
              <Alert tone="success" title="Push delivery is available" style={{ marginBottom: spacing.md }}>
                Register this device to receive push notifications when you are not using the app.
              </Alert>
            )}

            <Card>
              <Text style={styles.cardTitle}>Register this device</Text>
              <Text style={[text.small, { marginTop: 2 }]}>
                Uses the Expo push token for this installation. You can remove a device at any time below.
              </Text>
              <View style={{ marginTop: spacing.md }}>
                <Field label="Device name (optional)" hint="e.g. “My Android phone” so you can recognise it later.">
                  <Input
                    value={deviceName}
                    onChangeText={setDeviceName}
                    placeholder={`${platform === 'ios' ? 'iPhone' : 'Android'} device`}
                    maxLength={160}
                  />
                </Field>
              </View>
              <Button
                title={registering ? 'Registering…' : 'Register this device'}
                icon="phone-portrait-outline"
                fullWidth
                loading={registering}
                disabled={registering || Platform.OS === 'web'}
                onPress={registerDevice}
              />
              {Platform.OS === 'web' ? (
                <Text style={[text.small, { marginTop: spacing.sm }]}>
                  Push registration is only available in the native iOS/Android app.
                </Text>
              ) : null}
            </Card>

            <Text style={styles.sectionTitle}>Registered devices</Text>
            {devices.length === 0 ? (
              <EmptyState
                icon="phone-portrait-outline"
                title="No devices registered"
                description="Register this device above to receive push notifications about reviews, deadlines and approvals."
              />
            ) : (
              <View style={{ gap: spacing.sm }}>
                {devices.map((device) => (
                  <Card key={device.id}>
                    <View style={styles.deviceTop}>
                      <View style={styles.deviceIcon}>
                        <Ionicons
                          name={device.platform === 'ios' ? 'logo-apple' : 'logo-android'}
                          size={18}
                          color={colors.navyMid}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={text.bodyStrong}>{device.device_name || titleCase(device.platform)}</Text>
                        <Text style={[text.small, { marginTop: 1 }]} numberOfLines={1}>
                          {titleCase(device.platform)} · token {device.token.slice(0, 10)}…
                        </Text>
                      </View>
                      <Badge label={device.is_active ? 'Active' : 'Inactive'} tone={device.is_active ? 'success' : 'neutral'} />
                    </View>
                    <Text style={[text.small, { marginTop: spacing.sm }]}>
                      Registered {formatDateTime(device.created_at)} · updated {relativeTime(device.updated_at)}
                    </Text>
                    {device.is_active ? (
                      <Button
                        title="Remove device"
                        icon="trash-outline"
                        variant="outline"
                        size="sm"
                        loading={busy}
                        style={{ marginTop: spacing.md, alignSelf: 'flex-start' }}
                        onPress={() => removeDevice(device)}
                      />
                    ) : null}
                  </Card>
                ))}
              </View>
            )}
            <View style={{ height: spacing.xl }} />
          </>
        )
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  filterRow: { marginBottom: spacing.md },
  cardTitle: { fontSize: 15.5, fontWeight: '800', color: colors.ink },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: colors.ink, marginTop: spacing.xl, marginBottom: spacing.sm },
  notifCard: {
    flexDirection: 'row',
    gap: spacing.md,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    padding: spacing.md,
  },
  notifUnread: { borderColor: colors.navyBorder, backgroundColor: '#FAFCFF' },
  notifIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.navySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifTitleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  notifTitle: { flex: 1, fontSize: 14, fontWeight: '600', color: colors.ink, lineHeight: 19 },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.emerald, marginTop: 5 },
  notifMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 },
  notifTime: { fontSize: 11.5, color: colors.faint, fontWeight: '600' },
  notifOpen: { fontSize: 11.5, color: colors.emeraldDark, fontWeight: '700' },
  pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.md },
  muteWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  muteChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  muteChipOn: { borderColor: colors.dangerBorder, backgroundColor: colors.dangerSoft },
  muteChipText: { fontSize: 12.5, fontWeight: '700', color: colors.text },
  deviceTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  deviceIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.navySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
