import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { API_BASE_URL, apiFetch } from '../../src/api/client';
import type { NotificationsPage } from '../../src/api/types';
import { Badge, Card, PageHeader, Screen } from '../../src/components/ui';
import { initials, roleLabel } from '../../src/lib/format';
import { hasPermission } from '../../src/lib/status';
import { useAuth } from '../../src/providers/auth-provider';
import { useOffline } from '../../src/providers/offline-provider';
import { colors, radius, spacing, text } from '../../src/theme';

function MenuRow({
  icon,
  title,
  subtitle,
  onPress,
  badge,
  last = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle?: string;
  onPress: () => void;
  badge?: string;
  last?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.menuRow, !last && styles.menuRowBorder, pressed && { opacity: 0.7 }]}
      accessibilityRole="button"
    >
      <View style={styles.menuIcon}>
        <Ionicons name={icon} size={19} color={colors.navyMid} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.menuTitle}>{title}</Text>
        {subtitle ? (
          <Text style={[text.small, { marginTop: 1 }]} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {badge ? <Badge label={badge} tone="info" /> : null}
      <Ionicons name="chevron-forward" size={17} color={colors.faint} />
    </Pressable>
  );
}

export default function MoreScreen() {
  const router = useRouter();
  const { user, signOut } = useAuth();
  const { summary, online } = useOffline();

  const canViewSummary = hasPermission(user, 'analytics:view_own');
  const isStudent = Boolean(user?.student_profile);

  const unreadQuery = useQuery({
    queryKey: ['notifications', 'unread-count'],
    queryFn: () => apiFetch<NotificationsPage>('/notifications', { query: { unread_only: true, page_size: 1 } }),
    retry: 0,
    refetchInterval: 60_000,
  });
  const unread = unreadQuery.data?.unread_count ?? 0;

  if (!user) return null;

  function confirmSignOut() {
    Alert.alert('Sign out?', 'You will need to sign in again to access your AUST workspace.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
    ]);
  }

  return (
    <Screen
      refreshing={unreadQuery.isRefetching}
      onRefresh={() => {
        unreadQuery.refetch().catch(() => undefined);
      }}
    >
      <PageHeader
        eyebrow="Account"
        title="More"
        subtitle="Your profile, calendar, results, notifications and offline tools."
      />

      <Card onPress={() => router.push('/profile')}>
        <View style={styles.identityRow}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials(user.full_name)}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.name} numberOfLines={1}>
              {user.full_name}
            </Text>
            <Text style={text.small} numberOfLines={1}>
              {user.email}
            </Text>
            <View style={styles.badgeRow}>
              {(user.roles?.length
                ? user.roles
                : user.role
                  ? [{ name: user.role, label: roleLabel(user.role) }]
                  : []
              ).map((r) => (
                <Badge key={r.name} label={r.label || roleLabel(r.name)} tone="navy" />
              ))}
              {user.mfa_enabled ? <Badge label="MFA on" tone="success" icon="shield-checkmark-outline" /> : null}
            </View>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.faint} />
        </View>
      </Card>

      <Card style={{ marginTop: spacing.md, paddingVertical: 0, paddingHorizontal: 0 }} padded={false}>
        <View style={{ paddingHorizontal: spacing.md }}>
          <MenuRow
            icon="notifications-outline"
            title="Notifications"
            subtitle={unread > 0 ? `${unread} unread notification${unread === 1 ? '' : 's'}` : 'You are up to date'}
            badge={unread > 0 ? String(unread) : undefined}
            onPress={() => router.push('/notifications')}
          />
          <MenuRow
            icon="calendar-outline"
            title="Calendar & deadlines"
            subtitle="Assignments, milestones, stage deadlines, mentorship sessions and funding"
            onPress={() => router.push('/calendar')}
          />
          <MenuRow
            icon="school-outline"
            title="Grades & results"
            subtitle="Official grades published by authorised academic staff"
            onPress={() => router.push('/grades')}
            last={!canViewSummary && !isStudent}
          />
          <MenuRow
            icon="cloud-offline-outline"
            title="Offline queue & drafts"
            subtitle={
              !online
                ? 'Offline — queued items will sync when you reconnect'
                : summary.outstanding > 0
                  ? `${summary.outstanding} submission${summary.outstanding === 1 ? '' : 's'} waiting to sync`
                  : 'Nothing queued. Local drafts are kept on this device.'
            }
            badge={summary.outstanding > 0 ? String(summary.outstanding) : undefined}
            onPress={() => router.push('/offline')}
            last
          />
        </View>
      </Card>

      <Card style={{ marginTop: spacing.md }}>
        <Text style={styles.sectionLabel}>About</Text>
        <View style={{ marginTop: spacing.sm }}>
          <View style={styles.aboutRow}>
            <Text style={text.small}>Application</Text>
            <Text style={styles.aboutValue}>AUST Innovation v{Constants.expoConfig?.version ?? '1.0.0'}</Text>
          </View>
          <View style={styles.aboutRow}>
            <Text style={text.small}>API endpoint</Text>
            <Text style={[styles.aboutValue, { flexShrink: 1, textAlign: 'right' }]} numberOfLines={1}>
              {API_BASE_URL}
            </Text>
          </View>
          <View style={styles.aboutRow}>
            <Text style={text.small}>Signed in as</Text>
            <Text style={styles.aboutValue} numberOfLines={1}>
              {user.email}
            </Text>
          </View>
        </View>
        <Text style={[text.small, { marginTop: spacing.md }]}>
          AI mentors provide advisory guidance only and never publish official grades. Confidential student ideas are never
          shown publicly.
        </Text>
      </Card>

      <Pressable
        onPress={confirmSignOut}
        style={({ pressed }) => [styles.signOut, pressed && { opacity: 0.8 }]}
        accessibilityRole="button"
      >
        <Ionicons name="log-out-outline" size={18} color={colors.danger} />
        <Text style={styles.signOutText}>Sign out</Text>
      </Pressable>
      <View style={{ height: spacing.xl }} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  identityRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 17,
    backgroundColor: colors.navy,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: colors.white, fontSize: 18, fontWeight: '800' },
  name: { fontSize: 17, fontWeight: '800', color: colors.ink },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  menuRowBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  menuIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.navySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuTitle: { fontSize: 14.5, fontWeight: '700', color: colors.ink },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: colors.muted,
  },
  aboutRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md, paddingVertical: 5 },
  aboutValue: { fontSize: 12.5, fontWeight: '600', color: colors.ink },
  signOut: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginTop: spacing.lg,
    height: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    backgroundColor: colors.card,
  },
  signOutText: { fontSize: 14.5, fontWeight: '700', color: colors.danger },
});
