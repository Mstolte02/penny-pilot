import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { GoalProgress } from '@/components/goal-progress';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import { buildCategoryOptions, categoryPatch, CategoryEditSheet } from '@/components/category-edit-sheet';
import { CategoryDetailSheet } from '@/components/category-detail-sheet';
import { MonthOverview } from '@/components/month-overview';
import { ChartValueTable, ExpandableChart } from '@/components/chart-expander';
import { DebtLineFields } from '@/components/debt-line-fields';
import {
  BudgetEditorField,
  DestinationStat,
  GoalEditorModal,
  methodLabel,
  MethodModal,
  MoveConfirmModal,
  PlannedExpenseModal,
} from '@/components/plan-editors';
import type { GoalEditorDraft, PlannedExpenseDraft } from '@/components/plan-editors';
import { RuleRow, StyledBudgetLayout } from '@/components/plan-style-layout';
import { DueDayField } from '@/components/due-day-field';
import { FlightPathCard } from '@/components/flight-path-card';
import { LifetimeSummary } from '@/components/lifetime-summary';
import { LineChart } from '@/components/mini-charts';
import { FadeInUp } from '@/components/penny-motion';
import {
  Card,
  PANEL_BOTTOM_INSET,
  PennyBadge,
  PillButton,
  ProgressBar,
  Screen,
  SpeechBubble,
  ToggleChip,
} from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { chartPalette, colorForCategory, Radius, Spacing } from '@/constants/theme';
import { BUDGET_STYLE_KEY, lifetimeCopy } from '@/constants/penny-voice';
import { iconForCategory } from '@/constants/category-icons';
import { LuggageTag, Medal } from '@/components/flight-deck';
import type { BudgetStyle } from '@/domain/finance';
import {
  chooseSavingsProjectionPace,
  householdMonthlyNets,
  careerIncomeGrowthAnnual,
  lifetimePlanSummary,
  observedMonthlyIncome,
  planObligationTotals,
  projectGoalPath,
} from '@/domain/lifetime-utility';
import { fiftyThirtyTwentyAmounts } from '@/domain/obligations';
import {
  formatMoney,
  formatMonth,
  monthKey,
  monthlyIncome as incomeByMonth,
  monthlySpend,
  todayLocal,
} from '@/domain/mobile-finance';
import { useTheme } from '@/hooks/use-theme';
import {
  forecastLineAmount,
  lineMatchesTransaction,
  useFinance,
  type ForecastMethod,
  type GoalPlan,
  type PlanLine,
  type PlannedExpensePlan,
  type StoredTransaction,
} from '@/services/finance-store';

const SEGMENTS = [
  { label: 'Budget', value: 'budget' },
  { label: 'Goals', value: 'goals' },
];

const MOVE_AMOUNTS = [25, 50, 100];

// Plain names for the forecast methods. The math (3/6/9/12-month averages and an
// exponentially weighted average) stays behind the scenes.
const HORIZON_OPTIONS = [
  { label: '1 year', value: 12 },
  { label: '2 years', value: 24 },
  { label: '3 years', value: 36 },
];

const BUDGET_STYLE_OPTIONS: { label: string; value: BudgetStyle; explainer: string }[] = [
  {
    label: 'Guided flexible',
    value: 'guided-flexible',
    explainer:
      'Penny sets flexible lines from your spending history and leaves fixed bills alone. Easiest to start with.',
  },
  {
    label: '50/30/20',
    value: 'fifty-thirty-twenty',
    explainer:
      '50% of income to needs, 30% to wants, 20% to savings. Debt payments count as needs, with the rate on the line. Penny checks your plan against those targets below.',
  },
  {
    label: 'Zero-based',
    value: 'zero-based',
    explainer:
      'Every dollar gets a job before the month starts. Income minus what you assign should come out to zero.',
  },
  {
    label: 'Envelopes',
    value: 'envelopes',
    explainer:
      'Each category is an envelope of cash. When one runs empty, you stop spending there or move money in.',
  },
];

function monthInputAfter(startDate: string, count: number) {
  const [year, monthNumber] = startDate.split('-').map(Number);
  const date = new Date(year, monthNumber - 1 + count, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function monthsBetween(startMonth: string, endMonth: string) {
  const [startYear, startNumber] = startMonth.split('-').map(Number);
  const [endYear, endNumber] = endMonth.split('-').map(Number);
  return (endYear - startYear) * 12 + (endNumber - startNumber);
}

function shortMonth(month: string) {
  return formatMonth(month).replace(/ \d{2}(\d{2})$/, " '$1");
}

export default function PlanScreen() {
  const theme = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ addName?: string; addAmount?: string; tool?: string; goal?: string }>();
  const {
    spending: transactions,
    transactions: ledger,
    planLines: lines,
    setPlanLines: setLines,
    adjustments,
    setAdjustments,
    goals,
    setGoals,
    plannedExpenses,
    setPlannedExpenses,
    lifeProfile,
    setLifeProfile,
    updateTransaction,
  } = useFinance();
  const [detailSection, setDetailSection] = useState<string | null>(null);
  const [categoryEditFor, setCategoryEditFor] = useState<StoredTransaction | null>(null);
  // iOS shows one popup at a time: the detail sheet steps aside while a category is changed.
  const [returnToSection, setReturnToSection] = useState<string | null>(null);
  const editFromDetail = (row: StoredTransaction) => {
    setReturnToSection(detailSection);
    setDetailSection(null);
    setTimeout(() => setCategoryEditFor(row), Platform.OS === 'ios' ? 350 : 0);
  };
  const closeCategoryEdit = () => {
    setCategoryEditFor(null);
    const back = returnToSection;
    setReturnToSection(null);
    if (back) setTimeout(() => setDetailSection(back), Platform.OS === 'ios' ? 350 : 0);
  };
  const categoryOptions = useMemo(() => buildCategoryOptions(lines, transactions), [lines, transactions]);
  const [active, setActive] = useState(params.tool === 'goals' ? 'goals' : 'budget');
  const [editing, setEditing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const budgetScroll = useRef<ScrollView>(null);
  const [openSection, setOpenSection] = useState<string | null>(null);
  const [moveMode, setMoveMode] = useState(false);
  const [moveFrom, setMoveFrom] = useState<string | null>(null);
  const [moveTo, setMoveTo] = useState<string | null>(null);
  const [moveAmountText, setMoveAmountText] = useState('');
  const [pendingMoveAmount, setPendingMoveAmount] = useState<number | null>(null);
  const [methodLineId, setMethodLineId] = useState<string | null>(null);
  const [addSection, setAddSection] = useState('Subscriptions & Fun');
  const [budgetStyle, setBudgetStyle] = useState<BudgetStyle>('guided-flexible');
  const [styleGuideOpen, setStyleGuideOpen] = useState(false);
  const [categoryEditor, setCategoryEditor] = useState<
    { mode: 'add' } | { mode: 'edit'; original: string } | null
  >(null);
  const [categoryName, setCategoryName] = useState('');
  const [horizon, setHorizon] = useState(24);
  const [selectedGoalId, setSelectedGoalId] = useState('home');
  useFocusEffect(useCallback(() => {
    setActive(params.tool === 'goals' ? 'goals' : 'budget');
    if (params.tool === 'goals' && params.goal) setSelectedGoalId(params.goal);
  }, [params.tool, params.goal]));
  const [goalEditor, setGoalEditor] = useState<GoalEditorDraft | null>(null);
  const [expenseEditor, setExpenseEditor] = useState<PlannedExpenseDraft | null>(null);

  const forecastFor = (line: PlanLine, method: ForecastMethod) =>
    forecastLineAmount(line, method, transactions);

  // The style chosen in the setup wizard shapes this screen; changing it here
  // persists right back to the same place.
  useEffect(() => {
    AsyncStorage.getItem(BUDGET_STYLE_KEY)
      .then((value) => {
        if (
          value === 'guided-flexible' ||
          value === 'fifty-thirty-twenty' ||
          value === 'zero-based' ||
          value === 'envelopes'
        ) {
          setBudgetStyle(value);
        }
      })
      .catch(() => {});
  }, []);

  const chooseBudgetStyle = (style: BudgetStyle) => {
    setBudgetStyle(style);
    AsyncStorage.setItem(BUDGET_STYLE_KEY, style).catch(() => {});
  };

  const sections = useMemo(() => {
    const now = new Date();
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const spentByCategory = new Map<string, number>();
    for (const transaction of transactions) {
      if (transaction.type !== 'expense') continue;
      if (monthKey(transaction.date) !== currentMonth) continue;
      spentByCategory.set(
        transaction.category,
        (spentByCategory.get(transaction.category) ?? 0) + transaction.moneyOut
      );
    }

    const byTitle = new Map<string, { title: string; lines: PlanLine[]; capacity: number }>();
    for (const line of lines) {
      const entry =
        byTitle.get(line.section) ?? { title: line.section, lines: [], capacity: 0 };
      entry.lines.push(line);
      entry.capacity += line.amount;
      byTitle.set(line.section, entry);
    }
    return Array.from(byTitle.values()).map((section) => ({
      ...section,
      capacity: Math.max(0, section.capacity + (adjustments[section.title] ?? 0)),
      spent: spentByCategory.get(section.title) ?? 0,
    }));
  }, [lines, adjustments, transactions]);

  const monthlyIncome = useMemo(() => lifeProfile.monthlyTakeHome || observedMonthlyIncome(transactions),
    [lifeProfile.monthlyTakeHome, transactions]);
  const obligationTotals = useMemo(() => planObligationTotals(lines), [lines]);
  const lifetime = useMemo(
    () =>
      lifetimePlanSummary({
        profile: lifeProfile,
        observedMonthlyIncome: monthlyIncome,
        fixedObligations: obligationTotals.fixedObligations,
        flexibleBudget: obligationTotals.flexibleBudget,
      }),
    [lifeProfile, monthlyIncome, obligationTotals]
  );
  const totalCapacity = sections.reduce((sum, section) => sum + section.capacity, 0);
  const savingsTarget = monthlyIncome - totalCapacity;
  const overCommitted = savingsTarget < 0;
  const methodLine = lines.find((line) => line.id === methodLineId) ?? null;
  const ruleBuckets = fiftyThirtyTwentyAmounts(
    sections.map((section) => ({ title: section.title, amount: section.capacity }))
  );
  const needsTotal = ruleBuckets.needs;
  const wantsTotal = ruleBuckets.wants;
  const savingsGrade = ruleBuckets.savings + Math.max(0, savingsTarget);
  const activeStyle = BUDGET_STYLE_OPTIONS.find((option) => option.value === budgetStyle);

  const pendingAdd =
    params.addName && params.addAmount
      ? { name: String(params.addName), amount: Number(params.addAmount) || 0 }
      : null;

  const moveFuel = (amount: number) => {
    if (!moveFrom || !moveTo || moveFrom === moveTo) return;
    setAdjustments((current) => ({
      ...current,
      [moveFrom]: (current[moveFrom] ?? 0) - amount,
      [moveTo]: (current[moveTo] ?? 0) + amount,
    }));
    setMoveAmountText('');
    setPendingMoveAmount(null);
  };

  const requestMoveFuel = (amount: number) => {
    if (!moveFrom || !moveTo || moveFrom === moveTo || amount <= 0) return;
    setPendingMoveAmount(Math.round(amount));
  };

  const requestCustomMoveFuel = () => {
    const amount = Number(moveAmountText.replace(/[^0-9.]/g, '')) || 0;
    requestMoveFuel(amount);
  };

  const updateLine = (id: string, patch: Partial<PlanLine>) =>
    setLines((current) =>
      current.map((line) => {
        if (line.id !== id) return line;
        return { ...line, ...patch };
      })
    );

  const renameLine = (id: string, name: string) =>
    setLines((current) => current.map((line) => (line.id === id ? { ...line, name } : line)));

  const deleteLine = (id: string) =>
    setLines((current) => current.filter((line) => line.id !== id));

  const addLineToSection = (section: string) =>
    setLines((current) => [
      ...current,
      {
        id: `${section}::line-${Date.now()}`,
        section,
        name: 'New item',
        type: 'fixed',
        amount: 0,
        method: 'avg6',
      },
    ]);

  const openCategoryEditor = (original?: string) => {
    setCategoryEditor(original ? { mode: 'edit', original } : { mode: 'add' });
    setCategoryName(original ?? '');
  };

  const saveCategoryEditor = () => {
    if (!categoryEditor) return;
    const name = categoryName.trim();
    if (!name) return;

    if (categoryEditor.mode === 'add') {
      const exists = lines.some((line) => line.section.toLowerCase() === name.toLowerCase());
      if (!exists) {
        setLines((current) => [
          ...current,
          {
            id: `${name}::line-${Date.now()}`,
            section: name,
            name: 'New item',
            type: 'fixed',
            amount: 0,
            method: 'avg6',
          },
        ]);
      }
      setOpenSection(name);
    } else {
      const { original } = categoryEditor;
      setLines((current) =>
        current.map((line) => (line.section === original ? { ...line, section: name } : line))
      );
      setAdjustments((current) => {
        if (!(original in current)) return current;
        const { [original]: moved, ...rest } = current;
        return { ...rest, [name]: (rest[name] ?? 0) + moved };
      });
      setOpenSection((current) => (current === original ? name : current));
    }
    setCategoryEditor(null);
  };

  const deleteCategory = () => {
    if (!categoryEditor || categoryEditor.mode !== 'edit') return;
    const { original } = categoryEditor;
    setLines((current) => current.filter((line) => line.section !== original));
    setAdjustments((current) => {
      const { [original]: removed, ...rest } = current;
      void removed;
      return rest;
    });
    setOpenSection((current) => (current === original ? null : current));
    setCategoryEditor(null);
  };

  const addPendingToPlan = () => {
    if (!pendingAdd) return;
    setLines((current) => [
      ...current,
      {
        id: `${addSection}::${pendingAdd.name}`,
        section: addSection,
        name: pendingAdd.name,
        type: 'fixed',
        amount: Math.round(pendingAdd.amount),
        method: 'avg6',
      },
    ]);
    setOpenSection(addSection);
    router.setParams({ addName: '', addAmount: '' });
  };

  const openGoalEditor = (goalToEdit?: GoalPlan) => {
    setGoalEditor({
      id: goalToEdit?.id,
      name: goalToEdit?.name ?? '',
      target: goalToEdit ? String(goalToEdit.target) : '',
      current: goalToEdit ? String(goalToEdit.current) : '',
      monthlyTarget: goalToEdit ? String(goalToEdit.monthlyTarget) : '',
      targetDate: goalToEdit?.targetDate ?? monthInputAfter(todayLocal(), 18),
      mode: goalToEdit?.mode ?? 'track',
    });
  };

  const saveGoalEditor = () => {
    if (!goalEditor) return;
    const id = goalEditor.id ?? `goal-${Date.now()}`;
    const next: GoalPlan = {
      id,
      name: goalEditor.name.trim() || 'Untitled goal',
      target: Number(goalEditor.target.replace(/[^0-9.]/g, '')) || 0,
      current: Number(goalEditor.current.replace(/[^0-9.]/g, '')) || 0,
      monthlyTarget: Number(goalEditor.monthlyTarget.replace(/[^0-9.]/g, '')) || 0,
      targetDate: goalEditor.targetDate,
      mode: goalEditor.mode,
    };
    setGoals((current) =>
      current.some((goalItem) => goalItem.id === id)
        ? current.map((goalItem) => (goalItem.id === id ? next : goalItem))
        : [...current, next]
    );
    setSelectedGoalId(id);
    setGoalEditor(null);
  };

  const openExpenseEditor = (expense?: PlannedExpensePlan) => {
    setExpenseEditor({
      id: expense?.id,
      saved: expense?.saved == null ? '' : String(expense.saved),
      name: expense?.name ?? '',
      date: expense ? (expense.date.length === 7 ? expense.date + '-01' : expense.date) : monthInputAfter(todayLocal(), 6) + '-01',
      amount: expense ? String(expense.amount) : '',
    });
  };

  const saveExpenseEditor = (next: PlannedExpensePlan) => {
    const { id } = next;
    setPlannedExpenses((current) =>
      current.some((expense) => expense.id === id)
        ? current.map((expense) => (expense.id === id ? next : expense))
        : [...current, next].sort((a, b) => a.date.localeCompare(b.date))
    );
    setExpenseEditor(null);
  };

  const selectedGoal = goals.find((entry) => entry.id === selectedGoalId) ?? goals[0];

  const projection = useMemo(() => {
    const actualPace = chooseSavingsProjectionPace(householdMonthlyNets(transactions));
    const savingsGoal = selectedGoal ?? goals[0];
    const plannedForProjection = plannedExpenses.map((expense) => ({
      date: expense.date,
      description: expense.name,
      amount: expense.amount,
    }));
    // Each goal gets only its share of the household pace, at the life-profile APY.
    // Ongoing bills are already inside that pace, so template recurring costs are not applied.
    const pathInput = savingsGoal
      ? {
          goal: savingsGoal,
          goals,
          householdActualMonthly: actualPace,
          householdBudgetedMonthly:
            lifetime.incomeSource === 'none' ? null : Math.max(0, lifetime.freeToLive),
          plannedExpenses: plannedForProjection,
          savingsApyPct: lifeProfile.savingsApyPct,
          startDate: todayLocal(),
          horizonMonths: horizon,
        }
      : null;
    const path = pathInput ? projectGoalPath(pathInput) : null;
    const careerGrowth = careerIncomeGrowthAnnual(lifeProfile);
    const careerPath =
      pathInput && careerGrowth !== 0 ? projectGoalPath({ ...pathInput, paceGrowthAnnual: careerGrowth }) : null;
    const points = path?.points ?? [];
    const expenseMonths = new Set(
      plannedExpenses.map((expense) => expense.date.slice(0, 7))
    );
    const markerIndexes = points
      .map((point, index) => (expenseMonths.has(point.month) ? index : -1))
      .filter((index) => index >= 0);

    return {
      points,
      actualPace,
      markerIndexes,
      share: path?.share ?? null,
      careerGrowth,
      careerMonth: careerPath?.actualMonth ?? null,
      flatMonth: path?.actualMonth ?? null,
    };
  }, [
    goals,
    horizon,
    lifeProfile,
    lifetime.freeToLive,
    lifetime.incomeSource,
    plannedExpenses,
    selectedGoal,
    transactions,
  ]);

  const goalSummary = useMemo(() => {
    const target = selectedGoal?.target ?? 0;
    const current = selectedGoal?.current ?? 0;
    const progress = target > 0 ? Math.min(current / target, 1) : 0;
    const actualIndex = projection.points.findIndex((point) => point.actual >= target);
    const budgetedIndex = projection.points.findIndex((point) => point.budgeted >= target);
    const startMonth = projection.points[0]?.month ?? todayLocal().slice(0, 7);
    const actualMonth = actualIndex >= 0 ? projection.points[actualIndex]?.month : null;
    const budgetedMonth = budgetedIndex >= 0 ? projection.points[budgetedIndex]?.month : null;
    const deadlineIndex = selectedGoal?.targetDate
      ? monthsBetween(startMonth, selectedGoal.targetDate.slice(0, 7))
      : null;
    const earlyBy =
      deadlineIndex !== null && actualIndex >= 0 ? Math.max(0, deadlineIndex - actualIndex) : 0;
    const lateBy =
      deadlineIndex !== null && actualIndex >= 0 ? Math.max(0, actualIndex - deadlineIndex) : 0;

    return {
      progress,
      actualMonth,
      budgetedMonth,
      actualIndex,
      deadlineIndex,
      earlyBy,
      lateBy,
      label:
        selectedGoal?.mode === 'deadline'
          ? actualIndex < 0
            ? `Need by ${formatMonth(selectedGoal.targetDate)} · not on track yet`
            : actualIndex <= (deadlineIndex ?? -1)
              ? `Need by ${formatMonth(selectedGoal.targetDate)} · on track${earlyBy > 0 ? ` and early by ${earlyBy} mo` : ''}`
              : `Need by ${formatMonth(selectedGoal.targetDate)} · behind by ${lateBy} mo`
          : actualMonth
            ? `Expected by ${formatMonth(actualMonth)} · ${Math.floor(progress * 100)}% of the way there`
            : `${Math.round(progress * 100)}% there · arrives after this projection`,
    };
  }, [projection.points, selectedGoal]);

  const now = new Date();
  const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const received = incomeByMonth(transactions)[thisMonth] ?? 0;
  const monthIn = Math.max(received, monthlyIncome);
  const monthOut = monthlySpend(transactions).find((row) => row.month === thisMonth)?.total ?? 0;
  const showGoals = params.tool === 'goals';
  const showRetirement = params.tool === 'retirement';
  const showStyles = params.tool === 'styles';
  const calm = !editing && !moveMode;

  return (
    <Screen
      eyebrow="This month"
      title="Month"
      subtitle="Money in, money out, and the plan"
      mascot={<PennyBadge expression={overCommitted ? 'concerned' : 'happy'} />}
      segments={showGoals ? SEGMENTS : undefined}
      active={showGoals ? active : undefined}
      onSelect={showGoals ? setActive : undefined}>
      {active === 'budget' ? (
        <ScrollView
          ref={budgetScroll}
          style={styles.panel}
          contentContainerStyle={styles.body}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          {pendingAdd ? (
            <Card style={[styles.addCard, { borderColor: theme.primary }]}>
              <ThemedText type="smallBold">
                Add {pendingAdd.name} ({formatMoney(pendingAdd.amount)}/mo) to your budget?
              </ThemedText>
              <View style={styles.chips}>
                {sections.map((section) => (
                  <ToggleChip
                    key={section.title}
                    label={section.title}
                    selected={addSection === section.title}
                    onPress={() => setAddSection(section.title)}
                  />
                ))}
              </View>
              <View style={styles.addActions}>
                <PillButton tone="primary" onPress={addPendingToPlan}>
                  Add to {addSection}
                </PillButton>
                <PillButton onPress={() => router.setParams({ addName: '', addAmount: '' })}>
                  Not now
                </PillButton>
              </View>
            </Card>
          ) : null}

          <View style={styles.topRow}>
            {calm ? <PillButton tone="primary" onPress={() => router.push({ pathname: '/logbook', params: { tab: 'report' } })}>
              Monthly report
            </PillButton> : <ThemedText type="smallBold">
              {moveMode ? 'Moving money' : 'Editing the plan'}
            </ThemedText>}
            {calm ? (
              <PillButton tone="quiet" onPress={() => setMenuOpen((value) => !value)}>
                Edit plan ▾
              </PillButton>
            ) : (
              <PillButton
                tone="primary"
                onPress={() => {
                  setEditing(false);
                  setMoveMode(false);
                  setMoveFrom(null);
                  setMoveTo(null);
                }}>
                Done
              </PillButton>
            )}
          </View>
          <Modal visible={calm && menuOpen} transparent animationType="fade" onRequestClose={() => setMenuOpen(false)}>
            <Pressable accessibilityLabel="Close menu" style={styles.planMenuScrim} onPress={() => setMenuOpen(false)}>
            <View style={[styles.planMenu, { backgroundColor: theme.backgroundElement, borderColor: theme.borderStrong }]}>
              <ThemedText type="section" style={styles.planMenuTitle}>
                Edit plan
              </ThemedText>
              {[
                { label: 'Change amounts', onPress: () => setEditing(true) },
                {
                  label: 'Move money',
                  onPress: () => {
                    setEditing(true);
                    setMoveMode(true);
                  },
                },
                { label: 'Add a category', onPress: () => openCategoryEditor() },
                { label: 'Add a charge by hand', onPress: () => router.push({ pathname: '/transactions', params: { add: '1' } }) },
                { label: 'Budget style', onPress: () => router.setParams({ tool: 'styles' }) },
                { label: 'Goals', onPress: () => router.setParams({ tool: 'goals' }) },
                { label: 'Retirement', onPress: () => router.setParams({ tool: 'retirement' }) },
              ].map((item, index) => (
                <Pressable
                  key={item.label}
                  accessibilityRole="button"
                  onPress={() => {
                    setMenuOpen(false);
                    item.onPress();
                    // Show what the choice opened instead of leaving it off screen.
                    budgetScroll.current?.scrollTo({ y: 0, animated: true });
                  }}
                  style={({ pressed }) => [
                    styles.planMenuItem,
                    index > 0 && { borderTopColor: theme.border, borderTopWidth: 1 },
                    pressed && { opacity: 0.6 },
                  ]}>
                  <ThemedText>{item.label}</ThemedText>
                </Pressable>
              ))}
            </View>
            </Pressable>
          </Modal>
          {calm ? (
            <MonthOverview
              sections={sections}
              transactions={transactions}
              month={thisMonth}
              monthIn={monthIn}
              received={received}
              monthOut={monthOut}
              onOpenCharges={setDetailSection}
            />
          ) : (
            <ThemedText type="small" themeColor="textSecondary">
              {formatMoney(totalCapacity)} planned monthly
              {monthlyIncome > 0
                ? ` · ${formatMoney(Math.max(0, savingsTarget))} unassigned from planned income`
                : ''}
            </ThemedText>
          )}

          {showRetirement ? (
            <>
              <LifetimeSummary summary={lifetime} showRunway={false} />
              <FlightPathCard
                profile={lifeProfile}
                onChange={(patch) => setLifeProfile((current) => ({ ...current, ...patch }))}
              />
            </>
          ) : null}

          {showStyles ? (
          <Card style={styles.styleCard}>
            <ThemedText type="smallBold">Budget style</ThemedText>
            <View style={styles.chips}>
              {BUDGET_STYLE_OPTIONS.map((option) => (
                <ToggleChip
                  key={option.value}
                  label={option.label}
                  selected={budgetStyle === option.value}
                  onPress={() => chooseBudgetStyle(option.value)}
                />
              ))}
            </View>
            <ThemedText type="small" themeColor="textSecondary">
              {activeStyle?.explainer}
            </ThemedText>
            {budgetStyle === 'fifty-thirty-twenty' ? (
              <View style={styles.ruleRows}>
                <RuleRow label="Needs" actual={needsTotal} target={monthlyIncome * 0.5} />
                <RuleRow label="Wants" actual={wantsTotal} target={monthlyIncome * 0.3} />
                <RuleRow label="Savings" actual={savingsGrade} target={monthlyIncome * 0.2} />
                <ThemedText type="small" themeColor="textSecondary">
                  {lifetimeCopy.debtInNeeds}
                </ThemedText>
              </View>
            ) : null}
            {budgetStyle === 'zero-based' ? (
              <ThemedText
                type="small"
                style={{ color: overCommitted ? theme.danger : theme.success }}>
                {overCommitted
                  ? `You've assigned ${formatMoney(Math.abs(savingsTarget))} more than your income. Trim a category to get back to zero.`
                  : `${formatMoney(monthlyIncome)} income − ${formatMoney(totalCapacity)} assigned − ${formatMoney(Math.max(0, savingsTarget))} to goals = $0 · every dollar has a job ✓`}
              </ThemedText>
            ) : null}
          </Card>
          ) : null}

          {showStyles ? (
          <Card style={styles.styleCard}>
            <Pressable
              onPress={() => setStyleGuideOpen((value) => !value)}
              style={styles.guideToggleRow}>
              <ThemedText type="smallBold">Budget style guide</ThemedText>
              <ThemedText type="smallBold" themeColor="textSecondary">
                {styleGuideOpen ? '⌃' : '⌄'}
              </ThemedText>
            </Pressable>
            {styleGuideOpen
              ? BUDGET_STYLE_OPTIONS.map((option) => (
                  <View key={option.value} style={[styles.guideRow, { borderTopColor: theme.border }]}>
                    <ThemedText type="smallBold">{option.label}</ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {option.explainer}
                    </ThemedText>
                  </View>
                ))
              : null}
          </Card>
          ) : null}

          {moveMode ? (
            <Card style={[styles.moveCard, { borderColor: theme.primary }]}>
              <ThemedText type="smallBold">
                {!moveFrom
                  ? 'Tap the category to take money from'
                  : !moveTo
                    ? `From ${moveFrom}. Now tap the category to add to`
                    : `${moveFrom} → ${moveTo}`}
              </ThemedText>
              {moveFrom && moveTo ? (
                <>
                  <View style={styles.chips}>
                    {MOVE_AMOUNTS.map((amount) => (
                      <ToggleChip
                        key={amount}
                        label={`Move ${formatMoney(amount)}`}
                        onPress={() => requestMoveFuel(amount)}
                      />
                    ))}
                  </View>
                  <View style={styles.customMoveRow}>
                    <TextInput
                      value={moveAmountText}
                      onChangeText={setMoveAmountText}
                      keyboardType="numeric"
                      placeholder="Custom amount"
                      placeholderTextColor={theme.textSecondary}
                      style={[
                        styles.customMoveInput,
                        { borderColor: theme.border, color: theme.text, backgroundColor: theme.backgroundElement },
                      ]}
                    />
                    <PillButton tone="primary" onPress={requestCustomMoveFuel}>
                      Review move
                    </PillButton>
                  </View>
                </>
              ) : null}
            </Card>
          ) : null}

          {!calm && budgetStyle !== 'guided-flexible' ? (
            <StyledBudgetLayout
              styleValue={budgetStyle}
              sections={sections}
              monthlyIncome={monthlyIncome}
              savingsApyPct={lifeProfile.savingsApyPct}
              onUpdateLine={updateLine}
            />
          ) : null}

          {!calm && budgetStyle === 'guided-flexible' ? sections.map((section, sectionIndex) => {
            const selected = moveMode && (moveFrom === section.title || moveTo === section.title);
            const sectionColor = colorForCategory(section.title, sectionIndex);
            const spentFraction =
              section.capacity > 0 ? Math.min(section.spent / section.capacity, 1) : 0;
            const overspent = section.capacity > 0 && section.spent > section.capacity;
            return (
              <FadeInUp key={section.title} delay={Math.min(sectionIndex * 45, 270)}>
              <Pressable
                onPress={() => {
                  if (!editing && !moveMode) {
                    setOpenSection((current) => (current === section.title ? null : section.title));
                    return;
                  }
                  if (moveMode) {
                    if (!moveFrom) setMoveFrom(section.title);
                    else if (!moveTo && section.title !== moveFrom) setMoveTo(section.title);
                    else if (section.title === moveFrom) setMoveFrom(null);
                    else if (section.title === moveTo) setMoveTo(null);
                    return;
                  }
                  setOpenSection((current) => (current === section.title ? null : section.title));
                }}>
                <Card
                  style={StyleSheet.flatten([
                    styles.gaugeCard,
                    selected && { borderColor: theme.primary, borderWidth: 2, borderBottomWidth: 3 },
                  ])}>
                  <View style={styles.planSectionHead}>
                    <Medal icon={iconForCategory(section.title)} color={sectionColor} size={40} />
                    <View style={styles.destinationCopy}>
                      <ThemedText type="section">{section.title}</ThemedText>
                      <ThemedText type="eyebrow" themeColor="textSecondary" style={styles.sectionTagline}>
                        {section.capacity > 0
                          ? `${formatMoney(section.spent)} spent of ${formatMoney(section.capacity)}`
                          : `${section.lines.length} ${section.lines.length === 1 ? 'line' : 'lines'}`}
                      </ThemedText>
                    </View>
                    {!moveMode ? (
                      <Ionicons
                        name={openSection === section.title ? 'chevron-up' : 'chevron-down'}
                        size={20}
                        color={theme.textSecondary}
                        accessibilityLabel={openSection === section.title ? 'Close' : 'Open'}
                      />
                    ) : null}
                  </View>
                  <LuggageTag color={sectionColor} height={38}>
                    <ThemedText type="section" style={styles.sectionTagValue} numberOfLines={1}>
                      {formatMoney(section.capacity)}
                    </ThemedText>
                  </LuggageTag>
                  {section.capacity > 0 ? (
                    <ProgressBar
                      value={spentFraction}
                      color={overspent ? theme.danger : sectionColor}
                    />
                  ) : null}
                  {openSection === section.title && !moveMode && !editing ? (
                    <View style={styles.lineList}>
                      {section.lines.map((line) => {
                        const lineSpent = transactions
                          .filter((row) => row.date.slice(0, 7) === thisMonth && lineMatchesTransaction(row, line))
                          .reduce((sum, row) => sum + row.moneyOut, 0);
                        const over = line.amount > 0 && lineSpent > line.amount;
                        return (
                          <View key={line.id} style={[styles.readLine, { borderTopColor: theme.border }]}>
                            <ThemedText type="small" style={styles.readLineName} numberOfLines={1}>
                              {line.name}
                            </ThemedText>
                            <ThemedText type="small" themeColor={over ? 'danger' : 'textSecondary'}>
                              {formatMoney(lineSpent)} of {formatMoney(line.amount)}
                            </ThemedText>
                          </View>
                        );
                      })}
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => setDetailSection(section.title)}
                        hitSlop={6}>
                        <ThemedText type="smallBold" style={{ color: theme.primary }}>
                          See the charges
                        </ThemedText>
                      </Pressable>
                    </View>
                  ) : null}
                  {openSection === section.title && !moveMode && editing ? (
                    <View style={styles.lineList}>
                      {section.lines.map((line) => (
                        <View key={line.id} style={[styles.lineRow, { borderTopColor: theme.border }]}>
                          <View style={styles.lineTop}>
                            <View style={styles.lineCopy}>
                              <TextInput
                                value={line.name}
                                onChangeText={(value) => renameLine(line.id, value)}
                                style={[
                                  styles.lineNameInput,
                                  { borderColor: theme.border, color: theme.text },
                                ]}
                              />
                              <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                                {line.type === 'fixed' ? 'Fixed amount' : methodLabel(line.method)}
                              </ThemedText>
                            </View>
                            <TextInput
                              value={String(Math.round(line.amount))}
                              keyboardType="numeric"
                              onChangeText={(value) =>
                                updateLine(line.id, { amount: Number(value.replace(/[^0-9.]/g, '')) || 0 })
                              }
                              style={[styles.amountInput, { borderColor: theme.border, color: theme.text }]}
                            />
                            <Pressable
                              accessibilityLabel={`Delete ${line.name}`}
                              hitSlop={8}
                              onPress={() => deleteLine(line.id)}
                              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
                              <ThemedText type="smallBold" style={{ color: theme.danger }}>
                                ✕
                              </ThemedText>
                            </Pressable>
                          </View>
                          {section.capacity > 0 ? (
                            <View style={styles.lineShare}>
                              <ThemedText type="eyebrow" themeColor="textSecondary" style={styles.lineShareLabel}>
                                {Math.round((line.amount / section.capacity) * 100)}% of category
                              </ThemedText>
                              <View style={{ flex: 1 }}>
                                <ProgressBar
                                  value={Math.min(line.amount / section.capacity, 1)}
                                  color={sectionColor}
                                />
                              </View>
                            </View>
                          ) : null}
                          {line.type === 'fixed' ? (
                            <DueDayField
                              name={line.name}
                              value={line.dueDay}
                              onChange={(dueDay) => updateLine(line.id, { dueDay })}
                            />
                          ) : null}
                          <DebtLineFields
                            line={line}
                            savingsApyPct={lifeProfile.savingsApyPct}
                            onChange={(patch) => updateLine(line.id, patch)}
                          />
                          <View style={styles.lineControls}>
                            <ToggleChip
                              label="Fixed"
                              selected={line.type === 'fixed'}
                              onPress={() => updateLine(line.id, { type: 'fixed' })}
                            />
                            <ToggleChip
                              label="Flexible"
                              selected={line.type === 'flexible'}
                              onPress={() => {
                                updateLine(line.id, { type: 'flexible' });
                                setMethodLineId(line.id);
                              }}
                            />
                            {line.type === 'flexible' ? (
                              <PillButton onPress={() => setMethodLineId(line.id)}>
                                Change method
                              </PillButton>
                            ) : null}
                          </View>
                        </View>
                      ))}
                      <View style={styles.sectionActions}>
                        <PillButton onPress={() => addLineToSection(section.title)}>
                          + Add subcategory
                        </PillButton>
                        <PillButton onPress={() => openCategoryEditor(section.title)}>
                          Edit category
                        </PillButton>
                      </View>
                    </View>
                  ) : null}
                </Card>
              </Pressable>
              </FadeInUp>
            );
          }) : null}

          {!calm ? (
            <>
              <PillButton tone="primary" onPress={() => openCategoryEditor()}>
                + Add category
              </PillButton>
              <SpeechBubble expression={overCommitted ? 'concerned' : 'default'}>
                {moveMode
                  ? 'What you move stays moved. Balancing the plan is up to you.'
                  : 'Tap a category to edit, rename, or delete its lines. Set them up however you like.'}
              </SpeechBubble>
            </>
          ) : null}
        </ScrollView>
      ) : (
        <ScrollView
          style={styles.panel}
          contentContainerStyle={styles.body}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <Card style={[styles.destinationCard, { borderColor: theme.info }]}>
            <View style={styles.destinationHead}>
              <View style={styles.destinationCopy}>
                <ThemedText type="small" style={{ color: theme.secondary }}>
                  GOAL · YOUR DESTINATION
                </ThemedText>
                <ThemedText type="section">{selectedGoal?.name ?? 'Goal'}</ThemedText>
                <ThemedText type="small" themeColor="textSecondary" numberOfLines={2}>
                  {goalSummary.label}
                </ThemedText>
              </View>
            </View>
            {selectedGoal && <GoalProgress current={selectedGoal.current} target={selectedGoal.target} />}
            {goals.length > 1 ? (
              <View style={styles.chips}>
                {goals.map((goalItem) => (
                  <ToggleChip
                    key={goalItem.id}
                    label={goalItem.name}
                    selected={goalItem.id === selectedGoal?.id}
                    onPress={() => setSelectedGoalId(goalItem.id)}
                  />
                ))}
              </View>
            ) : null}
            <View style={styles.chips}>
              <ToggleChip
                label="Track arrival"
                selected={selectedGoal?.mode === 'track'}
                onPress={() =>
                  selectedGoal &&
                  setGoals((current) =>
                    current.map((goalItem) =>
                      goalItem.id === selectedGoal.id ? { ...goalItem, mode: 'track' } : goalItem
                    )
                  )
                }
              />
              <ToggleChip
                label="Need by date"
                selected={selectedGoal?.mode === 'deadline'}
                onPress={() =>
                  selectedGoal &&
                  setGoals((current) =>
                    current.map((goalItem) =>
                      goalItem.id === selectedGoal.id ? { ...goalItem, mode: 'deadline' } : goalItem
                    )
                  )
                }
              />
            </View>
            <View style={styles.destinationStats}>
              <DestinationStat label="Saved" value={formatMoney(selectedGoal?.current ?? 0)} />
              <DestinationStat label="Goal" value={formatMoney(selectedGoal?.target ?? 0)} />
              <DestinationStat
                label="This goal’s share"
                value={`${formatMoney(projection.share?.actualMonthly ?? 0)}/mo`}
              />
              <ThemedText type="small" themeColor="textSecondary">
                {lifetimeCopy.goalPaceNote}
                {projection.share
                  ? ` This goal’s planned pace is ${formatMoney(projection.share.budgetedMonthly)}/mo.`
                  : ''}
              </ThemedText>
              {projection.careerGrowth !== 0 &&
              projection.careerMonth &&
              projection.careerMonth !== projection.flatMonth ? (
                <ThemedText type="small" themeColor="textSecondary">
                  Flat income arrives {projection.flatMonth ? formatMonth(projection.flatMonth) : 'after this window'}.
                  Along your career income curve, {formatMonth(projection.careerMonth)}. {lifetimeCopy.careerCurveNote}{' '}
                  Pace grows about {Math.round(projection.careerGrowth * 1000) / 10}% a year, from today’s income toward
                  the 10-year figure in your retirement plan.
                </ThemedText>
              ) : null}
            </View>
            <View style={styles.addActions}>
              <PillButton tone="primary" onPress={() => openGoalEditor()}>
                Add goal
              </PillButton>
              {selectedGoal ? (
                <PillButton onPress={() => openGoalEditor(selectedGoal)}>Edit goal</PillButton>
              ) : null}
            </View>
          </Card>

          <Card style={styles.projectionCard}>
            <ThemedText type="smallBold">Savings projection</ThemedText>
            <View style={styles.chips}>
              {HORIZON_OPTIONS.map((option) => (
                <ToggleChip
                  key={option.value}
                  label={option.label}
                  selected={horizon === option.value}
                  onPress={() => setHorizon(option.value)}
                />
              ))}
            </View>
            <ExpandableChart
              title="Savings projection"
              subtitle={`Actual pace ${formatMoney(projection.actualPace)}/mo vs the budgeted plan`}
              renderExpanded={() => (
                <>
                  <LineChart
                    height={320}
                    formatValue={(value) => formatMoney(value)}
                    series={[
                      {
                        points: projection.points.map((point) => ({
                          label: shortMonth(point.month),
                          value: point.actual,
                        })),
                        color: chartPalette.steelBlue,
                        area: true,
                      },
                      {
                        points: projection.points.map((point) => ({
                          label: shortMonth(point.month),
                          value: point.budgeted,
                        })),
                        color: theme.textSecondary,
                        dashed: true,
                      },
                    ]}
                    markers={projection.markerIndexes.map((pointIndex) => ({
                      seriesIndex: 0,
                      pointIndex,
                    }))}
                    legend={[
                      { label: 'Actual pace', color: chartPalette.steelBlue },
                      { label: 'Budgeted plan', color: theme.textSecondary, dashed: true },
                    ]}
                  />
                  <ChartValueTable
                    columns={['Month', 'Actual pace', 'Budgeted plan']}
                    rows={projection.points.map((point) => [
                      shortMonth(point.month),
                      formatMoney(point.actual),
                      formatMoney(point.budgeted),
                    ])}
                  />
                </>
              )}>
              <LineChart
                height={180}
                formatValue={(value) => formatMoney(value)}
                series={[
                  {
                    points: projection.points.map((point) => ({
                      label: shortMonth(point.month),
                      value: point.actual,
                    })),
                    color: chartPalette.steelBlue,
                    area: true,
                  },
                  {
                    points: projection.points.map((point) => ({
                      label: shortMonth(point.month),
                      value: point.budgeted,
                    })),
                    color: theme.textSecondary,
                    dashed: true,
                  },
                ]}
                markers={projection.markerIndexes.map((pointIndex) => ({
                  seriesIndex: 0,
                  pointIndex,
                }))}
                legend={[
                  { label: 'Actual pace', color: chartPalette.steelBlue },
                  { label: 'Budgeted plan', color: theme.textSecondary, dashed: true },
                ]}
              />
            </ExpandableChart>
            <ThemedText type="small" themeColor="textSecondary">
              Tap the graph to see every month&apos;s numbers. Penny picks the projection method
              based on how much history you have.
            </ThemedText>
          </Card>

          <Card style={styles.projectionCard}>
            <View style={styles.destinationHead}>
              <View style={styles.destinationCopy}>
                <ThemedText type="smallBold">Planned expenses</ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  Upcoming one-time costs, built into the savings curve.
                </ThemedText>
              </View>
              <PillButton tone="primary" onPress={() => openExpenseEditor()}>
                Add
              </PillButton>
            </View>
            {plannedExpenses.length === 0 ? (
              <ThemedText type="small" themeColor="textSecondary">
                No planned expenses yet.
              </ThemedText>
            ) : (
              plannedExpenses.map((expense) => (
                <Pressable
                  key={expense.id}
                  onPress={() => openExpenseEditor(expense)}
                  style={({ pressed }) => [
                    styles.expenseRow,
                    { borderTopColor: theme.border, opacity: pressed ? 0.72 : 1 },
                  ]}>
                  <View style={styles.destinationCopy}>
                    <ThemedText type="smallBold" numberOfLines={1}>
                      {expense.name}
                    </ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {expense.date}{expense.saved != null ? ' · ' + formatMoney(expense.saved, 2) + ' saved' : ''}
                    </ThemedText>
                  </View>
                  <ThemedText type="money">{formatMoney(expense.amount)}</ThemedText>
                </Pressable>
              ))
            )}
          </Card>

          <SpeechBubble
            expression={
              (projection.share?.actualMonthly ?? 0) + 0.5 >= (projection.share?.budgetedMonthly ?? 0)
                ? 'onTrack'
                : 'thinking'
            }>
            {(projection.share?.actualMonthly ?? 0) + 0.5 >= (projection.share?.budgetedMonthly ?? 0)
              ? 'This goal’s share of the savings pace is keeping up with its plan.'
              : 'This goal’s share of the savings pace is behind its plan. Moving some of the monthly plan toward it would bring the arrival closer.'}
          </SpeechBubble>
        </ScrollView>
      )}

      <MethodModal
        key={methodLineId ?? 'closed'}
        line={methodLine}
        onClose={() => setMethodLineId(null)}
        onPick={(method) => {
          // A flexible line takes the new method's amount; a fixed bill keeps the amount the user set.
          if (methodLine) {
            updateLine(
              methodLine.id,
              methodLine.type === 'flexible'
                ? { method, amount: forecastFor(methodLine, method) }
                : { method }
            );
          }
          setMethodLineId(null);
        }}
        preview={(method) => (methodLine ? forecastFor(methodLine, method) : 0)}
      />
      <MoveConfirmModal
        amount={pendingMoveAmount}
        from={moveFrom}
        to={moveTo}
        onClose={() => setPendingMoveAmount(null)}
        onConfirm={() => {
          if (pendingMoveAmount) moveFuel(pendingMoveAmount);
        }}
      />
      <GoalEditorModal
        draft={goalEditor}
        onChange={setGoalEditor}
        onClose={() => setGoalEditor(null)}
        onSave={saveGoalEditor}
      />
      <PlannedExpenseModal
        draft={expenseEditor}
        onChange={setExpenseEditor}
        onClose={() => setExpenseEditor(null)}
        onSave={saveExpenseEditor}
      />
      <Modal
        visible={categoryEditor !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setCategoryEditor(null)}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalKeyboard}>
          <View style={styles.modalOverlay}>
            <View
              style={[
                styles.methodSheet,
                { backgroundColor: theme.backgroundElement, borderColor: theme.borderStrong },
              ]}>
              <ScrollView
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.modalScrollBody}>
                <ThemedText type="section">
                  {categoryEditor?.mode === 'edit' ? 'Edit category' : 'Add category'}
                </ThemedText>
                <BudgetEditorField
                  label="Category name"
                  value={categoryName}
                  onChangeText={setCategoryName}
                  placeholder="e.g. Pets"
                />
                {categoryEditor?.mode === 'edit' ? (
                  <ThemedText type="small" themeColor="textSecondary">
                    Renaming keeps every line and adjustment. Deleting removes the category and all
                    of its lines from the plan.
                  </ThemedText>
                ) : null}
                <View style={styles.addActions}>
                  <PillButton tone="primary" onPress={saveCategoryEditor}>
                    {categoryEditor?.mode === 'edit' ? 'Save name' : 'Create category'}
                  </PillButton>
                  {categoryEditor?.mode === 'edit' ? (
                    <PillButton onPress={deleteCategory}>Delete category</PillButton>
                  ) : null}
                  <PillButton onPress={() => setCategoryEditor(null)}>Cancel</PillButton>
                </View>
              </ScrollView>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
      <CategoryDetailSheet
        section={sections.find((section) => section.title === detailSection) ?? null}
        transactions={transactions}
        onClose={() => setDetailSection(null)}
        onEditTransaction={editFromDetail}
      />
      <CategoryEditSheet
        transaction={ledger.find(row => row.id === categoryEditFor?.id) ?? null}
        transactions={ledger}
        categoryOptions={categoryOptions}
        onClose={closeCategoryEdit}
        onSave={(rows, choice) => {
          for (const row of rows) updateTransaction(row.id, categoryPatch(row, choice));
          closeCategoryEdit();
        }}
      />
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
  readLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderTopWidth: 1,
    paddingTop: Spacing.two,
  },
  readLineName: {
    flex: 1,
  },
  planMenuScrim: {
    flex: 1,
    backgroundColor: 'rgba(30, 24, 18, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.four,
  },
  planMenu: {
    width: '100%',
    maxWidth: 420,
    borderWidth: 1,
    borderRadius: Radius.card,
    paddingVertical: Spacing.two,
  },
  planMenuTitle: {
    paddingHorizontal: Spacing.three,
    paddingBottom: Spacing.two,
  },
  planMenuItem: {
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.three,
  },
  editRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  addCard: {
    gap: Spacing.two,
  },
  addActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  moveCard: {
    gap: Spacing.two,
  },
  customMoveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  customMoveInput: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderRadius: Radius.control,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    fontWeight: '700',
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  gaugeCard: {
    gap: Spacing.two,
  },
  planSectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  sectionTagline: {
    fontSize: 10,
    lineHeight: 14,
    letterSpacing: 1.2,
  },
  sectionTagValue: {
    color: '#FFFCF5',
    fontSize: 18,
    lineHeight: 22,
  },
  lineShare: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  lineShareLabel: {
    fontSize: 10,
    letterSpacing: 1,
  },
  categoryIconTile: {
    width: 34,
    height: 34,
    borderRadius: Radius.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  styleCard: {
    gap: Spacing.two,
  },
  guideToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  guideRow: {
    gap: Spacing.half,
    borderTopWidth: 1,
    paddingTop: Spacing.two,
  },
  ruleRows: {
    gap: Spacing.one,
  },
  styleLayout: {
    gap: Spacing.three,
  },
  ruleCard: {
    gap: Spacing.two,
  },
  styleLayoutHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  styleLayoutTitle: {
    flexShrink: 1,
    minWidth: 0,
  },
  styleLayoutAmount: {
    maxWidth: '52%',
    flexShrink: 1,
    textAlign: 'right',
  },
  styleLayoutCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  ruleTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  rulePctBadge: {
    borderRadius: 3,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  ruleAmountRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: Spacing.two,
  },
  styleLineList: {
    gap: Spacing.one,
  },
  styleLineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderTopWidth: 1,
    paddingTop: Spacing.two,
  },
  zeroCard: {
    gap: Spacing.two,
  },
  zeroAssign: {
    borderRadius: Radius.control,
    borderWidth: 1.5,
    padding: Spacing.three,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  zeroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: 4,
    paddingVertical: Spacing.one,
    paddingHorizontal: Spacing.two,
  },
  zeroRowDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  envelopeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  envelopeSlot: {
    width: '48%',
  },
  envelopeCard: {
    width: '100%',
    minHeight: 150,
    gap: Spacing.one,
    overflow: 'hidden',
    paddingTop: Spacing.three + 4,
  },
  envelopeFlap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 5,
  },
  envelopeHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  envelopeName: {
    flex: 1,
    minWidth: 0,
  },
  envelopeAmountInput: {
    width: '100%',
    fontSize: 24,
    paddingVertical: Spacing.two,
  },
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  ruleLabel: {
    width: 56,
  },
  ruleBar: {
    flex: 1,
    minWidth: 0,
  },
  sectionActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
    paddingTop: Spacing.two,
  },
  lineNameInput: {
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: Spacing.two,
    paddingVertical: 3,
    fontSize: 14,
    fontWeight: '700',
  },
  lineList: {
    gap: Spacing.one,
  },
  lineRow: {
    gap: Spacing.two,
    paddingTop: Spacing.two,
    borderTopWidth: 1,
  },
  lineTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  lineCopy: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  lineControls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: Spacing.two,
  },
  amountInput: {
    width: 84,
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
    textAlign: 'right',
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  destinationCard: {
    gap: Spacing.two,
  },
  destinationHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  destinationCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  destinationStats: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  destinationStat: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  projectionCard: {
    gap: Spacing.two,
  },
  expenseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderTopWidth: 1,
    paddingTop: Spacing.two,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(30, 24, 18, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.three,
  },
  modalKeyboard: {
    flex: 1,
  },
  methodSheet: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '88%',
    borderWidth: 1,
    borderRadius: Radius.card,
    padding: Spacing.four,
    gap: Spacing.three,
  },
  modalScrollBody: {
    gap: Spacing.three,
  },
  confirmHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  editorField: {
    gap: Spacing.one,
  },
  editorInput: {
    borderWidth: 1,
    borderRadius: Radius.control,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    fontSize: 15,
  },
  methodList: {
    gap: Spacing.two,
  },
  methodExplainer: {
    borderRadius: Radius.control,
    borderWidth: 1,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 2,
    gap: 2,
  },
});
