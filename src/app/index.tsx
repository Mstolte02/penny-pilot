import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { PlannedExpenseModal } from '@/components/plan-editors';
import type { PlannedExpenseDraft } from '@/components/plan-editors';
import { Card, PANEL_BOTTOM_INSET, Screen } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { notificationTemplates, SETUP_COMPLETE_KEY } from '@/constants/penny-voice';
import { NOTIFICATION_ASKED_KEY } from '@/domain/reminders';
import { billsForMonth, formatBillDue, listUpcomingBills, nextUpcomingBill } from '@/domain/lifetime-utility';
import {
  SET_ASIDE_OFF_KEY,
  mergeSetAsides,
  monthlySetAsideTotal,
  plannedSetAsides,
  yearlyFromCharges,
  yearlyFromStreams,
} from '@/domain/set-aside';
import {
  daysInMonthOf,
  formatMoney,
  monthlyIncome,
  monthlySpend,
  safeToSpendToday,
} from '@/domain/mobile-finance';
import { pennyInsights } from '@/domain/penny-insights';
import { useTheme } from '@/hooks/use-theme';
import { planFromLines, useFinance } from '@/services/finance-store';
import { requestReminderPermission, scheduleCurrentReminders } from '@/services/local-reminders';

/** Panels stay dark navy in light and dark mode, so their light text always reads. */
const COCKPIT_NAVY = '#1B2742';

const BILL_REMINDERS_KEY = 'penny:billReminders';

function gentleNote(transactions: Parameters<typeof pennyInsights>[0]['transactions'], now: Date) {
  const over = pennyInsights({ transactions, goals: [], flexBudget: 0, flexSpent: 0, now }).find(
    (insight) => insight.id === 'category-pace-over'
  );
  if (!over) return null;
  const category = over.headline.split(' is pacing')[0]?.trim();
  if (!category) return null;
  return `${category} is ahead of the usual month. A quieter week evens it out.`;
}

function unsureCount(
  transactions: { id: string; source?: string; needsReview?: boolean; type: string; category: string }[],
  resolvedIds: string[]
) {
  const resolved = new Set(resolvedIds);
  return transactions.filter((transaction) => {
    if (transaction.source === 'sample' || resolved.has(transaction.id)) return false;
    if (transaction.needsReview) return true;
    return transaction.type === 'expense' && (!transaction.category || transaction.category === 'Uncategorized');
  }).length;
}

export default function TodayScreen() {
  const router = useRouter();
  const theme = useTheme();
  const {
    transactions,
    planLines,
    plannedExpenses,
    setPlannedExpenses,
    resolvedReviewIds,
    lifeProfile,
    recurringStreams,
    goals,
  } = useFinance();
  const [reminders, setReminders] = useState<Record<string, boolean>>({});
  const [setAsideOff, setSetAsideOff] = useState<string[]>([]);
  const [expenseDraft, setExpenseDraft] = useState<PlannedExpenseDraft | null>(null);
  const [askReminders, setAskReminders] = useState(false);

  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem(SETUP_COMPLETE_KEY)
      .then(async (value) => {
        if (!mounted) return;
        if (!value) {
          router.navigate('/setup');
          return;
        }
        const asked = await AsyncStorage.getItem(NOTIFICATION_ASKED_KEY).catch(() => null);
        if (mounted && !asked) setAskReminders(true);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [router]);

  useEffect(() => {
    AsyncStorage.getItem(BILL_REMINDERS_KEY)
      .then((value) => {
        if (!value) return;
        setReminders(JSON.parse(value) as Record<string, boolean>);
      })
      .catch(() => {});
    AsyncStorage.getItem(SET_ASIDE_OFF_KEY)
      .then((value) => {
        if (!value) return;
        const parsed = JSON.parse(value) as unknown;
        if (Array.isArray(parsed)) setSetAsideOff(parsed.filter((id) => typeof id === 'string'));
      })
      .catch(() => {});
  }, []);

  const view = useMemo(() => {
    const now = new Date();
    const setAsides = mergeSetAsides(
      yearlyFromStreams(recurringStreams),
      yearlyFromCharges(transactions, now),
      plannedSetAsides(plannedExpenses, now)
    );
    const setAsideMonthly = monthlySetAsideTotal(setAsides, new Set(setAsideOff));
    const safe = safeToSpendToday(planFromLines(planLines), transactions, now, setAsideMonthly);
    const monthName = now.toLocaleDateString('en-US', { month: 'long' });
    const dayOfMonth = Math.min(daysInMonthOf(safe.month) || 30, Math.max(1, now.getDate()));
    const bills = listUpcomingBills(dayOfMonth, planLines, transactions);
    const nextBill = nextUpcomingBill(bills);
    const nextBillMonth = new Date(now.getFullYear(), now.getMonth() + (nextBill?.monthOffset ?? 0), 1).toLocaleDateString(
      'en-US',
      { month: 'short' }
    );
    const incomeMap = monthlyIncome(transactions);
    const spent = monthlySpend(transactions).find((row) => row.month === safe.month)?.total ?? 0;
    const income = incomeMap[safe.month] || lifeProfile.monthlyTakeHome || 0;
    return {
      safe,
      monthName,
      nextBill,
      nextBillDue: nextBill ? formatBillDue(nextBill, nextBillMonth) : '',
      income,
      spent,
      left: income - spent,
      unsure: unsureCount(transactions, resolvedReviewIds),
      note: gentleNote(transactions, now),
      setAsides,
      setAsideMonthly,
    };
  }, [lifeProfile.monthlyTakeHome, planLines, plannedExpenses, recurringStreams, resolvedReviewIds, setAsideOff, transactions]);

  const goalNote = useMemo(() => {
    const goal = goals.find((item) => item.target > 0 && item.current / item.target >= 0.5);
    if (!goal) return null;
    return notificationTemplates.goalMilestone(goal.name, Math.round((goal.current / goal.target) * 100));
  }, [goals]);

  useEffect(() => {
    const now = new Date();
    const bills = listUpcomingBills(now.getDate(), planLines, transactions).map((bill) => ({
      name: bill.name,
      amount: bill.amount,
      dueDay: bill.dueDay,
    }));
    void scheduleCurrentReminders({
      safeLabel: formatMoney(Math.max(0, view.safe.perDay)),
      monthLeftLabel: formatMoney(view.left),
      bills,
      paceCategory: view.note?.split(' is ahead')[0] ?? null,
      goalNote,
    });
  }, [goalNote, planLines, transactions, view.left, view.note, view.safe.perDay]);

  const today = Math.max(0, view.safe.perDay);
  const overBy = view.safe.remaining < 0 ? Math.abs(view.safe.remaining) : 0;
  const fuel = view.safe.flexBudget > 0 ? Math.min(1, Math.max(0, view.safe.remaining / view.safe.flexBudget)) : 0;
  const now = new Date();
  const todayDate = now.getDate();
  const monthShare = todayDate / (daysInMonthOf(view.safe.month) || 30);
  const weekBills = billsForMonth(planLines, transactions, now).filter(
    (bill) => !bill.paid && bill.dueDay != null && bill.dueDay >= todayDate && bill.dueDay - todayDate <= 7
  );
  const weekday = (day: number | null) =>
    new Date(now.getFullYear(), now.getMonth(), day ?? 1).toLocaleDateString('en-US', { weekday: 'short' });
  // The budget section furthest through its money this month.
  const hot = (() => {
    const capacity = new Map<string, number>();
    for (const line of planLines) {
      if (line.type !== 'flexible' || !(line.amount > 0)) continue;
      capacity.set(line.section, (capacity.get(line.section) ?? 0) + line.amount);
    }
    let best: { name: string; share: number } | null = null;
    for (const [name, cap] of capacity) {
      const spent = transactions
        .filter((row) => row.type === 'expense' && row.category === name && row.date.slice(0, 7) === view.safe.month)
        .reduce((sum, row) => sum + row.moneyOut, 0);
      const share = spent / cap;
      if (!best || share > best.share) best = { name: name.split(' &')[0].trim(), share };
    }
    return best;
  })();

  const toggleReminder = (name: string) => {
    setReminders((current) => {
      const next = { ...current, [name]: !current[name] };
      AsyncStorage.setItem(BILL_REMINDERS_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  };

  const saveExpense = () => {
    if (!expenseDraft) return;
    const amount = Number(expenseDraft.amount.replace(/[^0-9.]/g, '')) || 0;
    if (!expenseDraft.name.trim() || amount <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(expenseDraft.date)) return;
    const id = expenseDraft.id ?? `planned-${Date.now()}`;
    const next = { id, name: expenseDraft.name.trim(), date: expenseDraft.date, amount };
    setPlannedExpenses((current) =>
      current.some((expense) => expense.id === id)
        ? current.map((expense) => (expense.id === id ? next : expense))
        : [...current, next]
    );
    setExpenseDraft(null);
  };

  return (
    <Screen eyebrow="Penny" title="Today" subtitle={view.monthName} showMenu>
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {askReminders ? (
          <Card>
            <ThemedText type="smallBold">Reminders</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Penny can tell you the daily number and the day before a bill.
            </ThemedText>
            <Pressable
              onPress={() => {
                setAskReminders(false);
                AsyncStorage.setItem(NOTIFICATION_ASKED_KEY, new Date().toISOString()).catch(() => {});
                void requestReminderPermission().then((granted) => {
                  if (!granted) return;
                  void scheduleCurrentReminders({
                    safeLabel: formatMoney(today),
                    monthLeftLabel: formatMoney(view.left),
                    bills: view.nextBill
                      ? [{ name: view.nextBill.name, amount: view.nextBill.amount, dueDay: view.nextBill.dueDay }]
                      : [],
                    paceCategory: view.note?.split(' is ahead')[0] ?? null,
                    goalNote,
                  });
                });
              }}>
              <ThemedText type="smallBold" style={styles.link}>
                Turn on
              </ThemedText>
            </Pressable>
            <Pressable
              onPress={() => {
                setAskReminders(false);
                AsyncStorage.setItem(NOTIFICATION_ASKED_KEY, new Date().toISOString()).catch(() => {});
              }}>
              <ThemedText type="small" themeColor="textSecondary" style={styles.link}>
                Not now
              </ThemedText>
            </Pressable>
          </Card>
        ) : null}
        <View style={[styles.hero, { backgroundColor: COCKPIT_NAVY }]}>
          <ThemedText type="small" style={{ color: theme.stitch }}>
            Safe to spend today
          </ThemedText>
          <ThemedText type="hero" style={[styles.amount, { color: overBy > 0 ? '#F2A38F' : '#F3EBDD' }]}>
            {formatMoney(today)}
          </ThemedText>
          <View style={styles.gaugeTrack}>
            <View
              style={[
                styles.gaugeFill,
                { width: `${Math.round(fuel * 100)}%`, backgroundColor: overBy > 0 ? theme.danger : theme.brass },
              ]}
            />
          </View>
          <ThemedText type="small" style={styles.heroNote}>
            {overBy > 0
              ? `Over by ${formatMoney(overBy)} this month`
              : `${formatMoney(Math.max(0, view.safe.remaining))} left for ${view.safe.daysLeft} ${view.safe.daysLeft === 1 ? 'day' : 'days'} · bills already counted`}
          </ThemedText>
          <View style={styles.heroActions}>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push({ pathname: '/transactions', params: { add: '1' } })}
              style={({ pressed }) => [styles.heroButton, { backgroundColor: theme.brass }, pressed && styles.pressed]}>
              <ThemedText type="smallBold" style={{ color: COCKPIT_NAVY }}>
                Log a spend
              </ThemedText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/afford')}
              style={({ pressed }) => [styles.heroButton, styles.heroButtonQuiet, pressed && styles.pressed]}>
              <ThemedText type="smallBold" style={{ color: '#F3EBDD' }}>
                Can I afford…
              </ThemedText>
            </Pressable>
          </View>
        </View>

        <View style={styles.instruments}>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/budget')}
            style={({ pressed }) => [styles.instrument, { backgroundColor: theme.backgroundElement, borderColor: theme.border }, pressed && styles.pressed]}>
            <ThemedText type="small" themeColor="textSecondary">
              Month left
            </ThemedText>
            <ThemedText type="smallBold" style={styles.instrumentValue}>
              {formatMoney(view.left)}
            </ThemedText>
            <ThemedText type="small" style={{ color: view.left >= 0 ? theme.success : theme.danger }}>
              {view.left >= 0 ? 'on pace' : 'over'}
            </ThemedText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/transactions')}
            style={({ pressed }) => [styles.instrument, { backgroundColor: theme.backgroundElement, borderColor: theme.border }, pressed && styles.pressed]}>
            <ThemedText type="small" themeColor="textSecondary">
              Bills · 7 days
            </ThemedText>
            <ThemedText type="smallBold" style={styles.instrumentValue}>
              {formatMoney(weekBills.reduce((sum, bill) => sum + bill.amount, 0))}
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {weekBills.length} due
            </ThemedText>
          </Pressable>
          {hot ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/budget')}
              style={({ pressed }) => [styles.instrument, { backgroundColor: theme.backgroundElement, borderColor: theme.border }, pressed && styles.pressed]}>
              <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                {hot.name}
              </ThemedText>
              <ThemedText type="smallBold" style={styles.instrumentValue}>
                {Math.round(hot.share * 100)}%
              </ThemedText>
              <ThemedText type="small" style={{ color: hot.share > monthShare ? theme.danger : theme.success }}>
                {hot.share > monthShare ? 'running hot' : 'steady'}
              </ThemedText>
            </Pressable>
          ) : null}
        </View>

        {weekBills.length > 0 ? (
          <View style={[styles.timeline, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
            <ThemedText type="small" style={{ color: theme.leather }}>
              Next up
            </ThemedText>
            {weekBills.map((bill) => (
              <Pressable
                key={`${bill.name}-${bill.dueDay}`}
                accessibilityRole="switch"
                accessibilityState={{ checked: !!reminders[bill.name] }}
                accessibilityLabel={`Remind me the day before ${bill.name}`}
                onPress={() => toggleReminder(bill.name)}
                style={styles.timelineRow}>
                <ThemedText type="small" themeColor="textSecondary" style={styles.timelineDay}>
                  {weekday(bill.dueDay)}
                </ThemedText>
                <View style={[styles.timelineDot, { backgroundColor: theme.brass }]} />
                <ThemedText type="small" style={styles.flex} numberOfLines={1}>
                  {bill.name}
                  {reminders[bill.name] ? ' 🔔' : ''}
                </ThemedText>
                <ThemedText type="smallBold">−{formatMoney(bill.amount)}</ThemedText>
              </Pressable>
            ))}
          </View>
        ) : null}

        {view.unsure > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/transactions', params: { review: '1' } })}
            style={({ pressed }) => [styles.needsYou, { backgroundColor: theme.backgroundElement, borderColor: theme.brass }, pressed && styles.pressed]}>
            <View style={styles.flex}>
              <ThemedText type="smallBold">
                {view.unsure} {view.unsure === 1 ? 'charge needs' : 'charges need'} you
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                About {Math.max(10, Math.round(view.unsure * 7 / 10) * 10)} seconds. Penny filed the rest.
              </ThemedText>
            </View>
            <ThemedText type="smallBold" style={{ color: theme.primary }}>
              Sort
            </ThemedText>
          </Pressable>
        ) : view.note ? (
          <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
            {view.note}
          </ThemedText>
        ) : null}

        <Pressable
          accessibilityRole="button"
          onPress={() =>
            setExpenseDraft({
              name: '',
              amount: '',
              date: `${view.safe.month}-01`,
            })
          }>
          <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
            {view.setAsides.length > 0
              ? `Setting aside ${formatMoney(view.setAsideMonthly)} a month for yearly costs · add one`
              : 'Add a yearly or one-time cost to set aside for'}
          </ThemedText>
        </Pressable>
      </ScrollView>
      <PlannedExpenseModal
        draft={expenseDraft}
        onChange={setExpenseDraft}
        onClose={() => setExpenseDraft(null)}
        onSave={saveExpense}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: Spacing.three,
    paddingBottom: PANEL_BOTTOM_INSET,
  },
  hero: {
    alignItems: 'center',
    gap: Spacing.two,
    padding: Spacing.four,
    borderRadius: Radius.card,
  },
  heroNote: {
    color: '#E8E1D4',
    textAlign: 'center',
  },
  gaugeTrack: {
    alignSelf: 'stretch',
    height: 8,
    borderRadius: 4,
    backgroundColor: '#2E3B59',
    overflow: 'hidden',
  },
  gaugeFill: {
    height: 8,
    borderRadius: 4,
  },
  heroActions: {
    flexDirection: 'row',
    gap: Spacing.two,
    marginTop: Spacing.one,
  },
  heroButton: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: Spacing.two,
    borderRadius: Radius.card,
  },
  heroButtonQuiet: {
    borderWidth: 1,
    borderColor: '#4A5878',
  },
  instruments: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  instrument: {
    flex: 1,
    borderWidth: 1,
    borderRadius: Radius.card,
    padding: Spacing.two,
    gap: 2,
  },
  instrumentValue: {
    fontSize: 18,
  },
  timeline: {
    borderWidth: 1,
    borderRadius: Radius.card,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  timelineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  timelineDay: {
    width: 34,
  },
  timelineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  flex: {
    flex: 1,
  },
  needsYou: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderWidth: 1.5,
    borderRadius: Radius.card,
    padding: Spacing.three,
  },
  center: {
    textAlign: 'center',
  },
  amount: {
    fontSize: 56,
    lineHeight: 60,
  },
  pressed: {
    opacity: 0.75,
  },
  link: {
    textAlign: 'center',
    textDecorationLine: 'underline',
  },
});
