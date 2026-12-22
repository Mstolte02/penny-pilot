import '@/polyfills';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Fraunces_600SemiBold } from '@expo-google-fonts/fraunces/600SemiBold';
import { Fraunces_700Bold } from '@expo-google-fonts/fraunces/700Bold';
import { Fraunces_800ExtraBold } from '@expo-google-fonts/fraunces/800ExtraBold';
import { Fraunces_900Black } from '@expo-google-fonts/fraunces/900Black';
import { Nunito_500Medium } from '@expo-google-fonts/nunito/500Medium';
import { Nunito_600SemiBold } from '@expo-google-fonts/nunito/600SemiBold';
import { Nunito_700Bold } from '@expo-google-fonts/nunito/700Bold';
import { Nunito_800ExtraBold } from '@expo-google-fonts/nunito/800ExtraBold';
import { Nunito_900Black } from '@expo-google-fonts/nunito/900Black';
import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, ThemeProvider, usePathname, type ErrorBoundaryProps } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { Landing } from '@/components/landing';
import { StatusBar } from 'expo-status-bar';

import AppTabs from '@/components/app-tabs';
import { ConsentGate } from '@/components/consent-gate';
import { SETUP_COMPLETE_KEY } from '@/constants/penny-voice';
import { Colors } from '@/constants/theme';
import { useConsent } from '@/hooks/use-consent';
import { ThemePreferenceProvider, useThemePreference } from '@/hooks/theme-preference';
import { FinanceProvider } from '@/services/finance-store';
import { currentNhostUserId, hydrateNhostSession } from '@/services/nhost-client';

function navigationTheme(scheme: 'light' | 'dark') {
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const palette = Colors[scheme];

  return {
    ...base,
    colors: {
      ...base.colors,
      primary: palette.primary,
      background: palette.background,
      card: palette.backgroundElement,
      text: palette.text,
      border: palette.border,
      notification: palette.danger,
    },
    fonts: {
      ...base.fonts,
      regular: { ...base.fonts.regular, fontFamily: 'Nunito_500Medium' },
      medium: { ...base.fonts.medium, fontFamily: 'Nunito_600SemiBold' },
      bold: { ...base.fonts.bold, fontFamily: 'Nunito_800ExtraBold' },
      heavy: { ...base.fonts.heavy, fontFamily: 'Nunito_900Black' },
    },
  };
}

/**
 * Shown when a screen fails to draw. It uses no app theme or store, because either
 * could be what failed. The code line is for a beta tester's screenshot.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <View style={{ flex: 1, justifyContent: 'center', gap: 16, padding: 24, backgroundColor: '#F3EBDD' }}>
      <Text accessibilityRole="header" style={{ fontSize: 24, fontWeight: '700', color: '#1B2742' }}>
        Penny hit a problem
      </Text>
      <Text style={{ fontSize: 16, lineHeight: 23, color: '#1B2742' }}>
        Tap Try again. If this comes back, send a screenshot of this page through TestFlight.
      </Text>
      <Text selectable style={{ fontSize: 13, color: '#5B5548' }}>
        {Constants.expoConfig?.version ?? ''} · {error.name}: {error.message.slice(0, 200)}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => void retry()}
        style={{ backgroundColor: '#1B2742', borderRadius: 4, padding: 16, alignItems: 'center' }}>
        <Text style={{ color: '#F3EBDD', fontSize: 16, fontWeight: '700' }}>Try again</Text>
      </Pressable>
    </View>
  );
}

const pageNames: Record<string, string> = {
  '/': 'Today', '/setup': 'Set up your budget', '/transactions': 'Bills', '/logbook': 'Reports',
  '/auth': 'Settings', '/budget': 'Month', '/afford': 'Purchase check', '/hangar': 'Tools',
};

function ThemedNavigation() {
  const path = usePathname();
  useEffect(() => {
    if (Platform.OS === 'web') document.title = (pageNames[path] ?? 'Budget') + ' | Penny Pilot';
  }, [path]);
  const { scheme } = useThemePreference();
  const { status } = useConsent();
  const [setupComplete, setSetupComplete] = useState<boolean | null>(null);

  useEffect(() => {
    AsyncStorage.getItem(SETUP_COMPLETE_KEY)
      .then((value) => setSetupComplete(Boolean(value)))
      .catch(() => setSetupComplete(false));
  }, []);

  // First run records consent on the sign-in screen. Someone who already finished
  // setup still has to accept a new consent version before the app opens.
  const reconsent = status === 'needed' && setupComplete === true;
  const waiting = status === 'loading' || setupComplete === null;

  return (
    <ThemeProvider value={navigationTheme(scheme)}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      {waiting ? null : reconsent ? (
        <ConsentGate>
          <AppTabs />
        </ConsentGate>
      ) : (
        <AppTabs />
      )}
    </ThemeProvider>
  );
}

export default function TabLayout() {
  const [sessionReady, setSessionReady] = useState(false);
  const [landing, setLanding] = useState(false);
  // The flight-deck type pair (Nunito + Fraunces). Render nothing until it loads so
  // no screen flashes in a fallback face.
  const [fontsLoaded, fontError] = useFonts({
    Fraunces_600SemiBold,
    Fraunces_700Bold,
    Fraunces_800ExtraBold,
    Fraunces_900Black,
    Nunito_500Medium,
    Nunito_600SemiBold,
    Nunito_700Bold,
    Nunito_800ExtraBold,
    Nunito_900Black,
  });

  useEffect(() => {
    // Only intercept a fresh web visit. Never interrupt OAuth, native links or returning users.
    void hydrateNhostSession().catch(() => {}).then(async () => {
      if (Platform.OS === 'web' && window.location.pathname === '/' && !currentNhostUserId()
          && !new URLSearchParams(window.location.search).has('code') && !window.location.hash) {
        const setup = await AsyncStorage.getItem(SETUP_COMPLETE_KEY).catch(() => null);
        setLanding(!setup);
      }
      setSessionReady(true);
    });
  }, []);

  if (!fontsLoaded && !fontError) return null;
  if (!sessionReady) return null;
  if (landing) return <Landing />;

  return (
    <ThemePreferenceProvider>
      <FinanceProvider>
        <ThemedNavigation />
      </FinanceProvider>
    </ThemePreferenceProvider>
  );
}
