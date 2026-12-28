import { Platform, StyleSheet } from 'react-native';

/** AUST Innovation palette — deep navy (institutional trust) + emerald (innovation/growth). */
export const colors = {
  navy: '#0B1F3A',
  navyLight: '#16385F',
  navyMid: '#1E4A7A',
  navySoft: '#E7EEF7',
  navyBorder: '#C9D8EC',

  emerald: '#059669',
  emeraldDark: '#047857',
  emeraldLight: '#10B981',
  emeraldSoft: '#D1FAE5',
  emeraldTint: '#ECFDF5',
  emeraldBorder: '#A7F3D0',

  bg: '#F3F6FA',
  card: '#FFFFFF',
  ink: '#0F172A',
  text: '#1E293B',
  muted: '#64748B',
  faint: '#94A3B8',
  line: '#E2E8F0',
  lineSoft: '#EEF2F7',

  success: '#166534',
  successSoft: '#DCFCE7',
  successBorder: '#BBF7D0',

  warn: '#B45309',
  warnSoft: '#FEF3C7',
  warnBorder: '#FDE68A',

  danger: '#B91C1C',
  dangerSoft: '#FEE2E2',
  dangerBorder: '#FECACA',

  info: '#1D4ED8',
  infoSoft: '#DBEAFE',
  infoBorder: '#BFDBFE',

  purple: '#6D28D9',
  purpleSoft: '#EDE9FE',

  white: '#FFFFFF',
  overlay: 'rgba(11, 31, 58, 0.5)',
  inputBg: '#F8FAFC',
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 28,
};

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 22,
  pill: 999,
};

export const cardShadow = Platform.select({
  ios: {
    shadowColor: '#0B1F3A',
    shadowOpacity: 0.07,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  android: { elevation: 2 },
  default: { boxShadow: '0 4px 14px rgba(11, 31, 58, 0.07)' } as object,
});

export const text = StyleSheet.create({
  h1: { fontSize: 24, fontWeight: '800', color: colors.ink, letterSpacing: -0.3 },
  h2: { fontSize: 19, fontWeight: '700', color: colors.ink, letterSpacing: -0.2 },
  h3: { fontSize: 16, fontWeight: '700', color: colors.ink },
  body: { fontSize: 14.5, lineHeight: 21, color: colors.text },
  bodyStrong: { fontSize: 14.5, lineHeight: 21, color: colors.ink, fontWeight: '600' },
  small: { fontSize: 13, lineHeight: 18.5, color: colors.muted },
  caption: { fontSize: 11.5, lineHeight: 15, color: colors.faint, fontWeight: '600', letterSpacing: 0.5 },
  label: { fontSize: 13, fontWeight: '600', color: colors.text, marginBottom: 6 },
  link: { fontSize: 14, fontWeight: '700', color: colors.emeraldDark },
  white: { color: colors.white },
});

export const layout = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowWrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  flex1: { flex: 1 },
  gapXs: { gap: 4 },
  gapSm: { gap: 8 },
  gapMd: { gap: 12 },
  gapLg: { gap: 16 },
  wrapChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});

export function toneColors(tone: 'neutral' | 'success' | 'warn' | 'danger' | 'info' | 'navy' | 'emerald' | 'purple') {
  switch (tone) {
    case 'success':
      return { fg: colors.success, bg: colors.successSoft, border: colors.successBorder };
    case 'warn':
      return { fg: colors.warn, bg: colors.warnSoft, border: colors.warnBorder };
    case 'danger':
      return { fg: colors.danger, bg: colors.dangerSoft, border: colors.dangerBorder };
    case 'info':
      return { fg: colors.info, bg: colors.infoSoft, border: colors.infoBorder };
    case 'navy':
      return { fg: colors.navy, bg: colors.navySoft, border: colors.navyBorder };
    case 'emerald':
      return { fg: colors.emeraldDark, bg: colors.emeraldTint, border: colors.emeraldBorder };
    case 'purple':
      return { fg: colors.purple, bg: colors.purpleSoft, border: '#DDD6FE' };
    default:
      return { fg: colors.text, bg: '#F1F5F9', border: colors.line };
  }
}

export type Tone = 'neutral' | 'success' | 'warn' | 'danger' | 'info' | 'navy' | 'emerald' | 'purple';
