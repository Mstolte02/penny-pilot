import { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { formatTransactionMoney } from '@/components/transaction-review';
import { Radius, Spacing } from '@/constants/theme';
import { formatMoney, monthKey } from '@/domain/mobile-finance';
import { useTheme } from '@/hooks/use-theme';
import { lineMatchesTransaction, type PlanLine, type StoredTransaction } from '@/services/finance-store';

/** Panels stay dark navy in light and dark mode, so their light text always reads. */
const COCKPIT_NAVY = '#1B2742';

export type DetailSection = {
  title: string;
  lines: PlanLine[];
  capacity: number;
};

function monthsBack(count: number) {
  const now = new Date();
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - index, 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  });
}

function dayLabel(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** What is in one budget category: each line's spending and the charges behind it. */
export function CategoryDetailSheet({
  section,
  transactions,
  onClose,
  onEditTransaction,
}: {
  section: DetailSection | null;
  transactions: StoredTransaction[];
  onClose: () => void;
  onEditTransaction: (transaction: StoredTransaction) => void;
}) {
  return (
    <Modal visible={section != null} transparent animationType="fade" onRequestClose={onClose}>
      {section ? (
        <DetailBody section={section} transactions={transactions} onClose={onClose} onEditTransaction={onEditTransaction} />
      ) : null}
    </Modal>
  );
}

function DetailBody({
  section,
  transactions,
  onClose,
  onEditTransaction,
}: {
  section: DetailSection;
  transactions: StoredTransaction[];
  onClose: () => void;
  onEditTransaction: (transaction: StoredTransaction) => void;
}) {
  const theme = useTheme();
  const months = useMemo(() => monthsBack(3), []);
  const [month, setMonth] = useState(months[0]);

  const inSection = useMemo(
    () =>
      transactions
        .filter(
          (row) =>
            row.type === 'expense' &&
            row.source !== 'sample' &&
            monthKey(row.date) === month &&
            (row.category === section.title || section.lines.some((line) => lineMatchesTransaction(row, line)))
        )
        .sort((a, b) => b.date.localeCompare(a.date)),
    [transactions, month, section]
  );

  const spent = inSection.reduce((sum, row) => sum + row.moneyOut, 0);
  const lineSpend = section.lines.map((line) => ({
    line,
    spent: inSection.filter((row) => lineMatchesTransaction(row, line)).reduce((sum, row) => sum + row.moneyOut, 0),
  }));
  const monthName = (key: string) =>
    new Date(`${key}-15T12:00:00`).toLocaleDateString('en-US', { month: 'short' });

  return (
    <View style={styles.overlay}>
      <View style={[styles.sheet, { backgroundColor: theme.backgroundElement, borderColor: theme.borderStrong }]}>
        <View style={styles.header}>
          <View style={styles.flex}>
            <ThemedText type="section">{section.title}</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {formatMoney(spent)} spent
              {month === months[0] && section.capacity > 0 ? ` of ${formatMoney(section.capacity)}` : ''}
            </ThemedText>
          </View>
          <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close">
            <ThemedText type="smallBold" themeColor="textSecondary" style={styles.close}>
              ✕
            </ThemedText>
          </Pressable>
        </View>

        <View style={[styles.months, { borderColor: theme.border }]}>
          {months.map((key) => (
            <Pressable
              key={key}
              onPress={() => setMonth(key)}
              style={[styles.monthTab, key === month && { backgroundColor: COCKPIT_NAVY }]}>
              <ThemedText type="smallBold" style={{ color: key === month ? theme.stitch : theme.textSecondary }}>
                {monthName(key)}
              </ThemedText>
            </Pressable>
          ))}
        </View>

        <ScrollView contentContainerStyle={styles.body}>
          {lineSpend.length > 0 ? (
            <View style={[styles.box, { borderColor: theme.border }]}>
              {lineSpend.map(({ line, spent: lineSpent }, index) => {
                const fraction = line.amount > 0 ? Math.min(lineSpent / line.amount, 1) : 0;
                const over = line.amount > 0 && lineSpent > line.amount;
                return (
                  <View
                    key={line.id}
                    style={[styles.lineRow, index > 0 && { borderTopColor: theme.border, borderTopWidth: 1 }]}>
                    <View style={styles.lineTop}>
                      <ThemedText type="smallBold" style={styles.flex} numberOfLines={1}>
                        {line.name}
                      </ThemedText>
                      <ThemedText type="small" themeColor={over ? 'danger' : 'textSecondary'}>
                        {formatMoney(lineSpent)} / {formatMoney(line.amount)}
                      </ThemedText>
                    </View>
                    <View style={[styles.track, { backgroundColor: theme.backgroundSelected }]}>
                      <View
                        style={[
                          styles.fill,
                          { width: `${Math.round(fraction * 100)}%`, backgroundColor: over ? theme.danger : theme.brass },
                        ]}
                      />
                    </View>
                  </View>
                );
              })}
            </View>
          ) : null}

          <ThemedText type="small" style={{ color: theme.leather }}>
            {inSection.length} {inSection.length === 1 ? 'charge' : 'charges'} · tap one to change its category
          </ThemedText>
          {inSection.length === 0 ? (
            <ThemedText type="small" themeColor="textSecondary">
              Nothing here in {monthName(month)}.
            </ThemedText>
          ) : (
            <View style={[styles.box, { borderColor: theme.border }]}>
              {inSection.map((row, index) => (
                <Pressable
                  key={row.id}
                  onPress={() => onEditTransaction(row)}
                  style={({ pressed }) => [
                    styles.chargeRow,
                    index > 0 && { borderTopColor: theme.border, borderTopWidth: 1 },
                    pressed && { opacity: 0.7 },
                  ]}>
                  <View style={styles.flex}>
                    <ThemedText type="smallBold" numberOfLines={1}>
                      {row.item}
                    </ThemedText>
                    <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                      {dayLabel(row.date)}
                      {row.subcategory ? ` · ${row.subcategory}` : ''}
                    </ThemedText>
                  </View>
                  <ThemedText type="smallBold">{formatTransactionMoney(Math.abs(row.amount))}</ThemedText>
                </Pressable>
              ))}
            </View>
          )}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(30, 24, 18, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.three,
  },
  sheet: {
    width: '100%',
    maxWidth: 560,
    maxHeight: '88%',
    borderWidth: 1,
    borderRadius: Radius.card,
    padding: Spacing.four,
    gap: Spacing.three,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  flex: {
    flex: 1,
  },
  close: {
    fontSize: 17,
  },
  months: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: Radius.card,
    padding: 3,
    gap: 3,
  },
  monthTab: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: Spacing.one,
    borderRadius: Radius.card,
  },
  body: {
    gap: Spacing.two,
  },
  box: {
    borderWidth: 1,
    borderRadius: Radius.card,
  },
  lineRow: {
    padding: Spacing.three,
    gap: Spacing.one,
  },
  lineTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  track: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  fill: {
    height: 6,
    borderRadius: 3,
  },
  chargeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    padding: Spacing.three,
  },
});
