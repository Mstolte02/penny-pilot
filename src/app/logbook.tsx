import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { buildCategoryOptions } from '@/components/category-edit-sheet';
import { TransactionEditorModal, type TransactionEditorDraft } from '@/components/transaction-review';
import { biggestChange } from '@/domain/check-in';
import { reportCorrection, reportDraft } from '@/domain/report-edit';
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
  { label: 'Monthly', value: 'report' },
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
type DrillCategory = { name: string; value: number; color: string; subs: DrillSub[] };

export default function LogbookScreen() {
  const theme = useTheme();
  const { spending: transactions, transactions: ledger, planLines, goals, bankAccounts, lifeProfile, updateTransaction } = useFinance();
  const { tab, category: requestedCategory } = useLocalSearchParams<{ tab?: string; category?: string }>();
  const [active, setActive] = useState(tab === 'networth' ? 'networth' : 'report');
  const [weekly, setWeekly] = useState(100);
  const [todaysDollars, setTodaysDollars] = useState(false);
  const [sheet, setSheet] = useState<'months' | 'trend' | 'breakdown' | null>(null);
  const [editor, setEditor] = useState<TransactionEditorDraft | null>(null);
  const editing = editor ? ledger.find(row => row.id === editor.id) : null;
  const options = useMemo(() => buildCategoryOptions(planLines, transactions), [planLines, transactions]);
  const [notice, setNotice] = useState('');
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

  const latest = base.months[base.months.length - 1] ?? todayLocal().slice(0, 7);
  const [chosenMonth, setChosenMonth] = useState<string | null>(null);
  const month = chosenMonth ?? latest;
  const monthName = new Date(month + '-01T12:00:00').toLocaleDateString('en-US', { month: 'long' });
  const trendMonths = base.months.slice(-CATEGORY_WINDOW);

  useFocusEffect(useCallback(() => {
    setActive(tab === 'networth' ? 'networth' : 'report');
    if (typeof requestedCategory === 'string' && requestedCategory) {
      setChosenMonth(todayLocal().slice(0, 7));
      setOpenCategory(requestedCategory);
      setOpenSub(null);
      setNotice('');
      setSheet('breakdown');
    }
  }, [tab, requestedCategory]));

  const showMonth = (value: string, category: string | null = null) => {
    setChosenMonth(value);
    setOpenCategory(category);
    setOpenSub(null);
    setNotice('');
    setSheet('breakdown');
  };

  const closeSheet = () => {
    if (editor) setEditor(null);
    else setSheet(null);
  };

  const save = () => {
    if (!editing || !editor) return;
    const patch = reportCorrection(editing, editor);
    if (!patch) return;
    updateTransaction(editing.id, patch);
    const nextMonth = monthKey(patch.date ?? editing.date);
    const category = patch.type === 'expense' ? patch.category ?? null : null;
    showMonth(nextMonth, category);
    if (category) setOpenSub(category + '::' + (patch.subcategory ?? 'Uncategorized'));
    setNotice(category ? 'Saved in ' + category + ' · ' + shortMonth(nextMonth)
      : 'Saved as ' + (patch.type === 'income' ? 'income' : 'a transfer') + ' and removed from spending.');
    setEditor(null);
  };

  const report = useMemo(() => {
    const monthExpenses = transactions.filter(
      (transaction) => transaction.type === 'expense' && monthKey(transaction.date) === month
    );
    const spendM = monthExpenses.reduce((sum, transaction) => sum + transaction.moneyOut, 0);

    const byCategory = new Map<string, Map<string, DrillTransaction[]>>();
    for (const transaction of monthExpenses) {
      const category = transaction.category || 'Uncategorized';
      const subs = byCategory.get(category) ?? new Map<string, DrillTransaction[]>();
      const subName = transaction.subcategory ?? 'Uncategorized';
      const list = subs.get(subName) ?? [];
      list.push({
        id: transaction.id,
        item: transaction.item,
        date: transaction.date,
        amount: transaction.moneyOut,
      });
      subs.set(subName, list);
      byCategory.set(category, subs);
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
          color: colorForCategory(name),
          subs,
        };
      })
      .sort((a, b) => b.value - a.value);

    // A net credit in one category makes a percentage of total spend misleading.
    const showShares = spendM > 0 && categories.length > 1 && categories.every(category => category.value >= 0);
    const series = base.months.slice(-12).map((m) => ({
      month: m,
      label: shortMonth(m),
      value: base.spends.find((row) => row.month === m)?.total ?? 0,
    }));

    return {
      incomeM: base.income[month] ?? 0,
      spendM,
      netM: base.net[month] ?? 0,
      categories,
      showShares,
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
      const category = transaction.category || 'Uncategorized';
      const row = sums.get(category) ?? new Array<number>(window.length).fill(0);
      row[index] += transaction.moneyOut;
      sums.set(category, row);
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
      ? `${compoundYears} ${yearWord}, until an age is set in your retirement plan`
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
  const change = biggestChange(report.categories, prior);
  const [recapMonth, setRecapMonth] = useState<string | null>(null);
  const reviewCategory = report.categories.find(row => row.name === 'Uncategorized')
    ?? report.categories.find(row => row.name === change?.name) ?? largest;
  const netUp = report.netM >= 0;

  // Full amounts, never abbreviated: size the row off its longest value so all
  // three tiles match and nothing clips.
  const kpiValues = [
    formatMoney(report.incomeM, 2),
    formatMoney(report.spendM, 2),
    formatMoney(report.netM, 2),
  ];
  const kpiLongest = Math.max(...kpiValues.map((value) => value.length));
  const kpiSize = kpiLongest <= 6 ? 18 : kpiLongest <= 8 ? 15.5 : 13.5;

  return (
    <Screen
      eyebrow="Penny Pilot"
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
            <MonthTicker months={base.months} value={month} onChange={value => showMonth(value)}
              onPick={() => setSheet('months')} formatLabel={formatMonth} />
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
                : !prior.some(row => row.type === 'expense') ? largest.name + ' · ' + formatMoney(largest.value, 2) + (report.categories.length > 1 ? ' · Top category' : '')
                : Math.abs(difference) < 0.005 ? 'Spending matches last month'
                : formatMoney(Math.abs(difference), 2) + (difference > 0 ? ' more' : ' less') + ' than ' + shortMonth(previous) + (samePeriod ? ' through day ' + cutoff : '')}
            </ThemedText>
            {largest ? <Pressable accessibilityRole="button" onPress={() => showMonth(month)}
              style={({ pressed }) => [styles.summaryLink, { backgroundColor: theme.backgroundSelected, opacity: pressed ? 0.7 : 1 }]}>
              <ThemedText type="smallBold" themeColor="primary" style={styles.drillName}>
                Where {monthName}’s spending went
              </ThemedText>
              <Ionicons name="arrow-forward" size={18} color={theme.primary} />
            </Pressable> : <ThemedText type="small" themeColor="textSecondary">Log a purchase or import charges to see your breakdown.</ThemedText>}
          </Card>
          {largest && <Card>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: recapMonth === month }}
              onPress={() => setRecapMonth(recapMonth === month ? null : month)}>
              <ThemedText type="smallBold" themeColor="primary">{monthName} {samePeriod ? 'so far' : 'recap'}  {recapMonth === month ? '▴' : '▾'}</ThemedText>
              <ThemedText type="section">{largest.name} · {formatMoney(largest.value, 2)}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">Largest category by net spending. Tap for a guided review.</ThemedText>
            </Pressable>
            {recapMonth === month && <>
              <ThemedText type="smallBold">1. Check the balance</ThemedText>
              <ThemedText type="small">{report.incomeM === 0 ? 'No income recorded. Add it to compare spending with earnings.'
                : formatMoney(Math.abs(report.netM), 2) + (netUp ? ' left after spending.' : ' spent beyond recorded income.')}</ThemedText>
              <ThemedText type="smallBold">2. See what changed</ThemedText>
              <ThemedText type="small">{change ? change.name + ' changed most, ' + formatMoney(Math.abs(change.delta), 2)
                + (change.delta > 0 ? ' higher' : ' lower') + ' than ' + shortMonth(previous) + (samePeriod ? ' through day ' + cutoff : '') + '.'
                : prior.some(row => row.type === 'expense') ? 'Category totals stayed steady.' : 'No previous spending recorded for comparison.'}</ThemedText>
              <ThemedText type="smallBold">3. Check the charges</ThemedText>
              <ThemedText type="small">Look for missing credits or purchases that belong in two categories.</ThemedText>
              <Pressable accessibilityRole="button" onPress={() => showMonth(month, reviewCategory.name)}>
                <ThemedText type="smallBold" themeColor="primary">Review {reviewCategory.name} →</ThemedText>
              </Pressable>
            </>}
          </Card>}
          <FadeInUp delay={60}>
            <Card>
              <View style={styles.drillSheetHead}>
                <ThemedText type="smallBold" style={styles.drillName}>Spending trend</ThemedText>
                <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setSheet('trend')}>
                  <ThemedText type="smallBold" themeColor="primary">Expand ↗</ThemedText>
                </Pressable>
              </View>
              <ThemedText type="small" themeColor="textSecondary">Tap a month to see its spending.</ThemedText>
              <CategoryTrendChart
                points={spendTrend.points}
                avg={spendTrend.avg}
                target={spendTrend.target}
                selectedIndex={report.series.findIndex(point => point.month === month)}
                onMonth={index => showMonth(report.series[index].month)}
                height={150}
              />
              <ChartLegend showTarget={spendTrend.showTarget} />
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
              selectedIndex={trendMonths.indexOf(month)}
              onPressCategory={(name, index) => showMonth(index == null ? month : trendMonths[index], name)}
            />
          </FadeInUp>

          <Modal visible={sheet !== null} animationType="slide" presentationStyle="pageSheet"
            onRequestClose={closeSheet}>
            <View style={[styles.drillSheet, { backgroundColor: theme.background }]}>
              <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={styles.drillSheetSafe}>
                <View style={styles.drillSheetHead}>
                  <View style={styles.drillSheetCopy}>
                    <ThemedText type="section">
                      {sheet === 'months' ? 'Choose a month' : sheet === 'trend' ? 'Spending trend'
                        : 'Where ' + monthName + '’s spending\u00a0went'}
                    </ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {sheet === 'breakdown' ? formatMonth(month) + ' · ' + formatMoney(report.spendM, 2) + ' total'
                        : 'Select a month to review its transactions.'}
                    </ThemedText>
                  </View>
                  <Pressable onPress={closeSheet} hitSlop={10} accessibilityRole="button"
                    accessibilityLabel="Close report details"
                    style={[styles.drillClose, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
                    <Ionicons name="close" size={20} color={theme.text} />
                  </Pressable>
                </View>
                <ScrollView key={JSON.stringify([sheet, month, openCategory])} showsVerticalScrollIndicator={false}
                  contentContainerStyle={styles.drillSheetBody}>
                  {sheet === 'months' ? (
                    base.months.length ? [...base.months].reverse().map(value => (
                      <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: value === month }}
                        onPress={() => showMonth(value)}
                        style={[styles.summaryLink, { backgroundColor: value === month ? theme.backgroundSelected : theme.backgroundElement }]}>
                        <ThemedText type="smallBold" style={styles.drillName}>{formatMonth(value)}</ThemedText>
                        <ThemedText type="money">{formatMoney(base.spends.find(row => row.month === value)?.total ?? 0, 2)}</ThemedText>
                        <Ionicons name="chevron-forward" size={16} color={theme.primary} />
                      </Pressable>
                    )) : <ThemedText>No transactions yet.</ThemedText>
                  ) : sheet === 'trend' ? <>
                    <CategoryTrendChart points={spendTrend.points} avg={spendTrend.avg}
                      target={spendTrend.target} height={240}
                      selectedIndex={report.series.findIndex(point => point.month === month)}
                      onMonth={index => showMonth(report.series[index].month)} />
                    <ChartLegend showTarget={spendTrend.showTarget} />
                    <ChartValueTable columns={['Month', 'Spent', 'vs plan']}
                      selectedIndex={report.series.findIndex(point => point.month === month)}
                      onSelectRow={index => showMonth(report.series[index].month)}
                      rows={report.series.map(point => [
                        point.label, formatMoney(point.value, 2),
                        formatMoney(point.value - planTargets.total, 2),
                      ])} />
                  </> : sheet === 'breakdown' ? <>
                    <View style={styles.tickerRow}>
                      <MonthTicker months={base.months} value={month} formatLabel={formatMonth}
                        onChange={value => showMonth(value, openCategory)} onPick={() => setSheet('months')} />
                    </View>
                    {notice ? <ThemedText type="smallBold" themeColor="success" accessibilityLiveRegion="polite">
                      {notice}
                    </ThemedText> : null}
                    {openCategory != null ? <>
                      <Pressable accessibilityRole="button" onPress={() => showMonth(month)} hitSlop={6}>
                        <ThemedText type="smallBold" themeColor="primary">‹ All categories</ThemedText>
                      </Pressable>
                      <Card>
                        <View style={styles.drillSheetHead}>
                          <ThemedText type="section" style={styles.drillName}>{openCategory}</ThemedText>
                          <ThemedText type="money">{formatMoney(drillDetail?.value ?? 0, 2)}</ThemedText>
                        </View>
                        {drillDetail ? <ThemedText type="small" themeColor="textSecondary">
                          Open a budget line, then tap a transaction to correct it.
                        </ThemedText> : <ThemedText type="small">No spending here in {formatMonth(month)}.</ThemedText>}
                        {drillDetail?.subs.map(sub => {
                          const key = openCategory + '::' + sub.name;
                          const expanded = openSub === null ? drillDetail.subs.length === 1 : key === openSub;
                          return <View key={key}>
                            <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
                              onPress={() => setOpenSub(expanded ? '' : key)} style={styles.drillSubRow}>
                              <View style={[styles.drillDotSmall, { backgroundColor: drillDetail.color }]} />
                              <ThemedText type="smallBold" style={styles.drillName}>{sub.name}</ThemedText>
                              <ThemedText type="money" style={styles.drillSubValue}>{formatMoney(sub.value, 2)}</ThemedText>
                              <Ionicons name={expanded ? 'chevron-down' : 'chevron-forward'} size={16} color={theme.textSecondary} />
                            </Pressable>
                            {expanded && sub.transactions.map(txn => (
                              <Pressable key={txn.id} accessibilityRole="button"
                                accessibilityLabel={`Edit ${txn.item}, ${dayOfMonthLabel(txn.date)}, ${formatMoney(txn.amount, 2)}`}
                                onPress={() => {
                                  const row = ledger.find(entry => entry.id === txn.id);
                                  if (row) setEditor(reportDraft(row));
                                }}
                                style={({ pressed }) => [styles.drillTxnRow, {
                                  borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border,
                                  backgroundColor: pressed ? theme.backgroundSelected : 'transparent',
                                }]}>
                                <View style={styles.drillName}>
                                  <ThemedText type="small" numberOfLines={2}>{txn.item}</ThemedText>
                                  <ThemedText type="small" themeColor="textSecondary">{dayOfMonthLabel(txn.date)}</ThemedText>
                                </View>
                                <ThemedText type="smallBold" style={styles.txnAmount}>{formatMoney(txn.amount, 2)}</ThemedText>
                                <Ionicons name="pencil-outline" size={16} color={theme.primary} />
                              </Pressable>
                            ))}
                          </View>;
                        })}
                      </Card>
                      {drillTrend && <Card>
                        <ThemedText type="smallBold">Monthly spending · tap to change month</ThemedText>
                        <CategoryTrendChart points={drillTrend.points} avg={drillTrend.avg}
                          target={drillTrend.target} height={175} selectedIndex={trendMonths.indexOf(month)}
                          onMonth={index => showMonth(trendMonths[index], openCategory)} />
                        <ChartValueTable columns={['Month', 'Spent', '3-mo avg']}
                          selectedIndex={trendMonths.indexOf(month)}
                          onSelectRow={index => showMonth(trendMonths[index], openCategory)}
                          rows={drillTrend.points.map((point, index) => {
                            const avg = drillTrend.avg[index];
                            return [point.label, formatMoney(point.value, 2), avg == null ? '—' : formatMoney(avg, 2)];
                          })} />
                      </Card>}
                    </> : report.categories.length ? <Card>
                      <ThemedText type="small" themeColor="textSecondary">Select a category to review and edit its charges.</ThemedText>
                      {report.categories.map(category => (
                        <Pressable key={category.name} accessibilityRole="button"
                          onPress={() => showMonth(month, category.name)} style={styles.drillSubRow}>
                          <View style={[styles.drillDotSmall, { backgroundColor: category.color }]} />
                          <View style={styles.drillName}>
                            <ThemedText type="smallBold">{category.name}</ThemedText>
                            {report.showShares && <View style={[styles.shareTrack, { backgroundColor: theme.backgroundSelected }]}>
                              <View style={{ height: 4, backgroundColor: category.color, width: `${100 * category.value / report.spendM}%` }} />
                            </View>}
                          </View>
                          <View style={{ alignItems: 'flex-end' }}>
                            <ThemedText type="money">{formatMoney(category.value, 2)}</ThemedText>
                            {report.showShares && <ThemedText type="small" themeColor="textSecondary">
                              {Math.round(100 * category.value / report.spendM)}%
                            </ThemedText>}
                          </View>
                          <Ionicons name="chevron-forward" size={16} color={theme.primary} />
                        </Pressable>
                      ))}
                    </Card> : <ThemedText>No spending recorded in {formatMonth(month)}.</ThemedText>}
                  </> : null}
                </ScrollView>
                {editor && <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
                  {editing ? <TransactionEditorModal embedded bank={editing.source === 'bank'} refund={editing.moneyOut < 0}
                    draft={editor} options={options} onChange={setEditor} onClose={() => setEditor(null)} onSave={save} />
                    : <Card><ThemedText>This entry is no longer available.</ThemedText>
                      <Pressable onPress={closeSheet}><ThemedText type="smallBold">Close</ThemedText></Pressable></Card>}
                </View>}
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
            {lifeProfile.savingsApyPct.toFixed(1)}% APY in your retirement plan, with no market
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
  summaryLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    padding: Spacing.three,
    borderRadius: 12,
  },
  shareTrack: {
    marginTop: 5,
    borderRadius: 2,
    overflow: 'hidden',
  },
  drillSubRow: {
    minHeight: 44,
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
    minHeight: 48,
    paddingVertical: Spacing.two,
    paddingLeft: Spacing.two,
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
