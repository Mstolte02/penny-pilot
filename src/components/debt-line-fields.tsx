import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { debtCostLabel, debtCostTag, isDebtLine, normalizePlanLineDebt } from '@/domain/obligations';
import { useTheme } from '@/hooks/use-theme';

function parseMoney(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed.replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(parsed)) return null;
  return Math.max(0, parsed);
}

function parseApr(raw: string): number | null {
  const money = parseMoney(raw);
  return money == null ? null : Math.min(100, money);
}

/**
 * Optional balance and APR for a debt plan line. Other lines render nothing,
 * so housing and groceries stay as they were.
 */
export function DebtLineFields({
  line,
  savingsApyPct,
  onChange,
}: {
  line: { name: string; section: string; balance?: number | null; apr?: number | null };
  savingsApyPct: number;
  onChange: (patch: { balance: number | null; apr: number | null }) => void;
}) {
  const theme = useTheme();
  const debt = normalizePlanLineDebt(line);
  const [balanceDraft, setBalanceDraft] = useState<string | null>(null);
  const [aprDraft, setAprDraft] = useState<string | null>(null);
  if (!isDebtLine(line)) return null;

  const tag = debtCostTag({ name: line.name, aprPct: debt.apr, savingsApyPct });
  const tagColor = tag === 'high-apr' ? theme.warning : tag === 'manageable' ? theme.success : theme.textSecondary;
  const balanceText = balanceDraft ?? (debt.balance == null ? '' : String(debt.balance));
  const aprText = aprDraft ?? (debt.apr == null ? '' : String(debt.apr));

  const commit = (nextBalance: string, nextApr: string) => {
    onChange({ balance: parseMoney(nextBalance), apr: parseApr(nextApr) });
  };

  return (
    <View style={styles.wrap}>
      <ThemedText type="smallBold" style={{ color: tagColor }}>
        {debtCostLabel(tag)}
      </ThemedText>
      <View style={styles.row}>
        <View style={styles.field}>
          <ThemedText type="small" themeColor="textSecondary">
            Balance
          </ThemedText>
          <TextInput
            accessibilityLabel={`Balance for ${line.name}`}
            value={balanceText}
            onChangeText={(raw) => {
              setBalanceDraft(raw);
              commit(raw, aprText);
            }}
            onFocus={() => setBalanceDraft(balanceText)}
            onBlur={() => setBalanceDraft(null)}
            keyboardType="decimal-pad"
            placeholder="Optional"
            placeholderTextColor={theme.textSecondary}
            style={[
              styles.input,
              { color: theme.text, borderColor: theme.border, backgroundColor: theme.background },
            ]}
          />
        </View>
        <View style={styles.field}>
          <ThemedText type="small" themeColor="textSecondary">
            APR %
          </ThemedText>
          <TextInput
            accessibilityLabel={`APR for ${line.name}`}
            value={aprText}
            onChangeText={(raw) => {
              setAprDraft(raw);
              commit(balanceText, raw);
            }}
            onFocus={() => setAprDraft(aprText)}
            onBlur={() => setAprDraft(null)}
            keyboardType="decimal-pad"
            placeholder="Optional"
            placeholderTextColor={theme.textSecondary}
            style={[
              styles.input,
              { color: theme.text, borderColor: theme.border, backgroundColor: theme.background },
            ]}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: Spacing.one,
  },
  row: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  field: {
    flex: 1,
    gap: Spacing.one,
  },
  input: {
    borderWidth: 1,
    borderRadius: Radius.control,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
});
