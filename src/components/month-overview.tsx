import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { iconForCategory } from '@/constants/category-icons';
import { Radius, Spacing } from '@/constants/theme';
import { formatMoney } from '@/domain/mobile-finance';
import { useTheme } from '@/hooks/use-theme';
import { lineMatchesTransaction, type PlanLine, type StoredTransaction } from '@/services/finance-store';

const COCKPIT_NAVY = '#1B2742';

export type OverviewSection = {
  title: string;
  lines: PlanLine[];
  capacity: number;
  spent: number;
};

/**
 * The calm Month page, the same for every budget style: one summary panel, then one
 * row per category that opens to show its lines. Editing lives behind the Edit plan menu.
 */
export function MonthOverview({
  sections,
  transactions,
  month,
  monthIn,
  received,
  monthOut,
  onOpenCharges,
}: {
  sections: OverviewSection[];
  transactions: StoredTransaction[];
  /** YYYY-MM */
  month: string;
  monthIn: number;
  received: number;
  monthOut: number;
  onOpenCharges: (sectionTitle: string) => void;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const pace = now.getDate() / daysInMonth;
  const plan = sections.reduce((sum, section) => sum + section.capacity, 0);
  const left = plan - monthOut;
  const unplanned = monthIn - plan;
  const spentShare = plan > 0 ? Math.max(0, Math.min(1, monthOut / plan)) : 0;

  return (
    <View style={styles.wrap}>
      <View style={[styles.panel, { backgroundColor: COCKPIT_NAVY }]}>
        <View style={styles.between}>
          <ThemedText type="small" style={{ color: '#E6C28F' }}>
            Spent so far
          </ThemedText>
          <ThemedText type="small" style={styles.soft}>
            day {now.getDate()} of {daysInMonth}
          </ThemedText>
        </View>
        <ThemedText type="title" style={styles.light}>
          {formatMoney(monthOut)}
          <ThemedText type="small" style={styles.soft}>
            {plan > 0 ? `  of ${formatMoney(plan)} plan` : ''}
          </ThemedText>
        </ThemedText>
        {monthIn > received && <ThemedText type="small" style={styles.soft}>
          Planned income {formatMoney(monthIn)} · {formatMoney(monthIn - received)} still expected
        </ThemedText>}
        <View style={styles.track} accessible accessibilityRole="image"
          accessibilityLabel={plan > 0
            ? `${formatMoney(monthOut, 2)} spent of ${formatMoney(plan, 2)} planned. ${Math.round(pace * 100)}% of the month elapsed.`
            : 'No monthly spending target set'}>
          <View
            style={[
              styles.fill,
              { width: `${Math.round(spentShare * 100)}%`, backgroundColor: monthOut > plan && plan > 0 ? theme.danger : '#C99A3E' },
            ]}
          />
          <View
            style={[styles.paceMark, { left: `${Math.round(pace * 100)}%` }]}
          />
        </View>
        <View style={styles.between}>
          <ThemedText type="small" style={styles.soft}>
            In {formatMoney(received)}
          </ThemedText>
          <ThemedText type="small" style={styles.soft}>
            {left >= 0 ? `Left ${formatMoney(left)}` : `Over ${formatMoney(-left)}`}
          </ThemedText>
          {monthIn > 0 ? (
            <ThemedText type="small" style={styles.soft}>
              {unplanned >= 0 ? `Unplanned ${formatMoney(unplanned)}` : `Planned over by ${formatMoney(-unplanned)}`}
            </ThemedText>
          ) : null}
        </View>
      </View>

      <ThemedText type="small" style={{ color: theme.secondary }}>
        Plan vs spending
      </ThemedText>
      {sections.map((section) => {
        const isOpen = !!open[section.title];
        const share = section.capacity > 0 ? section.spent / section.capacity : 0;
        const over = section.capacity > 0 && section.spent > section.capacity;
        const hot = over || (section.capacity > 0 && share > pace + 0.25);
        return (
          <View
            key={section.title}
            style={[styles.row, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: isOpen }}
              onPress={() => setOpen((current) => ({ ...current, [section.title]: !current[section.title] }))}
              style={styles.rowHead}>
              <Ionicons name={iconForCategory(section.title)} size={20} color={theme.secondary} />
              <View style={styles.flex}>
                <View style={styles.between}>
                  <ThemedText type="smallBold" numberOfLines={1} style={styles.flex}>
                    {section.title}
                  </ThemedText>
                  <ThemedText type="small" style={{ color: hot ? theme.danger : theme.textSecondary }}>
                    {formatMoney(section.spent)} / {formatMoney(section.capacity)}
                  </ThemedText>
                </View>
                <View style={[styles.rowTrack, { backgroundColor: theme.backgroundSelected }]}>
                  <View
                    style={[
                      styles.rowFill,
                      { width: `${Math.round(Math.min(1, share) * 100)}%`, backgroundColor: hot ? theme.primary : theme.brass },
                    ]}
                  />
                </View>
              </View>
              <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={18} color={theme.textSecondary} />
            </Pressable>
            {isOpen ? (
              <View style={styles.lines}>
                {section.lines.map((line) => {
                  const lineSpent = transactions
                    .filter((row) => row.date.slice(0, 7) === month && lineMatchesTransaction(row, line))
                    .reduce((sum, row) => sum + row.moneyOut, 0);
                  return (
                    <View key={line.id} style={[styles.line, { borderTopColor: theme.border }]}>
                      <ThemedText type="small" numberOfLines={1} style={styles.flex}>
                        {line.name}
                      </ThemedText>
                      <ThemedText
                        type="small"
                        themeColor={line.amount > 0 && lineSpent > line.amount ? 'danger' : 'textSecondary'}>
                        {formatMoney(lineSpent)} of {formatMoney(line.amount)}
                      </ThemedText>
                    </View>
                  );
                })}
                <Pressable accessibilityRole="button" onPress={() => onOpenCharges(section.title)} hitSlop={6}>
                  <ThemedText type="smallBold" style={[styles.linkText, { color: theme.primary }]}>
                    See the charges ›
                  </ThemedText>
                </Pressable>
              </View>
            ) : null}
          </View>
        );
      })}
      <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
        Tap a category to open it · tap a charge to change its category
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: Spacing.two,
  },
  panel: {
    borderRadius: Radius.card,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  between: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: Spacing.two,
  },
  light: {
    color: '#F3EBDD',
  },
  soft: {
    color: '#E8E1D4',
  },
  track: {
    height: 8,
    borderRadius: 4,
    backgroundColor: '#2E3B59',
  },
  fill: {
    height: 8,
    borderRadius: 4,
  },
  paceMark: {
    position: 'absolute',
    top: -3,
    width: 2,
    height: 14,
    backgroundColor: '#E8E1D4',
  },
  row: {
    borderWidth: 1,
    borderRadius: Radius.card,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  rowHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  flex: {
    flex: 1,
  },
  rowTrack: {
    height: 5,
    borderRadius: 3,
    marginTop: 5,
    overflow: 'hidden',
  },
  rowFill: {
    height: 5,
    borderRadius: 3,
  },
  lines: {
    marginTop: Spacing.two,
  },
  line: {
    flexDirection: 'row',
    gap: Spacing.two,
    borderTopWidth: 1,
    paddingVertical: Spacing.one,
    paddingLeft: 28,
  },
  linkText: {
    paddingLeft: 28,
    paddingTop: Spacing.one,
  },
  center: {
    textAlign: 'center',
  },
});
