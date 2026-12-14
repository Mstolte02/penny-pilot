import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { formatMoney } from '@/domain/mobile-finance';
import { useTheme } from '@/hooks/use-theme';
import type { StoredTransaction } from '@/services/finance-store';

export type ChargeHistory = {
  title: string;
  subtitle?: string;
  rows: StoredTransaction[];
};

const COCKPIT_NAVY = '#1B2742';

function monthLabel(key: string) {
  return new Date(`${key}-15T12:00:00`).toLocaleDateString('en-US', { month: 'short' });
}

/** Past charges for one bill or subscription: a year of months at a glance, then every charge. */
export function ChargeHistorySheet({ history, onClose }: { history: ChargeHistory | null; onClose: () => void }) {
  const theme = useTheme();
  const rows = [...(history?.rows ?? [])].sort((a, b) => b.date.localeCompare(a.date));
  const now = new Date();
  const months = Array.from({ length: 12 }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - 11 + index, 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  });
  const byMonth = months.map((key) => ({
    key,
    total: rows.filter((row) => row.date.slice(0, 7) === key).reduce((sum, row) => sum + Math.abs(row.amount), 0),
  }));
  const max = Math.max(1, ...byMonth.map((month) => month.total));
  const yearTotal = byMonth.reduce((sum, month) => sum + month.total, 0);
  const paidMonths = byMonth.filter((month) => month.total > 0).length;

  return (
    <Modal visible={history != null} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={[styles.sheet, { backgroundColor: theme.backgroundElement, borderColor: theme.borderStrong }]}>
          <View style={styles.header}>
            <View style={styles.flex}>
              <ThemedText type="section" numberOfLines={1}>
                {history?.title}
              </ThemedText>
              {history?.subtitle ? (
                <ThemedText type="small" themeColor="textSecondary">
                  {history.subtitle}
                </ThemedText>
              ) : null}
            </View>
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close">
              <ThemedText type="smallBold" themeColor="textSecondary" style={styles.close}>
                ✕
              </ThemedText>
            </Pressable>
          </View>

          <View style={[styles.chart, { backgroundColor: COCKPIT_NAVY }]}>
            <View style={styles.chartTop}>
              <ThemedText type="small" style={{ color: '#E6C28F' }}>
                Last 12 months
              </ThemedText>
              <ThemedText type="smallBold" style={styles.light}>
                {formatMoney(yearTotal)}
                {paidMonths > 0 ? ` · avg ${formatMoney(yearTotal / paidMonths)}` : ''}
              </ThemedText>
            </View>
            <View style={styles.bars}>
              {byMonth.map((month) => (
                <View key={month.key} style={styles.barSlot}>
                  <View style={styles.barTrack}>
                    <View
                      style={[
                        styles.bar,
                        {
                          height: `${Math.round((month.total / max) * 100)}%`,
                          backgroundColor: month.total > 0 ? '#C99A3E' : 'transparent',
                        },
                      ]}
                    />
                  </View>
                  <ThemedText style={styles.barLabel}>{monthLabel(month.key).slice(0, 1)}</ThemedText>
                </View>
              ))}
            </View>
          </View>

          <ThemedText type="small" style={{ color: theme.leather }}>
            {rows.length} {rows.length === 1 ? 'charge' : 'charges'}
          </ThemedText>
          <ScrollView style={[styles.list, { borderColor: theme.border }]}>
            {rows.length === 0 ? (
              <ThemedText type="small" themeColor="textSecondary" style={styles.empty}>
                No charges found yet.
              </ThemedText>
            ) : (
              rows.map((row, index) => (
                <View
                  key={row.id}
                  style={[styles.row, index > 0 && { borderTopColor: theme.border, borderTopWidth: 1 }]}>
                  <View style={styles.flex}>
                    <ThemedText type="small">
                      {new Date(`${row.date}T12:00:00`).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </ThemedText>
                    <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                      {row.item}
                    </ThemedText>
                  </View>
                  <ThemedText type="smallBold">{formatMoney(Math.abs(row.amount))}</ThemedText>
                </View>
              ))
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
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
  chart: {
    borderRadius: Radius.card,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  chartTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
  light: {
    color: '#F3EBDD',
  },
  bars: {
    flexDirection: 'row',
    gap: 4,
    height: 72,
  },
  barSlot: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  barTrack: {
    flex: 1,
    width: '100%',
    justifyContent: 'flex-end',
    backgroundColor: '#2E3B59',
    borderRadius: 3,
    overflow: 'hidden',
  },
  bar: {
    width: '100%',
    borderRadius: 3,
  },
  barLabel: {
    color: '#E8E1D4',
    fontSize: 10,
    lineHeight: 12,
  },
  list: {
    borderWidth: 1,
    borderRadius: Radius.card,
    maxHeight: 320,
  },
  empty: {
    padding: Spacing.three,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
});
