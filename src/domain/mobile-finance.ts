export type MobileTransactionType = 'income' | 'expense' | 'transfer';

export type MobileTransaction = {
  id: string;
  date: string;
  item: string;
  moneyIn: number;
  moneyOut: number;
  amount: number;
  category: string;
  subcategory: string | null;
  type: MobileTransactionType;
};

export type BudgetLineForecastMethod = 'avg3' | 'avg6' | 'avg9' | 'avg12' | 'ewma';

export type BudgetPlanLine = {
  name: string;
  type: 'fixed' | 'variable';
  monthly?: number;
  match?: [string, string][];
  forecast?: {
    method: BudgetLineForecastMethod;
    alpha?: number;
  };
};

export type BudgetPlanSection = {
  title: string;
  lines: BudgetPlanLine[];
};

export type BudgetPlan = {
  income: { name: string; biweekly: number; monthly: number }[];
  sections: BudgetPlanSection[];
};

export type SavingsConfig = {
  currentSavings: number;
  asOfDate: string;
  monthlySavingsTarget: number;
  plannedExpenses: { date: string; description: string; amount: number }[];
  recurringExpenses: {
    description: string;
    amount: number;
    startDate: string;
    endDate: string | null;
  }[];
  allocation: { account: string; biweekly: number; monthly: number; yearly: number; pct: number }[];
  mortgage: {
    aprDefault: number;
    termYears: number;
    propertyTaxRate: number;
    homeInsuranceYearly: number;
    closingCostRate: number;
  };
  homePriceTargetDefault: number;
  downPaymentPctDefault: number;
  savingsApy: number;
};

export type BudgetSectionSummary = {
  title: string;
  fixedTotal: number;
  variableTotal: number;
  total: number;
  lines: {
    name: string;
    type: BudgetPlanLine['type'];
    amount: number;
    method: string;
  }[];
};

export type BudgetSummary = {
  monthlyIncome: number;
  fixedTotal: number;
  variableTotal: number;
  totalExpenses: number;
  monthlySavingsTarget: number;
  sections: BudgetSectionSummary[];
};

export type GoalForecast = {
  currentSavings: number;
  cashNeeded: number;
  downPayment: number;
  closingCosts: number;
  monthlyPayment: number;
  monthlySavingsPace: number;
  monthsToGoal: number | null;
  targetDateLabel: string;
  progress: number;
};

export const EWMA_ALPHA = 0.35;

export function formatMoney(value: number, maximumFractionDigits = 0) {
  return value.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: maximumFractionDigits,
    maximumFractionDigits,
  });
}

/** Credit cards and loans reduce net worth. Other accounts add their balance. */
export function netWorthFromAccounts(
  accounts: { kind: string; currentBalance: number | null; hidden?: boolean }[]
): number | null {
  const visible = accounts.filter((account) => !account.hidden && account.currentBalance != null);
  if (visible.length === 0) return null;
  return visible.reduce((sum, account) => {
    const balance = account.currentBalance ?? 0;
    if (account.kind === 'credit' || account.kind === 'loan') return sum - Math.abs(balance);
    return sum + balance;
  }, 0);
}

/** Today as YYYY-MM-DD on the phone's own clock. toISOString() is UTC, so a US evening was "tomorrow". */
export function todayLocal(now: Date = new Date()) {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function monthKey(date: string) {
  return date.slice(0, 7);
}

export function daysInMonthOf(month: string) {
  const [year, monthNumber] = month.split('-').map(Number);

  return new Date(year, monthNumber, 0).getDate();
}

export type SafeToSpend = {
  month: string;
  flexBudget: number;
  flexSpent: number;
  todaySpent: number;
  appliedSetAside: number;
  /** Monthly amount held back for yearly and planned one-time costs. */
  setAside: number;
  /** Money left to split over the days: the lower of the plan and what pay covers. */
  remaining: number;
  /** What the plan alone would leave, before the pay limit. */
  planRemaining: number;
  /** The flexible budget pay can cover, or null when monthly pay is not known. */
  affordable: number | null;
  /** True when pay, not the plan, sets `remaining`. */
  limitedByIncome: boolean;
  daysLeft: number;
  perDay: number;
  dailyTarget: number;
  /**
   * True when the plan has been scaled to a partial month.
   */
  prorated: boolean;
};

export type SafeToSpendOptions = {
  /** Monthly slice of the yearly and planned costs that are turned on. */
  monthlySetAside?: number;
  manualStart?: string;
  /**
   * Merchants of yearly costs that are turned on. Their charges come out of the
   * set-aside, so they do not also count against the flexible money.
   */
  setAsideMerchants?: string[];
  /**
   * Expected pay for the whole month. Leave it out when only a first paycheck is known,
   * because half a month of pay would wrongly squeeze the number.
   */
  monthlyIncome?: number;
  /** Fixed bills not paid yet this month. Used with `monthlyIncome`. */
  billsToGo?: number;
};

function spendKey(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * "Safe to spend today" = the flexible (non-fixed) budget you have left this month,
 * spread across the days remaining. Fixed obligations (rent, insurance, loans) are
 * excluded on both sides so the daily number reflects only discretionary money.
 *
 * The flexible budget is the plan: the amounts on the person's flexible lines. History
 * only drafts those amounts; it does not replace them here. Charges still waiting for a
 * category count as flexible spend, so money out lowers the number before it is sorted.
 *
 * A plan can promise more than the person earns. With `monthlyIncome`, the flexible
 * budget is held to pay less fixed bills (paid and still to come).
 *
 * `monthlySetAside` is the monthly slice of yearly and planned one-time costs. It comes
 * out of the flexible money before the daily number is split, so a once-a-year bill is
 * already in today's figure. Callers show $0 when `perDay` is not positive, and use a
 * negative `remaining` as "over by" for the month.
 */
export function safeToSpendToday(
  plan: BudgetPlan,
  transactions: MobileTransaction[],
  now: Date = new Date(),
  options: number | SafeToSpendOptions = {}
): SafeToSpend {
  const settings: SafeToSpendOptions = typeof options === 'number' ? { monthlySetAside: options } : options;
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const today = todayLocal(now);

  const fixedNames = new Set<string>();
  const fixedPairs: [string, string][] = [];
  let flexBudget = 0;
  for (const section of plan.sections) {
    for (const line of section.lines) {
      const amount = Number(line.monthly);
      if (line.type === 'fixed') {
        fixedNames.add(line.name);
        if (line.match?.length) fixedPairs.push(...line.match);
        else fixedPairs.push([section.title, line.name]);
      } else if (Number.isFinite(amount) && amount > 0) flexBudget += amount;
    }
  }

  const setAsideMerchants = new Set((settings.setAsideMerchants ?? []).map(spendKey).filter(Boolean));
  const fromSetAside = (transaction: MobileTransaction) =>
    setAsideMerchants.size > 0 && setAsideMerchants.has(spendKey(transaction.item ?? ''));
  const isFlexible = (transaction: MobileTransaction) => {
    if (transaction.type !== 'expense') return false;
    if (fromSetAside(transaction)) return false;
    // A manual or newly categorized expense may have no matching plan line.
    // Only exclude payments accounted for by the fixed bill ledger.
    if (fixedNames.has(transaction.item)) return false;
    const sub = transaction.subcategory ?? '';
    return !fixedPairs.some(
      ([category, subcategory]) =>
        transaction.category === category &&
        (sub === subcategory || sub.startsWith(`${subcategory}:`))
    );
  };

  const thisMonth = transactions.filter((transaction) => monthKey(transaction.date) === month);
  const flexible = thisMonth.filter(isFlexible);
  const todaySpent = flexible.filter(row => row.date === today).reduce((sum, row) => sum + row.moneyOut, 0);
  const flexSpent = flexible
    .reduce((sum, transaction) => sum + transaction.moneyOut, 0);
  const rawSetAside = Number(settings.monthlySetAside ?? 0);
  const setAside = Number.isFinite(rawSetAside) ? Math.max(0, rawSetAside) : 0;

  const totalDays = daysInMonthOf(month) || 30;
  const dayOfMonth = Math.min(totalDays, Math.max(1, now.getDate()));
  const daysLeft = Math.max(1, totalDays - dayOfMonth + 1);

  // With no record of the days already gone, the full month's money would be squeezed
  // into the days that are left. Give those days only their share instead.
  const start = settings.manualStart;
  const partial = start && start.slice(0, 7) === month && start <= today &&
    !thisMonth.some(row => row.date < start);
  const firstDay = partial ? Number(start.slice(8, 10))
    : thisMonth.some(row => row.date < today) ? 1 : dayOfMonth;
  const prorated = firstDay > 1;
  const share = prorated ? (totalDays - firstDay + 1) / totalDays : 1;
  const planRemaining = (flexBudget - setAside) * share - flexSpent;

  const monthlyIncome = Number(settings.monthlyIncome ?? 0);
  let affordable: number | null = null;
  if (Number.isFinite(monthlyIncome) && monthlyIncome > 0) {
    const fixedPaid = thisMonth
      .filter((row) => row.type === 'expense' && !isFlexible(row) && !fromSetAside(row))
      .reduce((sum, row) => sum + row.moneyOut, 0);
    affordable = monthlyIncome - fixedPaid - Math.max(0, Number(settings.billsToGo) || 0);
  }
  const limitedByIncome = affordable != null && affordable < flexBudget - 0.005;
  const remaining = limitedByIncome ? ((affordable ?? 0) - setAside) * share - flexSpent : planRemaining;

  return {
    month,
    flexBudget,
    flexSpent,
    todaySpent,
    appliedSetAside: setAside * share,
    setAside,
    remaining,
    planRemaining,
    affordable,
    limitedByIncome,
    daysLeft,
    perDay: remaining / daysLeft,
    dailyTarget: totalDays > 0 ? flexBudget / totalDays : 0,
    prorated,
  };
}

export function uniqueMonths(transactions: MobileTransaction[]) {
  return Array.from(new Set(transactions.map((transaction) => monthKey(transaction.date)))).sort();
}

/**
 * The months that are fair to average: closed months only. The month in progress is
 * never one of them, and a first month that starts late (a bank link brings about 90
 * days, so it begins mid-month) drops out too. With no full month this returns [],
 * and callers keep the amount the person set instead of a part-month figure.
 *
 * A first month counts as full when its first charge is in the first week, because a
 * quiet first few days are common.
 */
export function forecastMonths(transactions: MobileTransaction[], now: Date = new Date()) {
  const current = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  let months = uniqueMonths(transactions).filter((month) => month < current);
  if (months.length > 0) {
    const first = months[0];
    const firstDay = transactions
      .filter((transaction) => monthKey(transaction.date) === first)
      .reduce((min, transaction) => Math.min(min, Number(transaction.date.slice(8, 10)) || 1), 31);
    if (firstDay > 7) months = months.slice(1);
  }
  return months;
}

export function addMonths(month: string, count: number) {
  const [year, monthNumber] = month.split('-').map(Number);
  const date = new Date(year, monthNumber - 1 + count, 1);

  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function formatMonth(month: string) {
  const [year, monthNumber] = month.split('-').map(Number);

  return new Date(year, monthNumber - 1, 1).toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
  });
}

export function monthlySpend(transactions: MobileTransaction[]) {
  const rows = new Map<string, { month: string; total: number; byCategory: Record<string, number> }>();

  for (const transaction of transactions) {
    if (transaction.type !== 'expense') continue;

    const month = monthKey(transaction.date);
    const row = rows.get(month) ?? { month, total: 0, byCategory: {} };
    const cents = Math.round(transaction.moneyOut * 100);
    row.total = (Math.round(row.total * 100) + cents) / 100;
    const previous = row.byCategory[transaction.category] ?? 0;
    row.byCategory[transaction.category] = (Math.round(previous * 100) + cents) / 100;
    rows.set(month, row);
  }

  return Array.from(rows.values()).sort((a, b) => a.month.localeCompare(b.month));
}

export function monthlyIncome(transactions: MobileTransaction[]) {
  const income: Record<string, number> = {};

  for (const transaction of transactions) {
    if (transaction.type !== 'income') continue;

    const month = monthKey(transaction.date);
    income[month] = (income[month] ?? 0) + transaction.moneyIn;
  }

  return income;
}

export function actualMonthlyNet(transactions: MobileTransaction[]) {
  const income = monthlyIncome(transactions);
  const spend = monthlySpend(transactions);
  const months = uniqueMonths(transactions);
  const net: Record<string, number> = {};

  for (const month of months) {
    net[month] = (income[month] ?? 0) - (spend.find((row) => row.month === month)?.total ?? 0);
  }

  return net;
}

export function mean(values: number[]) {
  return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

export function avgForecast(values: number[], window: number) {
  if (values.length === 0) return 0;

  return mean(values.slice(Math.max(0, values.length - window)));
}

export function ewmaForecast(values: number[], alpha = EWMA_ALPHA) {
  let ewma: number | null = null;

  for (const value of values) {
    ewma = ewma === null ? value : alpha * value + (1 - alpha) * ewma;
  }

  return ewma ?? 0;
}

export function avgActualMonthlySavings(transactions: MobileTransaction[], windowMonths = 6) {
  const net = actualMonthlyNet(transactions);
  const months = forecastMonths(transactions).slice(-windowMonths);

  return mean(months.map((month) => net[month] ?? 0));
}

export function ewmaMonthlySavings(transactions: MobileTransaction[], alpha = EWMA_ALPHA) {
  const net = actualMonthlyNet(transactions);

  return ewmaForecast(forecastMonths(transactions).map((month) => net[month] ?? 0), alpha);
}

function lineMatchesTransaction(
  transaction: MobileTransaction,
  sectionTitle: string,
  line: BudgetPlanLine
) {
  if (transaction.type !== 'expense') return false;

  if (line.match?.length) {
    return line.match.some(
      ([category, subcategory]) =>
        transaction.category === category &&
        ((transaction.subcategory ?? 'Uncategorized') === subcategory ||
          (transaction.subcategory ?? '').startsWith(`${subcategory}:`))
    );
  }

  return transaction.category === sectionTitle && transaction.subcategory === line.name;
}

function budgetLineMonthlyActuals(
  line: BudgetPlanLine,
  transactions: MobileTransaction[],
  sectionTitle: string,
  now: Date
) {
  const months = forecastMonths(transactions, now);
  const byMonth: Record<string, number> = {};

  for (const transaction of transactions) {
    if (!lineMatchesTransaction(transaction, sectionTitle, line)) continue;

    const month = monthKey(transaction.date);
    byMonth[month] = (byMonth[month] ?? 0) + transaction.moneyOut;
  }

  return months.map((month) => byMonth[month] ?? 0);
}

function budgetLineAmount(
  line: BudgetPlanLine,
  transactions: MobileTransaction[],
  sectionTitle: string,
  now: Date
) {
  if (line.type === 'fixed') {
    return line.monthly ?? 0;
  }

  const forecast = line.forecast ?? { method: 'avg6', alpha: EWMA_ALPHA };
  const values = budgetLineMonthlyActuals(line, transactions, sectionTitle, now);
  // No history yet: the amount the person confirmed (or the manual fallback) is the plan.
  if (values.length === 0) return line.monthly ?? 0;

  if (forecast.method === 'ewma') {
    return ewmaForecast(values, forecast.alpha ?? EWMA_ALPHA);
  }

  const window = Number(forecast.method.replace('avg', ''));

  return avgForecast(values, window);
}

export function forecastMethodLabel(line: BudgetPlanLine) {
  if (line.type === 'fixed') return 'Fixed';
  const method = line.forecast?.method ?? 'avg6';
  // Plain names; the averaging math stays behind the scenes.
  const names: Record<string, string> = {
    avg3: 'Short term',
    avg6: 'Medium term',
    avg9: 'Long term',
    avg12: 'Annual',
    ewma: 'Momentum',
  };
  return names[method] ?? 'Medium term';
}

export function summarizeBudget(
  plan: BudgetPlan,
  transactions: MobileTransaction[],
  now: Date = new Date()
): BudgetSummary {
  const sections = plan.sections.map((section) => {
    const lines = section.lines.map((line) => ({
      name: line.name,
      type: line.type,
      amount: budgetLineAmount(line, transactions, section.title, now),
      method: forecastMethodLabel(line),
    }));
    const fixedTotal = lines
      .filter((line) => line.type === 'fixed')
      .reduce((sum, line) => sum + line.amount, 0);
    const variableTotal = lines
      .filter((line) => line.type === 'variable')
      .reduce((sum, line) => sum + line.amount, 0);

    return {
      title: section.title,
      fixedTotal,
      variableTotal,
      total: fixedTotal + variableTotal,
      lines,
    };
  });
  const monthlyIncome = plan.income.reduce((sum, income) => sum + income.monthly, 0);
  const fixedTotal = sections.reduce((sum, section) => sum + section.fixedTotal, 0);
  const variableTotal = sections.reduce((sum, section) => sum + section.variableTotal, 0);
  const totalExpenses = fixedTotal + variableTotal;

  return {
    monthlyIncome,
    fixedTotal,
    variableTotal,
    totalExpenses,
    monthlySavingsTarget: monthlyIncome - totalExpenses,
    sections,
  };
}

export function budgetGaps(plan: BudgetPlan, transactions: MobileTransaction[], minMonths = 2) {
  const covered = new Set<string>();

  for (const section of plan.sections) {
    for (const line of section.lines) {
      covered.add(`${section.title}||${line.name}`);
      for (const [category, subcategory] of line.match ?? []) covered.add(`${category}||${subcategory}`);
    }
  }

  const totals = new Map<
    string,
    { category: string; subcategory: string; byMonth: Record<string, number>; total: number }
  >();

  for (const transaction of transactions) {
    if (transaction.type !== 'expense') continue;

    const subcategory = transaction.subcategory ?? 'Uncategorized';
    const key = `${transaction.category}||${subcategory}`;
    if (covered.has(key)) continue;

    const row = totals.get(key) ?? {
      category: transaction.category,
      subcategory,
      byMonth: {},
      total: 0,
    };
    const month = monthKey(transaction.date);
    row.byMonth[month] = (row.byMonth[month] ?? 0) + transaction.moneyOut;
    row.total += transaction.moneyOut;
    totals.set(key, row);
  }

  return Array.from(totals.values())
    .map((row) => {
      const activeMonths = Object.keys(row.byMonth).filter((month) => row.byMonth[month] > 0).length;
      const avg = activeMonths > 0 ? row.total / activeMonths : 0;

      return {
        category: row.category,
        subcategory: row.subcategory,
        months: activeMonths,
        avg,
        total: row.total,
        suggestedMonthly: Math.ceil(avg),
      };
    })
    .filter((row) => row.months >= minMonths)
    .sort((a, b) => b.avg - a.avg);
}

function recurringForMonth(
  recurring: SavingsConfig['recurringExpenses'],
  month: string
) {
  return recurring.reduce((sum, item) => {
    const start = item.startDate.slice(0, 7);
    const end = item.endDate?.slice(0, 7) ?? null;
    const active = month >= start && (end === null || month <= end);

    return active ? sum + item.amount : sum;
  }, 0);
}

export function projectSavings(input: {
  startBalance: number;
  startDate: string;
  months: number;
  budgetedMonthly: number;
  actualMonthly: number;
  plannedExpenses: SavingsConfig['plannedExpenses'];
  recurringExpenses: SavingsConfig['recurringExpenses'];
  apyMonthly?: number;
  /**
   * Annual growth applied to both monthly paces, from the career income curve.
   * 0, omitted, or non-finite keeps the contribution flat.
   */
  paceGrowthAnnual?: number;
}) {
  const [year, monthNumber] = input.startDate.split('-').map(Number);
  const points: { month: string; budgeted: number; actual: number; planned: number | null }[] = [];
  const rate = input.apyMonthly ?? 0;
  const annualGrowth =
    input.paceGrowthAnnual != null && Number.isFinite(input.paceGrowthAnnual) ? input.paceGrowthAnnual : 0;
  const monthlyGrowth = annualGrowth === 0 ? 0 : Math.pow(1 + annualGrowth, 1 / 12) - 1;
  let budgeted = input.startBalance;
  let actual = input.startBalance;

  for (let index = 0; index <= input.months; index += 1) {
    const date = new Date(year, monthNumber - 1 + index, 1);
    const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

    if (index > 0) {
      const recurring = recurringForMonth(input.recurringExpenses, month);
      const paceScale = monthlyGrowth === 0 ? 1 : Math.pow(1 + monthlyGrowth, index);
      budgeted = budgeted * (1 + rate) + input.budgetedMonthly * paceScale - recurring;
      actual = actual * (1 + rate) + input.actualMonthly * paceScale - recurring;
    }

    const planned = input.plannedExpenses
      .filter((expense) => expense.date.slice(0, 7) === month)
      .reduce((sum, expense) => sum + expense.amount, 0);

    if (planned > 0) {
      budgeted -= planned;
      actual -= planned;
    }

    points.push({
      month,
      budgeted: Math.round(budgeted),
      actual: Math.round(actual),
      planned: planned > 0 ? planned : null,
    });
  }

  return points;
}

export function monthlyMortgagePayment(
  homePrice: number,
  downPaymentPct: number,
  mortgage: SavingsConfig['mortgage']
) {
  const principal = homePrice * (1 - downPaymentPct);
  const rate = mortgage.aprDefault / 12;
  const term = mortgage.termYears * 12;
  const principalAndInterest =
    rate === 0 ? principal / term : (principal * rate) / (1 - Math.pow(1 + rate, -term));
  const tax = (homePrice * mortgage.propertyTaxRate) / 12;
  const insurance = mortgage.homeInsuranceYearly / 12;

  return principalAndInterest + tax + insurance;
}

/** Monthly interest rate from an APR expressed as a percent (6.5 means 6.5%). */
export function monthlyLoanRate(aprPct: number): number {
  if (!Number.isFinite(aprPct) || aprPct <= 0) return 0;
  return aprPct / 100 / 12;
}

/** Level payment that amortizes `balance` over `termMonths` at `aprPct`. */
export function levelPayment(balance: number, aprPct: number, termMonths: number): number {
  if (!Number.isFinite(balance) || balance <= 0 || !Number.isFinite(termMonths) || termMonths <= 0) return 0;
  const rate = monthlyLoanRate(aprPct);
  if (rate === 0) return balance / termMonths;
  return (balance * rate) / (1 - Math.pow(1 + rate, -termMonths));
}

/**
 * Months until `monthlyPayment` pays off `balance`. Null when the payment does not
 * cover interest, so the balance would never fall.
 */
export function remainingAmortizationMonths(
  balance: number,
  aprPct: number,
  monthlyPayment: number
): number | null {
  if (!Number.isFinite(balance) || balance <= 0) return 0;
  if (!Number.isFinite(monthlyPayment) || monthlyPayment <= 0) return null;
  const rate = monthlyLoanRate(aprPct);
  if (rate === 0) return Math.ceil(balance / monthlyPayment);
  if (monthlyPayment <= balance * rate + 1e-8) return null;
  const months = -Math.log(1 - (rate * balance) / monthlyPayment) / Math.log(1 + rate);
  if (!Number.isFinite(months) || months < 0) return null;
  return Math.ceil(months - 1e-8);
}

export type LoanPathMonth = {
  month: number;
  interest: number;
  payment: number;
  balance: number;
  savings: number;
};

/**
 * Walks one loan month by month. `extraTo` sends the extra dollar to the balance
 * (`loan`) or to a savings balance compounded at `savingsApyPct` (`savings`).
 * Once the loan is gone, the scheduled payment joins the savings balance.
 */
export function simulateLoanPath(input: {
  balance: number;
  aprPct: number;
  monthlyPayment: number;
  extraMonthly: number;
  extraTo: 'loan' | 'savings';
  savingsApyPct: number;
  horizonMonths: number;
}): {
  months: LoanPathMonth[];
  payoffMonth: number | null;
  totalInterest: number;
  endingBalance: number;
  endingSavings: number;
} {
  const horizon = Math.max(0, Math.min(600, Math.round(input.horizonMonths)));
  const loanRate = monthlyLoanRate(input.aprPct);
  const savingsRate = monthlyLoanRate(input.savingsApyPct);
  const minimum = Math.max(0, Number.isFinite(input.monthlyPayment) ? input.monthlyPayment : 0);
  const extra = Math.max(0, Number.isFinite(input.extraMonthly) ? input.extraMonthly : 0);
  let balance = Math.max(0, Number.isFinite(input.balance) ? input.balance : 0);
  let savings = 0;
  let totalInterest = 0;
  let payoffMonth: number | null = balance <= 0.005 ? 0 : null;
  const months: LoanPathMonth[] = [];

  for (let month = 1; month <= horizon; month += 1) {
    const scheduled = input.extraTo === 'loan' ? minimum + extra : minimum;
    let towardSavings = input.extraTo === 'savings' ? extra : 0;
    let interest = 0;
    let payment = 0;

    if (balance <= 0.005) {
      towardSavings += scheduled;
      balance = 0;
    } else {
      interest = balance * loanRate;
      const due = balance + interest;
      payment = Math.min(scheduled, due);
      balance = Math.max(0, due - payment);
      towardSavings += Math.max(0, scheduled - payment);
      totalInterest += interest;
      if (balance <= 0.005 && payoffMonth == null) payoffMonth = month;
    }

    savings = savings * (1 + savingsRate) + towardSavings;
    months.push({ month, interest, payment, balance, savings });
  }

  const last = months[months.length - 1];
  return {
    months,
    payoffMonth,
    totalInterest,
    endingBalance: last?.balance ?? balance,
    endingSavings: last?.savings ?? savings,
  };
}

export function cashNeeded(homePrice: number, downPaymentPct: number, closingRate: number) {
  return homePrice * downPaymentPct + homePrice * closingRate;
}

export function monthsToAfford(input: {
  currentSavings: number;
  monthlySavings: number;
  target: number;
  startDate: string;
  plannedExpenses: SavingsConfig['plannedExpenses'];
  recurringExpenses: SavingsConfig['recurringExpenses'];
}) {
  let balance = input.currentSavings;
  const [year, monthNumber] = input.startDate.split('-').map(Number);

  for (let index = 0; index <= 600; index += 1) {
    const date = new Date(year, monthNumber - 1 + index, 1);
    const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

    if (index > 0) {
      balance += input.monthlySavings - recurringForMonth(input.recurringExpenses, month);
    }

    for (const expense of input.plannedExpenses) {
      if (expense.date.slice(0, 7) === month) balance -= expense.amount;
    }

    if (balance >= input.target) return index;
  }

  return null;
}

export function dateAfterMonths(startDate: string, count: number) {
  const [year, monthNumber, day] = startDate.split('-').map(Number);
  const date = new Date(year, monthNumber - 1 + count, day || 1);

  return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

export function homeGoalForecast(input: {
  transactions: MobileTransaction[];
  savings: SavingsConfig;
  homePrice?: number;
  downPaymentPct?: number;
}) {
  const homePrice = input.homePrice ?? input.savings.homePriceTargetDefault;
  const downPaymentPct = input.downPaymentPct ?? input.savings.downPaymentPctDefault;
  const monthlySavingsPace = ewmaMonthlySavings(input.transactions);
  const months = uniqueMonths(input.transactions);
  const startMonth = months[months.length - 1] ?? input.savings.asOfDate.slice(0, 7);
  const budgetedMonthly = input.savings.monthlySavingsTarget;
  const currentProjection = projectSavings({
    startBalance: input.savings.currentSavings,
    startDate: input.savings.asOfDate,
    months: 240,
    budgetedMonthly,
    actualMonthly: monthlySavingsPace,
    plannedExpenses: input.savings.plannedExpenses,
    recurringExpenses: input.savings.recurringExpenses,
    apyMonthly: input.savings.savingsApy / 12,
  });
  const currentSavings =
    currentProjection.find((point) => point.month === startMonth)?.actual ??
    input.savings.currentSavings;
  const downPayment = homePrice * downPaymentPct;
  const closingCosts = homePrice * input.savings.mortgage.closingCostRate;
  const target = cashNeeded(homePrice, downPaymentPct, input.savings.mortgage.closingCostRate);
  const monthsToGoal = monthsToAfford({
    currentSavings,
    monthlySavings: monthlySavingsPace,
    target,
    startDate: `${startMonth}-01`,
    plannedExpenses: input.savings.plannedExpenses,
    recurringExpenses: input.savings.recurringExpenses,
  });

  return {
    currentSavings,
    cashNeeded: target,
    downPayment,
    closingCosts,
    monthlyPayment: monthlyMortgagePayment(homePrice, downPaymentPct, input.savings.mortgage),
    monthlySavingsPace,
    monthsToGoal,
    targetDateLabel:
      monthsToGoal === null ? 'Needs a faster savings pace' : dateAfterMonths(`${startMonth}-01`, monthsToGoal),
    progress: target > 0 ? Math.min(currentSavings / target, 1) : 0,
  } satisfies GoalForecast;
}
