import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  type GestureResponderEvent,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { Text, TextInput } from './Text';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { MIN_TOUCH, radius, radiusSm, space, type as typography, useTheme } from './theme';
import { TOAST_MS, useApp } from '../state/AppProvider';
import { DOUBLE_TAP_MS, holdSpot, isDoubleTap, isRepeat, spotOf, type Spot } from './useSaveLock';
import { landAt } from './landAt';
import { partStart } from '../domain/paging';

type Reveal = (target: React.ComponentRef<typeof View> | null, edge?: 'top' | 'bottom') => void;
const RevealContext = createContext<Reveal>(() => {});

/** Scrolls the screen just enough to show a panel that opened below the visible area, or straight to one end of it. */
export function useRevealInScreen() {
  return useContext(RevealContext);
}

/** Height the page leaves free at the bottom while a message is shown, so no button lies under it. */
const ToastRoomContext = createContext(0);

/** Centers content to a readable width on desktop browsers; full-width on phones. */
export function Screen({
  children,
  title,
  right,
  footer,
}: {
  children: React.ReactNode;
  title: string;
  right?: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const { c } = useTheme();
  const { saveError, loadError, unreadableCopyKept, receiptNotice, dismissReceiptNotice } = useApp();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const compact = width < 420;
  const toastRoom = useContext(ToastRoomContext);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const stopLanding = useRef<() => void>(undefined);
  useEffect(() => () => stopLanding.current?.(), []);
  const reveal = useCallback<Reveal>((target, edge) => {
    const scroll = scrollRef.current;
    if (!target || !scroll) return;
    if (Platform.OS === 'web') {
      (target as unknown as HTMLElement).scrollIntoView?.(edge ? { block: edge === 'top' ? 'start' : 'end' } : { block: 'nearest', behavior: 'smooth' });
      return;
    }
    const inner = scroll.getInnerViewRef();
    if (!inner) return;
    stopLanding.current?.();
    if (edge) {
      stopLanding.current = landAt(
        (found) => scroll.measureInWindow((_sx, viewTop, _sw, viewHeight) => target.measureInWindow((_x, top, _w, height) => {
          if (height) found(edge === 'top' ? top - viewTop - space.md : top + height + space.md - viewTop - viewHeight);
        })),
        () => scroll.measureInWindow((_sx, _viewTop, _sw, viewHeight) => target.measureLayout(inner, (_cx, contentTop, _w, height) => {
          scroll.scrollTo({ y: Math.max(0, edge === 'top' ? contentTop - space.md : contentTop + height - viewHeight + space.md), animated: false });
        })),
      );
      return;
    }
    scroll.measureInWindow((_sx, viewTop, _sw, viewHeight) => {
      target.measureInWindow((_x, top, _w, height) => {
        target.measureLayout(inner, (_cx, contentTop) => {
          const hidden = top + height + space.md - (viewTop + viewHeight);
          if (hidden <= 0) return;
          // A panel taller than the screen keeps its title in view.
          const shift = Math.min(hidden, Math.max(top - viewTop - space.md, 0));
          scroll.scrollTo({ y: contentTop - (top - viewTop) + shift, animated: true });
        });
      });
    });
  }, []);
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: c.bg }}>
      <KeyboardAvoidingView
        style={s.keyboard}
        behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined}>
        <ScrollView
          ref={scrollRef}
          style={s.page}
          contentContainerStyle={[s.scroll, { paddingBottom: insets.bottom + 112 }]}
          onScrollBeginDrag={() => stopLanding.current?.()}
          keyboardShouldPersistTaps="handled"
          // A browser counts every movement of the page as a drag, also its own when Tab reaches a field further down.
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : Platform.OS === 'web' ? 'none' : 'on-drag'}>
          <View style={[s.col, compact && s.compactCol]}>
            <View style={s.header}>
              <Text accessibilityRole="header" style={[s.h1, s.h1Shrink, { color: c.text }]}>
                {title}
              </Text>
              {right}
            </View>
            {loadError ? (
              <Banner
                tone="danger"
                text={`Saved data could not be read (${loadError}).${unreadableCopyKept ? ' A copy was kept; new changes start fresh.' : ''}`}
              />
            ) : null}
            {saveError ? <Banner tone="danger" text={saveError} /> : null}
            {receiptNotice ? <Banner tone="warn" text={receiptNotice} onClose={dismissReceiptNotice} /> : null}
            <RevealContext.Provider value={reveal}>{children}</RevealContext.Provider>
          </View>
        </ScrollView>
        {footer}
        <View style={{ height: toastRoom }} />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/**
 * The rows of a list opened with Show more. A long list goes on in parts, so the rows before
 * the present one can be let go; Show previous brings them back.
 */
export function ListPart({ opened, onPrevious, style, children }: { opened: number; onPrevious: (opened: number) => void; style?: ViewStyle; children: React.ReactNode }) {
  const reveal = useRevealInScreen();
  const list = useRef<React.ComponentRef<typeof View>>(null);
  const start = partStart(opened);
  const shown = useRef(start);
  const wentBack = useRef(false);
  useEffect(() => {
    // Rows of another part stand here now: go to where reading continues.
    if (start > shown.current) reveal(list.current, 'top');
    else if (wentBack.current) reveal(list.current, 'bottom');
    shown.current = start;
    wentBack.current = false;
  }, [start, reveal]);
  // New rows come up where the button was, so the second tap of a double tap would land on one of them.
  const [settled, setSettled] = useState(opened);
  const justOpened = opened > settled || start !== partStart(settled);
  useEffect(() => {
    if (opened === settled) return;
    const timer = setTimeout(() => setSettled(opened), justOpened ? DOUBLE_TAP_MS : 0);
    return () => clearTimeout(timer);
  }, [opened, settled, justOpened]);
  return (
    <View ref={list} collapsable={false} style={[style, justOpened && s.noTaps]}>
      {start ? <Button kind="secondary" label="Show previous" onPress={() => { wentBack.current = true; onPrevious(start); }} style={{ marginBottom: 12 }} /> : null}
      {children}
    </View>
  );
}

export function Card({ children, style, ref }: { children: React.ReactNode; style?: ViewStyle; ref?: React.Ref<React.ComponentRef<typeof View>> }) {
  const { c, isDark } = useTheme();
  const { width } = useWindowDimensions();
  const compact = width < 420;
  return (
    <View
      ref={ref}
      style={[
        s.card,
        compact && s.compactCard,
        {
          backgroundColor: c.card,
          borderColor: c.border,
          shadowColor: isDark ? '#000000' : '#0F172A',
          shadowOffset: { width: 0, height: 1 },
          shadowOpacity: isDark ? 0.25 : 0.04,
          shadowRadius: 3,
          elevation: 1,
        },
        style,
      ]}>
      {children}
    </View>
  );
}

export function SectionTitle({ children, action }: { children: string; action?: React.ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={s.sectionRow}>
      <Text accessibilityRole="header" style={[s.h2, s.h2Shrink, { color: c.text }]}>
        {children}
      </Text>
      {action}
    </View>
  );
}

export function ExpandableSection({
  title,
  children,
  initiallyOpen = false,
}: {
  title: string;
  children: React.ReactNode;
  initiallyOpen?: boolean;
}) {
  const { c } = useTheme();
  const [open, setOpen] = useState(initiallyOpen);
  return (
    // Closed sections sit close together; the full section spacing returns once one is open.
    <View style={{ marginBottom: open ? space.lg : 0 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${open ? 'Hide' : 'Open'} ${title}`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        hitSlop={4}
        style={({ pressed }) => [s.sectionRow, !open && { marginTop: space.sm, marginBottom: 0 }, { opacity: pressed ? 0.8 : 1 }]}>
        <Text accessibilityRole="header" style={[s.h2, s.h2Shrink, { color: c.text, flex: 1 }]}>
          {title}
        </Text>
        <Text style={[typography.cardTitle, { color: c.primary }]}>{open ? 'Hide' : 'Open'}</Text>
      </Pressable>
      {open ? children : null}
    </View>
  );
}

/** One line of a list card: a title and its main figure, with the details shown on tap. */
export function FoldRow({ title, value, children, last }: { title: string; value?: string; children: React.ReactNode; last?: boolean }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View style={last ? undefined : { borderBottomWidth: 1, borderBottomColor: c.border }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={value ? `${title}, ${value}` : title}
        aria-expanded={open}
        onPress={() => setOpen((shown) => !shown)}
        style={({ pressed }) => [s.foldRow, { opacity: pressed ? 0.7 : 1 }]}>
        <Text style={[typography.cardTitle, { color: c.text, flexShrink: 1 }]}>{title}</Text>
        <View style={s.foldValue}>
          {value ? <Text style={[typography.secondary, { color: c.sub, flexShrink: 1, textAlign: 'right' }]}>{value}</Text> : null}
          <Text style={{ color: c.primary, fontSize: 13 }}>{open ? '▲' : '▼'}</Text>
        </View>
      </Pressable>
      {open ? <View style={{ gap: 6, paddingBottom: space.md }}>{children}</View> : null}
    </View>
  );
}

export function StatTile({
  label,
  value,
  detail,
  tone = 'default',
}: {
  label: string;
  value: string;
  detail?: string;
  tone?: 'default' | 'primary' | 'success' | 'danger';
}) {
  const { c } = useTheme();
  const { fontScale } = useWindowDimensions();
  // Wide enough for its number, or a long amount broke in the middle with large text.
  const flexBasis = Math.max(132, value.length * 12 + 2 * space.md) * fontScale;
  const valueColor = tone === 'primary' ? c.primary : tone === 'success' ? c.success : tone === 'danger' ? c.danger : c.text;
  return (
    <View style={[s.statTile, { flexBasis, backgroundColor: c.bg, borderColor: c.border }]}>
      <Text style={[typography.caption, { color: c.sub }]}>{label}</Text>
      <Text style={[typography.cardTitle, { color: valueColor, fontSize: 20, lineHeight: 28 }]}>{value}</Text>
      {detail ? <Text style={[typography.caption, { color: c.sub }]}>{detail}</Text> : null}
    </View>
  );
}

let latestTap: Spot = { x: NaN, y: NaN };

export function Button({
  label,
  onPress,
  kind = 'primary',
  disabled,
  style,
  size = 'default',
  accessibilityLabel,
  expanded,
}: {
  label: string;
  onPress: (e: GestureResponderEvent) => void;
  kind?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  style?: ViewStyle;
  size?: 'default' | 'compact';
  accessibilityLabel?: string;
  /** Set on a button that shows or hides something below it. */
  expanded?: boolean;
}) {
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const compact = width < 420;
  const bg = kind === 'primary' ? c.primary : 'transparent';
  const fg = kind === 'primary' ? c.onPrimary : kind === 'danger' ? c.danger : c.primary;
  const border = kind === 'primary' ? bg : kind === 'danger' ? c.danger : c.border;
  const tapped = useRef<Spot | null>(null);
  // A save switches its button off and then often closes the form: a second tap there is for no other button.
  useLayoutEffect(() => {
    if (!disabled) return;
    return () => { if (tapped.current === latestTap) holdSpot(latestTap); };
  }, [disabled]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      aria-expanded={expanded}
      disabled={disabled}
      onPress={(e) => {
        const spot = spotOf(e);
        if (isRepeat(spot) && tapped.current !== latestTap) return;
        tapped.current = latestTap = spot;
        onPress(e);
      }}
      hitSlop={4}
      style={({ pressed }) => [
        s.btn,
        size === 'compact' && s.compactActionBtn,
        compact && s.compactBtn,
        {
          backgroundColor: bg,
          borderColor: border,
          opacity: disabled ? 0.45 : pressed ? 0.85 : 1,
        },
        style,
      ]}>
      <Text style={[typography.button, s.btnText, size === 'compact' && s.compactActionText, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

export function Field({ label, error, inline, ...p }: TextInputProps & { label: string; error?: string | null; inline?: boolean }) {
  const { c } = useTheme();
  const { fontScale } = useWindowDimensions();
  const [focused, setFocused] = useState(false);
  return (
    <View style={inline ? { flex: 1 } : { marginBottom: space.md }}>
      {inline ? null : <Text style={[typography.secondary, { color: c.sub, marginBottom: 8, fontWeight: '500' }]}>{label}</Text>}
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={c.sub}
        onFocus={(e) => {
          setFocused(true);
          p.onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          p.onBlur?.(e);
        }}
        style={[
          s.input,
          {
            color: c.text,
            backgroundColor: c.bg,
            borderColor: error ? c.danger : focused ? c.primary : c.border,
          },
          p.multiline && { minHeight: inline ? 24 + 48 * fontScale : 88, textAlignVertical: 'top' },
        ]}
        {...p}
      />
      {error ? (
        <Text accessibilityLiveRegion="polite" style={{ color: c.danger, fontSize: 13, lineHeight: 19, marginTop: 6 }}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

// react-native-web drops accessibilityState.selected, so on the web a picked chip sounds like any other button.
export const pressedOnWeb = (on: boolean) => (Platform.OS === 'web' ? { 'aria-pressed': on } : {});

export function Chips<T extends string>({
  options,
  value,
  onChange,
  label,
  labels,
  compact,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  label?: string;
  labels?: Partial<Record<T, string>>;
  compact?: boolean;
}) {
  const { c } = useTheme();
  return (
    <View style={{ marginBottom: space.lg }}>
      {label ? <Text style={[typography.secondary, { color: c.sub, marginBottom: 8, fontWeight: '500' }]}>{label}</Text> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: compact ? 6 : 10 }}>
        {options.map((o) => {
          const sel = o === value;
          return (
            <Pressable
              key={o}
              accessibilityRole="button"
              accessibilityState={{ selected: sel }}
              {...pressedOnWeb(sel)}
              onPress={() => onChange(o)}
              hitSlop={2}
              style={({ pressed }) => [
                s.chip,
                compact && s.compactChip,
                {
                  backgroundColor: sel ? c.primary : c.chip,
                  borderColor: sel ? c.primary : c.border,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}>
              <Text
                style={[
                  typography.body,
                  s.btnText,
                  { color: sel ? c.onPrimary : c.text, fontWeight: sel ? '600' : '500', fontSize: 13 },
                ]}>
                {labels?.[o] ?? o}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint: string; action?: React.ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ alignItems: 'center', padding: space.xxl }}>
      <Text style={[typography.body, { color: c.text, fontWeight: '600', textAlign: 'center' }]}>{title}</Text>
      <Text style={[typography.body, { color: c.sub, marginTop: 10, textAlign: 'center' }]}>{hint}</Text>
      {action ? <View style={{ marginTop: space.md }}>{action}</View> : null}
    </View>
  );
}

export function Banner({ text, tone = 'info', onClose, children }: { text?: string; tone?: 'info' | 'danger' | 'warn'; onClose?: () => void; children?: React.ReactNode }) {
  const { c, isDark } = useTheme();
  const col = tone === 'danger' ? c.danger : tone === 'warn' ? c.warn : c.primary;
  const bg =
    tone === 'danger'
      ? isDark
        ? '#3B1518'
        : '#FEF2F2'
      : tone === 'warn'
        ? isDark
          ? '#3D2808'
          : '#FFFBEB'
        : isDark
          ? '#1E243D'
          : '#EEF2FF';
  return (
    <View accessibilityRole="alert" style={[s.banner, { borderColor: col, backgroundColor: bg }]}>
      {text ? <Text style={[typography.secondary, { color: col, fontWeight: '500' }, onClose && s.bannerText]}>{text}</Text> : null}
      {children}
      {onClose ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={({ pressed }) => [s.bannerClose, { opacity: pressed ? 0.7 : 1 }]}>
          <Text style={{ color: col, fontSize: 14 }}>✕</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function Loading() {
  const { c } = useTheme();
  return (
    <View style={{ padding: space.xl, alignItems: 'center', justifyContent: 'center' }}>
      <ActivityIndicator color={c.primary} size="large" accessibilityLabel="Loading" />
    </View>
  );
}

export function ProgressBar({ pct, label }: { pct: number; label: string }) {
  const { c } = useTheme();
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: pct }}
      style={{ height: 8, borderRadius: 4, backgroundColor: c.chip, overflow: 'hidden' }}>
      <View style={{ width: `${Math.min(100, Math.max(0, pct))}%`, height: '100%', backgroundColor: c.success }} />
    </View>
  );
}

const s = StyleSheet.create({
  keyboard: { flex: 1 },
  // A browser keeps room for the scrollbar, so a short page stands where a long one does.
  page: Platform.OS === 'web' ? ({ scrollbarGutter: 'stable' } as object) : {},
  scroll: { flexGrow: 1, alignItems: 'center' },
  col: { width: '100%', maxWidth: 680, paddingHorizontal: space.lg, paddingTop: space.xl, paddingBottom: space.xl },
  compactCol: { paddingHorizontal: 16, paddingTop: space.lg },
  header: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: space.sm, marginBottom: space.xl },
  h1: typography.pageTitle,
  h1Shrink: { flexShrink: 1 },
  h2: typography.sectionTitle,
  h2Shrink: { flexShrink: 1 },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    minHeight: MIN_TOUCH,
    gap: space.sm,
    marginTop: space.xl,
    marginBottom: space.md,
  },
  foldRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, minHeight: MIN_TOUCH, paddingVertical: space.sm },
  foldValue: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', flexShrink: 1, gap: 10 },
  statTile: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 132,
    gap: 3,
    padding: space.md,
    borderWidth: 1,
    borderRadius: radiusSm,
  },
  noTaps: { pointerEvents: 'none' },
  card: { borderWidth: 1, borderRadius: radius, padding: space.xl, marginBottom: space.lg },
  compactCard: { padding: 16 },
  btn: {
    minHeight: 40,
    minWidth: 40,
    maxWidth: '100%',
    paddingHorizontal: space.xl,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnText: { alignSelf: 'stretch', textAlign: 'center' },
  compactBtn: { paddingHorizontal: 16 },
  compactActionBtn: { minHeight: 40, paddingHorizontal: 12 },
  compactActionText: { fontSize: 14, lineHeight: 20 },
  input: {
    minHeight: MIN_TOUCH,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: space.lg,
    paddingVertical: 11,
    fontFamily: typography.body.fontFamily,
    fontSize: 16,
    lineHeight: 24,
  },
  chip: {
    minHeight: 40,
    maxWidth: '100%',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactChip: { minWidth: 40, paddingHorizontal: 8 },
  banner: { borderWidth: 1, borderRadius: 10, padding: space.lg, marginBottom: space.lg },
  bannerText: { paddingRight: 32 },
  bannerClose: { position: 'absolute', top: 0, right: 0, width: MIN_TOUCH, height: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' },
  toastArea: { position: 'absolute', left: space.lg, right: space.lg, alignItems: 'center' },
  toast: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 6,
  },
  toastRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingStart: 12 },
  toastIcon: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  toastUndo: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7 },
  toastBtn: { minHeight: MIN_TOUCH, minWidth: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' },
  toastTime: { height: 3, transformOrigin: 'left' },
});

/** Two-step destructive action: first press arms it (label changes), second press performs it; disarms after 5s. */
export function ConfirmButton({
  label,
  confirmLabel = 'Tap again to delete',
  onConfirm,
  size = 'default',
  style,
  accessibilityLabel,
}: {
  label: string;
  confirmLabel?: string;
  onConfirm: () => void;
  size?: 'default' | 'compact';
  style?: ViewStyle;
  /** Names the item, so a screen reader says "Delete expense ৳250.00" and not just "Delete". */
  accessibilityLabel?: string;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 5000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <Button
      kind="danger"
      label={armed ? confirmLabel : label}
      accessibilityLabel={accessibilityLabel ? (armed ? `${confirmLabel}: ${accessibilityLabel}` : accessibilityLabel) : undefined}
      onPress={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else setArmed(true);
      }}
      size={size}
      // The longer second name gives way, not the button beside it.
      style={{ minWidth: 96, flexShrink: 1, ...style }}
    />
  );
}

/** Empties as the time to press Undo runs out. Decoration only, so screen readers skip it. */
function ToastTimeLeft({ color }: { color: string }) {
  const [left] = useState(() => new Animated.Value(1));
  useEffect(() => {
    const run = Animated.timing(left, { toValue: 0, duration: TOAST_MS, easing: Easing.linear, useNativeDriver: Platform.OS !== 'web' });
    run.start();
    return () => run.stop();
  }, [left]);
  return (
    <Animated.View
      aria-hidden
      importantForAccessibility="no-hide-descendants"
      style={[s.toastTime, { backgroundColor: color, transform: [{ scaleX: left }] }]}
    />
  );
}

function useKeyboardShown() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setShown(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setShown(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return shown;
}

/** Wraps the tabs in the root layout, so the live region is there once and is announced only once. */
export function ToastHost({ children }: { children: React.ReactNode }) {
  const { c, isDark } = useTheme();
  const { toast, dismissToast } = useApp();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [height, setHeight] = useState(0);
  // The open keyboard covers the message, and the page above it needs all the space there is.
  const keyboardShown = useKeyboardShown();
  // Counts messages, so the same text shown twice still starts a full bar.
  const [shown, setShown] = useState({ toast, count: 0 });
  if (shown.toast !== toast) setShown({ toast, count: shown.count + 1 });
  const shownAt = useRef(0);
  // Before it can be seen or pressed.
  useLayoutEffect(() => { shownAt.current = Date.now(); }, [toast]);
  // The second tap of a double tap on Save can land here and would undo what was just saved.
  const unlessDoubleTap = (press: () => void) => () => { if (!isDoubleTap(shownAt.current)) press(); };
  // Sit just above the tab bar, which grows by the bottom inset on phones with on-screen navigation.
  const tabBar = (width < 420 ? 66 : 62) + insets.bottom;
  // Every saved change can be undone; a message without Undo says something went wrong.
  const failed = !toast?.undo;
  const tone = failed ? c.danger : c.success;
  return (
    <>
      <ToastRoomContext.Provider value={toast && !keyboardShown ? height + 2 * space.sm : 0}>{children}</ToastRoomContext.Provider>
      {toast ? (
        <View pointerEvents="box-none" style={[s.toastArea, { bottom: tabBar + space.sm }]}>
          <View
            onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
            style={[s.toast, { backgroundColor: isDark ? c.chip : c.card, borderColor: isDark ? '#64748B' : '#CBD5E1' }]}
            accessibilityLiveRegion="polite">
            <View style={s.toastRow}>
              <View aria-hidden importantForAccessibility="no-hide-descendants" style={[s.toastIcon, { borderColor: tone }]}>
                <Text maxFontSizeMultiplier={1} style={{ color: tone, fontWeight: '700', fontSize: 13, lineHeight: 18 }}>{failed ? '!' : '✓'}</Text>
              </View>
              <Text style={{ color: c.text, flex: 1, fontSize: 15, lineHeight: 20, paddingVertical: 4 }}>{toast.message}</Text>
              {toast.undo ? (
                <Pressable accessibilityRole="button" onPress={unlessDoubleTap(toast.undo)} style={({ pressed }) => [s.toastBtn, { opacity: pressed ? 0.7 : 1 }]}>
                  <View style={[s.toastUndo, { backgroundColor: c.primary }]}>
                    <Text style={{ color: c.onPrimary, fontWeight: '700', fontSize: 14, lineHeight: 20 }}>Undo</Text>
                  </View>
                </Pressable>
              ) : null}
              <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" onPress={unlessDoubleTap(dismissToast)} style={({ pressed }) => [s.toastBtn, { opacity: pressed ? 0.7 : 1 }]}>
                <Text style={{ color: c.text, fontSize: 14 }}>✕</Text>
              </Pressable>
            </View>
            <ToastTimeLeft key={shown.count} color={failed ? c.danger : c.primary} />
          </View>
        </View>
      ) : null}
    </>
  );
}
