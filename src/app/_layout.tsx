import { useEffect, useMemo, useState } from 'react';
import { Tabs, useIsFocused } from 'expo-router';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { Animated, Image, Linking, Platform, Pressable, StyleSheet, View, useColorScheme, useWindowDimensions } from 'react-native';
import { Text } from '../ui/Text';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppProvider, RestWhileHidden, useApp } from '../state/AppProvider';
import { ToastHost } from '../ui/components';
import { type as typography, useTheme } from '../ui/theme';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { ReminderSync } from '../ui/Reminders';
import { AutoBackup } from '../ui/AutoBackup';
import { markSplashGone } from '../ui/splashGone';
import { useRestartOnNewTimeZone } from '../ui/timeZone';

export { ErrorBoundary };

// The logo stays up until fonts and saved data are ready, so the app opens straight onto real content.
// The time limit keeps a failed start from hiding behind the logo.
const SPLASH_LIMIT_MS = 5000;
// Android removes its splash window a little after hide(); the cover has to outlast that.
const SPLASH_HANDOVER_MS = 1000;
void SplashScreen.preventAutoHideAsync().catch(() => {});
SplashScreen.setOptions({ duration: 0 });

// A copy of the native splash drawn by the app itself. Android can show one app frame while it hands
// the splash over; with this cover in place that frame looks the same, so there is no flash.
function SplashCover({ fontsReady }: { fontsReady: boolean }) {
  const { status } = useApp();
  const dark = useColorScheme() === 'dark';
  const [opacity] = useState(() => new Animated.Value(1));
  const [logoShown, setLogoShown] = useState(false);
  const [handedOver, setHandedOver] = useState(false);
  const [late, setLate] = useState(false);
  const [gone, setGone] = useState(Platform.OS === 'web');
  const ready = late || (fontsReady && status === 'ready' && handedOver);
  useEffect(() => {
    if (!logoShown) return;
    SplashScreen.hide();
    const t = setTimeout(() => setHandedOver(true), SPLASH_HANDOVER_MS);
    return () => clearTimeout(t);
  }, [logoShown]);
  useEffect(() => {
    const limit = setTimeout(() => {
      SplashScreen.hide();
      setLate(true);
    }, SPLASH_LIMIT_MS);
    return () => clearTimeout(limit);
  }, []);
  useEffect(() => {
    if (!ready || gone) return;
    Animated.timing(opacity, { toValue: 0, duration: 250, useNativeDriver: true }).start(() => setGone(true));
  }, [ready, gone, opacity]);
  useEffect(() => { if (gone) markSplashGone(); }, [gone]);
  if (gone) return null;
  return (
    <Animated.View
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[StyleSheet.absoluteFill, { opacity, backgroundColor: dark ? '#0F172A' : '#312E81', alignItems: 'center', justifyContent: 'center' }]}>
      <StatusBar style="light" />
      <Image
        source={require('../../assets/splash-icon.png')}
        style={{ width: 200, height: 200 }}
        fadeDuration={0}
        onLoadEnd={() => setLogoShown(true)}
      />
    </Animated.View>
  );
}

function TabIcon({ glyph, color }: { glyph: string; color: import('react-native').ColorValue }) {
  // The tab's own label is read out; the symbol is decoration and must not be read as well.
  return (
    <Text
      style={[typography.button, { fontSize: 20, lineHeight: 24, color }]}
      accessible={false}
      aria-hidden
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden>
      {glyph}
    </Text>
  );
}
const icon = (glyph: string) => function Icon({ color }: { color: import('react-native').ColorValue }) { return <TabIcon glyph={glyph} color={color} />; };

// Five labels share the bar, so they stop growing at 1.3x text size; larger cut them to "Mone..".
function TabLabel({ children, color, compact, beside }: { children: string; color: import('react-native').ColorValue; compact: boolean; beside: boolean }) {
  return (
    <Text
      numberOfLines={1}
      maxFontSizeMultiplier={1.3}
      style={[typography.button, { fontSize: compact ? 10 : 12, lineHeight: compact ? 15 : 18, marginStart: beside ? 5 : 0, color }]}>
      {children}
    </Text>
  );
}

// Set only for hosted test builds so nobody mistakes the preview for a release.
const previewLabel = Platform.OS === 'web' ? (process.env.EXPO_PUBLIC_PREVIEW_LABEL ?? '').trim() : '';
const previewApkUrl = Platform.OS === 'web' ? (process.env.EXPO_PUBLIC_PREVIEW_APK_URL ?? '').trim() : '';

function PreviewStrip() {
  const { c } = useTheme();
  if (!previewLabel) return null;
  return (
    <View style={{ backgroundColor: c.chip, borderBottomColor: c.warn, borderBottomWidth: 1, paddingHorizontal: 16, paddingVertical: 6, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: 12, rowGap: 6 }}>
      <Text style={[typography.caption, { color: c.text, textAlign: 'center' }]}>{previewLabel}</Text>
      {previewApkUrl ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Download the Android APK"
          onPress={() => { void Linking.openURL(previewApkUrl); }}
          style={{ backgroundColor: c.primary, borderRadius: 999, paddingHorizontal: 14, minHeight: 32, justifyContent: 'center' }}
        >
          <Text style={[typography.caption, { color: c.onPrimary, fontWeight: '700' }]}>Download APK</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function TabScreen({ children }: { children: React.ReactNode }) {
  return <RestWhileHidden hidden={!useIsFocused()}>{children}</RestWhileHidden>;
}

function Shell() {
  const { c, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const compact = width < 420;
  useRestartOnNewTimeZone();
  // Kept as it is while only the data changes; a new one would draw every opened tab again.
  const tabs = useMemo(() => (
    <Tabs screenLayout={({ children }) => <TabScreen>{children}</TabScreen>} screenOptions={{
      headerShown: false,
      tabBarActiveTintColor: c.primary,
      tabBarInactiveTintColor: c.sub,
      tabBarStyle: {
        backgroundColor: c.card,
        borderTopColor: c.border,
        borderTopWidth: 1,
        minHeight: (compact ? 66 : 62) + insets.bottom,
        height: compact ? 66 : undefined,
        paddingBottom: (compact ? 3 : 6) + insets.bottom,
        paddingTop: compact ? 3 : 6,
      },
      tabBarLabel: ({ children, color, position }) => <TabLabel color={color} compact={compact} beside={position === 'beside-icon'}>{children}</TabLabel>,
    }}>
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: icon('⌂') }} />
      <Tabs.Screen name="tasks" options={{ title: 'Tasks', tabBarIcon: icon('✓') }} />
      <Tabs.Screen name="money" options={{ title: 'Money', tabBarIcon: icon('৳') }} />
      <Tabs.Screen name="cycle" options={{ title: 'Cycle', tabBarIcon: icon('↻') }} />
      <Tabs.Screen name="settings" options={{ title: 'Settings', tabBarIcon: icon('⚙') }} />
    </Tabs>
  ), [c, compact, insets.bottom]);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <PreviewStrip />
      <ReminderSync />
      <AutoBackup />
      <ToastHost>
        {tabs}
      </ToastHost>
    </View>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    'Noto Serif Bengali': require('../../assets/fonts/NotoSerifBengali.ttf'),
  });
  const fontsReady = fontsLoaded || !!fontError;

  return (
    <SafeAreaProvider>
      <AppProvider>
        {fontsReady ? <Shell /> : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F8FAFC' }}>
            <Text style={[typography.pageTitle, { color: '#0F172A' }]}>Personal Assistant</Text>
          </View>
        )}
        <SplashCover fontsReady={fontsReady} />
      </AppProvider>
    </SafeAreaProvider>
  );
}
