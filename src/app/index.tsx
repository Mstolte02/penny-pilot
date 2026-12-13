import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { useEffect, useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Compass, LuggageTag, PanelHead } from '@/components/flight-deck';
import { PennyBriefing } from '@/components/penny-briefing';
import { CountUpMoney, FadeInUp } from '@/components/penny-motion';
import {
  Card,
  FuelGauge,
  PANEL_BOTTOM_INSET,
  PennyBadge,
  Pill,
  ProgressBar,
  Screen,
} from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { LifetimeSummary } from '@/components/lifetime-summary';
import { Colors, Spacing } from '@/constants/theme';
import { SETUP_COMPLETE_KEY } from '@/constants/penny-voice';
import {
  chooseSavingsProjectionPace,
  formatBillDue,
  goalArrivalLabel,
  householdMonthlyNets,
  lifetimePlanSummary,
  liquidCash,
  listUpcomingBills,
  nextUpcomingBill,
  observedMonthlyIncome,
  planObligationTotals,
  projectGoalPath,
  readRunway,
  currentAnnualIncomeBasis,
} from '@/domain/lifetime-utility';
import { buildObligationViews } from '@/domain/obligations';
import { daysInMonthOf, formatMoney, formatMonth, safeToSpendToday, todayLocal } from '@/domain/mobile-finance';
import { pennyInsights } from '@/domain/penny-insights';
import { useTheme } from '@/hooks/use-theme';
import { planFromLines, useFinance } from '@/services/finance-store';

export default function OverviewScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { transactions, planLines, goals, plannedExpenses, lifeProfile, bankAccounts } = useFinance();

  // First run belongs to the setup wizard; the flag flips when setup is approved.
  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem(SETUP_COMPLETE_KEY)
      .then((value) => {
        // navigate, not replace: inside the tab navigator replace() is a silent no-op.
        if (mounted && !value) router.navigate('/setup');
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [router]);

  const view = useMemo(() => {
    const now = new Date();
    const safe = safeToSpendToday(planFromLines(planLines), transactions, now);
    const totalDays = daysInMonthOf(safe.month) || 30;
    const dayOfMonth = Math.min(totalDays, Math.max(1, now.getDate()));
    const datePosition = dayOfMonth / totalDays;
    const burn = safe.flexBudget > 0 ? safe.flexSpent / safe.flexBudget : 0;
    const bills = listUpcomingBills(dayOfMonth, planLines, transactions);
    const goal = goals[0] ?? null;
    const goalProgress = goal && goal.target > 0 ? Math.min(goal.current / goal.target, 1) : 0;
    const totals = planObligationTotals(planLines);
    const summary = lifetimePlanSummary({
      profile: lifeProfile,
      observedMonthlyIncome: observedMonthlyIncome(transactions, now),
      fixedObligations: totals.fixedObligations,
      flexibleBudget: totals.flexibleBudget,
    });
    const runway = readRunway(liquidCash(bankAccounts).amount, totals.fixedObligations);
    const alreadyThere = Boolean(goal && goal.target > 0 && goal.current >= goal.target);
    const goalPath = goal
      ? projectGoalPath({
          goal,
          goals,
          householdActualMonthly: chooseSavingsProjectionPace(householdMonthlyNets(transactions, now)),
          householdBudgetedMonthly: summary.incomeSource === 'none' ? null : Math.max(0, summary.freeToLive),
          plannedExpenses: plannedExpenses.map((expense) => ({
            date: expense.date,
            description: expense.name,
            amount: expense.amount,
          })),
          savingsApyPct: lifeProfile.savingsApyPct,
          startDate: todayLocal(now),
          horizonMonths: 480,
        })
      : null;
    const projectedArrival = goal ? goalArrivalLabel(goalPath?.actualMonth ?? null, alreadyThere) : '';
    const goalArrival =
      goal?.mode === 'deadline' && goal.targetDate
        ? `${projectedArrival} · need by ${formatMonth(goal.targetDate.slice(0, 7))}`
        : projectedArrival;
    const monthName = now.toLocaleDateString('en-US', { month: 'long' });
    const nextBill = nextUpcomingBill(bills);
    const nextBillMonth = new Date(
      now.getFullYear(),
      now.getMonth() + (nextBill?.monthOffset ?? 0),
      1
    ).toLocaleDateString('en-US', { month: 'short' });
    const nextBillDue = nextBill ? formatBillDue(nextBill, nextBillMonth) : '';

    const obligationViews = buildObligationViews({
      lines: planLines,
      inflationRatePct: lifeProfile.inflationRatePct,
      currentAnnualIncome: currentAnnualIncomeBasis(lifeProfile),
      expectedAnnualIncome10Yr: lifeProfile.expectedAnnualIncome10Yr,
      savingsApyPct: lifeProfile.savingsApyPct,
    });
    const insights = pennyInsights({
      transactions,
      goals,
      flexBudget: safe.flexBudget,
      flexSpent: safe.flexSpent,
      now,
      philosophy: {
        lifeStage: lifeProfile.lifeStage,
        floorConfigured: summary.floorConfigured,
        floorSecured: summary.floorSecured,
        inflationRatePct: lifeProfile.inflationRatePct,
        obligations: obligationViews.map((view) => ({
          name: view.name,
          monthly: view.monthly,
          costTag: view.kind === 'debt' ? view.costTag : 'unknown',
          realInTenYears: view.series[view.series.length - 1]?.realMonthly ?? view.monthly,
          shareToday: view.series[0]?.shareOfCareerIncome ?? null,
          shareInTenYears: view.series[view.series.length - 1]?.shareOfCareerIncome ?? null,
        })),
      },
    });

    return {
      safe,
      burn,
      datePosition,
      dayOfMonth,
      totalDays,
      monthName,
      goal,
      goalProgress,
      goalArrival,
      nextBill,
      nextBillDue,
      summary,
      runway,
      insights,
    };
  }, [transactions, planLines, goals, plannedExpenses, lifeProfile, bankAccounts]);

  const { safe, burn, datePosition } = view;
  const onTrack = burn <= datePosition;
  const overBudget = safe.perDay <= 0;
  const mascot = overBudget ? 'concerned' : onTrack ? 'onTrack' : 'thinking';

  return (
    <Screen
      eyebrow="Penny Pilot"
      title="Overview"
      subtitle={`${view.monthName} at a glance`}
      mascot={<PennyBadge expression={mascot} />}>
      <ScrollView
        style={styles.panel}
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}>
        <FadeInUp style={styles.hero}>
          <Compass
            size={272}
            kicker="Safe to spend"
            value={
              <CountUpMoney
                value={Math.max(0, safe.perDay)}
                format={(value) => formatMoney(value)}
                style={[styles.compassValue, { color: overBudget ? Colors.light.danger : Colors.light.navy }]}
              />
            }
            note={`~${formatMoney(safe.dailyTarget)}/day plan · ${safe.daysLeft} ${
              safe.daysLeft === 1 ? 'day' : 'days'
            } left`}
            noteColor={
              // The compass face is always light paper, so its ink ignores dark mode.
              overBudget ? Colors.light.danger : onTrack ? Colors.light.success : Colors.light.brassDark
            }
          />
        </FadeInUp>

        <FadeInUp delay={40}>
          <LifetimeSummary summary={view.summary} runway={view.runway} />
        </FadeInUp>

        <FadeInUp delay={80}>
          <Card style={styles.gaugeCard}>
            <PanelHead
              icon="speedometer"
              title="Fuel Tank"
              tagline={`Flexible budget left in ${view.monthName}`}
            />
            <Pill
              label={overBudget ? 'Empty' : onTrack ? 'Healthy' : 'Running low'}
              tone={overBudget ? 'bad' : onTrack ? 'good' : 'info'}
            />
            <FuelGauge
              label={`${formatMoney(Math.max(0, safe.flexBudget - safe.flexSpent))} left`}
              spent={safe.flexSpent}
              capacity={safe.flexBudget}
              detail={`${formatMoney(safe.flexSpent)} spent of ${formatMoney(safe.flexBudget)}`}
              color={overBudget ? theme.danger : onTrack ? theme.primary : theme.warning}
              formatValue={(value) => formatMoney(value)}
            />
          </Card>
        </FadeInUp>

        <FadeInUp delay={140}>
          <PennyBriefing insights={view.insights} />
        </FadeInUp>

        {view.nextBill ? (
          <FadeInUp delay={200}>
            <Card style={styles.stackCard}>
              <PanelHead icon="calendar" tone="navy" title="Next Bill" tagline="Your next fixed bill" />
              <View style={styles.stackRow}>
                <View style={styles.stackCopy}>
                  <ThemedText type="smallBold" numberOfLines={2}>
                    {view.nextBill.name}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {view.nextBillDue}
                  </ThemedText>
                </View>
                <LuggageTag color={theme.ink} height={40}>
                  <ThemedText type="section" style={styles.tagValue} numberOfLines={1}>
                    {formatMoney(view.nextBill.amount)}
                  </ThemedText>
                </LuggageTag>
              </View>
            </Card>
          </FadeInUp>
        ) : null}

        {view.goal ? (
          <FadeInUp delay={260}>
            <Pressable onPress={() => router.push('/budget')}>
              <Card style={styles.stackCard}>
                <PanelHead icon="flag" tone="green" title="Goal Progress" tagline="Your first savings goal" />
                <View style={styles.stackRow}>
                  <View style={styles.stackCopy}>
                    <ThemedText type="smallBold" numberOfLines={2}>
                      {view.goal.name}
                    </ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {view.goalArrival}
                    </ThemedText>
                  </View>
                  <Pill label={`${Math.round(view.goalProgress * 100)}%`} tone="good" />
                </View>
                <ProgressBar value={view.goalProgress} color={theme.success} />
              </Card>
            </Pressable>
          </FadeInUp>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  panel: {
    flex: 1,
  },
  body: {
    gap: Spacing.three,
    paddingBottom: PANEL_BOTTOM_INSET,
  },
  hero: {
    alignItems: 'center',
    paddingTop: Spacing.one,
  },
  compassValue: {
    fontSize: 42,
    lineHeight: 48,
  },
  tagValue: {
    color: '#FFFCF5',
    fontSize: 19,
    lineHeight: 24,
  },
  gaugeCard: {
    gap: Spacing.two,
  },
  stackCard: {
    gap: Spacing.two,
  },
  stackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  stackCopy: {
    flex: 1,
    minWidth: 0,
    gap: Spacing.half,
  },
});
