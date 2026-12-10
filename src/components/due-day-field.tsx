import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** Confirms the day of the month a fixed bill is due. Blank stays unknown. */
export function DueDayField({
  name,
  value,
  onChange,
}: {
  name: string;
  value: number | null | undefined;
  onChange: (day: number | null) => void;
}) {
  const theme = useTheme();
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? (value ? String(value) : '');

  return (
    <View style={styles.row}>
      <ThemedText type="small" themeColor="textSecondary">
        Due day
      </ThemedText>
      <TextInput
        accessibilityLabel={`Due day for ${name}`}
        value={text}
        onChangeText={setDraft}
        onFocus={() => setDraft(text)}
        onBlur={() => {
          const parsed = Number(text.replace(/[^0-9]/g, ''));
          if (!text.trim() || !Number.isFinite(parsed) || parsed < 1 || parsed > 31) {
            onChange(null);
          } else {
            onChange(Math.round(parsed));
          }
          setDraft(null);
        }}
        keyboardType="number-pad"
        placeholder="Unknown"
        placeholderTextColor={theme.textSecondary}
        style={[
          styles.input,
          { color: theme.text, borderColor: theme.border, backgroundColor: theme.background },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  input: {
    width: 96,
    borderWidth: 1,
    borderRadius: Radius.control,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
});
