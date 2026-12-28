import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { apiFetch, errorMessage } from '../src/api/client';
import { isMfaChallenge, type AuthTokensResponse, type LoginResponse } from '../src/api/types';
import { Alert, Button, Field, Input } from '../src/components/ui';
import { useAuth } from '../src/providers/auth-provider';
import { colors, radius, spacing, text } from '../src/theme';

export default function LoginScreen() {
  const router = useRouter();
  const { signIn } = useAuth();
  const passwordRef = useRef<TextInput>(null);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submitCredentials() {
    if (!email.trim() || !password) {
      setError('Enter your university email and password.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const data = await apiFetch<LoginResponse>('/auth/login', {
        method: 'POST',
        body: { email: email.trim(), password },
        auth: false,
      });
      if (isMfaChallenge(data)) {
        setMfaToken(data.mfa_token);
        setCode('');
        return;
      }
      await finishLogin(data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitMfa() {
    if (!mfaToken) return;
    if (code.length !== 6) {
      setError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const data = await apiFetch<AuthTokensResponse>('/auth/mfa/verify', {
        method: 'POST',
        body: { mfa_token: mfaToken, code },
        auth: false,
      });
      await finishLogin(data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function finishLogin(data: AuthTokensResponse) {
    await signIn(data);
    router.replace(data.mfa_enrollment_required ? '/profile?enroll=1' : '/(tabs)');
  }

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <View style={styles.glowTop} />
      <View style={styles.glowBottom} />
      <SafeAreaView style={styles.flex} edges={['top', 'bottom', 'left', 'right']}>
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            contentContainerStyle={styles.scroll}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.brand}>
              <View style={styles.logo}>
                <Text style={styles.logoText}>AUST</Text>
              </View>
              <Text style={styles.brandTitle}>Innovation Ecosystem</Text>
              <Text style={styles.brandSubtitle}>African University of Science & Technology</Text>
            </View>

            <View style={styles.card}>
              {mfaToken ? (
                <>
                  <View style={styles.cardHeading}>
                    <View style={styles.headingIcon}>
                      <Ionicons name="shield-checkmark" size={19} color={colors.emeraldDark} />
                    </View>
                    <View style={styles.flex}>
                      <Text style={styles.cardTitle}>Two-factor verification</Text>
                      <Text style={styles.cardSubtitle}>
                        Enter the 6-digit code from your authenticator app for {email.trim()}.
                      </Text>
                    </View>
                  </View>

                  {error ? <Alert tone="danger" message={error} style={{ marginTop: spacing.md }} /> : null}

                  <View style={{ marginTop: spacing.lg }}>
                    <Field label="Authentication code" required>
                      <Input
                        value={code}
                        onChangeText={(value) => setCode(value.replace(/\D/g, '').slice(0, 6))}
                        keyboardType="number-pad"
                        textContentType="oneTimeCode"
                        autoComplete="one-time-code"
                        maxLength={6}
                        placeholder="000000"
                        autoFocus
                        style={styles.codeInput}
                        onSubmitEditing={submitMfa}
                        returnKeyType="done"
                      />
                    </Field>
                    <Button
                      title="Verify and sign in"
                      icon="log-in-outline"
                      size="lg"
                      fullWidth
                      loading={busy}
                      disabled={code.length !== 6}
                      onPress={submitMfa}
                    />
                    <Pressable
                      onPress={() => {
                        setMfaToken(null);
                        setCode('');
                        setError(null);
                      }}
                      style={styles.linkButton}
                    >
                      <Text style={styles.linkText}>Use a different account</Text>
                    </Pressable>
                  </View>
                </>
              ) : (
                <>
                  <View style={styles.cardHeading}>
                    <View style={styles.headingIcon}>
                      <Ionicons name="log-in-outline" size={19} color={colors.emeraldDark} />
                    </View>
                    <View style={styles.flex}>
                      <Text style={styles.cardTitle}>Sign in</Text>
                      <Text style={styles.cardSubtitle}>Access your innovation workspace.</Text>
                    </View>
                  </View>

                  {error ? <Alert tone="danger" message={error} style={{ marginTop: spacing.md }} /> : null}

                  <View style={{ marginTop: spacing.lg }}>
                    <Field label="University email" required>
                      <Input
                        value={email}
                        onChangeText={setEmail}
                        placeholder="you@aust.edu.ng"
                        keyboardType="email-address"
                        autoCapitalize="none"
                        autoCorrect={false}
                        autoComplete="email"
                        textContentType="emailAddress"
                        returnKeyType="next"
                        onSubmitEditing={() => passwordRef.current?.focus()}
                        icon="mail-outline"
                      />
                    </Field>
                    <Field label="Password" required>
                      <View style={styles.passwordWrap}>
                        <Input
                          ref={passwordRef}
                          value={password}
                          onChangeText={setPassword}
                          placeholder="Enter your password"
                          secureTextEntry={!showPassword}
                          autoCapitalize="none"
                          autoCorrect={false}
                          autoComplete="current-password"
                          textContentType="password"
                          returnKeyType="go"
                          onSubmitEditing={submitCredentials}
                          icon="lock-closed-outline"
                          style={{ paddingRight: 4 }}
                        />
                        <Pressable
                          onPress={() => setShowPassword((v) => !v)}
                          hitSlop={8}
                          accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                          style={styles.eyeButton}
                        >
                          <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={19} color={colors.muted} />
                        </Pressable>
                      </View>
                    </Field>

                    <Button
                      title="Sign in"
                      icon="key-outline"
                      size="lg"
                      fullWidth
                      loading={busy}
                      onPress={submitCredentials}
                    />
                  </View>
                </>
              )}
            </View>

            <Text style={styles.footnote}>
              Staff accounts are provisioned by the university administrator. Privileged roles require multi-factor
              authentication. Forgot your password? Use the AUST web portal to reset it securely.
            </Text>
            <Text style={styles.envNote}>{busy ? 'Contacting the AUST server…' : 'Secure connection to the AUST Innovation API'}</Text>
            {busy ? <ActivityIndicator size="small" color="#8FA7C4" style={{ marginTop: 10 }} /> : null}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.navy },
  flex: { flex: 1 },
  glowTop: {
    position: 'absolute',
    top: -160,
    left: -100,
    width: 340,
    height: 340,
    borderRadius: 170,
    backgroundColor: 'rgba(16,185,129,0.16)',
  },
  glowBottom: {
    position: 'absolute',
    bottom: -180,
    right: -120,
    width: 380,
    height: 380,
    borderRadius: 190,
    backgroundColor: 'rgba(59,130,246,0.18)',
  },
  scroll: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: spacing.xl, paddingVertical: spacing.xxl },
  brand: { alignItems: 'center', marginBottom: spacing.xl },
  logo: {
    width: 58,
    height: 58,
    borderRadius: 18,
    backgroundColor: colors.emeraldLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  logoText: { fontSize: 14, fontWeight: '900', color: colors.navy, letterSpacing: 0.6 },
  brandTitle: { fontSize: 23, fontWeight: '800', color: colors.white, letterSpacing: -0.4 },
  brandSubtitle: { fontSize: 12.5, color: '#AFC3DC', marginTop: 4, textAlign: 'center' },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.xl,
    padding: spacing.xl,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 8,
  },
  cardHeading: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  headingIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.emeraldTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: { fontSize: 19, fontWeight: '800', color: colors.ink, letterSpacing: -0.2 },
  cardSubtitle: { fontSize: 13, lineHeight: 18.5, color: colors.muted, marginTop: 2 },
  passwordWrap: { position: 'relative', justifyContent: 'center' },
  eyeButton: { position: 'absolute', right: 12, top: 0, bottom: 0, justifyContent: 'center' },
  codeInput: { textAlign: 'center', fontSize: 21, fontWeight: '800', letterSpacing: 8 },
  linkButton: { alignItems: 'center', paddingVertical: spacing.md },
  linkText: { fontSize: 13.5, fontWeight: '700', color: colors.navyMid },
  footnote: {
    fontSize: 12,
    lineHeight: 18,
    color: '#AFC3DC',
    textAlign: 'center',
    marginTop: spacing.xl,
    paddingHorizontal: spacing.sm,
  },
  envNote: { fontSize: 11, color: '#7F97B5', textAlign: 'center', marginTop: spacing.md },
});
