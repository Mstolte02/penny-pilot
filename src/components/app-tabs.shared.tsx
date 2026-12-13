import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import {
  Tabs,
  TabList,
  TabTrigger,
  TabSlot,
  TabTriggerSlotProps,
  TabListProps,
} from 'expo-router/ui';
import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from './themed-text';

import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { listenForReminderOpens } from '@/services/local-reminders';

type IoniconName = ComponentProps<typeof Ionicons>['name'];

/**
 * Bottom tab bar: Today, Month, and Bills. Icons pair an outline (resting) with a
 * filled variant (active). Settings live behind the gear, not in the bar.
 * Purchase check, the old report, and the Hangar stay reachable without a tab.
 */
export default function AppTabs() {
  const router = useRouter();
  useEffect(() => listenForReminderOpens((path) => router.push(path)), [router]);

  return (
    <Tabs>
      <TabSlot style={{ height: '100%' }} />
      <TabList asChild>
        <TabBar>
          <TabTrigger name="index" href="/" asChild>
            <TabButton icon="today" label="Today" />
          </TabTrigger>
          <TabTrigger name="budget" href="/budget" asChild>
            <TabButton icon="calendar" label="Month" />
          </TabTrigger>
          <TabTrigger name="transactions" href="/transactions" asChild>
            <TabButton icon="receipt" label="Bills" />
          </TabTrigger>

          {/* Reachable routes without a tab of their own. */}
          <TabTrigger name="afford" href="/afford" asChild>
            <View style={styles.hiddenTab} />
          </TabTrigger>
          <TabTrigger name="logbook" href="/logbook" asChild>
            <View style={styles.hiddenTab} />
          </TabTrigger>
          <TabTrigger name="hangar" href="/hangar" asChild>
            <View style={styles.hiddenTab} />
          </TabTrigger>
          <TabTrigger name="setup" href="/setup" asChild>
            <View style={styles.hiddenTab} />
          </TabTrigger>
          <TabTrigger name="auth" href="/auth" asChild>
            <View style={styles.hiddenTab} />
          </TabTrigger>
          <TabTrigger name="authCallback" href="/auth/callback" asChild>
            <View style={styles.hiddenTab} />
          </TabTrigger>
          <TabTrigger name="plaidOauth" href="/plaid/oauth" asChild>
            <View style={styles.hiddenTab} />
          </TabTrigger>
        </TabBar>
      </TabList>
    </Tabs>
  );
}

function TabButton({
  icon,
  label,
  isFocused,
  ...props
}: TabTriggerSlotProps & { icon: string; label: string }) {
  const theme = useTheme();
  const labelSize = 12;
  const iconName = (isFocused ? icon : `${icon}-outline`) as IoniconName;

  return (
    <Pressable
      {...props}
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.tabButton,
        isFocused && {
          backgroundColor: theme.backgroundSelected,
          borderColor: theme.borderStrong,
          borderBottomColor: theme.plateEdge,
        },
        pressed && styles.pressed,
      ]}>
      <View
        style={[
          styles.iconTile,
          isFocused
            ? { backgroundColor: theme.primary, borderColor: theme.brass }
            : { backgroundColor: 'transparent', borderColor: 'transparent' },
        ]}>
        <Ionicons name={iconName} size={18} color={isFocused ? '#FFFFFF' : theme.textSecondary} />
      </View>
      <ThemedText
        type="smallBold"
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.72}
        style={{ color: isFocused ? theme.primary : theme.textSecondary, fontSize: labelSize, fontWeight: 800 }}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

/** Docked paper tab bar with a leather edge on top (the web app's mobile tab bar). */
function TabBar(props: TabListProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  return (
    <View
      {...props}
      style={[
        styles.tabBarContainer,
        {
          backgroundColor: theme.backgroundElement,
          borderTopColor: theme.leather,
          paddingBottom: Math.max(insets.bottom, Spacing.two),
        },
      ]}>
      <View style={styles.tabBarInner}>{props.children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  tabBarContainer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    borderTopWidth: 3,
    paddingTop: Spacing.one + 2,
    shadowColor: '#3C230F',
    shadowOpacity: 0.16,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: -4 },
    elevation: 8,
  },
  tabBarInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    maxWidth: MaxContentWidth,
    paddingHorizontal: Spacing.two,
    gap: Spacing.one,
  },
  tabButton: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    minHeight: 54,
    borderWidth: 1,
    borderBottomWidth: 3,
    borderColor: 'transparent',
    borderRadius: Radius.control,
    paddingVertical: Spacing.one,
  },
  iconTile: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.75,
  },
  hiddenTab: {
    display: 'none',
  },
});
