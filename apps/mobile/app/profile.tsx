import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { apiFetch, errorMessage } from '../src/api/client';
import type { SessionUser } from '../src/api/types';
import {
  Alert as AlertBox,
  Badge,
  Button,
  Card,
  Field,
  Input,
  KeyValue,
  PageHeader,
  Screen,
  SheetModal,
} from '../src/components/ui';
import { formatDate, roleLabel, titleCase } from '../src/lib/format';
import { firstParam } from '../src/lib/misc';
import { useAuth } from '../src/providers/auth-provider';
import { useToast } from '../src/providers/toast-provider';
import { colors, radius, spacing, text } from '../src/theme';

interface MfaSetupResponse {
  secret: string;
  otpauth_uri: string;
  enabled: boolean;
}

interface SimpleMessage {
  message: string;
  mfa_enabled?: boolean;
}

export default function ProfileScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ enroll?: string }>();
  const toast = useToast();
  const { user, session, signOut, setUser, refreshUser, completeMfaEnrollment } = useAuth();

  const enrollmentForced = Boolean(session?.mfaEnrollmentRequired) || firstParam(params.enroll) === '1';

  // ---------------------------------------------------------------- profile edit
  const [editing, setEditing] = useState(false);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  function openEdit() {
    if (!user) return;
    setFullName(user.full_name ?? '');
    setPhone(user.phone ?? '');
    setProfileError(null);
    setEditing(true);
  }

  async function saveProfile() {
    setProfileError(null);
    const name = fullName.trim();
    if (name.length < 2) {
      setProfileError('Full name must be at least 2 characters.');
      return;
    }
    setProfileBusy(true);
    try {
      const updated = await apiFetch<SessionUser>('/auth/me', {
        method: 'PATCH',
        body: { full_name: name, phone: phone.trim() },
      });
      await setUser(updated);
      setEditing(false);
      toast.success('Profile updated.');
    } catch (err) {
      const message = errorMessage(err);
      setProfileError(message);
      toast.error(message);
    } finally {
      setProfileBusy(false);
    }
  }

  // ---------------------------------------------------------------- change password
  const [pwOpen, setPwOpen] = useState(false);
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);

  function openPassword() {
    setCurrentPw('');
    setNewPw('');
    setConfirmPw('');
    setPwError(null);
    setPwOpen(true);
  }

  async function changePassword() {
    setPwError(null);
    if (!currentPw) {
      setPwError('Enter your current password.');
      return;
    }
    if (newPw.length < 10) {
      setPwError('New password must be at least 10 characters.');
      return;
    }
    if (newPw !== confirmPw) {
      setPwError('The new password and confirmation do not match.');
      return;
    }
    if (newPw === currentPw) {
      setPwError('Choose a new password that is different from your current password.');
      return;
    }
    setPwBusy(true);
    try {
      await apiFetch<SimpleMessage>('/auth/change-password', {
        method: 'POST',
        body: { current_password: currentPw, new_password: newPw },
      });
      setPwOpen(false);
      // Changing the password revokes all refresh tokens, so the user must sign in again.
      Alert.alert(
        'Password changed',
        'All sessions have been signed out for your security. Please sign in again with your new password.',
        [{ text: 'OK', onPress: () => void signOut() }],
      );
    } catch (err) {
      const message = errorMessage(err);
      setPwError(message);
    } finally {
      setPwBusy(false);
    }
  }

  // ---------------------------------------------------------------- MFA setup
  const [mfaSetup, setMfaSetup] = useState<MfaSetupResponse | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaError, setMfaError] = useState<string | null>(null);

  async function startMfaSetup() {
    setMfaError(null);
    setMfaBusy(true);
    try {
      const res = await apiFetch<MfaSetupResponse>('/auth/mfa/setup', { method: 'POST' });
      setMfaSetup(res);
      setMfaCode('');
    } catch (err) {
      const message = errorMessage(err);
      setMfaError(message);
      toast.error(message);
    } finally {
      setMfaBusy(false);
    }
  }

  async function enableMfa() {
    setMfaError(null);
    const code = mfaCode.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(code)) {
      setMfaError('Enter the 6-digit code shown in your authenticator app.');
      return;
    }
    setMfaBusy(true);
    try {
      await apiFetch<SimpleMessage>('/auth/mfa/enable', {
        method: 'POST',
        body: { code },
      });
      setMfaSetup(null);
      setMfaCode('');
      await refreshUser();
      if (enrollmentForced) await completeMfaEnrollment();
      toast.success('Multi-factor authentication enabled.');
    } catch (err) {
      const message = errorMessage(err);
      setMfaError(message);
    } finally {
      setMfaBusy(false);
    }
  }

  // ---------------------------------------------------------------- disable MFA
  const [disableOpen, setDisableOpen] = useState(false);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [disableBusy, setDisableBusy] = useState(false);
  const [disableError, setDisableError] = useState<string | null>(null);

  function openDisableMfa() {
    setDisablePassword('');
    setDisableCode('');
    setDisableError(null);
    setDisableOpen(true);
  }

  async function disableMfa() {
    setDisableError(null);
    if (!disablePassword) {
      setDisableError('Enter your current password.');
      return;
    }
    if (!/^\d{6}$/.test(disableCode.replace(/\s+/g, ''))) {
      setDisableError('Enter the current 6-digit authenticator code.');
      return;
    }
    setDisableBusy(true);
    try {
      await apiFetch<SimpleMessage>('/auth/mfa/disable', {
        method: 'POST',
        body: { password: disablePassword, code: disableCode.replace(/\s+/g, '') },
      });
      setDisableOpen(false);
      await refreshUser();
      toast.success('Multi-factor authentication disabled.');
    } catch (err) {
      setDisableError(errorMessage(err));
    } finally {
      setDisableBusy(false);
    }
  }

  function confirmSignOut() {
    Alert.alert('Sign out?', 'You will need to sign in again to access your AUST workspace.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
    ]);
  }

  if (!user) {
    return (
      <Screen>
        <PageHeader title="Profile" onBack={() => router.back()} />
        <Text style={text.small}>Loading your profile…</Text>
      </Screen>
    );
  }

  const student = user.student_profile;
  const staff = user.staff_profile;

  return (
    <Screen>
      <PageHeader
        eyebrow="Account"
        title="Profile & security"
        subtitle="Manage your personal details, password and multi-factor authentication."
        onBack={() => router.back()}
      />

      {enrollmentForced && !user.mfa_enabled ? (
        <AlertBox tone="warn" title="Multi-factor authentication is required for your role" style={{ marginBottom: spacing.md }}>
          Your role has privileged access, so AUST requires MFA. Set up an authenticator app below and enter the 6-digit code
          to activate it. You will not be able to access the rest of the app until MFA is enabled.
        </AlertBox>
      ) : null}

      <Card>
        <View style={styles.identityRow}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>
              {(user.full_name || '?')
                .split(/\s+/)
                .filter(Boolean)
                .slice(0, 2)
                .map((p) => p[0]?.toUpperCase() ?? '')
                .join('')}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{user.full_name}</Text>
            <Text style={text.small} numberOfLines={1}>
              {user.email}
            </Text>
            <View style={styles.badgeRow}>
              {(user.roles?.length ? user.roles : user.role ? [{ name: user.role, label: roleLabel(user.role) }] : []).map(
                (r) => (
                  <Badge key={r.name} label={r.label || roleLabel(r.name)} tone="navy" />
                ),
              )}
            </View>
          </View>
        </View>

        <View style={{ marginTop: spacing.md }}>
          <KeyValue label="Phone" value={user.phone || 'Not provided'} icon="call-outline" />
          <KeyValue label="Email verified" value={user.is_verified ? 'Yes' : 'No'} icon="mail-outline" />
          <KeyValue
            label="MFA"
            value={user.mfa_enabled ? 'Enabled' : 'Not enabled'}
            icon="key-outline"
          />
          <KeyValue label="Member since" value={formatDate(user.created_at)} icon="calendar-outline" />
          {user.last_login_at ? (
            <KeyValue label="Last sign-in" value={formatDate(user.last_login_at)} icon="log-in-outline" />
          ) : null}
        </View>

        <Button
          title="Edit profile"
          icon="create-outline"
          variant="outline"
          size="sm"
          style={{ marginTop: spacing.md, alignSelf: 'flex-start' }}
          onPress={openEdit}
        />
      </Card>

      {student ? (
        <Card style={{ marginTop: spacing.md }}>
          <Text style={styles.cardTitle}>Student record</Text>
          <View style={{ marginTop: spacing.sm }}>
            <KeyValue label="Matric number" value={student.matric_number} icon="barcode-outline" />
            <KeyValue label="Programme" value={student.programme ?? '—'} icon="school-outline" />
            <KeyValue label="Department" value={student.department ?? '—'} icon="business-outline" />
            <KeyValue label="Faculty" value={student.faculty ?? '—'} icon="library-outline" />
            <KeyValue label="Level" value={student.level} icon="layers-outline" />
            <KeyValue label="Status" value={titleCase(student.status)} icon="checkmark-circle-outline" />
          </View>
          <Text style={[text.small, { marginTop: spacing.sm }]}>
            Academic record details are maintained by the university registry. Contact your faculty administrator to correct
            them.
          </Text>
        </Card>
      ) : null}

      {staff ? (
        <Card style={{ marginTop: spacing.md }}>
          <Text style={styles.cardTitle}>Staff record</Text>
          <View style={{ marginTop: spacing.sm }}>
            <KeyValue label="Staff number" value={staff.staff_number ?? '—'} icon="barcode-outline" />
            <KeyValue label="Title" value={staff.title ?? '—'} icon="ribbon-outline" />
            <KeyValue label="Department" value={staff.department ?? '—'} icon="business-outline" />
            <KeyValue label="Faculty" value={staff.faculty ?? '—'} icon="library-outline" />
            <KeyValue
              label="Specialisations"
              value={staff.specializations.length > 0 ? staff.specializations.join(', ') : '—'}
              icon="sparkles-outline"
            />
          </View>
        </Card>
      ) : null}

      <Card style={{ marginTop: spacing.md }}>
        <View style={styles.rowBetween}>
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>Password</Text>
            <Text style={[text.small, { marginTop: 2 }]}>
              Use at least 10 characters with a mix of letters, numbers and symbols. Changing your password signs out all
              devices.
            </Text>
          </View>
        </View>
        <Button
          title="Change password"
          icon="lock-closed-outline"
          variant="outline"
          size="sm"
          style={{ marginTop: spacing.md, alignSelf: 'flex-start' }}
          onPress={openPassword}
        />
      </Card>

      <Card style={{ marginTop: spacing.md }}>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>Multi-factor authentication</Text>
          <Badge label={user.mfa_enabled ? 'Enabled' : 'Off'} tone={user.mfa_enabled ? 'success' : 'neutral'} />
        </View>
        <Text style={[text.small, { marginTop: 4 }]}>
          Add a 6-digit authenticator code (TOTP) from apps like Google Authenticator, Authy or 1Password as a second step at
          sign-in.
        </Text>

        {mfaError && !mfaSetup ? (
          <AlertBox tone="danger" message={mfaError} style={{ marginTop: spacing.md }} />
        ) : null}

        {user.mfa_enabled ? (
          <Button
            title="Disable MFA"
            icon="shield-outline"
            variant="outline"
            size="sm"
            style={{ marginTop: spacing.md, alignSelf: 'flex-start' }}
            onPress={openDisableMfa}
          />
        ) : mfaSetup ? (
          <View style={{ marginTop: spacing.md }}>
            <AlertBox tone="info" title="Step 1 — Add the key to your authenticator app">
              Open your authenticator app, choose “Enter a setup key”, and add an account named AUST Innovation using the
              secret below. Keep this secret private.
            </AlertBox>
            <View style={styles.secretBox}>
              <Text style={styles.secretLabel}>Setup secret</Text>
              <Text selectable style={styles.secretValue}>
                {mfaSetup.secret}
              </Text>
              <Text style={[text.small, { marginTop: 6 }]}>
                Or paste this provisioning URI into a compatible app: {mfaSetup.otpauth_uri.slice(0, 48)}…
              </Text>
            </View>
            <Text style={styles.subLabel}>Step 2 — Enter the 6-digit code</Text>
            {mfaError ? <AlertBox tone="danger" message={mfaError} style={{ marginBottom: spacing.md }} /> : null}
            <Field label="Authenticator code" hint="Six digits, no spaces required.">
              <Input
                value={mfaCode}
                onChangeText={setMfaCode}
                placeholder="123456"
                keyboardType="number-pad"
                maxLength={6}
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
              />
            </Field>
            <Button
              title="Enable MFA"
              icon="shield-checkmark-outline"
              variant="success"
              fullWidth
              loading={mfaBusy}
              onPress={enableMfa}
            />
            <Button
              title="Cancel setup"
              variant="ghost"
              size="sm"
              disabled={mfaBusy}
              style={{ marginTop: spacing.sm, alignSelf: 'center' }}
              onPress={() => {
                setMfaSetup(null);
                setMfaCode('');
                setMfaError(null);
              }}
            />
          </View>
        ) : (
          <Button
            title={mfaBusy ? 'Preparing setup…' : 'Set up authenticator'}
            icon="key-outline"
            variant="navy"
            size="sm"
            loading={mfaBusy}
            style={{ marginTop: spacing.md, alignSelf: 'flex-start' }}
            onPress={startMfaSetup}
          />
        )}
      </Card>

      <Card style={{ marginTop: spacing.md }}>
        <Text style={styles.cardTitle}>Privacy & data</Text>
        <Pressable onPress={() => router.push('/notifications' as never)} style={styles.linkRow}>
          <Ionicons name="notifications-outline" size={18} color={colors.navyMid} />
          <Text style={[text.bodyStrong, { flex: 1 }]}>Notification preferences & devices</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.faint} />
        </Pressable>
        <Pressable onPress={() => router.push('/offline' as never)} style={styles.linkRow}>
          <Ionicons name="cloud-offline-outline" size={18} color={colors.navyMid} />
          <Text style={[text.bodyStrong, { flex: 1 }]}>Offline queue & local drafts</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.faint} />
        </Pressable>
      </Card>

      <Button
        title="Sign out"
        icon="log-out-outline"
        variant="outline"
        fullWidth
        style={{ marginTop: spacing.lg }}
        onPress={confirmSignOut}
      />
      <Text style={[text.small, { marginTop: spacing.md, textAlign: 'center' }]}>
        AUST Innovation & Startup Development Ecosystem · {user.email}
      </Text>
      <View style={{ height: spacing.xl }} />

      {/* ---------------------------------------------------------- edit profile sheet */}
      <SheetModal
        visible={editing}
        onClose={() => {
          if (!profileBusy) setEditing(false);
        }}
        title="Edit profile"
        description="Update your display name and phone number."
        footer={
          <>
            <Button title="Cancel" variant="outline" disabled={profileBusy} onPress={() => setEditing(false)} />
            <Button title="Save changes" icon="save-outline" loading={profileBusy} onPress={saveProfile} />
          </>
        }
      >
        {profileError ? <AlertBox tone="danger" message={profileError} style={{ marginBottom: spacing.md }} /> : null}
        <Field label="Full name" required>
          <Input value={fullName} onChangeText={setFullName} placeholder="Your full name" maxLength={200} autoCapitalize="words" />
        </Field>
        <Field label="Phone" hint="Optional. Used only for university communication.">
          <Input value={phone} onChangeText={setPhone} placeholder="+234…" keyboardType="phone-pad" maxLength={40} />
        </Field>
        <AlertBox tone="info">Your email address and academic record are managed by the university and cannot be edited here.</AlertBox>
      </SheetModal>

      {/* ---------------------------------------------------------- change password sheet */}
      <SheetModal
        visible={pwOpen}
        onClose={() => {
          if (!pwBusy) setPwOpen(false);
        }}
        title="Change password"
        description="All other sessions will be signed out after the change."
        footer={
          <>
            <Button title="Cancel" variant="outline" disabled={pwBusy} onPress={() => setPwOpen(false)} />
            <Button title="Change password" icon="lock-closed-outline" loading={pwBusy} onPress={changePassword} />
          </>
        }
      >
        {pwError ? <AlertBox tone="danger" message={pwError} style={{ marginBottom: spacing.md }} /> : null}
        <Field label="Current password" required>
          <Input
            value={currentPw}
            onChangeText={setCurrentPw}
            placeholder="Your current password"
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="password"
          />
        </Field>
        <Field label="New password" required hint="At least 10 characters.">
          <Input
            value={newPw}
            onChangeText={setNewPw}
            placeholder="New password"
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="newPassword"
          />
        </Field>
        <Field label="Confirm new password" required>
          <Input
            value={confirmPw}
            onChangeText={setConfirmPw}
            placeholder="Repeat new password"
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="newPassword"
          />
        </Field>
      </SheetModal>

      {/* ---------------------------------------------------------- disable MFA sheet */}
      <SheetModal
        visible={disableOpen}
        onClose={() => {
          if (!disableBusy) setDisableOpen(false);
        }}
        title="Disable multi-factor authentication"
        description="Confirm your password and a current authenticator code."
        footer={
          <>
            <Button title="Cancel" variant="outline" disabled={disableBusy} onPress={() => setDisableOpen(false)} />
            <Button title="Disable MFA" variant="danger" loading={disableBusy} onPress={disableMfa} />
          </>
        }
      >
        {disableError ? <AlertBox tone="danger" message={disableError} style={{ marginBottom: spacing.md }} /> : null}
        <AlertBox tone="warn" title="Not available for privileged roles" style={{ marginBottom: spacing.md }}>
          Roles that require MFA cannot disable it. If your role requires MFA, the server will reject this request.
        </AlertBox>
        <Field label="Current password" required>
          <Input
            value={disablePassword}
            onChangeText={setDisablePassword}
            placeholder="Current password"
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
          />
        </Field>
        <Field label="Authenticator code" required>
          <Input
            value={disableCode}
            onChangeText={setDisableCode}
            placeholder="123456"
            keyboardType="number-pad"
            maxLength={6}
          />
        </Field>
      </SheetModal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  identityRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  avatar: {
    width: 54,
    height: 54,
    borderRadius: 18,
    backgroundColor: colors.navy,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: colors.white, fontSize: 18, fontWeight: '800' },
  name: { fontSize: 18, fontWeight: '800', color: colors.ink, lineHeight: 23 },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  cardTitle: { fontSize: 15.5, fontWeight: '800', color: colors.ink },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  subLabel: { fontSize: 12.5, fontWeight: '700', color: colors.text, marginBottom: 6, marginTop: spacing.md },
  secretBox: {
    marginTop: spacing.md,
    backgroundColor: colors.bg,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.md,
  },
  secretLabel: {
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: colors.muted,
    marginBottom: 4,
  },
  secretValue: { fontSize: 16, fontWeight: '800', color: colors.navy, letterSpacing: 1.5, fontFamily: 'monospace' },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
});
