import { StyleSheet, View } from 'react-native';

import { ToggleChip } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { lifetimeCopy } from '@/constants/penny-voice';
import { Spacing } from '@/constants/theme';
import type { SpreadMonths, SpreadOption } from '@/domain/lifetime-utility';
import { formatMoney } from '@/domain/mobile-finance';

/** Monthly slices of a purchase that does not fit in one month. */
export function SpreadItOptions({
  options,
  selected,
  onSelect,
}: {
  options: SpreadOption[];
  selected: SpreadMonths | null;
  onSelect: (months: SpreadMonths) => void;
}) {
  const chosen = options.find((option) => option.months === selected) ?? null;

  return (
    <View style={styles.block}>
      <ThemedText type="smallBold">Spread it</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {lifetimeCopy.spreadPrompt}
      </ThemedText>
      <View style={styles.chips}>
        {options.map((option) => (
          <ToggleChip
            key={option.months}
            label={`${option.months} mo · ${formatMoney(option.monthlySlice)}`}
            selected={selected === option.months}
            onPress={() => onSelect(option.months)}
          />
        ))}
      </View>
      {chosen ? (
        <ThemedText type="small" themeColor="textSecondary">
          {chosen.note}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    gap: Spacing.two,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
});
