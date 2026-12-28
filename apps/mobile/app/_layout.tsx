import 'react-native-gesture-handler';

import * as Notifications from 'expo-notifications';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { BootSplash } from '../src/components/boot-splash';
import { mapNotificationLink } from '../src/lib/status';
import { AppProviders } from '../src/providers/app-providers';
import { useAuth } from '../src/providers/auth-provider';
import { colors } from '../src/theme';

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

export default function RootLayout() {
  return (
    <AppProviders>
      <RootNavigator />
    </AppProviders>
  );
}

function RootNavigator() {
  const { hydrated, session } = useAuth();
  const segments = useSegments();
  const router = useRouter();

  const root = segments[0] as string | undefined;
  const onLogin = root === 'login';
  const onProfile = root === 'profile';
  const atRoot = !root || root === 'index';

  useEffect(() => {
    if (!hydrated) return;
    if (!session) {
      if (!onLogin) router.replace('/login');
      return;
    }
    if (session.mfaEnrollmentRequired) {
      if (!onProfile) router.replace('/profile?enroll=1');
      return;
    }
    if (onLogin || atRoot) {
      router.replace('/(tabs)');
    }
  }, [hydrated, session, onLogin, onProfile, atRoot, router]);

  // Navigate to the relevant screen when a user taps a push notification.
  useEffect(() => {
    if (Platform.OS === 'web' || !session || session.mfaEnrollmentRequired) return;
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as Record<string, unknown> | undefined;
      const route = mapNotificationLink(typeof data?.link === 'string' ? data.link : null);
      if (route) router.push(route as never);
    });
    return () => subscription.remove();
  }, [session, router]);

  if (!hydrated) {
    return (
      <>
        <StatusBar style="light" />
        <BootSplash label="Preparing your session…" />
      </>
    );
  }

  return (
    <>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerShown: false,
          animation: 'slide_from_right',
          contentStyle: { backgroundColor: colors.bg },
        }}
      />
    </>
  );
}
