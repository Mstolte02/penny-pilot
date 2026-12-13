import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { Animated, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PennyBadge } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import type { HangarTileState, HangarToolId } from '@/domain/hangar-tools';
import { useReducedMotion } from '@/hooks/use-reduced-motion';
import { useTheme } from '@/hooks/use-theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

/** What each tool is for, in one short line, and the icon on its brass ring. */
const TOOL_INFO: Record<HangarToolId, { icon: IconName; blurb: string }> = {
  retirement: { icon: 'trending-up-outline', blurb: 'See if your saving keeps pace with retirement.' },
  debt: { icon: 'card-outline', blurb: 'Pick an order to pay balances down.' },
  goals: { icon: 'flag-outline', blurb: 'Save toward a date and an amount.' },
  styles: { icon: 'grid-outline', blurb: '50/30/20, zero-based or envelopes.' },
  'net-worth': { icon: 'stats-chart-outline', blurb: 'Your accounts added up, month by month.' },
  'extra-dollar': { icon: 'scale-outline', blurb: 'Pay down a balance or keep the cash?' },
  shared: { icon: 'people-outline', blurb: 'One budget for two people.' },
};

export type FlightBagLink = {
  id: string;
  label: string;
  icon: IconName;
  onPress: () => void;
};

type FlightBagMenuProps = {
  visible: boolean;
  onClose: () => void;
  tiles: HangarTileState[];
  /** Opens a tool that is on, or its short setup when it is off. */
  onOpenTool: (id: HangarToolId) => void;
  /** Rows under the tools, for example Settings and Run setup again. */
  links?: FlightBagLink[];
};

/**
 * The menu as a flight bag: a sheet that slides up from the bottom, in thumb reach.
 * Tools that are on come first, then tools to add, then what is coming later.
 * Rows, not a tile grid, so each tool gets one clear line about what it does.
 */
export function FlightBagMenu({ visible, onClose, tiles, onOpenTool, links = [] }: FlightBagMenuProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const [slide] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!visible) {
      slide.setValue(0);
      return;
    }
    if (reducedMotion) {
      slide.setValue(1);
      return;
    }
    const animation = Animated.spring(slide, { toValue: 1, friction: 9, tension: 80, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [reducedMotion, slide, visible]);

  const onBoard = tiles.filter((tile) => tile.state === 'active');
  const toAdd = tiles.filter((tile) => tile.state === 'off');
  const later = tiles.filter((tile) => tile.state === 'later');

  const choose = (id: HangarToolId) => {
    onClose();
    onOpenTool(id);
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable accessibilityLabel="Close menu" style={styles.scrim} onPress={onClose} />
      <Animated.View
        style={[
          styles.sheet,
          {
            backgroundColor: theme.background,
            borderColor: theme.plateEdge,
            paddingBottom: insets.bottom + Spacing.three,
            transform: [{ translateY: slide.interpolate({ inputRange: [0, 1], outputRange: [480, 0] }) }],
          },
        ]}>
        {/* The leather strap across the top of the bag doubles as the drag-handle cue. */}
        <View style={[styles.strap, { backgroundColor: theme.leather, borderColor: theme.leatherDark }]}>
          <View style={[styles.stitch, { borderColor: theme.brass }]} />
        </View>

        <View style={styles.header}>
          <PennyBadge size={40} />
          <View style={styles.headerText}>
            <ThemedText type="section" style={{ color: theme.navy }}>
              Flight bag
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Your tools. Add one when you need it.
            </ThemedText>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Close menu" hitSlop={10} onPress={onClose}>
            <Ionicons name="close" size={24} color={theme.navy} />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
          {onBoard.length > 0 ? (
            <Section title="On board">
              {onBoard.map((tile) => (
                <ToolRow key={tile.id} tile={tile} action="open" onPress={() => choose(tile.id)} />
              ))}
            </Section>
          ) : null}

          {toAdd.length > 0 ? (
            <Section title="Add to Penny">
              {toAdd.map((tile) => (
                <ToolRow key={tile.id} tile={tile} action="add" onPress={() => choose(tile.id)} />
              ))}
            </Section>
          ) : null}

          {later.length > 0 ? (
            <ThemedText type="small" themeColor="textSecondary" style={styles.later}>
              Coming later: {later.map((tile) => tile.name).join(', ')}
            </ThemedText>
          ) : null}

          {links.length > 0 ? (
            <View style={[styles.links, { borderColor: theme.border }]}>
              {links.map((link) => (
                <Pressable
                  key={link.id}
                  accessibilityRole="button"
                  onPress={() => {
                    onClose();
                    link.onPress();
                  }}
                  style={({ pressed }) => [styles.linkRow, { opacity: pressed ? 0.6 : 1 }]}>
                  <Ionicons name={link.icon} size={20} color={theme.textSecondary} />
                  <ThemedText style={styles.grow}>{link.label}</ThemedText>
                  <Ionicons name="chevron-forward" size={18} color={theme.textSecondary} />
                </Pressable>
              ))}
            </View>
          ) : null}
        </ScrollView>
      </Animated.View>
    </Modal>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={styles.section}>
      <ThemedText type="smallBold" style={[styles.sectionTitle, { color: theme.leather }]}>
        {title.toUpperCase()}
      </ThemedText>
      <View style={[styles.panel, { backgroundColor: theme.backgroundElement, borderColor: theme.plateEdge }]}>
        {children}
      </View>
    </View>
  );
}

function ToolRow({
  tile,
  action,
  onPress,
}: {
  tile: HangarTileState;
  action: 'open' | 'add';
  onPress: () => void;
}) {
  const theme = useTheme();
  const info = TOOL_INFO[tile.id];
  const on = action === 'open';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={on ? `Open ${tile.name}` : `Add ${tile.name}`}
      onPress={onPress}
      style={({ pressed }) => [styles.toolRow, { borderColor: theme.border, opacity: pressed ? 0.6 : 1 }]}>
      <View
        style={[
          styles.medallion,
          {
            borderColor: on ? theme.brass : theme.plateEdge,
            backgroundColor: on ? theme.navy : 'transparent',
          },
        ]}>
        <Ionicons name={info.icon} size={18} color={on ? theme.brass : theme.textSecondary} />
      </View>
      <View style={styles.grow}>
        <View style={styles.nameLine}>
          <ThemedText type="smallBold">{tile.name}</ThemedText>
          {tile.suggested ? (
            <ThemedText type="small" style={{ color: theme.primary }}>
              · Suggested
            </ThemedText>
          ) : null}
        </View>
        <ThemedText type="small" themeColor="textSecondary">
          {info.blurb}
        </ThemedText>
      </View>
      {on ? (
        <Ionicons name="chevron-forward" size={18} color={theme.textSecondary} />
      ) : (
        <ThemedText type="smallBold" style={{ color: theme.primary }}>
          Add
        </ThemedText>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  scrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(16, 20, 32, 0.45)',
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '85%',
    borderTopLeftRadius: Radius.control * 2,
    borderTopRightRadius: Radius.control * 2,
    borderWidth: 1,
    borderBottomWidth: 0,
    overflow: 'hidden',
  },
  strap: {
    height: 14,
    borderBottomWidth: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.three,
  },
  stitch: {
    borderTopWidth: 1,
    borderStyle: 'dashed',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.three,
    paddingBottom: Spacing.two,
  },
  headerText: {
    flex: 1,
  },
  body: {
    paddingHorizontal: Spacing.four,
    paddingBottom: Spacing.three,
    gap: Spacing.four,
  },
  section: {
    gap: Spacing.two,
  },
  sectionTitle: {
    letterSpacing: 1.2,
  },
  panel: {
    borderWidth: 1,
    borderRadius: Radius.control,
    paddingHorizontal: Spacing.three,
  },
  toolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.three,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  medallion: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grow: {
    flex: 1,
  },
  nameLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.one,
  },
  later: {
    textAlign: 'center',
  },
  links: {
    borderTopWidth: 1,
    paddingTop: Spacing.two,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.three,
  },
});
