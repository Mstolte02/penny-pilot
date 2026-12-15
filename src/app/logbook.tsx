import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  CategoryTrendChart,
  CategoryTrendPager,
  ChartLegend,
  compactMoney,
  type CategoryTrend,
} from '@/components/category-trend-grid';
import { ChartValueTable, ExpandableChart } from '@/components/chart-expander';
import { LineChart } from '@/components/mini-charts';
import { LogbookObligations } from '@/components/logbook-obligations';
import { FadeInUp } from '@/components/penny-motion';
import {
  Card,
  MonthTicker,
  PANEL_BOTTOM_INSET,
  PennyBadge,
  Screen,
  SpeechBubble,
  Stat,
  ToggleChip,
} from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { obligationCopy } from '@/constants/penny-voice';
import { chartPalette, colorForCategory, Spacing } from '@/constants/theme';
import {
  actualMonthlyNet,
  formatMoney,
  formatMonth,
  monthKey,
  monthlyIncome,
  monthlySpend,
  netWorthFromAccounts,
  todayLocal,
  uniqueMonths,
} from '@/domain/mobile-finance';
import {
  balanceInTodaysDollars,
  compoundHorizonYears,
  compoundingCurve,
  DEFAULT_RETIREMENT_AGE,
  LONG_RUN_MARKET_RETURN_PCT,
} from '@/domain/obligations';
import { useTheme } from '@/hooks/use-theme';
import { useFinance } from '@/services/finance-store';

const SEGMENTS = [
  { label: 'Monthly report', value: 'report' },
  { label: 'Obligations', value: 'obligations' },
  { label: 'Net worth', value: 'networth' },
];

const WEEKLY_OPTIONS = [25, 50, 100];
/** Months shown in every category small-multiple — uniform so cards compare cleanly. */
const CATEGORY_WINDOW = 8;

function shortMonth(month: string) {
  return formatMonth(month).replace(/ \d{2}(\d{2})$/, " '$1");
}

function normalizeName(value: string) {
  return value.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Loose name match for plan-section ↔ transaction-category drift ("Food and dining" ↔ "Food"). Never matches on empty strings. */
function namesMatchLoosely(a: string, b: string) {
  return a === b || (a.length > 0 && b.length > 0 && (a.includes(b) || b.includes(a)));
}

function dayOfMonthLabel(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

type DrillTransaction = { id: string; item: string; date: string; amount: number };
type DrillSub = { name: string; value: number; transactions: DrillTransaction[] };
type DrillCategory = { name: string; value: number; share: number; color: string; subs: DrillSub[] };

export default function LogbookScreen() {
  const theme = useTheme();
  const { transactions, planLines, goals, bankAccounts, lifeProfile } = useFinance();
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const [active, setActive] = useState(tab === 'networth' ? 'networth' : 'report');
  const [weekly, setWeekly] = useState(100);
  const [todaysDollars, setTodaysDollars] = useState(false);
  const [openCategory, setOpenCategory] = useState<string | null>(null);
  const [openSub, setOpenSub] = useState<string | null>(null);

  const base = useMemo(() => {
    const months = uniqueMonths(transactions);
    const spends = monthlySpend(transactions);
    const income = monthlyIncome(transactions);
    const net = actualMonthlyNet(transactions);
    return { months, spends, income, net };
  }, [transactions]);

  // Budget targets come straight from the plan-line amounts the user sets in
  // the Plan tab. summarizeBudget is deliberately NOT used here: it re-forecasts
  // flexible lines from matched actuals (ignoring the configured amount), which
  // makes every budget line shadow recent averages instead of the actual plan.
  const planTargets = useMemo(() => {
    const bySection = new Map<string, number>();
    let total = 0;
    for (const line of planLines) {
      bySection.set(line.section, (bySection.get(line.section) ?? 0) + line.amount);
      total += line.amount;
    }
    return { bySection, total };
  }, [planLines]);

  // No data yet: show this month, not "Invalid Date".
  const [month, setMonth] = useState(() => base.months[base.months.length - 1] ?? todayLocal().slice(0, 7));

  const latest = base.months[base.months.length - 1] ?? todayLocal().slice(0, 7);
  useFocusEffect(useCallback(() => {
    setActive(tab === 'networth' ? 'networth' : 'report');
    setMonth(latest);
  }, [latest, tab]));

  const report = useMemo(() => {
    const monthExpenses = transactions.filter(
      (transaction) => transaction.type === 'expense' && monthKey(transaction.date) === month
    );
    const spendM = monthExpenses.reduce((sum, transaction) => sum + transaction.moneyOut, 0);

    const byCategory = new Map<string, Map<string, DrillTransaction[]>>();
    for (const transaction of monthExpenses) {
      const subs = byCategory.get(transaction.category) ?? new Map<string, DrillTransaction[]>();
      const subName = transaction.subcategory ?? 'Uncategorized';
      const list = subs.get(subName) ?? [];
      list.push({
        id: transaction.id,
        item: transaction.item,
        date: transaction.date,
        amount: transaction.moneyOut,
      });
      subs.set(subName, list);
      byCategory.set(transaction.category, subs);
    }

    const categories: DrillCategory[] = Array.from(byCategory.entries())
      .map(([name, subsMap]) => {
        const subs: DrillSub[] = Array.from(subsMap.entries())
          .map(([subName, transactions]) => ({
            name: subName,
            value: transactions.reduce((sum, transaction) => sum + transaction.amount, 0),
            transactions: [...transactions].sort((a, b) => b.amount - a.amount),
          }))
          .sort((a, b) => b.value - a.value);
        const value = subs.reduce((sum, sub) => sum + sub.value, 0);
        return {
          name,
          value,
          share: spendM > 0 ? value / spendM : 0,
          color: colorForCategory(name),
          subs,
        };
      })
      .sort((a, b) => b.value - a.value);

    const series = base.months.slice(-12).map((m) => ({
      label: shortMonth(m),
      value: base.spends.find((row) => row.month === m)?.total ?? 0,
    }));

    return {
      incomeM: base.income[month] ?? 0,
      spendM,
      netM: base.net[month] ?? 0,
      categories,
      series,
    };
  }, [base, month, transactions]);

  // Total-spend trend in the same visual language as the category cards: heat
  // bars plus a trailing 3-month average, with the plan total as the target.
  const spendTrend = useMemo(() => {
    const values = report.series.map((point) => point.value);
    const avg = values.map((_, index) => {
      const slice = values.slice(Math.max(0, index - 2), index + 1);
      if (slice.every((value) => value === 0)) return null;
      return slice.reduce((sum, value) => sum + value, 0) / slice.length;
    });
    const dataMax = Math.max(
      ...values,
      ...avg.filter((value): value is number => value !== null),
      1
    );
    const target = planTargets.total;
    return { points: report.series, avg, target, showTarget: target > 0 && target <= dataMax * 1.3 };
  }, [report.series, planTargets.total]);

  // One small-multiple per category over a shared month window: monthly totals,
  // a trailing 3-month average (missing months count as $0 so the line decays
  // honestly), and the plan section's total as the budget target when one matches.
  const categoryTrends = useMemo<CategoryTrend[]>(() => {
    const window = base.months.slice(-CATEGORY_WINDOW);
    if (window.length === 0) return [];
    const indexByMonth = new Map(window.map((m, index) => [m, index]));
    const sums = new Map<string, number[]>();
    for (const transaction of transactions) {
      if (transaction.type !== 'expense') continue;
      const index = indexByMonth.get(monthKey(transaction.date));
      if (index === undefined) continue;
      const row = sums.get(transaction.category) ?? new Array<number>(window.length).fill(0);
      row[index] += transaction.moneyOut;
      sums.set(transaction.category, row);
    }
    const labels = window.map(shortMonth);
    return Array.from(sums.entries())
      .map(([name, values]) => ({
        name,
        points: values.map((value, index) => ({ label: labels[index], value })),
        avg: values.map((_, index) => {
          const slice = values.slice(Math.max(0, index - 2), index + 1);
          if (slice.every((value) => value === 0)) return null;
          return slice.reduce((sum, value) => sum + value, 0) / slice.length;
        }),
        target: targetForCategory(name),
        total: values.reduce((sum, value) => sum + value, 0),
      }))
      .sort((a, b) => b.total - a.total);

    function targetForCategory(name: string) {
      const exact = planTargets.bySection.get(name);
      if (exact !== undefined) return exact;
      const key = normalizeName(name);
      for (const [section, total] of planTargets.bySection) {
        if (namesMatchLoosely(normalizeName(section), key)) return total;
      }
      return undefined;
    }
  }, [base, transactions, planTargets]);

  const drillTrend = openCategory
    ? (categoryTrends.find((trend) => trend.name === openCategory) ?? null)
    : null;
  const drillDetail = openCategory
    ? (report.categories.find((category) => category.name === openCategory) ?? null)
    : null;

  const syncedNetWorth = useMemo(() => netWorthFromAccounts(bankAccounts), [bankAccounts]);

  const netWorth = useMemo(() => {
    // Linked accounts win: checking and savings minus cards and loans, then walk
    // monthly net backward so the chart ends on that balance. With no bank link,
    // fall back to what the goals say is saved, or savings since day one.
    const months = base.months;
    const saved = syncedNetWorth ?? goals.reduce((sum, goal) => sum + (goal.current || 0), 0);
    const balances = new Array<number>(months.length).fill(0);
    const anchor = syncedNetWorth != null || saved > 0;
    if (anchor && months.length > 0) {
      const last = months.length - 1;
      balances[last] = saved;
      for (let index = last - 1; index >= 0; index -= 1) {
        balances[index] = balances[index + 1] - (base.net[months[index + 1]] ?? 0);
      }
    } else {
      let running = 0;
      months.forEach((month, index) => {
        running += base.net[month] ?? 0;
        balances[index] = running;
      });
    }
    const window = months.slice(-12);
    const offset = months.length - window.length;
    const nominalPoints = window.map((m, index) => ({
      label: shortMonth(m),
      value: Math.round(balances[offset + index] * 100) / 100,
    }));
    const points = todaysDollars
      ? nominalPoints.map((point, index) => ({
          ...point,
          value:
            Math.round(
              balanceInTodaysDollars(
                point.value,
                nominalPoints.length - 1 - index,
                lifeProfile.inflationRatePct
              ) * 100
            ) / 100,
        }))
      : nominalPoints;
    const current = points[points.length - 1]?.value ?? syncedNetWorth ?? 0;
    const yearAgo = points[0]?.value ?? 0;

    return { points, current, change: current - yearAgo, synced: syncedNetWorth != null };
  }, [base, goals, lifeProfile.inflationRatePct, syncedNetWorth, todaysDollars]);

  const compoundYears = compoundHorizonYears(lifeProfile.age);
  const education = useMemo(
    () =>
      compoundingCurve({
        weekly,
        years: compoundYears,
        annualReturnPct: LONG_RUN_MARKET_RETURN_PCT,
        inflationRatePct: lifeProfile.inflationRatePct,
      }).map((point) => ({
        label: point.label,
        value: todaysDollars ? point.real : point.nominal,
        contributed: point.contributed,
      })),
    [compoundYears, lifeProfile.inflationRatePct, todaysDollars, weekly]
  );
  const educationFinal = education[education.length - 1]?.value ?? 0;
  const yearWord = compoundYears === 1 ? 'year' : 'years';
  const horizonNote =
    lifeProfile.age == null
      ? `${compoundYears} ${yearWord}, until an age is set on the flight path`
      : lifeProfile.age >= DEFAULT_RETIREMENT_AGE
        ? `${compoundYears} ${yearWord}, already at the retirement age of ${DEFAULT_RETIREMENT_AGE}`
        : `${compoundYears} ${yearWord} to age ${DEFAULT_RETIREMENT_AGE}`;
  const [year, monthIndex] = month.split('-').map(Number);
  const previous = todayLocal(new Date(year, monthIndex - 2, 1)).slice(0, 7);
  const samePeriod = month === todayLocal().slice(0, 7);
  const cutoff = samePeriod ? new Date().getDate() : 31;
  const prior = transactions.filter(row => row.date.startsWith(previous) && Number(row.date.slice(8, 10)) <= cutoff);
  const difference = report.spendM - prior.reduce((sum, row) => sum + (row.type === 'expense' ? row.moneyOut : 0), 0);
  const largest = report.categories[0];
  const netUp = report.netM >= 0;

  // Full amounts, never abbreviated: size the row off its longest value so all
  // three tiles match and nothing clips.
  const kpiValues = [
    formatMoney(report.incomeM),
    formatMoney(report.spendM),
    formatMoney(report.netM),
  ];
  const kpiLongest = Math.max(...kpiValues.map((value) => value.length));
  const kpiSize = kpiLongest <= 6 ? 18 : kpiLongest <= 8 ? 15.5 : 13.5;

  return (
    <Screen
      eyebrow="Logbook"
      title="Reports"
      subtitle="Monthly reports, obligations, and net worth"
      mascot={<PennyBadge expression={netUp ? 'onTrack' : 'thinking'} />}
      segments={SEGMENTS}
      active={active}
      onSelect={setActive}>
      {active === 'obligations' ? (
        <ScrollView
          style={styles.panel}
          contentContainerStyle={styles.body}
          showsVerticalScrollIndicator={false}>
          <LogbookObligations lines={planLines} profile={lifeProfile} />
        </ScrollView>
      ) : active === 'report' ? (
        <ScrollView
          style={styles.panel}
          contentContainerStyle={styles.body}
          showsVerticalScrollIndicator={false}>
          <View style={styles.tickerRow}>
            <MonthTicker months={base.months} value={month} onChange={setMonth} formatLabel={shortMonth} />
          </View>

          <View style={styles.kpiRow}>
            <Stat
              label="In"
              value={kpiValues[0]}
              centered
              valueSize={kpiSize}
              style={styles.kpiTile}
            />
            <Stat
              label="Out"
              value={kpiValues[1]}
              centered
              valueSize={kpiSize}
              style={styles.kpiTile}
            />
            <Stat
              label="Net"
              value={kpiValues[2]}
              trend={netUp ? 'up' : 'down'}
              centered
              valueSize={kpiSize}
              style={styles.kpiTile}
            />
          </View>

          <Card>
            <ThemedText type="smallBold">
              {!largest ? 'No spending recorded for this month'
                : !prior.some(row => row.type === 'expense') ? 'Largest spending category'
                : Math.abs(difference) < 0.005 ? 'Spending matches last month'
                : formatMoney(Math.abs(difference), 2) + (difference > 0 ? ' more' : ' less') + ' than ' + shortMonth(previous) + (samePeriod ? ' through day ' + cutoff : '')}
            </ThemedText>
            {largest ? <Pressable accessibilityRole="button" onPress={() => { setOpenSub(null); setOpenCategory(largest.name); }}>
              <ThemedText type="small" themeColor="primary">
                Review {largest.name} · {formatMoney(largest.value, 2)} ({Math.round(largest.share * 100)}% of recorded spending) →
              </ThemedText>
            </Pressable> : <ThemedText type="small" themeColor="textSecondary">Log a purchase or import charges to see your breakdown.</ThemedText>}
          </Card>
          <FadeInUp delay={60}>
            <Card>
              <ThemedText type="smallBold">Spending trend · last 12 months</ThemedText>
              <ExpandableChart
                title="Spending trend"
                subtitle="Monthly spending vs your plan"
                renderExpanded={() => (
                  <>
                    <CategoryTrendChart
                      points={spendTrend.points}
                      avg={spendTrend.avg}
                      target={spendTrend.target}
                      height={300}
                    />
                    <ChartLegend showTarget={spendTrend.showTarget} />
                    <ChartValueTable
                      columns={['Month', 'Spent', 'vs plan']}
                      highlightLast
                      rows={report.series.map((point) => [
                        point.label,
                        formatMoney(point.value),
                        `${point.value <= planTargets.total ? '−' : '+'}${formatMoney(
                          Math.abs(point.value - planTargets.total)
                        )}`,
                      ])}
                    />
                  </>
                )}>
                <CategoryTrendChart
                  points={spendTrend.points}
                  avg={spendTrend.avg}
                  target={spendTrend.target}
                  height={150}
                />
                <ChartLegend showTarget={spendTrend.showTarget} />
              </ExpandableChart>
            </Card>
          </FadeInUp>

          <FadeInUp delay={130} style={styles.categorySection}>
            <View style={styles.sectionHead}>
              <ThemedText type="smallBold">Spending by category</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                Bars = actual · Blue dots = 3-mo avg · Gold dashes = budget target
              </ThemedText>
            </View>
            <CategoryTrendPager
              categories={categoryTrends}
              formatValue={compactMoney}
              onPressCategory={(name) => {
                setOpenCategory(name);
                setOpenSub(null);
              }}
            />
          </FadeInUp>

          <Modal
            visible={openCategory !== null}
            animationType="slide"
            presentationStyle="pageSheet"
            onRequestClose={() => setOpenCategory(null)}>
            <View style={[styles.drillSheet, { backgroundColor: theme.background }]}>
              <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={styles.drillSheetSafe}>
                <View style={styles.drillSheetHead}>
                  <View style={styles.drillSheetCopy}>
                    <ThemedText type="section">{openCategory}</ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      Monthly spend and 3-mo average
                      {drillTrend?.target ? ` · budget ${formatMoney(drillTrend.target)}/mo` : ''}
                    </ThemedText>
                  </View>
                  <Pressable
                    onPress={() => setOpenCategory(null)}
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel="Close category details"
                    style={[
                      styles.drillClose,
                      { backgroundColor: theme.backgroundElement, borderColor: theme.border },
                    ]}>
                    <Ionicons name="close" size={20} color={theme.text} />
                  </Pressable>
                </View>
                <ScrollView
                  showsVerticalScrollIndicator={false}
                  contentContainerStyle={styles.drillSheetBody}>
                  {drillTrend ? (
                    <>
                      <CategoryTrendChart
                        points={drillTrend.points}
                        avg={drillTrend.avg}
                        target={drillTrend.target}
                        height={240}
                      />
                      <ChartValueTable
                        columns={['Month', 'Spent', '3-mo avg']}
                        highlightLast
                        rows={drillTrend.points.map((point, index) => {
                          const avgValue = drillTrend.avg[index];
                          return [
                            point.label,
                            formatMoney(point.value),
                            avgValue === null ? '—' : formatMoney(avgValue),
                          ];
                        })}
                      />
                    </>
                  ) : null}

                  <ThemedText type="smallBold">
                    Where {shortMonth(month)}&apos;s spending went
                  </ThemedText>
                  {drillDetail ? (
                    drillDetail.subs.map((sub) => {
                      const subKey = `${drillDetail.name}::${sub.name}`;
                      const subOpen = openSub === subKey;
                      return (
                        <View key={subKey}>
                          <Pressable
                            onPress={() => setOpenSub(subOpen ? null : subKey)}
                            style={({ pressed }) => [
                              styles.drillSubRow,
                              { opacity: pressed ? 0.7 : 1 },
                            ]}>
                            <View
                              style={[
                                styles.drillDotSmall,
                                { backgroundColor: drillDetail.color, opacity: 0.55 },
                              ]}
                            />
                            <ThemedText type="small" numberOfLines={1} style={styles.drillName}>
                              {sub.name}
                            </ThemedText>
                            <ThemedText type="money" style={styles.drillSubValue}>
                              {formatMoney(sub.value)}
                            </ThemedText>
                            <ThemedText
                              type="small"
                              themeColor="textSecondary"
                              style={styles.drillChevron}>
                              {subOpen ? '▾' : '▸'}
                            </ThemedText>
                          </Pressable>
                          {subOpen
                            ? sub.transactions.map((transaction) => (
                                <View key={transaction.id} style={styles.drillTxnRow}>
                                  <ThemedText
                                    type="small"
                                    themeColor="textSecondary"
                                    numberOfLines={1}
                                    style={styles.drillName}>
                                    {transaction.item} · {dayOfMonthLabel(transaction.date)}
                                  </ThemedText>
                                  <ThemedText type="small" style={styles.txnAmount}>
                                    {formatMoney(transaction.amount, 2)}
                                  </ThemedText>
                                </View>
                              ))
                            : null}
                        </View>
                      );
                    })
                  ) : (
                    <ThemedText type="small" themeColor="textSecondary">
                      No {openCategory} spending in {shortMonth(month)}.
                    </ThemedText>
                  )}
                  {drillDetail ? (
                    <ThemedText type="small" themeColor="textSecondary">
                      Tap a subcategory to see its transactions.
                    </ThemedText>
                  ) : null}
                </ScrollView>
              </SafeAreaView>
            </View>
          </Modal>

          <SpeechBubble expression={netUp ? 'happy' : 'thinking'}>
            {report.incomeM === 0 ? 'No income recorded this month. Net only includes recorded activity.'
              : shortMonth(month) + (samePeriod ? ' so far' : '') + ' · ' + formatMoney(report.netM) + ' after recorded spending.'}
          </SpeechBubble>
        </ScrollView>
      ) : (
        <ScrollView
          style={styles.panel}
          contentContainerStyle={styles.body}
          showsVerticalScrollIndicator={false}>
          <View style={styles.weeklyChips}>
            <ToggleChip
              label="Today’s dollars"
              selected={todaysDollars}
              onPress={() => setTodaysDollars((current) => !current)}
            />
            <ToggleChip
              label="Nominal dollars"
              selected={!todaysDollars}
              onPress={() => setTodaysDollars(false)}
            />
          </View>
          <ThemedText type="small" themeColor="textSecondary">
            {todaysDollars ? obligationCopy.todaysDollarsOn : obligationCopy.todaysDollarsOff} Inflation assumption{' '}
            {lifeProfile.inflationRatePct}%.
          </ThemedText>

          <View style={styles.kpiRow}>
            <Stat label="Balance now" value={formatMoney(netWorth.current, 2)} style={styles.kpiTile} />
            <Stat
              label="12-mo change"
              value={`${netWorth.change >= 0 ? '+' : '−'}${formatMoney(Math.abs(netWorth.change), 2)}`}
              trend={netWorth.change >= 0 ? 'up' : 'down'}
              style={styles.kpiTile}
            />
          </View>

          <FadeInUp delay={60}>
            <Card style={styles.chartCard}>
              <ThemedText type="smallBold">Net worth · last 12 months</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {netWorth.synced
                  ? 'Checking and savings, minus credit cards and loans, from your linked accounts.'
                  : 'Starts from what your goals say you have saved, and moves by each month’s net.'}
              </ThemedText>
              {bankAccounts.length > 0 ? (
                <View style={styles.accountList}>
                  {bankAccounts.map((account) => (
                    <View key={account.id} style={styles.accountRow}>
                      <ThemedText type="small" numberOfLines={1} style={styles.accountName}>
                        {account.name}
                        {account.mask ? ` · ${account.mask}` : ''}
                      </ThemedText>
                      <ThemedText type="small">
                        {account.kind === 'credit' || account.kind === 'loan' ? '−' : ''}
                        {formatMoney(Math.abs(account.currentBalance ?? 0), 2)}
                      </ThemedText>
                    </View>
                  ))}
                </View>
              ) : null}
              <ExpandableChart
                title="Net worth"
                subtitle="Savings balance, month by month"
                renderExpanded={() => (
                  <>
                    <LineChart
                      height={320}
                      series={[{ points: netWorth.points, color: chartPalette.steelBlue, area: true }]}
                      legend={[{ label: 'Savings balance', color: chartPalette.steelBlue }]}
                    />
                    <ChartValueTable
                      columns={['Month', 'Balance', 'Change']}
                      highlightLast
                      rows={netWorth.points.map((point, index) => {
                        const previous = netWorth.points[index - 1]?.value ?? point.value;
                        const change = point.value - previous;
                        return [
                          point.label,
                          formatMoney(point.value, 2),
                          `${change >= 0 ? '+' : '−'}${formatMoney(Math.abs(change), 2)}`,
                        ];
                      })}
                    />
                  </>
                )}>
                <LineChart
                  height={170}
                  series={[{ points: netWorth.points, color: chartPalette.steelBlue, area: true }]}
                  legend={[{ label: 'Savings balance', color: chartPalette.steelBlue }]}
                />
              </ExpandableChart>
            </Card>
          </FadeInUp>

          <FadeInUp delay={130}>
            <Card style={styles.chartCard}>
              <ThemedText type="smallBold">The compounding curve</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {formatMoney(weekly)}/week invested at a {LONG_RUN_MARKET_RETURN_PCT}% average annual return ≈{' '}
                {formatMoney(educationFinal)} after {horizonNote}
                {todaysDollars ? ', in today’s dollars' : ''}.
              </ThemedText>
              <View style={styles.weeklyChips}>
                {WEEKLY_OPTIONS.map((option) => (
                  <ToggleChip
                    key={option}
                    label={`${formatMoney(option)}/wk`}
                    selected={weekly === option}
                    onPress={() => setWeekly(option)}
                  />
                ))}
              </View>
              <ExpandableChart
                title="The compounding curve"
                subtitle={`${formatMoney(weekly)}/week at ${LONG_RUN_MARKET_RETURN_PCT}% through ${horizonNote}`}
                renderExpanded={() => (
                  <>
                    <LineChart
                      height={320}
                      series={[{ points: education, color: theme.primary, area: true }]}
                    />
                    <ChartValueTable
                      columns={['Year', 'Balance', 'Contributed']}
                      highlightLast
                      rows={education.map((point) => [
                        point.label,
                        formatMoney(point.value),
                        formatMoney(point.contributed),
                      ])}
                    />
                  </>
                )}>
                <LineChart
                  height={150}
                  series={[{ points: education, color: theme.primary, area: true }]}
                />
              </ExpandableChart>
            </Card>
          </FadeInUp>

          <SpeechBubble expression="default">
            Why 7%? It&apos;s the long-run average of a broad stock index fund, for money you
            won&apos;t touch for 5+ years. Keep short-term money, like your emergency and home
            funds, in a high-yield savings account: around{' '}
            {lifeProfile.savingsApyPct.toFixed(1)}% APY in your flight path, with no market
            swings. Markets drop some years. Staying invested is what earns the average.
          </SpeechBubble>
        </ScrollView>
      )}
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
  tickerRow: {
    alignItems: 'center',
  },
  kpiRow: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  kpiTile: {
    flex: 1,
  },
  accountList: {
    gap: Spacing.one,
  },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  accountName: {
    flex: 1,
  },
  categorySection: {
    gap: Spacing.two,
  },
  sectionHead: {
    gap: Spacing.half,
  },
  drillSheet: {
    flex: 1,
  },
  drillSheetSafe: {
    flex: 1,
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.three,
    gap: Spacing.two,
  },
  drillSheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  drillSheetCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  drillClose: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  drillSheetBody: {
    gap: Spacing.three,
    paddingBottom: Spacing.six,
  },
  drillDotSmall: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  drillName: {
    flex: 1,
    minWidth: 0,
  },
  drillChevron: {
    width: 14,
    textAlign: 'center',
  },
  drillSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.one + 2,
  },
  drillSubValue: {
    fontSize: 13,
  },
  drillTxnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: 3,
    paddingLeft: Spacing.four,
  },
  txnAmount: {
    fontVariant: ['tabular-nums'],
  },
  chartCard: {
    gap: Spacing.two,
  },
  weeklyChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
});
