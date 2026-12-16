import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { billsForMonth, type BillLine, type BillTransaction, type MonthBill } from '@/domain/lifetime-utility';
import { formatMoney } from '@/domain/mobile-finance';
import { useTheme } from '@/hooks/use-theme';

/** Panels stay dark navy in light and dark mode, so their light text always reads. */
const COCKPIT_NAVY = '#1B2742';

type IconName = keyof typeof Ionicons.glyphMap;

const ICONS: [RegExp, IconName][] = [
  [/rent|mortgage|hoa|home/i, 'home-outline'],
  [/electric|power|energy|gas & electric/i, 'flash-outline'],
  [/water|sewer/i, 'water-outline'],
  [/internet|wifi|cable|fiber/i, 'wifi-outline'],
  [/phone|mobile|wireless|verizon|t-mobile|at&t/i, 'phone-portrait-outline'],
  [/insurance/i, 'shield-checkmark-outline'],
  [/car|auto|vehicle/i, 'car-outline'],
  [/loan|student|debt|credit/i, 'card-outline'],
  [/netflix|hulu|disney|spotify|stream|tv|youtube|peacock|max/i, 'tv-outline'],
  [/gym|fitness/i, 'barbell-outline'],
];

function iconFor(bill: MonthBill): IconName {
  const text = `${bill.name} ${bill.section}`;
  return ICONS.find(([pattern]) => pattern.test(text))?.[1] ?? 'receipt-outline';
}

export type SubscriptionFlag = {
  id: string;
  name: string;
  monthly: number;
  note: string;
};

/** The Bills tab: the month at a glance, what is due soon, and subscriptions that need a look. */
export function BillsBoard({
  lines,
  transactions,
  reminders,
  onToggleReminder,
  subscriptionMonthly,
  subscriptionCount,
  flags,
  showAllSubscriptions,
  onToggleAllSubscriptions,
  onOpenFlag,
  onOpenBill,
}: {
  lines: BillLine[];
  transactions: BillTransaction[];
  reminders: Record<string, boolean>;
  onToggleReminder: (name: string) => void;
  subscriptionMonthly: number;
  subscriptionCount: number;
  flags: SubscriptionFlag[];
  showAllSubscriptions: boolean;
  onToggleAllSubscriptions: () => void;
  onOpenFlag: (id: string) => void;
  /** Opens the past charges for a bill. */
  onOpenBill: (name: string) => void;
}) {
  const theme = useTheme();
  const now = new Date();
  const today = now.getDate();
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const monthShort = now.toLocaleDateString('en-US', { month: 'short' });
  const monthLong = now.toLocaleDateString('en-US', { month: 'long' });
  const [pickedDay, setPickedDay] = useState<number | null>(null);
  const [showPaid, setShowPaid] = useState(false);

  const bills = useMemo(() => billsForMonth(lines, transactions, now), [lines, transactions]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = bills.reduce((sum, bill) => sum + bill.amount, 0);
  const paidTotal = bills.filter((bill) => bill.paid).reduce((sum, bill) => sum + bill.amount, 0);
  const dueDays = new Set(bills.filter((bill) => !bill.paid && bill.dueDay != null).map((bill) => bill.dueDay));

  const open = bills.filter((bill) => !bill.paid && (pickedDay == null || bill.dueDay === pickedDay));
  const soon = open.filter((bill) => bill.dueDay != null && bill.dueDay - today <= 7);
  const later = open.filter((bill) => bill.dueDay != null && bill.dueDay - today > 7);
  const undated = pickedDay == null ? open.filter((bill) => bill.dueDay == null) : [];
  const paid = bills.filter((bill) => bill.paid);
  const days = Array.from({ length: lastDay - today + 1 }, (_, index) => today + index);

  const whenLabel = (bill: MonthBill) => {
    if (bill.dueDay == null) return 'No due date yet';
    const gap = bill.dueDay - today;
    const tail = gap < 0 ? ' · late?' : gap === 0 ? ' · today' : gap === 1 ? ' · tomorrow' : '';
    return `${monthShort} ${bill.dueDay}${tail}`;
  };

  const billRow = (bill: MonthBill) => {
    const on = !!reminders[bill.name];
    return (
      <Pressable
        key={`${bill.name}-${bill.dueDay ?? 'x'}`}
        accessibilityRole="button"
        accessibilityHint="Shows past charges"
        onPress={() => onOpenBill(bill.name)}
        style={({ pressed }) => [
          styles.row,
          { backgroundColor: theme.backgroundElement, borderColor: theme.border },
          pressed && { opacity: 0.75 },
        ]}>
        <View style={[styles.icon, { backgroundColor: theme.backgroundSelected }]}>
          <Ionicons name={iconFor(bill)} size={18} color={theme.secondary} />
        </View>
        <View style={styles.flex}>
          <ThemedText type="smallBold" numberOfLines={1}>
            {bill.name}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {bill.paid ? 'Paid' : whenLabel(bill)}
          </ThemedText>
        </View>
        <View style={styles.right}>
          <ThemedText type="smallBold">{formatMoney(bill.amount)}</ThemedText>
          {!bill.paid && bill.dueDay != null && Platform.OS !== 'web' ? (
            <Pressable
              onPress={() => onToggleReminder(bill.name)}
              hitSlop={8}
              accessibilityRole="switch"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`Remind me the day before ${bill.name}`}>
              <Ionicons
                name={on ? 'notifications' : 'notifications-outline'}
                size={16}
                color={on ? theme.primary : theme.textSecondary}
              />
            </Pressable>
          ) : null}
        </View>
      </Pressable>
    );
  };

  const label = (text: string) => (
    <ThemedText type="small" style={[styles.label, { color: theme.secondary }]}>
      {text}
    </ThemedText>
  );

  return (
    <View style={styles.board}>
      <View style={[styles.panel, { backgroundColor: COCKPIT_NAVY }]}>
        <View style={styles.panelTop}>
          <View>
            <ThemedText type="small" style={{ color: theme.stitch }}>
              {monthLong} bills
            </ThemedText>
            <ThemedText type="title" style={styles.total}>
              {formatMoney(total)}
            </ThemedText>
          </View>
          <View style={styles.right}>
            <ThemedText type="small" style={styles.panelNote}>
              {formatMoney(paidTotal)} paid
            </ThemedText>
            <ThemedText type="small" style={styles.panelNote}>
              {formatMoney(total - paidTotal)} to go
            </ThemedText>
          </View>
        </View>
        <View style={styles.track}>
          <View
            style={[
              styles.fill,
              { backgroundColor: theme.brass, width: `${total > 0 ? Math.round((paidTotal / total) * 100) : 0}%` },
            ]}
          />
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
          {days.map((day) => {
            const picked = pickedDay === day;
            return (
              <Pressable
                key={day}
                onPress={() => setPickedDay(picked ? null : day)}
                accessibilityLabel={`${monthShort} ${day}${dueDays.has(day) ? ', bill due' : ''}`}
                style={[styles.day, picked && { backgroundColor: theme.brass }]}>
                <ThemedText type="small" style={{ color: picked ? COCKPIT_NAVY : '#E8E1D4' }}>
                  {day}
                </ThemedText>
                <View style={[styles.dot, dueDays.has(day) && { backgroundColor: picked ? COCKPIT_NAVY : theme.stitch }]} />
              </Pressable>
            );
          })}
        </ScrollView>
        <ThemedText type="small" style={styles.panelNote}>
          {pickedDay ? `Showing ${monthShort} ${pickedDay} · tap again for all` : 'Tap a day to see what is due'}
        </ThemedText>
      </View>

      {bills.length === 0 ? (
        <ThemedText type="small" themeColor="textSecondary">
          No fixed bills in your budget yet. Mark a budget line as fixed and it shows here.
        </ThemedText>
      ) : (
        <>
          {label('Next 7 days')}
          {soon.length > 0 ? soon.map(billRow) : <ThemedText type="small" themeColor="textSecondary">Nothing due</ThemedText>}
          {later.length > 0 ? (
            <>
              {label('Later this month')}
              {later.map(billRow)}
            </>
          ) : null}
          {undated.length > 0 ? (
            <>
              {label('No due date yet')}
              {undated.map(billRow)}
            </>
          ) : null}
          {paid.length > 0 && pickedDay == null ? (
            <>
              <Pressable onPress={() => setShowPaid((value) => !value)} hitSlop={6}>
                <ThemedText type="small" style={[styles.label, { color: theme.secondary }]}>
                  Paid this month · {paid.length} {showPaid ? '⌃' : '⌄'}
                </ThemedText>
              </Pressable>
              {showPaid ? paid.map(billRow) : null}
            </>
          ) : null}
        </>
      )}

      <View style={styles.subsHead}>
        <ThemedText type="small" style={[styles.label, { color: theme.secondary }]}>
          Subscriptions · {formatMoney(subscriptionMonthly)} a month
        </ThemedText>
        {subscriptionCount > 0 ? (
          <Pressable onPress={onToggleAllSubscriptions} hitSlop={8}>
            <ThemedText type="small" style={{ color: theme.primary }}>
              {showAllSubscriptions ? 'Hide' : `See all ${subscriptionCount}`}
            </ThemedText>
          </Pressable>
        ) : null}
      </View>
      {flags.map((flag) => (
        <Pressable
          key={flag.id}
          onPress={() => onOpenFlag(flag.id)}
          style={[styles.row, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Ionicons name="alert-circle-outline" size={20} color={theme.brass} />
          <View style={styles.flex}>
            <ThemedText type="smallBold" numberOfLines={1}>
              {flag.name} · {formatMoney(flag.monthly)}
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {flag.note}
            </ThemedText>
          </View>
          <ThemedText type="small" style={{ color: theme.primary }}>
            Review
          </ThemedText>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  board: {
    gap: Spacing.two,
  },
  panel: {
    borderRadius: Radius.card,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  panelTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
  },
  total: {
    color: '#F3EBDD',
  },
  panelNote: {
    color: '#E8E1D4',
  },
  track: {
    height: 6,
    borderRadius: 3,
    backgroundColor: '#2E3B59',
    overflow: 'hidden',
  },
  fill: {
    height: 6,
    borderRadius: 3,
  },
  strip: {
    gap: 2,
  },
  day: {
    width: 30,
    alignItems: 'center',
    paddingVertical: 4,
    borderRadius: 6,
  },
  dot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    marginTop: 2,
  },
  label: {
    marginTop: Spacing.two,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderWidth: 1,
    borderRadius: Radius.card,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  icon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flex: {
    flex: 1,
  },
  right: {
    alignItems: 'flex-end',
    gap: 2,
  },
  subsHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
});
