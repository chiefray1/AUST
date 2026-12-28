import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { colors } from '../theme';

export function BootSplash({ label = 'Loading your workspace…' }: { label?: string }) {
  return (
    <View style={styles.root}>
      <View style={styles.glowTop} />
      <View style={styles.glowBottom} />
      <View style={styles.logo}>
        <Text style={styles.logoText}>AUST</Text>
      </View>
      <Text style={styles.title}>Innovation Ecosystem</Text>
      <Text style={styles.subtitle}>Innovation & Startup Development</Text>
      <ActivityIndicator color={colors.emeraldLight} style={{ marginTop: 28 }} />
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.navy, alignItems: 'center', justifyContent: 'center', padding: 24 },
  glowTop: {
    position: 'absolute',
    top: -120,
    left: -80,
    width: 280,
    height: 280,
    borderRadius: 140,
    backgroundColor: 'rgba(16,185,129,0.15)',
  },
  glowBottom: {
    position: 'absolute',
    bottom: -140,
    right: -100,
    width: 300,
    height: 300,
    borderRadius: 150,
    backgroundColor: 'rgba(59,130,246,0.16)',
  },
  logo: {
    width: 64,
    height: 64,
    borderRadius: 20,
    backgroundColor: colors.emeraldLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  logoText: { fontSize: 15, fontWeight: '900', color: colors.navy, letterSpacing: 0.5 },
  title: { fontSize: 22, fontWeight: '800', color: colors.white, letterSpacing: -0.3 },
  subtitle: { fontSize: 13, color: '#AFC3DC', marginTop: 5 },
  label: { fontSize: 12, color: '#8FA7C4', marginTop: 12 },
});
