import type { LifeStage } from '@/domain/finance';
import {
  avgForecast,
  forecastMonths,
  formatMonth,
  monthKey,
  projectSavings,
  type MobileTransaction,
  type SavingsConfig,
} from '@/domain/mobile-finance';

/**
 * Lifetime-utility math for Penny Pilot.
 *
 * The household protects a retirement floor first, then names what is actually
 * free to live on. Savings pace is split across goals so the same dollar is
 * never counted twice. Assumptions stay visible; nothing here suggests spending
 * or borrowing while the floor and a minimum cash runway are off track.
 */

export const DEFAULT_INFLATION_RATE_PCT = 3;
export const DEFAULT_SAVINGS_APY_PCT = 4.5;
/** Months of fixed bills that count as "on track" before extra spending is suggested. */
export const MINIMUM_RUNWAY_MONTHS = 3;
/** The runway meter fills at this many months. Longer runways stay full. */
export const RUNWAY_METER_FULL_MONTHS = 6;
export const SPREAD_MONTHS = [3, 6, 12] as const;

export type SpreadMonths = (typeof SPREAD_MONTHS)[number];

export type LifeProfile = {
  nextPayday?: string;
  manualStart?: string;
  /** Age in years. Empty until the person fills in Flight Path. */
  age: number | null;
  /** Current annual income, before it is turned into a monthly figure. */
  currentAnnualIncome: number | null;
  /** Monthly take-home. Preferred over annual income when both are set. */
  monthlyTakeHome: number | null;
  /** What annual income is expected to be in about 10 years. */
  expectedAnnualIncome10Yr: number | null;
  /** Percent of income the person contributes to retirement. */
  retirementContributionPct: number | null;
  /** Percent of income the employer adds. Not taken out of take-home. */
  employerMatchPct: number | null;
  /** Expected inflation, percent per year. */
  inflationRatePct: number;
  /** Savings-account APY, percent. Replaces the old template 4.5% constant. */
  savingsApyPct: number;
  /**
   * Life-cycle stage. Drives the runway target, how readily Penny suggests
   * prepaying manageable debt, and the tone of lifetime-utility notes.
   * Missing on snapshots saved before Wave 2.
   */
  lifeStage: LifeStage;
};

export function defaultLifeProfile(): LifeProfile {
  return {
    age: null,
    currentAnnualIncome: null,
    monthlyTakeHome: null,
    expectedAnnualIncome10Yr: null,
    retirementContributionPct: null,
    employerMatchPct: null,
    inflationRatePct: DEFAULT_INFLATION_RATE_PCT,
    savingsApyPct: DEFAULT_SAVINGS_APY_PCT,
    lifeStage: 'launch',
  };
}

const LIFE_STAGES: readonly LifeStage[] = ['launch', 'build', 'peak', 'pre-retirement'];

export function normalizeLifeStage(value: unknown): LifeStage {
  return typeof value === 'string' && (LIFE_STAGES as readonly string[]).includes(value)
    ? (value as LifeStage)
    : 'launch';
}

function finiteNumber(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(number) ? number : null;
}

function optionalMoney(value: unknown): number | null {
  const number = finiteNumber(value);
  if (number == null) return null;
  return Math.max(0, number);
}

function optionalPercent(value: unknown): number | null {
  const number = finiteNumber(value);
  if (number == null) return null;
  return Math.min(100, Math.max(0, number));
}

function percentOr(value: unknown, fallback: number): number {
  return optionalPercent(value) ?? fallback;
}

/**
 * Fills a stored life profile, including snapshots saved before Flight Path
 * existed. Missing fields become the defaults; unknown shapes become a full default.
 */
export function normalizeLifeProfile(value: unknown): LifeProfile {
  const defaults = defaultLifeProfile();
  if (!value || typeof value !== 'object') return defaults;
  const raw = value as Partial<Record<keyof LifeProfile, unknown>>;
  const age = finiteNumber(raw.age);
  return {
    ...(typeof raw.manualStart === 'string' && raw.manualStart ? { manualStart: raw.manualStart } : {}),
    ...(typeof raw.nextPayday === 'string' && raw.nextPayday ? { nextPayday: raw.nextPayday } : {}),
    age: age != null && age >= 0 && age <= 120 ? Math.round(age) : null,
    currentAnnualIncome: optionalMoney(raw.currentAnnualIncome),
    monthlyTakeHome: optionalMoney(raw.monthlyTakeHome),
    expectedAnnualIncome10Yr: optionalMoney(raw.expectedAnnualIncome10Yr),
    retirementContributionPct: optionalPercent(raw.retirementContributionPct),
    employerMatchPct: optionalPercent(raw.employerMatchPct),
    inflationRatePct: percentOr(raw.inflationRatePct, defaults.inflationRatePct),
    savingsApyPct: percentOr(raw.savingsApyPct, defaults.savingsApyPct),
    lifeStage: normalizeLifeStage(raw.lifeStage),
  };
}

/** True when the person has changed anything from the first-run defaults. */
export function lifeProfileIsCustomized(profile: LifeProfile): boolean {
  const defaults = defaultLifeProfile();
  return (
    Boolean(profile.nextPayday) ||
    profile.age != null ||
    profile.currentAnnualIncome != null ||
    profile.monthlyTakeHome != null ||
    profile.expectedAnnualIncome10Yr != null ||
    profile.retirementContributionPct != null ||
    profile.employerMatchPct != null ||
    profile.inflationRatePct !== defaults.inflationRatePct ||
    profile.savingsApyPct !== defaults.savingsApyPct ||
    profile.lifeStage !== defaults.lifeStage
  );
}

/**
 * Annual pace growth implied by today's income and expected income in 10 years.
 * Take-home wins over annual income, matching the rest of the floor math.
 * Returns 0 when either end is missing, so projections stay flat instead of inventing a raise.
 */
export function careerIncomeGrowthAnnual(profile: LifeProfile): number {
  const current =
    profile.monthlyTakeHome != null && profile.monthlyTakeHome > 0
      ? profile.monthlyTakeHome * 12
      : profile.currentAnnualIncome;
  const expected = profile.expectedAnnualIncome10Yr;
  if (current == null || current <= 0 || expected == null || expected <= 0) return 0;
  const rate = Math.pow(expected / current, 0.1) - 1;
  return Number.isFinite(rate) ? rate : 0;
}

/** Annual income Penny uses as "today" on the career curve. 0 when nothing is on file. */
export function currentAnnualIncomeBasis(profile: LifeProfile): number {
  if (profile.monthlyTakeHome != null && profile.monthlyTakeHome > 0) return profile.monthlyTakeHome * 12;
  if (profile.currentAnnualIncome != null && profile.currentAnnualIncome > 0) return profile.currentAnnualIncome;
  return 0;
}

/** Monthly rate used by the savings projection. 4.5% APY matches the old template 0.045/12. */
export function savingsApyMonthlyRate(savingsApyPct: number): number {
  if (!Number.isFinite(savingsApyPct)) return 0;
  return savingsApyPct / 100 / 12;
}

export type IncomeSource = 'take-home' | 'annual' | 'observed' | 'none';

export function monthlyIncomeBasis(
  profile: LifeProfile,
  observedMonthlyIncome: number
): { amount: number; source: IncomeSource } {
  if (profile.monthlyTakeHome != null && profile.monthlyTakeHome > 0) {
    return { amount: profile.monthlyTakeHome, source: 'take-home' };
  }
  if (profile.currentAnnualIncome != null && profile.currentAnnualIncome > 0) {
    return { amount: profile.currentAnnualIncome / 12, source: 'annual' };
  }
  if (Number.isFinite(observedMonthlyIncome) && observedMonthlyIncome > 0) {
    return { amount: observedMonthlyIncome, source: 'observed' };
  }
  return { amount: 0, source: 'none' };
}

export function observedMonthlyIncome(transactions: MobileTransaction[], now: Date = new Date()): number {
  const months = new Set(forecastMonths(transactions, now));
  if (months.size === 0) return 0;
  const total = transactions
    .filter((transaction) => transaction.type === 'income' && months.has(monthKey(transaction.date)))
    .reduce((sum, transaction) => sum + transaction.moneyIn, 0);
  return total / months.size;
}

export type RetirementFloor = {
  /** Cash the household sets aside. Employer match is not included. */
  cashTarget: number;
  /** What the employer adds on top. Stays out of the take-home math. */
  employerMonthly: number;
  /** Cash target plus employer match, for the "how funded is retirement" story. */
  fundedMonthly: number;
  contributionPct: number | null;
  matchPct: number | null;
  /** A floor exists only when the person has set a contribution above zero. */
  configured: boolean;
};

/**
 * The protected monthly target is the person's own contribution. Employer match
 * is added on top and labeled, because it never leaves take-home cash.
 */
export function retirementFloorMonthly(profile: LifeProfile, monthlyIncome: number): RetirementFloor {
  const contribution = profile.retirementContributionPct;
  const match = profile.employerMatchPct;
  const configured = contribution != null && contribution > 0 && monthlyIncome > 0;
  const income = Number.isFinite(monthlyIncome) ? Math.max(0, monthlyIncome) : 0;
  const cashTarget = configured ? (income * (contribution ?? 0)) / 100 : 0;
  const employerMonthly = income * (Math.max(0, match ?? 0) / 100);
  return {
    cashTarget,
    employerMonthly,
    fundedMonthly: cashTarget + (configured ? employerMonthly : 0),
    contributionPct: contribution,
    matchPct: match,
    configured,
  };
}

export function planObligationTotals(lines: { type: 'fixed' | 'flexible'; amount: number }[]) {
  let fixedObligations = 0;
  let flexibleBudget = 0;
  for (const line of lines) {
    const amount = Number.isFinite(line.amount) ? Math.max(0, line.amount) : 0;
    if (line.type === 'fixed') fixedObligations += amount;
    else flexibleBudget += amount;
  }
  return { fixedObligations, flexibleBudget };
}

export type LifetimePlanSummary = {
  monthlyIncome: number;
  incomeSource: IncomeSource;
  fixedObligations: number;
  flexibleBudget: number;
  retirementFloor: number;
  employerMatchMonthly: number;
  fundedRetirementMonthly: number;
  floorConfigured: boolean;
  floorSecured: boolean;
  freeToLive: number;
  inflationRatePct: number;
  savingsApyPct: number;
  retirementContributionPct: number | null;
  employerMatchPct: number | null;
  expectedAnnualIncome10Yr: number | null;
};

export function lifetimePlanSummary(input: {
  profile: LifeProfile;
  observedMonthlyIncome: number;
  fixedObligations: number;
  flexibleBudget: number;
}): LifetimePlanSummary {
  const basis = monthlyIncomeBasis(input.profile, input.observedMonthlyIncome);
  const floor = retirementFloorMonthly(input.profile, basis.amount);
  const fixed = Number.isFinite(input.fixedObligations) ? Math.max(0, input.fixedObligations) : 0;
  const flexible = Number.isFinite(input.flexibleBudget) ? Math.max(0, input.flexibleBudget) : 0;
  const leftover = basis.amount - fixed - flexible;
  const freeToLive = leftover - floor.cashTarget;
  return {
    monthlyIncome: basis.amount,
    incomeSource: basis.source,
    fixedObligations: fixed,
    flexibleBudget: flexible,
    retirementFloor: floor.cashTarget,
    employerMatchMonthly: floor.employerMonthly,
    fundedRetirementMonthly: floor.fundedMonthly,
    floorConfigured: floor.configured,
    floorSecured: floor.configured && leftover + 0.005 >= floor.cashTarget,
    freeToLive,
    inflationRatePct: input.profile.inflationRatePct,
    savingsApyPct: input.profile.savingsApyPct,
    retirementContributionPct: input.profile.retirementContributionPct,
    employerMatchPct: input.profile.employerMatchPct,
    expectedAnnualIncome10Yr: input.profile.expectedAnnualIncome10Yr,
  };
}

export function lifetimeAssumptionLine(summary: LifetimePlanSummary): string {
  const income =
    summary.incomeSource === 'take-home'
      ? 'monthly take-home'
      : summary.incomeSource === 'annual'
        ? 'annual income ÷ 12'
        : summary.incomeSource === 'observed'
          ? 'average observed income'
          : 'no income on file yet';
  const match =
    summary.employerMatchPct != null && summary.employerMatchPct > 0
      ? ` Employer match adds ${summary.employerMatchPct}% and is not taken from take-home.`
      : '';
  const retirement = summary.floorConfigured
    ? `Your retirement contribution is ${summary.retirementContributionPct}%.${match}`
    : 'Retirement contribution isn’t set yet.';
  const later =
    summary.expectedAnnualIncome10Yr != null
      ? ` Expected income in 10 years is about $${Math.round(summary.expectedAnnualIncome10Yr).toLocaleString('en-US')}.`
      : '';
  return `Assumptions: ${income}. ${retirement} Inflation ${summary.inflationRatePct}%. Savings APY ${summary.savingsApyPct}%.${later}`;
}

const LIQUID_KINDS = new Set(['checking', 'savings', 'cash']);

function finiteBalance(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) ? value : null;
}

/** Spendable cash. Credit, loans, and investments are not months-of-bills money. */
export function liquidCash(
  accounts: {
    kind: string;
    availableBalance: number | null;
    currentBalance: number | null;
    hidden?: boolean;
  }[]
): { amount: number | null; accountCount: number } {
  const liquid = accounts.filter((account) => !account.hidden && LIQUID_KINDS.has(account.kind));
  if (liquid.length === 0) return { amount: null, accountCount: 0 };
  let seen = false;
  let total = 0;
  for (const account of liquid) {
    const balance = finiteBalance(account.availableBalance) ?? finiteBalance(account.currentBalance);
    if (balance == null) continue;
    seen = true;
    total += balance;
  }
  if (!seen || !Number.isFinite(total)) return { amount: null, accountCount: liquid.length };
  return { amount: total, accountCount: liquid.length };
}

export type RunwayReading = {
  months: number | null;
  reason: 'ok' | 'no-cash' | 'no-bills';
};

/**
 * Months of fixed obligations covered by liquid cash.
 * Missing cash, zero bills, or a non-finite result stay null — never NaN or Infinity.
 */
export function readRunway(liquid: number | null, monthlyFixed: number): RunwayReading {
  if (liquid == null || !Number.isFinite(liquid)) return { months: null, reason: 'no-cash' };
  if (!Number.isFinite(monthlyFixed) || monthlyFixed <= 0) return { months: null, reason: 'no-bills' };
  const months = liquid / monthlyFixed;
  if (!Number.isFinite(months)) return { months: null, reason: 'no-bills' };
  return { months: Math.max(0, months), reason: 'ok' };
}

export function formatRunwayMonths(months: number | null): string {
  if (months == null || !Number.isFinite(months)) return '';
  const rounded = months < 10 ? Math.round(months * 10) / 10 : Math.round(months);
  return `${rounded} ${rounded === 1 ? 'month' : 'months'}`;
}

export function runwayMeterFill(months: number | null): number {
  if (months == null || !Number.isFinite(months)) return 0;
  return Math.max(0, Math.min(months / RUNWAY_METER_FULL_MONTHS, 1));
}

export type BillLine = {
  name: string;
  section: string;
  type: 'fixed' | 'flexible';
  amount: number;
  dueDay?: number | null;
  match?: [string, string][];
};

export type BillTransaction = {
  date: string;
  item: string;
  type: string;
  category: string;
  subcategory: string | null;
};

function expenseMatchesLine(transaction: BillTransaction, line: BillLine): boolean {
  if (transaction.type !== 'expense') return false;
  if (transaction.item === line.name) return true;
  if (line.match?.length) {
    return line.match.some(([category, subcategory]) => {
      const sub = transaction.subcategory ?? '';
      return transaction.category === category && (sub === subcategory || sub.startsWith(`${subcategory}:`));
    });
  }
  return transaction.category === line.section && transaction.subcategory === line.name;
}

export type DueDaySource = 'plan' | 'transaction' | 'unknown';

/**
 * A due day comes from the plan when the person set one, otherwise from the
 * latest matching transaction. Nothing is invented when neither exists.
 */
export function resolveBillDueDay(
  line: BillLine,
  transactions: BillTransaction[]
): { dueDay: number | null; source: DueDaySource } {
  if (line.dueDay != null && Number.isFinite(line.dueDay) && line.dueDay >= 1 && line.dueDay <= 31) {
    return { dueDay: Math.round(line.dueDay), source: 'plan' };
  }
  for (let index = transactions.length - 1; index >= 0; index -= 1) {
    const transaction = transactions[index];
    if (!expenseMatchesLine(transaction, line)) continue;
    const day = Number(transaction.date.slice(8, 10));
    if (day >= 1 && day <= 31) return { dueDay: day, source: 'transaction' };
  }
  return { dueDay: null, source: 'unknown' };
}

export type ResolvedBill = {
  name: string;
  amount: number;
  dueDay: number | null;
  source: DueDaySource;
  monthOffset: 0 | 1 | null;
};

export function listUpcomingBills(
  dayOfMonth: number,
  lines: BillLine[],
  transactions: BillTransaction[]
): ResolvedBill[] {
  return lines
    .filter((line) => line.type === 'fixed' && line.amount > 0 && Number.isFinite(line.amount))
    .map((line) => {
      const due = resolveBillDueDay(line, transactions);
      const monthOffset: 0 | 1 | null =
        due.dueDay == null ? null : due.dueDay >= dayOfMonth ? 0 : 1;
      return {
        name: line.name,
        amount: line.amount,
        dueDay: due.dueDay,
        source: due.source,
        monthOffset,
      };
    })
    .sort((a, b) => {
      if (a.monthOffset == null && b.monthOffset == null) return 0;
      if (a.monthOffset == null) return 1;
      if (b.monthOffset == null) return -1;
      return a.monthOffset - b.monthOffset || (a.dueDay ?? 0) - (b.dueDay ?? 0);
    });
}

export function nextUpcomingBill(bills: ResolvedBill[]): ResolvedBill | null {
  return bills.find((bill) => bill.dueDay != null) ?? bills[0] ?? null;
}

export function formatBillDue(bill: Pick<ResolvedBill, 'dueDay'>, monthLabel: string): string {
  if (bill.dueDay == null) return 'Due date unknown';
  return `Due ${monthLabel} ${bill.dueDay}`;
}

/** Fixed plan lines with no matching expense yet this month. */
export function unpaidFixedBills(lines: BillLine[], transactions: BillTransaction[], now: Date = new Date()) {
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  let total = 0;
  let count = 0;
  for (const line of lines) {
    if (line.type !== 'fixed' || !(line.amount > 0) || !Number.isFinite(line.amount)) continue;
    const paid = transactions.some(
      (transaction) => transaction.date.slice(0, 7) === month && expenseMatchesLine(transaction, line)
    );
    if (paid) continue;
    total += line.amount;
    count += 1;
  }
  return { total, count };
}

export type MonthBill = {
  name: string;
  section: string;
  amount: number;
  /** Day of this month it is due, clamped to the month's length. Null when unknown. */
  dueDay: number | null;
  /** A matching expense already posted this month. */
  paid: boolean;
};

/** Every fixed bill for the month of `now`, with its due day and whether it is paid. */
export function billsForMonth(lines: BillLine[], transactions: BillTransaction[], now: Date = new Date()): MonthBill[] {
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return lines
    .filter((line) => line.type === 'fixed' && line.amount > 0 && Number.isFinite(line.amount))
    .map((line) => {
      const due = resolveBillDueDay(line, transactions).dueDay;
      return {
        name: line.name,
        section: line.section,
        amount: line.amount,
        dueDay: due == null ? null : Math.min(due, lastDay),
        paid: transactions.some(
          (transaction) => transaction.date.slice(0, 7) === month && expenseMatchesLine(transaction, line)
        ),
      };
    })
    .sort((a, b) => (a.dueDay ?? 99) - (b.dueDay ?? 99) || a.name.localeCompare(b.name));
}

export type GoalPaceInput = {
  id: string;
  current: number;
  target: number;
  monthlyTarget: number;
};

export type GoalPaceShare = {
  id: string;
  share: number;
  actualMonthly: number;
  budgetedMonthly: number;
  active: boolean;
};

/**
 * Splits one household savings pace across open goals.
 * Weights follow each goal's monthly plan. When every plan is $0, the split is equal.
 * The shares always add up to the household pace — they never each receive all of it.
 *
 * `householdBudgetedMonthly` null means "income isn't known, so keep the stated
 * monthly plans." A number caps those plans so they cannot add up to more than
 * the amount left in your plan.
 */
export function allocateGoalPaces(input: {
  goals: GoalPaceInput[];
  householdActualMonthly: number;
  householdBudgetedMonthly: number | null;
}): GoalPaceShare[] {
  const open = input.goals.filter((goal) => goal.target > 0 && goal.current + 0.005 < goal.target);
  const participants = open.length > 0 ? open : input.goals.filter((goal) => goal.target > 0);
  const participantIds = new Set(participants.map((goal) => goal.id));
  const positiveTargets = participants.reduce((sum, goal) => sum + Math.max(0, goal.monthlyTarget), 0);
  const useTargets = positiveTargets > 0;
  const weight = (goal: GoalPaceInput) => (useTargets ? Math.max(0, goal.monthlyTarget) : 1);
  const weightSum = participants.reduce((sum, goal) => sum + weight(goal), 0);
  const actualPool = Number.isFinite(input.householdActualMonthly) ? input.householdActualMonthly : 0;
  const budgetPool =
    input.householdBudgetedMonthly == null
      ? null
      : Number.isFinite(input.householdBudgetedMonthly)
        ? Math.max(0, input.householdBudgetedMonthly)
        : 0;

  return input.goals.map((goal) => {
    const active = participantIds.has(goal.id);
    const share = active && weightSum > 0 ? weight(goal) / weightSum : 0;
    let budgetedMonthly = 0;
    if (active) {
      if (budgetPool == null) {
        budgetedMonthly = Math.max(0, goal.monthlyTarget);
      } else if (!useTargets) {
        budgetedMonthly = budgetPool * share;
      } else if (positiveTargets <= budgetPool) {
        budgetedMonthly = Math.max(0, goal.monthlyTarget);
      } else {
        budgetedMonthly = Math.max(0, goal.monthlyTarget) * (budgetPool / positiveTargets);
      }
    }
    return {
      id: goal.id,
      share,
      actualMonthly: actualPool * share,
      budgetedMonthly,
      active,
    };
  });
}

export function chooseSavingsProjectionPace(values: number[]) {
  if (values.length < 4) return avgForecast(values, Math.max(values.length, 1));
  if (values.length < 9) return avgForecast(values, 6);
  const avg6 = avgForecast(values, 6);
  const avg12 = avgForecast(values, 12);
  return Math.abs(avg6 - avg12) / Math.max(Math.abs(avg12), 1) > 0.18 ? avg6 : avg12;
}

export function householdMonthlyNets(transactions: MobileTransaction[], now: Date = new Date()): number[] {
  const months = forecastMonths(transactions, now);
  return months.map((month) =>
    transactions
      .filter((transaction) => monthKey(transaction.date) === month)
      .reduce((sum, transaction) => {
        if (transaction.type === 'income') return sum + transaction.moneyIn;
        if (transaction.type === 'expense') return sum - transaction.moneyOut;
        return sum;
      }, 0)
  );
}

export type GoalPath = {
  points: { month: string; budgeted: number; actual: number; planned: number | null }[];
  share: GoalPaceShare | null;
  actualMonth: string | null;
  budgetedMonth: string | null;
};

/**
 * Projects one goal using only its share of the household pace.
 * Ongoing bills are already inside that pace. One-time planned expenses are
 * split by the same share so each goal does not absorb the full hit.
 * Recurring template expenses are not applied.
 */
export function projectGoalPath(input: {
  goal: GoalPaceInput;
  goals: GoalPaceInput[];
  householdActualMonthly: number;
  householdBudgetedMonthly: number | null;
  plannedExpenses: SavingsConfig['plannedExpenses'];
  savingsApyPct: number;
  startDate: string;
  horizonMonths: number;
  /** Annual growth applied to this goal's share of the savings pace. Omit for a flat pace. */
  paceGrowthAnnual?: number;
}): GoalPath {
  const shares = allocateGoalPaces({
    goals: input.goals,
    householdActualMonthly: input.householdActualMonthly,
    householdBudgetedMonthly: input.householdBudgetedMonthly,
  });
  const share = shares.find((entry) => entry.id === input.goal.id) ?? null;
  const ratio = share?.share ?? 0;
  const points = projectSavings({
    startBalance: input.goal.current,
    startDate: input.startDate,
    months: input.horizonMonths,
    budgetedMonthly: share?.budgetedMonthly ?? 0,
    actualMonthly: share?.actualMonthly ?? 0,
    plannedExpenses: input.plannedExpenses.map((expense) => ({
      ...expense,
      amount: expense.amount * ratio,
    })),
    recurringExpenses: [],
    apyMonthly: savingsApyMonthlyRate(input.savingsApyPct),
    paceGrowthAnnual: input.paceGrowthAnnual,
  });
  const actualIndex = points.findIndex((point) => point.actual >= input.goal.target && input.goal.target > 0);
  const budgetedIndex = points.findIndex((point) => point.budgeted >= input.goal.target && input.goal.target > 0);
  return {
    points,
    share,
    actualMonth: actualIndex >= 0 ? (points[actualIndex]?.month ?? null) : null,
    budgetedMonth: budgetedIndex >= 0 ? (points[budgetedIndex]?.month ?? null) : null,
  };
}

export function goalArrivalLabel(projectedMonth: string | null, alreadyThere: boolean): string {
  if (alreadyThere) return 'Already arrived';
  if (!projectedMonth) return 'Projected arrival is still out of view';
  return `Projected arrival ${formatMonth(projectedMonth)}`;
}

export type AffordCheckStatus = 'ok' | 'tight' | 'blocked' | 'unknown';

export type AffordCheck = {
  id: 'bills' | 'flexible' | 'goals' | 'runway' | 'floor';
  label: string;
  status: AffordCheckStatus;
  detail: string;
};

export type SpreadOption = {
  months: SpreadMonths;
  monthlySlice: number;
  fitsSurplus: boolean;
  slowsGoals: boolean;
  runwayBeforeMonths: number | null;
  runwayAfterMonths: number | null;
  /** True only when the slice fits and the floor plus minimum runway stay on track. */
  allowed: boolean;
  note: string;
};

export type AffordVerdict = 'clear' | 'caution' | 'grounded';

export type AffordEvaluation = {
  verdict: AffordVerdict;
  reason: string;
  checks: AffordCheck[];
  /** Present when a single month cannot hold the purchase. */
  spread: SpreadOption[] | null;
};

export type AffordInput = {
  amount: number;
  flexibleRemaining: number;
  daysLeft: number;
  perDay: number;
  upcomingBillsTotal: number;
  goalMonthlyReserve: number;
  liquidCash: number | null;
  monthlyFixed: number;
  freeToLive: number;
  floorSecured: boolean;
  floorConfigured: boolean;
  /**
   * Months of fixed bills that must remain before Penny suggests spreading a purchase.
   * Defaults to {@link MINIMUM_RUNWAY_MONTHS}. A life stage can ask for a longer cushion.
   */
  minimumRunwayMonths?: number;
};

function money(value: number) {
  return value.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  });
}

export function goalMonthlyReserve(goals: GoalPaceInput[]): number {
  return goals
    .filter((goal) => goal.target > 0 && goal.current + 0.005 < goal.target)
    .reduce((sum, goal) => sum + Math.max(0, goal.monthlyTarget || 0), 0);
}

/**
 * Checks bills, flexible budget, goals, and runway. Spread It appears only when
 * the purchase busts one month. A slice is suggested only after the retirement
 * floor is secured and at least {@link MINIMUM_RUNWAY_MONTHS} of runway remain.
 */
export function evaluateAfford(input: AffordInput): AffordEvaluation {
  const minimumRunway =
    input.minimumRunwayMonths != null && Number.isFinite(input.minimumRunwayMonths)
      ? Math.max(0, input.minimumRunwayMonths)
      : MINIMUM_RUNWAY_MONTHS;
  const flexibleLeft = Math.max(0, input.flexibleRemaining);
  const bustsMonth = input.amount > flexibleLeft + 0.005;
  const overage = Math.max(0, input.amount - flexibleLeft);
  const cashAfter = input.liquidCash == null || !Number.isFinite(input.liquidCash) ? null : input.liquidCash - input.amount;
  const runwayBefore = readRunway(input.liquidCash, input.monthlyFixed);
  const runwayAfter = readRunway(cashAfter, input.monthlyFixed);
  const billsKnown = input.liquidCash != null && Number.isFinite(input.liquidCash);
  const billsShort =
    input.upcomingBillsTotal > 0 && billsKnown && (cashAfter ?? 0) + 0.005 < input.upcomingBillsTotal;
  const runwayCollapsed = runwayAfter.reason === 'ok' && (runwayAfter.months ?? 0) < 1 && input.amount > 0;
  const runwayTight =
    runwayAfter.reason === 'ok' &&
    (runwayAfter.months ?? 0) < minimumRunway &&
    (runwayAfter.months ?? 0) >= 1;

  const surplusAfterGoals = input.freeToLive - Math.max(0, input.goalMonthlyReserve);
  let goalsStatus: AffordCheckStatus = 'ok';
  let goalsDetail = 'This stays inside the flexible budget, so goal plans are untouched.';
  if (input.goalMonthlyReserve <= 0) {
    goalsDetail = 'No active goal is asking for a monthly amount.';
  } else if (bustsMonth && overage > Math.max(0, input.freeToLive) + 0.005) {
    goalsStatus = 'blocked';
    goalsDetail = `Goals are planning on ${money(input.goalMonthlyReserve)}/mo, and the amount left in your plan can’t cover this extra.`;
  } else if (bustsMonth && overage > Math.max(0, surplusAfterGoals) + 0.005) {
    goalsStatus = 'tight';
    goalsDetail = `Paying it all this month would use money your goals are counting on (${money(input.goalMonthlyReserve)}/mo).`;
  } else if (bustsMonth) {
    goalsDetail = 'Your plan covers the extra cost while keeping your savings goals on track.';
  }

  let billsStatus: AffordCheckStatus = 'ok';
  let billsDetail = 'No unpaid fixed bills left on the plan this month.';
  if (!billsKnown && input.upcomingBillsTotal > 0) {
    billsStatus = 'unknown';
    billsDetail = `${money(input.upcomingBillsTotal)} in fixed bills is still unpaid. Link a bank to see if cash covers them.`;
  } else if (billsShort) {
    billsStatus = 'blocked';
    billsDetail = `Upcoming bills still need ${money(input.upcomingBillsTotal)}. After this, liquid cash would be ${money(cashAfter ?? 0)}.`;
  } else if (input.upcomingBillsTotal > 0) {
    billsDetail = `${money(input.upcomingBillsTotal)} in upcoming bills still fits after this purchase.`;
  }

  let runwayStatus: AffordCheckStatus = 'unknown';
  let runwayDetail = 'Link a bank to check your emergency savings.';
  if (runwayBefore.reason === 'no-bills') {
    runwayDetail = 'Add fixed bills to check your emergency savings.';
  } else if (runwayAfter.reason === 'ok') {
    if ((runwayAfter.months ?? 0) < 1) {
      runwayStatus = 'blocked';
      runwayDetail = `Cash savings would drop below a month of fixed bills (from ${formatRunwayMonths(runwayBefore.months) || 'unknown'}).`;
    } else if ((runwayAfter.months ?? 0) < minimumRunway) {
      runwayStatus = 'tight';
      runwayDetail = `Cash savings would cover ${formatRunwayMonths(runwayAfter.months)}, under the ${minimumRunway}-month cushion.`;
    } else {
      runwayStatus = 'ok';
      runwayDetail = `Cash savings would cover ${formatRunwayMonths(runwayAfter.months)} of fixed bills.`;
    }
  }

  const floorStatus: AffordCheckStatus = !input.floorConfigured ? 'unknown' : input.floorSecured ? 'ok' : 'blocked';
  const floorDetail = !input.floorConfigured
    ? 'Set a retirement target to include it here.'
    : input.floorSecured
      ? 'This month’s plan covers your retirement savings target.'
      : 'Your plan is short of this month’s retirement savings target.';

  let flexibleStatus: AffordCheckStatus = 'ok';
  let flexibleDetail = `${money(flexibleLeft - input.amount)} of flexible budget would remain.`;
  if (bustsMonth) {
    flexibleStatus = 'blocked';
    flexibleDetail = `${money(flexibleLeft)} of flexible budget is left. This is ${money(overage)} over that.`;
  } else if (input.amount > flexibleLeft * 0.5 || input.amount > input.perDay * 7) {
    flexibleStatus = 'tight';
    const afterPerDay = (flexibleLeft - input.amount) / Math.max(1, input.daysLeft);
    flexibleDetail = `It fits. The daily number would be ${money(Math.max(0, afterPerDay))} for ${input.daysLeft} ${input.daysLeft === 1 ? 'day' : 'days'}.`;
  }

  let verdict: AffordVerdict = 'clear';
  if (bustsMonth || billsShort || runwayCollapsed) verdict = 'grounded';
  else if (flexibleStatus === 'tight' || runwayTight) verdict = 'caution';

  let reason = `${money(flexibleLeft - input.amount)} of flexible budget would still be there, with bills and emergency savings covered.`;
  if (verdict === 'grounded' && billsShort) {
    reason = billsDetail;
  } else if (verdict === 'grounded' && runwayCollapsed) {
    reason = runwayDetail;
  } else if (verdict === 'grounded') {
    reason = flexibleDetail;
  } else if (verdict === 'caution') {
    reason = runwayTight && flexibleStatus !== 'tight' ? runwayDetail : flexibleDetail;
  }

  const spread = bustsMonth
    ? SPREAD_MONTHS.map((months) =>
        spreadOption({
          months,
          amount: input.amount,
          freeToLive: input.freeToLive,
          goalMonthlyReserve: input.goalMonthlyReserve,
          liquidCash: input.liquidCash,
          monthlyFixed: input.monthlyFixed,
          upcomingBillsTotal: input.upcomingBillsTotal,
          floorSecured: input.floorSecured,
          floorConfigured: input.floorConfigured,
          runwayBefore,
          minimumRunwayMonths: minimumRunway,
        })
      )
    : null;

  return {
    verdict,
    reason,
    checks: [
      { id: 'bills', label: 'Upcoming bills', status: billsStatus, detail: billsDetail },
      { id: 'flexible', label: 'Flexible budget', status: flexibleStatus, detail: flexibleDetail },
      { id: 'goals', label: 'Goals', status: goalsStatus, detail: goalsDetail },
      { id: 'runway', label: 'Emergency savings', status: runwayStatus, detail: runwayDetail },
      { id: 'floor', label: 'Retirement savings', status: floorStatus, detail: floorDetail },
    ],
    spread,
  };
}

function spreadOption(input: {
  months: SpreadMonths;
  amount: number;
  freeToLive: number;
  goalMonthlyReserve: number;
  liquidCash: number | null;
  monthlyFixed: number;
  upcomingBillsTotal: number;
  floorSecured: boolean;
  floorConfigured: boolean;
  runwayBefore: RunwayReading;
  minimumRunwayMonths: number;
}): SpreadOption {
  const monthlySlice = input.amount / input.months;
  const surplus = input.freeToLive;
  const afterGoals = input.freeToLive - Math.max(0, input.goalMonthlyReserve);
  const fitsSurplus = surplus > 0 && monthlySlice <= surplus + 0.005;
  const slowsGoals = fitsSurplus && input.goalMonthlyReserve > 0 && monthlySlice > Math.max(0, afterGoals) + 0.005;
  const cashAfter =
    input.liquidCash == null || !Number.isFinite(input.liquidCash) ? null : input.liquidCash - input.amount;
  const runwayAfter = readRunway(cashAfter, input.monthlyFixed);
  const billsOk =
    input.upcomingBillsTotal <= 0 ||
    (cashAfter != null && cashAfter + 0.005 >= input.upcomingBillsTotal);
  const runwayOk =
    runwayAfter.reason === 'ok' && (runwayAfter.months ?? 0) + 0.005 >= input.minimumRunwayMonths;
  const floorOk = input.floorConfigured && input.floorSecured;
  const allowed = fitsSurplus && floorOk && runwayOk && billsOk;

  let note: string;
  if (!input.floorConfigured || !input.floorSecured) {
    note = 'This option needs room for your retirement savings target.';
  } else if (runwayAfter.reason === 'no-cash' || input.liquidCash == null) {
    note = 'Link a bank to estimate your cash cushion.';
  } else if (runwayAfter.reason === 'no-bills') {
    note = 'Add fixed bills to estimate your cash cushion.';
  } else if (!runwayOk) {
    note = `Spreading waits until at least ${input.minimumRunwayMonths} months of fixed bills stay covered. This would leave ${formatRunwayMonths(runwayAfter.months)}.`;
  } else if (!billsOk) {
    note = 'This would leave upcoming bills short, even split across months.';
  } else if (!fitsSurplus) {
    note = `A ${input.months}-month slice is ${money(monthlySlice)} and the amount left in your plan is ${money(Math.max(0, surplus))}.`;
  } else if (slowsGoals) {
    note = `${money(monthlySlice)}/mo fits your plan and uses part of what goals were counting on. Your cash cushion changes from ${formatRunwayMonths(input.runwayBefore.months)} to ${formatRunwayMonths(runwayAfter.months)}.`;
  } else {
    note = `${money(monthlySlice)}/mo from the amount left in your plan. Your cash cushion changes from ${formatRunwayMonths(input.runwayBefore.months)} to ${formatRunwayMonths(runwayAfter.months)}.`;
  }

  return {
    months: input.months,
    monthlySlice,
    fitsSurplus,
    slowsGoals,
    runwayBeforeMonths: input.runwayBefore.months,
    runwayAfterMonths: runwayAfter.months,
    allowed,
    note,
  };
}
