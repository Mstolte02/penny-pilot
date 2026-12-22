import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { PlannedExpenseModal } from '@/components/plan-editors';
import type { PlannedExpenseDraft } from '@/components/plan-editors';
import { Card, PANEL_BOTTOM_INSET, Screen } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { notificationTemplates, SETUP_COMPLETE_KEY } from '@/constants/penny-voice';
import { NOTIFICATION_ASKED_KEY } from '@/domain/reminders';
import { listUpcomingBills } from '@/domain/lifetime-utility';
import { daysFrom, upcomingCosts } from '@/domain/daily-plan';
import { useQuickEntry } from '@/components/quick-entry';
import { PurchasePreview } from '@/components/purchase-preview';
import { dailyReason, weekReview } from '@/domain/check-in';
import { DailyBreakdown } from '@/components/daily-breakdown';
import { daysInMonthOf, formatMoney, todayLocal } from '@/domain/mobile-finance';
import { pennyInsights } from '@/domain/penny-insights';
import { useTheme } from '@/hooks/use-theme';
import { GoalProgress } from '@/components/goal-progress';
import { spendingChange } from '@/domain/progress';
import { lineMatchesTransaction, useFinance } from '@/services/finance-store';
import { useDailyPlan } from '@/services/safe-to-spend';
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
  const entry = useQuickEntry();
  const theme = useTheme();
  const {
    spending: transactions,
    transactions: ledger,
    planLines,
    setPlannedExpenses,
    resolvedReviewIds,
    lifeProfile,
    goals,
  } = useFinance();
  const [reminders, setReminders] = useState<Record<string, boolean>>({});
  const [details, setDetails] = useState(false);
  const [expenseDraft, setExpenseDraft] = useState<PlannedExpenseDraft | null>(null);
  const [askReminders, setAskReminders] = useState(false);

  useFocusEffect(useCallback(() => {
    let mounted = true;
    AsyncStorage.getItem(SETUP_COMPLETE_KEY)
      .then(async (value) => {
        if (!mounted) return;
        if (!value) {
          router.navigate('/setup');
          return;
        }
        const asked = await AsyncStorage.getItem(NOTIFICATION_ASKED_KEY).catch(() => null);
        if (mounted && !asked && Platform.OS !== 'web') setAskReminders(true);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [router]));

  useFocusEffect(useCallback(() => {
    AsyncStorage.getItem(BILL_REMINDERS_KEY)
      .then((value) => {
        if (!value) return;
        setReminders(JSON.parse(value) as Record<string, boolean>);
      })
      .catch(() => {});
  }, []));

  const numbers = useDailyPlan();
  const { now, check, daily: today } = numbers;
  const day = todayLocal(now);
  const calendarDay = useMemo(() => new Date(day + 'T12:00:00'), [day]);
  const view = {
    ...numbers,
    monthName: now.toLocaleDateString('en-US', { month: 'long' }),
    unsure: useMemo(() => unsureCount(ledger, resolvedReviewIds), [ledger, resolvedReviewIds]),
    note: useMemo(() => gentleNote(transactions, calendarDay), [transactions, calendarDay]),
  };

  const insight = useMemo(() => {
    const fixed = planLines.filter(line => line.type === 'fixed');
    const start = todayLocal(new Date(calendarDay.getFullYear(), calendarDay.getMonth() - 3, 1));
    return spendingChange(transactions.filter(row => row.source !== 'sample' &&
      row.date >= start &&
      !fixed.some(line => lineMatchesTransaction(row, line))), calendarDay);
  }, [planLines, transactions, calendarDay]);
  const focusGoal = goals.find(goal => goal.target > 0 && goal.current < goal.target)
    ?? goals.find(goal => goal.target > 0);

  const goalNote = useMemo(() => {
    const goal = goals.find((item) => item.target > 0 && item.current / item.target >= 0.5);
    if (!goal) return null;
    return notificationTemplates.goalMilestone(goal.name, Math.min(100, Math.floor((goal.current / goal.target) * 100)));
  }, [goals]);

  const schedule = useCallback(() => scheduleCurrentReminders({
    bills: listUpcomingBills(new Date().getDate(), planLines, transactions),
    paceCategory: view.note?.split(' is ahead')[0] ?? null,
    goalNote,
  }), [goalNote, planLines, transactions, view.note]);

  useEffect(() => { void schedule(); }, [schedule]);

  const [weeklyOpen, setWeeklyOpen] = useState(false);
  const weekly = useMemo(() => weekReview(transactions, calendarDay), [transactions, calendarDay]);
  const overBy = view.safe.remaining < 0 ? Math.abs(view.safe.remaining) : 0;
  const spendable = view.safe.limitedByIncome ? view.safe.affordable ?? 0 : view.safe.flexBudget;
  const fuel = spendable > 0 ? Math.min(1, Math.max(0, view.safe.remaining / spendable)) : 0;
  const todayDate = now.getDate();
  const monthShare = todayDate / (daysInMonthOf(view.safe.month) || 30);
  const weekBills = useMemo(() => upcomingCosts(planLines, transactions, calendarDay, daysFrom(calendarDay, 6))
    .filter(bill => bill.date && !bill.overdue), [planLines, transactions, calendarDay]);
  const weekday = (date: string) =>
    new Date(date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' });
  // The budget section furthest through its money this month.
  const planMonth = numbers.safe.month;
  const hot = useMemo(() => {
    const capacity = new Map<string, number>();
    for (const line of planLines) {
      if (line.type !== 'flexible' || !(line.amount > 0)) continue;
      capacity.set(line.section, (capacity.get(line.section) ?? 0) + line.amount);
    }
    const totals = new Map<string, number>();
    for (const row of transactions) {
      if (row.type === 'expense' && row.date.startsWith(planMonth)) {
        totals.set(row.category, (totals.get(row.category) ?? 0) + row.moneyOut);
      }
    }
    let best: { name: string; share: number } | null = null;
    for (const [name, cap] of capacity) {
      const share = (totals.get(name) ?? 0) / cap;
      if (!best || share > best.share) best = { name: name.split(' &')[0].trim(), share };
    }
    return best;
  }, [transactions, planLines, planMonth]);

  const toggleReminder = async (name: string) => {
    if (!reminders[name] && !(await requestReminderPermission())) {
      Alert.alert('Notifications are off', 'Allow Penny Pilot notifications in your device settings.');
      return;
    }
    const next = { ...reminders, [name]: !reminders[name] };
    await AsyncStorage.setItem(BILL_REMINDERS_KEY, JSON.stringify(next));
    setReminders(next);
    await schedule();
  };

  return (
    <Screen eyebrow="Penny" title="Today" subtitle={view.monthName} showMenu>
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        {entry.receipt}
        {askReminders ? (
          <Card>
            <ThemedText type="smallBold">Reminders</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Get a morning check-in and a heads-up for bills you select.
            </ThemedText>
            <Pressable
              onPress={() => {
                setAskReminders(false);
                AsyncStorage.setItem(NOTIFICATION_ASKED_KEY, new Date().toISOString()).catch(() => {});
                void requestReminderPermission().then((granted) => {
                  if (!granted) return;
                  void schedule();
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
            Today’s budget estimate
          </ThemedText>
          <ThemedText type="hero" numberOfLines={1} adjustsFontSizeToFit style={[styles.amount, { color: overBy > 0 ? '#F2A38F' : '#F3EBDD' }]}>
            {formatMoney(today, 2)}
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
              ? view.safe.limitedByIncome && view.safe.planRemaining >= 0
                ? `${formatMoney(overBy)} more than this month’s pay covers`
                : `Over by ${formatMoney(overBy)} this month`
              : check?.left != null && check.left < 0
                ? `${formatMoney(-check.left, 2)} short after bills and reserves`
                : check?.perDay != null && check.perDay < view.safe.remaining / Math.max(view.safe.daysLeft, 1)
                  ? `${formatMoney(check.left ?? 0, 2)} after bills and reserves until payday in ${check.days} ${check.days === 1 ? 'day' : 'days'}`
                  : `${formatMoney(view.safe.remaining, 2)} ${view.safe.limitedByIncome ? 'of your pay left' : 'in the plan'} over ${view.safe.daysLeft} ${view.safe.daysLeft === 1 ? 'day' : 'days'}`}
          </ThemedText>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: details }}
            onPress={() => setDetails(value => !value)} style={{ paddingVertical: 6 }}>
            <ThemedText type="smallBold" style={[styles.heroNote, { color: theme.brass }]}>
              {details ? 'Hide breakdown  ▴' : 'See the math  ▾'} · {numbers.syncLabel}
            </ThemedText>
          </Pressable>
          <View style={styles.heroActions}>
            <Pressable
              accessibilityRole="button"
              onPress={() => entry.open()}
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
          <PurchasePreview plan={numbers} />
        </View>

        {details ? <>
          <Card>
            <ThemedText type="smallBold">Why this amount?</ThemedText>
            <ThemedText type="small">{dailyReason(view.safe, check)}</ThemedText>
          </Card>
          <DailyBreakdown plan={numbers} />
        </> : (
          <Pressable accessibilityRole="button" onPress={() => setDetails(true)} style={{ paddingVertical: 5 }}>
            <ThemedText type="smallBold" themeColor="primary" style={styles.center}>
              {check ? check.left == null ? 'Preview payday with a checking balance' : 'See what’s due before payday'
                : lifeProfile.nextPayday ? 'Update your next payday' : 'Check your budget against payday'}
            </ThemedText>
          </Pressable>
        )}
        <View style={styles.instruments}>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/budget')}
            style={({ pressed }) => [styles.instrument, { backgroundColor: theme.backgroundElement, borderColor: theme.border }, pressed && styles.pressed]}>
            <ThemedText type="small" themeColor="textSecondary">
              After bills
            </ThemedText>
            <ThemedText type="smallBold" style={styles.instrumentValue}>
              {formatMoney(view.left)}
            </ThemedText>
            <ThemedText type="small" style={{ color: view.left >= 0 ? theme.success : theme.danger }}>
              {view.income > view.landed ? 'month incl. expected pay' : 'month · pay received'}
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

        {insight && <Card>
          <ThemedText type="smallBold" themeColor="primary">Your spending through day {insight.through}</ThemedText>
          <ThemedText type="section">{insight.category} · {formatMoney(Math.abs(insight.delta), 2)} {insight.delta > 0 ? 'higher' : 'lower'}</ThemedText>
          <ThemedText type="small">
            {formatMoney(insight.current, 2)} this month versus {formatMoney(insight.usual, 2)} on average through the same day in {insight.months} recent months with recorded spending. Fixed bills excluded.
          </ThemedText>
          <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/logbook',
            params: { tab: 'report', category: insight.category } })}>
            <ThemedText type="smallBold" themeColor="primary">Review {insight.category} →</ThemedText>
          </Pressable>
        </Card>}

        {weekly.current.length > 0 && <Card>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: weeklyOpen }}
            onPress={() => setWeeklyOpen(open => !open)}>
            <ThemedText type="smallBold" themeColor="primary">Weekly check-in  {weeklyOpen ? '▴' : '▾'}</ThemedText>
            <ThemedText type="section">{formatMoney(weekly.total, 2)} over the last 7 days</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {weekly.difference == null ? 'Includes credits. Tap for categories.'
                : Math.abs(weekly.difference) < 0.005 ? 'Same spending as the previous 7 days.'
                : formatMoney(Math.abs(weekly.difference), 2) + (weekly.difference > 0 ? ' more' : ' less') + ' than the previous 7 days.'}
            </ThemedText>
          </Pressable>
          {weeklyOpen && <>
            {weekly.current.map(row => <View key={row.name} style={styles.timelineRow}>
              <ThemedText type="small" style={styles.flex}>{row.name}</ThemedText>
              <ThemedText type="smallBold">{formatMoney(row.value, 2)}</ThemedText>
            </View>)}
            <ThemedText type="small">{weekBills.length ? formatMoney(weekBills.reduce((sum, bill) => sum + bill.amount, 0), 2)
              + ' in scheduled bills over the next 7 days.' : 'No unpaid bills scheduled for the next 7 days.'}</ThemedText>
            <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/transactions', params: { week: '1' } })}>
              <ThemedText type="smallBold" themeColor="primary">Review charges →</ThemedText>
            </Pressable>
          </>}
        </Card>}

        {weekBills.length > 0 ? (
          <View style={[styles.timeline, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
            <ThemedText type="small" style={{ color: theme.secondary }}>
              {Platform.OS === 'web' ? 'Next up' : 'Next up · tap a bill to toggle its reminder'}
            </ThemedText>
            {weekBills.map((bill) => (
              <Pressable
                key={`${bill.name}-${bill.dueDay}`}
                accessibilityRole="switch"
                accessibilityState={{ checked: !!reminders[bill.name] }}
                accessibilityLabel={`Remind me the day before ${bill.name}`}
                disabled={Platform.OS === 'web'}
                onPress={() => void toggleReminder(bill.name)}
                style={styles.timelineRow}>
                <ThemedText type="small" themeColor="textSecondary" style={styles.timelineDay}>
                  {weekday(bill.date!)}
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

        {focusGoal && <Card>
          <ThemedText type="section">{focusGoal.name}</ThemedText>
          <GoalProgress current={focusGoal.current} target={focusGoal.target} />
          <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/budget', params: { tool: 'goals', goal: focusGoal.id } })}>
            <ThemedText type="smallBold" themeColor="primary">Update savings →</ThemedText>
          </Pressable>
        </Card>}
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
                Review similar charges together.
              </ThemedText>
            </View>
            <ThemedText type="smallBold" style={{ color: theme.primary }}>
              Sort
            </ThemedText>
          </Pressable>
        ) : !insight && view.note ? (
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
              date: daysFrom(now, 30),
            })
          }>
          <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
            {view.setAsides.length > 0
              ? `Setting aside ${formatMoney(view.setAsideMonthly)} a month for upcoming costs · add one`
              : 'Add a yearly or one-time cost to set aside for'}
          </ThemedText>
        </Pressable>
      </ScrollView>
      {entry.modal}
      <PlannedExpenseModal
        draft={expenseDraft}
        onChange={setExpenseDraft}
        onClose={() => setExpenseDraft(null)}
        onSave={expense => {
          setPlannedExpenses(current => [...current, expense]);
          setExpenseDraft(null);
        }}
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
    alignSelf: 'stretch',
    flexDirection: 'row',
    gap: Spacing.two,
    marginTop: Spacing.one,
  },
  heroButton: {
    minHeight: 44,
    justifyContent: 'center',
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
