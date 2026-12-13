import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { PlannedExpenseModal } from '@/components/plan-editors';
import type { PlannedExpenseDraft } from '@/components/plan-editors';
import { Card, PANEL_BOTTOM_INSET, Screen } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { notificationTemplates, SETUP_COMPLETE_KEY } from '@/constants/penny-voice';
import { NOTIFICATION_ASKED_KEY } from '@/domain/reminders';
import { formatBillDue, listUpcomingBills, nextUpcomingBill } from '@/domain/lifetime-utility';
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
  const onlyIfNeeded =
    view.unsure > 0
      ? `${view.unsure} ${view.unsure === 1 ? 'charge' : 'charges'} Penny isn't sure about`
      : view.note;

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
        <View style={styles.hero}>
          <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
            Safe to spend today
          </ThemedText>
          <ThemedText type="hero" style={[styles.amount, { color: overBy > 0 ? theme.danger : theme.text }]}>
            {formatMoney(today)}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
            After bills and what you&apos;ve already spent. {view.safe.daysLeft}{' '}
            {view.safe.daysLeft === 1 ? 'day' : 'days'} left in {view.monthName}.
          </ThemedText>
          {overBy > 0 ? (
            <ThemedText type="small" style={[styles.center, { color: theme.danger }]}>
              Over by {formatMoney(overBy)} this month
            </ThemedText>
          ) : null}
        </View>

        <Pressable
          accessibilityRole="button"
          onPress={() => view.nextBill && toggleReminder(view.nextBill.name)}
          style={({ pressed }) => [pressed && styles.pressed]}>
          <Card>
            <ThemedText type="smallBold">Next bill</ThemedText>
            {view.nextBill ? (
              <>
                <ThemedText>
                  {view.nextBill.name} · {formatMoney(view.nextBill.amount)}
                </ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  {view.nextBillDue}. {reminders[view.nextBill.name] ? 'Penny will tell you the day before.' : 'Tap to be told the day before.'}
                </ThemedText>
              </>
            ) : (
              <ThemedText type="small" themeColor="textSecondary">
                No bill with a date yet.
              </ThemedText>
            )}
          </Card>
        </Pressable>

        <Pressable accessibilityRole="button" onPress={() => router.push('/budget')} style={({ pressed }) => [pressed && styles.pressed]}>
          <Card>
            <ThemedText type="smallBold">This month</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              In {formatMoney(view.income)} · Out {formatMoney(view.spent)} · Left {formatMoney(view.left)}
            </ThemedText>
          </Card>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          onPress={() =>
            setExpenseDraft({
              name: '',
              amount: '',
              date: `${view.safe.month}-01`,
            })
          }
          style={({ pressed }) => [pressed && styles.pressed]}>
          <Card>
            <ThemedText type="smallBold">Set aside</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {view.setAsides.length > 0
                ? `${formatMoney(view.setAsideMonthly)} a month · ${view.setAsides
                    .slice(0, 3)
                    .map((item) => item.name)
                    .join(', ')}. Tap to add one Penny missed.`
                : 'Yearly and one-time costs, as a monthly amount. Tap to add one.'}
            </ThemedText>
          </Card>
        </Pressable>

        {onlyIfNeeded ? (
          <Pressable
            accessibilityRole="button"
            disabled={view.unsure === 0}
            onPress={() => router.push({ pathname: '/transactions', params: { review: '1' } })}
            style={({ pressed }) => [pressed && styles.pressed]}>
            <Card>
              <ThemedText type="smallBold">Only if needed</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {onlyIfNeeded}
              </ThemedText>
            </Card>
          </Pressable>
        ) : null}

        <Pressable accessibilityRole="button" onPress={() => router.push('/afford')}>
          <ThemedText type="small" themeColor="textSecondary" style={styles.link}>
            Check a purchase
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
    gap: Spacing.one,
    paddingVertical: Spacing.two,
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
