import { Ionicons } from '@expo/vector-icons';
import { forwardRef, useState, type ComponentProps, type ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { cardShadow, colors, radius, spacing, text, toneColors, type Tone } from '../theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];

// --------------------------------------------------------------------------- Screen / headers

export function Screen({
  children,
  scroll = true,
  refreshing,
  onRefresh,
  contentStyle,
  bottomInset = false,
}: {
  children: ReactNode;
  scroll?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  contentStyle?: StyleProp<ViewStyle>;
  bottomInset?: boolean;
}) {
  const edges = bottomInset ? (['top', 'bottom', 'left', 'right'] as const) : (['top', 'left', 'right'] as const);
  if (!scroll) {
    return (
      <SafeAreaView style={styles.safe} edges={edges}>
        <View style={[styles.flex, contentStyle]}>{children}</View>
      </SafeAreaView>
    );
  }
  return (
    <SafeAreaView style={styles.safe} edges={edges}>
      <ScrollView
        style={styles.flex}
        contentContainerStyle={[styles.screenContent, contentStyle]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={Boolean(refreshing)}
              onRefresh={onRefresh}
              tintColor={colors.emerald}
              colors={[colors.emerald]}
            />
          ) : undefined
        }
      >
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

export function PageHeader({
  title,
  eyebrow,
  subtitle,
  onBack,
  right,
}: {
  title: string;
  eyebrow?: string;
  subtitle?: string;
  onBack?: () => void;
  right?: ReactNode;
}) {
  return (
    <View style={styles.pageHeader}>
      <View style={styles.pageHeaderRow}>
        {onBack ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            onPress={onBack}
            hitSlop={8}
            style={({ pressed }) => [styles.backButton, pressed && { opacity: 0.7 }]}
          >
            <Ionicons name="chevron-back" size={22} color={colors.navy} />
          </Pressable>
        ) : null}
        <View style={styles.flex}>
          {eyebrow ? <Text style={styles.eyebrow}>{eyebrow.toUpperCase()}</Text> : null}
          <Text style={styles.pageTitle}>{title}</Text>
          {subtitle ? <Text style={styles.pageSubtitle}>{subtitle}</Text> : null}
        </View>
        {right ? <View style={styles.pageHeaderRight}>{right}</View> : null}
      </View>
    </View>
  );
}

export function SectionHeader({
  title,
  subtitle,
  right,
  style,
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.sectionHeader, style]}>
      <View style={styles.flex}>
        <Text style={styles.sectionTitle}>{title}</Text>
        {subtitle ? <Text style={[text.small, { marginTop: 2 }]}>{subtitle}</Text> : null}
      </View>
      {right ? <View style={{ marginLeft: spacing.md }}>{right}</View> : null}
    </View>
  );
}

// --------------------------------------------------------------------------- Cards / badges / alerts

export function Card({
  children,
  style,
  onPress,
  padded = true,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  padded?: boolean;
}) {
  const base = [styles.card, cardShadow as ViewStyle, padded && styles.cardPadded, style];
  if (onPress) {
    return (
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [base, pressed && { opacity: 0.9, transform: [{ scale: 0.995 }] }]}
      >
        {children}
      </Pressable>
    );
  }
  return <View style={base}>{children}</View>;
}

export function Badge({
  label,
  tone = 'neutral',
  icon,
  style,
}: {
  label: string;
  tone?: Tone;
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
}) {
  const c = toneColors(tone);
  return (
    <View style={[styles.badge, { backgroundColor: c.bg, borderColor: c.border }, style]}>
      {icon ? <Ionicons name={icon} size={11} color={c.fg} style={{ marginRight: 3 }} /> : null}
      <Text style={[styles.badgeText, { color: c.fg }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

const ALERT_ICON: Record<string, IconName> = {
  info: 'information-circle',
  success: 'checkmark-circle',
  warn: 'warning',
  danger: 'close-circle',
  neutral: 'alert-circle',
};

export function Alert({
  tone = 'info',
  title,
  children,
  message,
  style,
  action,
}: {
  tone?: Tone;
  title?: string;
  children?: ReactNode;
  message?: string;
  style?: StyleProp<ViewStyle>;
  action?: ReactNode;
}) {
  const c = toneColors(tone);
  return (
    <View style={[styles.alert, { backgroundColor: c.bg, borderColor: c.border }, style]}>
      <Ionicons name={ALERT_ICON[tone] ?? 'information-circle'} size={18} color={c.fg} style={{ marginTop: 1 }} />
      <View style={[styles.flex, { marginLeft: spacing.sm }]}>
        {title ? <Text style={[styles.alertTitle, { color: c.fg }]}>{title}</Text> : null}
        {children ? (
          typeof children === 'string' ? (
            <Text style={styles.alertBody}>{children}</Text>
          ) : (
            children
          )
        ) : null}
        {message ? <Text style={styles.alertBody}>{message}</Text> : null}
        {action ? <View style={{ marginTop: spacing.sm }}>{action}</View> : null}
      </View>
    </View>
  );
}

// --------------------------------------------------------------------------- Buttons

export type ButtonVariant = 'primary' | 'success' | 'navy' | 'outline' | 'ghost' | 'danger';

const BUTTON_COLORS: Record<ButtonVariant, { bg: string; fg: string; border: string }> = {
  primary: { bg: colors.emerald, fg: colors.white, border: colors.emerald },
  success: { bg: colors.emerald, fg: colors.white, border: colors.emerald },
  navy: { bg: colors.navy, fg: colors.white, border: colors.navy },
  outline: { bg: colors.card, fg: colors.ink, border: colors.line },
  ghost: { bg: 'transparent', fg: colors.navy, border: 'transparent' },
  danger: { bg: colors.danger, fg: colors.white, border: colors.danger },
};

export function Button({
  title,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  loading = false,
  disabled = false,
  fullWidth = false,
  style,
}: {
  title?: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: 'sm' | 'md' | 'lg';
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const c = BUTTON_COLORS[variant];
  const height = size === 'sm' ? 36 : size === 'lg' ? 52 : 44;
  const iconSize = size === 'sm' ? 15 : 18;
  const paddingHorizontal = size === 'sm' ? 12 : 16;
  const isDisabled = disabled || loading;
  const isIconOnly = !title;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          height,
          paddingHorizontal: isIconOnly ? 0 : paddingHorizontal,
          width: isIconOnly ? height : undefined,
          backgroundColor: c.bg,
          borderColor: c.border,
        },
        fullWidth && { alignSelf: 'stretch' },
        isDisabled && { opacity: 0.5 },
        pressed && !isDisabled && { opacity: 0.85 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={c.fg} />
      ) : icon ? (
        <Ionicons name={icon} size={iconSize} color={c.fg} style={title ? { marginRight: 6 } : undefined} />
      ) : null}
      {title ? (
        <Text style={[styles.buttonText, { color: c.fg, fontSize: size === 'sm' ? 13 : 14.5 }]} numberOfLines={1}>
          {title}
        </Text>
      ) : null}
    </Pressable>
  );
}

export function IconButton({
  icon,
  onPress,
  tone = 'neutral',
  size = 40,
  badge,
  accessibilityLabel,
  disabled = false,
}: {
  icon: IconName;
  onPress?: () => void;
  tone?: 'neutral' | 'navy' | 'danger' | 'success';
  size?: number;
  badge?: number;
  accessibilityLabel: string;
  disabled?: boolean;
}) {
  const fg = tone === 'danger' ? colors.danger : tone === 'success' ? colors.emeraldDark : tone === 'navy' ? colors.navy : colors.muted;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      style={({ pressed }) => [
        styles.iconButton,
        { width: size, height: size, borderRadius: size / 2 },
        pressed && { opacity: 0.7 },
        disabled && { opacity: 0.4 },
      ]}
    >
      <Ionicons name={icon} size={Math.round(size * 0.5)} color={fg} />
      {badge && badge > 0 ? (
        <View style={styles.iconBadge}>
          <Text style={styles.iconBadgeText}>{badge > 99 ? '99+' : badge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

// --------------------------------------------------------------------------- Form controls

export function Field({
  label,
  hint,
  error,
  required = false,
  children,
  style,
}: {
  label?: string;
  hint?: string;
  error?: string | null;
  required?: boolean;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[{ marginBottom: spacing.md }, style]}>
      {label ? (
        <Text style={text.label}>
          {label}
          {required ? <Text style={{ color: colors.danger }}> *</Text> : null}
        </Text>
      ) : null}
      {children}
      {error ? <Text style={styles.fieldError}>{error}</Text> : null}
      {hint && !error ? <Text style={styles.fieldHint}>{hint}</Text> : null}
    </View>
  );
}

export interface InputProps extends TextInputProps {
  invalid?: boolean;
  icon?: IconName;
}

export const Input = forwardRef<TextInput, InputProps>(function Input({ invalid, icon, style, ...rest }, ref) {
  return (
    <View style={[styles.inputWrap, invalid && { borderColor: colors.danger }]}>
      {icon ? <Ionicons name={icon} size={17} color={colors.faint} style={{ marginRight: 8 }} /> : null}
      <TextInput
        ref={ref}
        placeholderTextColor={colors.faint}
        style={[styles.input, style]}
        {...rest}
      />
    </View>
  );
});

export const TextArea = forwardRef<TextInput, InputProps & { minHeight?: number }>(function TextArea(
  { invalid, style, minHeight = 96, ...rest },
  ref,
) {
  return (
    <View style={[styles.inputWrap, styles.textAreaWrap, invalid && { borderColor: colors.danger }]}>
      <TextInput
        ref={ref}
        multiline
        textAlignVertical="top"
        placeholderTextColor={colors.faint}
        style={[styles.input, styles.textArea, { minHeight }, style]}
        {...rest}
      />
    </View>
  );
});

export function ToggleRow({
  label,
  description,
  value,
  onValueChange,
  disabled = false,
}: {
  label: string;
  description?: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.toggleRow}>
      <View style={styles.flex}>
        <Text style={text.bodyStrong}>{label}</Text>
        {description ? <Text style={[text.small, { marginTop: 2 }]}>{description}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        trackColor={{ false: colors.line, true: colors.emeraldLight }}
        thumbColor={value ? colors.emeraldDark : '#FFFFFF'}
        ios_backgroundColor={colors.line}
      />
    </View>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
}

export function SheetModal({
  visible,
  onClose,
  title,
  description,
  children,
  footer,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView
        style={styles.modalRoot}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={styles.modalBackdrop} onPress={onClose} accessibilityLabel="Close modal" />
        <View style={styles.sheet}>
          <View style={styles.sheetHandle} />
          <View style={styles.sheetHeader}>
            <View style={styles.flex}>
              <Text style={text.h2}>{title}</Text>
              {description ? <Text style={[text.small, { marginTop: 2 }]}>{description}</Text> : null}
            </View>
            <Pressable onPress={onClose} hitSlop={10} style={styles.sheetClose} accessibilityLabel="Close">
              <Ionicons name="close" size={20} color={colors.muted} />
            </Pressable>
          </View>
          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.sheetBody}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {children}
          </ScrollView>
          {footer ? <View style={styles.sheetFooter}>{footer}</View> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function SelectField({
  label,
  value,
  options,
  onChange,
  placeholder = 'Select an option',
  required = false,
  hint,
  error,
  disabled = false,
  modalTitle,
}: {
  label?: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  hint?: string;
  error?: string | null;
  disabled?: boolean;
  modalTitle?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.value === value);
  return (
    <>
      <Field label={label} required={required} hint={hint} error={error}>
        <Pressable
          accessibilityRole="button"
          disabled={disabled}
          onPress={() => setOpen(true)}
          style={({ pressed }) => [
            styles.selectBox,
            error ? { borderColor: colors.danger } : null,
            disabled && { opacity: 0.55 },
            pressed && !disabled && { opacity: 0.8 },
          ]}
        >
          <Text style={[styles.selectText, !selected && { color: colors.faint }]} numberOfLines={1}>
            {selected ? selected.label : placeholder}
          </Text>
          <Ionicons name="chevron-down" size={18} color={colors.muted} />
        </Pressable>
      </Field>
      <SheetModal visible={open} onClose={() => setOpen(false)} title={modalTitle ?? label ?? 'Select an option'}>
        {options.length === 0 ? (
          <Text style={[text.small, { paddingVertical: spacing.lg, textAlign: 'center' }]}>No options available.</Text>
        ) : (
          options.map((opt) => {
            const active = opt.value === value;
            return (
              <Pressable
                key={opt.value}
                onPress={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                style={({ pressed }) => [styles.optionRow, active && styles.optionRowActive, pressed && { opacity: 0.8 }]}
              >
                <View style={styles.flex}>
                  <Text style={[text.bodyStrong, active && { color: colors.navy }]}>{opt.label}</Text>
                  {opt.description ? <Text style={[text.small, { marginTop: 2 }]}>{opt.description}</Text> : null}
                </View>
                {active ? <Ionicons name="checkmark-circle" size={20} color={colors.emerald} /> : null}
              </Pressable>
            );
          })
        )}
      </SheetModal>
    </>
  );
}

export function ChoiceChips<T extends string>({
  options,
  value,
  onChange,
  style,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.chipsWrap, style]}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <Pressable
            key={opt.value}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(opt.value)}
            style={({ pressed }) => [styles.choiceChip, active && styles.choiceChipActive, pressed && { opacity: 0.8 }]}
          >
            <Text style={[styles.choiceChipText, active && { color: colors.white }]}>{opt.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function SearchInput({
  value,
  onChangeText,
  placeholder,
  style,
}: {
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.inputWrap, style]}>
      <Ionicons name="search" size={17} color={colors.faint} style={{ marginRight: 8 }} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.faint}
        style={styles.input}
        returnKeyType="search"
        autoCapitalize="none"
      />
      {value.length > 0 ? (
        <Pressable onPress={() => onChangeText('')} hitSlop={8} accessibilityLabel="Clear search">
          <Ionicons name="close-circle" size={18} color={colors.faint} />
        </Pressable>
      ) : null}
    </View>
  );
}

// --------------------------------------------------------------------------- Tabs / progress / stats

export interface TabItem<T extends string> {
  value: T;
  label: string;
  count?: number;
  hidden?: boolean;
}

export function SegmentedTabs<T extends string>({
  items,
  value,
  onChange,
  style,
}: {
  items: TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const visible = items.filter((i) => !i.hidden);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={[styles.segmentScroll, style]}
      style={{ marginBottom: spacing.md }}
    >
      {visible.map((item) => {
        const active = item.value === value;
        return (
          <Pressable
            key={item.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(item.value)}
            style={({ pressed }) => [styles.segment, active && styles.segmentActive, pressed && { opacity: 0.85 }]}
          >
            <Text style={[styles.segmentText, active && { color: colors.white }]}>{item.label}</Text>
            {typeof item.count === 'number' && item.count > 0 ? (
              <View style={[styles.segmentCount, active && { backgroundColor: 'rgba(255,255,255,0.22)' }]}>
                <Text style={[styles.segmentCountText, active && { color: colors.white }]}>{item.count}</Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function ProgressBar({ value, style }: { value: number; style?: StyleProp<ViewStyle> }) {
  const pct = Math.max(0, Math.min(100, Math.round(value || 0)));
  return (
    <View style={[styles.progressTrack, style]}>
      <View style={[styles.progressFill, { width: `${pct}%` }]} />
    </View>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'navy',
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon?: IconName;
  tone?: Tone;
}) {
  const c = toneColors(tone);
  return (
    <View style={[styles.statCard, cardShadow as ViewStyle]}>
      <View style={styles.statRow}>
        <View style={styles.flex}>
          <Text style={styles.statLabel}>{label}</Text>
          <Text style={styles.statValue}>{value}</Text>
        </View>
        {icon ? (
          <View style={[styles.statIcon, { backgroundColor: c.bg }]}>
            <Ionicons name={icon} size={18} color={c.fg} />
          </View>
        ) : null}
      </View>
      {hint ? (
        <Text style={[text.small, { marginTop: 6 }]} numberOfLines={2}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

// --------------------------------------------------------------------------- loading / empty / error

export function Loader({ label, style }: { label?: string; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.loader, style]}>
      <ActivityIndicator size="small" color={colors.emerald} />
      {label ? <Text style={[text.small, { marginTop: spacing.sm }]}>{label}</Text> : null}
    </View>
  );
}

export function SkeletonBlock({ height = 80, style }: { height?: number; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.skeleton, { height }, style]} />;
}

export function EmptyState({
  icon = 'sparkles-outline',
  title,
  description,
  action,
  style,
}: {
  icon?: IconName;
  title: string;
  description?: string;
  action?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.emptyState, style]}>
      <View style={styles.emptyIcon}>
        <Ionicons name={icon} size={26} color={colors.navyMid} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      {description ? <Text style={styles.emptyText}>{description}</Text> : null}
      {action ? <View style={{ marginTop: spacing.md }}>{action}</View> : null}
    </View>
  );
}

export function ErrorState({
  message,
  onRetry,
  style,
}: {
  message: string;
  onRetry?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.errorState, style]}>
      <Ionicons name="cloud-offline-outline" size={26} color={colors.danger} />
      <Text style={[text.h3, { marginTop: spacing.sm, textAlign: 'center' }]}>Could not load this</Text>
      <Text style={[text.small, { marginTop: 4, textAlign: 'center' }]}>{message}</Text>
      {onRetry ? (
        <Button title="Try again" icon="refresh" variant="outline" size="sm" onPress={onRetry} style={{ marginTop: spacing.md }} />
      ) : null}
    </View>
  );
}

export function KeyValue({
  label,
  value,
  icon,
}: {
  label: string;
  value: string;
  icon?: IconName;
}) {
  return (
    <View style={styles.keyValue}>
      <View style={styles.keyValueLabel}>
        {icon ? <Ionicons name={icon} size={15} color={colors.faint} style={{ marginRight: 6 }} /> : null}
        <Text style={text.small}>{label}</Text>
      </View>
      <Text style={styles.keyValueText}>{value}</Text>
    </View>
  );
}

export function Divider({ style }: { style?: StyleProp<ViewStyle> }) {
  return <View style={[{ height: StyleSheet.hairlineWidth, backgroundColor: colors.line }, style]} />;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  screenContent: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: 44 },

  pageHeader: { paddingTop: spacing.sm, paddingBottom: spacing.md },
  pageHeaderRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  backButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  pageHeaderRight: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  eyebrow: { fontSize: 11, fontWeight: '800', letterSpacing: 1.1, color: colors.emeraldDark, marginBottom: 3 },
  pageTitle: { fontSize: 24, fontWeight: '800', color: colors.ink, letterSpacing: -0.4 },
  pageSubtitle: { fontSize: 13.5, lineHeight: 19.5, color: colors.muted, marginTop: 4 },

  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: colors.ink, letterSpacing: -0.1 },

  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  cardPadded: { padding: spacing.lg },

  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  badgeText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.1 },

  alert: { flexDirection: 'row', borderRadius: radius.md, borderWidth: 1, padding: spacing.md },
  alertTitle: { fontSize: 13.5, fontWeight: '800', marginBottom: 2 },
  alertBody: { fontSize: 13, lineHeight: 19, color: colors.text },

  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
  },
  buttonText: { fontWeight: '700', letterSpacing: 0.1 },
  iconButton: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBadge: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBadgeText: { color: colors.white, fontSize: 10, fontWeight: '800' },

  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.inputBg,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    minHeight: 46,
  },
  input: { flex: 1, fontSize: 14.5, color: colors.ink, paddingVertical: 10 },
  textAreaWrap: { alignItems: 'flex-start', paddingVertical: 4 },
  textArea: { paddingTop: 9, paddingBottom: 9, lineHeight: 21 },
  fieldHint: { fontSize: 12, lineHeight: 17, color: colors.muted, marginTop: 5 },
  fieldError: { fontSize: 12, lineHeight: 17, color: colors.danger, marginTop: 5, fontWeight: '600' },

  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },

  modalRoot: { flex: 1, justifyContent: 'flex-end' },
  modalBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: colors.overlay },
  sheet: {
    maxHeight: '90%',
    minHeight: 200,
    backgroundColor: colors.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 8,
  },
  sheetHandle: { alignSelf: 'center', width: 42, height: 4, borderRadius: 2, backgroundColor: colors.line, marginBottom: 6 },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    gap: spacing.md,
  },
  sheetClose: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetBody: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.xl },
  sheetFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },

  selectBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.inputBg,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    minHeight: 46,
    gap: spacing.sm,
  },
  selectText: { flex: 1, fontSize: 14.5, color: colors.ink, fontWeight: '600' },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: radius.md,
    marginBottom: 4,
  },
  optionRowActive: { backgroundColor: colors.navySoft },

  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choiceChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  choiceChipActive: { backgroundColor: colors.navy, borderColor: colors.navy },
  choiceChipText: { fontSize: 12.5, fontWeight: '700', color: colors.text },

  segmentScroll: { gap: 8, paddingRight: spacing.lg, paddingVertical: 2 },
  segment: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  segmentActive: { backgroundColor: colors.navy, borderColor: colors.navy },
  segmentText: { fontSize: 13, fontWeight: '700', color: colors.text },
  segmentCount: {
    minWidth: 20,
    paddingHorizontal: 5,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentCountText: { fontSize: 10.5, fontWeight: '800', color: colors.muted },

  progressTrack: { height: 7, borderRadius: 4, backgroundColor: colors.lineSoft, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 4, backgroundColor: colors.emerald },

  statCard: {
    flex: 1,
    minWidth: 140,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    padding: spacing.md,
  },
  statRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  statLabel: { fontSize: 11.5, fontWeight: '700', color: colors.muted, textTransform: 'uppercase', letterSpacing: 0.5 },
  statValue: { fontSize: 24, fontWeight: '800', color: colors.ink, marginTop: 4, letterSpacing: -0.4 },
  statIcon: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },

  loader: { alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.xxl },
  skeleton: { backgroundColor: '#E8EEF5', borderRadius: radius.md },
  emptyState: {
    alignItems: 'center',
    paddingVertical: spacing.xxl,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.navyBorder,
    backgroundColor: colors.card,
  },
  emptyIcon: {
    width: 54,
    height: 54,
    borderRadius: 18,
    backgroundColor: colors.navySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  emptyTitle: { fontSize: 15, fontWeight: '800', color: colors.ink, textAlign: 'center' },
  emptyText: { fontSize: 13, lineHeight: 19, color: colors.muted, textAlign: 'center', marginTop: 5, maxWidth: 320 },
  errorState: {
    alignItems: 'center',
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    backgroundColor: colors.dangerSoft,
  },
  keyValue: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: spacing.md, paddingVertical: 5 },
  keyValueLabel: { flexDirection: 'row', alignItems: 'center', flexShrink: 0 },
  keyValueText: { flex: 1, fontSize: 13.5, fontWeight: '600', color: colors.ink, textAlign: 'right' },
});
