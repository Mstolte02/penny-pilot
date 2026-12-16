import type { LifeStage } from '@/domain/finance';
import { extraDollarCopy, philosophyInsightCopy } from '@/constants/penny-voice';
import { formatMoney, remainingAmortizationMonths, simulateLoanPath } from '@/domain/mobile-finance';

/**
 * Wave 2 lifetime-utility math: debt in the 50/30/20 buckets, real fixed-payment
 * decay, and the extra-dollar choice between liquidity and prepayment.
 * High-APR balances stay a priority. The retirement floor and the stage's runway
 * come before any suggestion to spend more or to slow a payoff.
 */

export const LONG_RUN_MARKET_RETURN_PCT = 7;
export const DEFAULT_RETIREMENT_AGE = 65;
export const DEFAULT_COMPOUND_YEARS = 10;

export const NEEDS_SECTION_TITLES = [
  'Essentials',
  'Debt',
  'Health',
  'Home',
  'Insurance',
  'Transportation',
  'Kids & Family',
] as const;

const NEEDS_SECTIONS = new Set<string>(NEEDS_SECTION_TITLES);

export type BudgetBucket = 'needs' | 'wants' | 'savings';
export type DebtCostTag = 'high-apr' | 'manageable' | 'unknown';

export type LifeStagePlan = {
  id: LifeStage;
  label: string;
  /** Months of fixed bills this stage treats as the cash cushion. */
  runwayMonths: number;
  /**
   * APR points above the savings APY before extra payoff wins for a manageable
   * balance, once the floor and runway are already in place.
   */
  prepaySpreadPct: number;
  tone: string;
};

export const LIFE_STAGE_PLANS: Record<LifeStage, LifeStagePlan> = {
  launch: {
    id: 'launch',
    label: 'Launch',
    runwayMonths: 3,
    prepaySpreadPct: 6,
    tone: 'Income usually has room to grow from here, so a manageable payment gets lighter over time.',
  },
  build: {
    id: 'build',
    label: 'Build',
    runwayMonths: 6,
    prepaySpreadPct: 4,
    tone: 'These years often carry a household. Keep cash available alongside retirement savings.',
  },
  peak: {
    id: 'peak',
    label: 'Peak',
    runwayMonths: 9,
    prepaySpreadPct: 3,
    tone: 'Peak earning years can fund retirement savings and keep a cushion without racing to zero on a low-rate balance.',
  },
  'pre-retirement': {
    id: 'pre-retirement',
    label: 'Pre-retirement',
    runwayMonths: 12,
    prepaySpreadPct: 2,
    tone: 'A shorter path to retirement puts retirement savings and a longer cash cushion first.',
  },
};

export const LIFE_STAGE_ORDER: LifeStage[] = ['launch', 'build', 'peak', 'pre-retirement'];

export function lifeStagePlan(stage: LifeStage): LifeStagePlan {
  return LIFE_STAGE_PLANS[stage] ?? LIFE_STAGE_PLANS.launch;
}

function optionalNonNegative(value: unknown): number | null {
  if (value == null || value === '') return null;
  const number = typeof value === 'number' ? value : typeof value === 'string' && String(value).trim() ? Number(value) : NaN;
  if (!Number.isFinite(number)) return null;
  return Math.max(0, number);
}

/** Balance and APR for a plan line. Missing or junk values stay empty so old snapshots still load. */
export function normalizePlanLineDebt(line: { balance?: unknown; apr?: unknown } | null | undefined): {
  balance: number | null;
  apr: number | null;
} {
  const apr = optionalNonNegative(line?.apr);
  return {
    balance: optionalNonNegative(line?.balance),
    apr: apr == null ? null : Math.min(100, apr),
  };
}

/** Applies debt fields onto stored plan lines, including ones saved before those fields existed. */
export function normalizeDebtPlanLines<T extends object>(lines: T[]) {
  return lines.map((line) => {
    const debt = normalizePlanLineDebt(line as { balance?: unknown; apr?: unknown });
    return { ...line, balance: debt.balance, apr: debt.apr };
  });
}

export function isDebtSection(title: string): boolean {
  const value = title.trim().toLowerCase();
  if (!value) return false;
  return value === 'debt' || value.includes('debt') || value === 'loans' || /\bloans?\b/.test(value);
}

export function isCreditCardName(name: string): boolean {
  return /\b(credit card|visa|mastercard|amex|american express|discover)\b/i.test(name);
}

export function isDebtLine(line: { section: string; name: string }): boolean {
  if (isDebtSection(line.section) || isDebtSection(line.name)) return true;
  return /\b(mortgage|credit card|car payment|auto loan|student loan|personal loan)\b/i.test(line.name) || isCreditCardName(line.name);
}

export function isHousingPayment(line: { section: string; name: string }): boolean {
  const section = line.section.trim().toLowerCase();
  if (section === 'home' || section === 'housing') return true;
  const name = line.name.trim().toLowerCase();
  return name === 'rent' || name.startsWith('rent ') || name.includes('mortgage') || name === 'hoa' || name.startsWith('hoa ');
}

export function isFixedObligationLine(line: {
  section: string;
  name: string;
  type: string;
  amount: number;
}): boolean {
  if (line.type !== 'fixed' || !(line.amount > 0) || !Number.isFinite(line.amount)) return false;
  return isDebtLine(line) || isHousingPayment(line);
}

/** Needs, wants, or savings. Debt is a fixed need, never the savings bucket. */
export function budgetBucket(title: string): BudgetBucket {
  const trimmed = title.trim();
  if (/^savings\b/i.test(trimmed) && !isDebtSection(trimmed)) return 'savings';
  if (isDebtSection(trimmed) || NEEDS_SECTIONS.has(trimmed)) return 'needs';
  return 'wants';
}

export function fiftyThirtyTwentyAmounts(
  sections: { title: string; amount: number }[]
): Record<BudgetBucket, number> {
  const totals: Record<BudgetBucket, number> = { needs: 0, wants: 0, savings: 0 };
  for (const section of sections) {
    const amount = Number.isFinite(section.amount) ? Math.max(0, section.amount) : 0;
    totals[budgetBucket(section.title)] += amount;
  }
  return totals;
}

/** APR at or above this is a high-APR priority: well above cash and a long-run market return. */
export function highAprCutoffPct(savingsApyPct: number): number {
  const apy = Number.isFinite(savingsApyPct) ? Math.max(0, savingsApyPct) : 0;
  return Math.max(apy + 3, LONG_RUN_MARKET_RETURN_PCT + 2);
}

export function debtCostTag(input: {
  name: string;
  aprPct: number | null;
  savingsApyPct: number;
}): DebtCostTag {
  if (isCreditCardName(input.name)) return 'high-apr';
  if (input.aprPct == null || !Number.isFinite(input.aprPct)) return 'unknown';
  return input.aprPct + 1e-9 >= highAprCutoffPct(input.savingsApyPct) ? 'high-apr' : 'manageable';
}

export function debtCostLabel(tag: DebtCostTag): string {
  if (tag === 'high-apr') return 'High-APR priority';
  if (tag === 'manageable') return 'Manageable, low-rate';
  return 'APR not set';
}

export type ObligationYear = {
  year: number;
  nominalMonthly: number;
  realMonthly: number;
  careerIncome: number;
  flatIncome: number;
  shareOfCareerIncome: number | null;
  shareOfFlatIncome: number | null;
};

/**
 * A fixed nominal payment over `years`, in today's dollars, and as a share of
 * income. The career path connects current income to expected income in 10 years.
 * Missing expected income keeps the path flat, matching today's income.
 */
export function obligationDecaySeries(input: {
  monthlyPayment: number;
  inflationRatePct: number;
  currentAnnualIncome: number;
  expectedAnnualIncome10Yr: number | null;
  years?: number;
}): ObligationYear[] {
  const years = Math.max(0, Math.round(input.years ?? 10));
  const payment = Number.isFinite(input.monthlyPayment) ? Math.max(0, input.monthlyPayment) : 0;
  const inflationPct = Number.isFinite(input.inflationRatePct) ? input.inflationRatePct : 0;
  const inflation = inflationPct / 100;
  const current = Number.isFinite(input.currentAnnualIncome) ? Math.max(0, input.currentAnnualIncome) : 0;
  const expected = input.expectedAnnualIncome10Yr;
  const rawGrowth =
    current > 0 && expected != null && expected > 0 && Number.isFinite(expected)
      ? Math.pow(expected / current, 0.1) - 1
      : 0;
  const growth = Number.isFinite(rawGrowth) ? rawGrowth : 0;
  const rows: ObligationYear[] = [];

  for (let year = 0; year <= years; year += 1) {
    const careerIncome = current * Math.pow(1 + growth, year);
    const share = (income: number) => (income > 0 ? (payment * 12) / income : null);
    rows.push({
      year,
      nominalMonthly: payment,
      realMonthly: inflation <= -1 ? payment : payment / Math.pow(1 + inflation, year),
      careerIncome,
      flatIncome: current,
      shareOfCareerIncome: share(careerIncome),
      shareOfFlatIncome: share(current),
    });
  }

  return rows;
}

export type ObligationView = {
  id: string;
  name: string;
  section: string;
  monthly: number;
  kind: 'debt' | 'housing';
  aprPct: number | null;
  balance: number | null;
  costTag: DebtCostTag;
  series: ObligationYear[];
};

export function buildObligationViews(input: {
  lines: {
    id: string;
    name: string;
    section: string;
    type: string;
    amount: number;
    apr?: number | null;
    balance?: number | null;
  }[];
  inflationRatePct: number;
  currentAnnualIncome: number;
  expectedAnnualIncome10Yr: number | null;
  savingsApyPct: number;
}): ObligationView[] {
  return input.lines.filter(isFixedObligationLine).map((line) => {
    const debt = normalizePlanLineDebt(line);
    const kind = isDebtLine(line) ? 'debt' : 'housing';
    return {
      id: line.id,
      name: line.name,
      section: line.section,
      monthly: line.amount,
      kind,
      aprPct: debt.apr,
      balance: debt.balance,
      costTag:
        kind === 'debt'
          ? debtCostTag({ name: line.name, aprPct: debt.apr, savingsApyPct: input.savingsApyPct })
          : 'unknown',
      series: obligationDecaySeries({
        monthlyPayment: line.amount,
        inflationRatePct: input.inflationRatePct,
        currentAnnualIncome: input.currentAnnualIncome,
        expectedAnnualIncome10Yr: input.expectedAnnualIncome10Yr,
      }),
    };
  });
}

export function compoundHorizonYears(age: number | null, retirementAge = DEFAULT_RETIREMENT_AGE): number {
  if (age == null || !Number.isFinite(age)) return DEFAULT_COMPOUND_YEARS;
  const years = retirementAge - Math.round(age);
  if (!Number.isFinite(years) || years < 1) return 1;
  return Math.min(years, 70);
}

export type CompoundPoint = {
  year: number;
  label: string;
  nominal: number;
  real: number;
  contributed: number;
};

/** Weekly contributions compounded monthly. `real` is that balance in today's dollars. */
export function compoundingCurve(input: {
  weekly: number;
  years: number;
  annualReturnPct?: number;
  inflationRatePct?: number;
}): CompoundPoint[] {
  const years = Math.max(1, Math.min(70, Math.round(input.years)));
  const weekly = Number.isFinite(input.weekly) ? Math.max(0, input.weekly) : 0;
  const returnPct = input.annualReturnPct ?? LONG_RUN_MARKET_RETURN_PCT;
  const annualReturn = (Number.isFinite(returnPct) ? returnPct : 0) / 100;
  const inflationPct = input.inflationRatePct ?? 0;
  const inflation = (Number.isFinite(inflationPct) ? inflationPct : 0) / 100;
  const monthlyContribution = (weekly * 52) / 12;
  const monthlyReturn = annualReturn / 12;
  const points: CompoundPoint[] = [];
  let balance = 0;

  for (let month = 1; month <= years * 12; month += 1) {
    balance = balance * (1 + monthlyReturn) + monthlyContribution;
    if (month % 12 !== 0) continue;
    const year = month / 12;
    const nominal = Math.round(balance);
    const real = inflation <= -1 ? nominal : Math.round(nominal / Math.pow(1 + inflation, year));
    points.push({
      year,
      label: `Yr ${year}`,
      nominal,
      real,
      contributed: Math.round(weekly * 52 * year),
    });
  }

  return points;
}

/** A past nominal balance, restated in today's purchasing power. The current month is unchanged. */
export function balanceInTodaysDollars(nominal: number, monthsAgo: number, inflationRatePct: number): number {
  if (!Number.isFinite(nominal)) return 0;
  if (!Number.isFinite(monthsAgo) || monthsAgo <= 0) return nominal;
  const annual = (Number.isFinite(inflationRatePct) ? inflationRatePct : 0) / 100;
  if (annual === 0) return nominal;
  const monthly = Math.pow(1 + annual, 1 / 12) - 1;
  return nominal * Math.pow(1 + monthly, monthsAgo);
}

export type ExtraDollarVerdictId =
  | 'floor-first'
  | 'runway-first'
  | 'high-apr-prepay'
  | 'prepay-first'
  | 'liquidity-first'
  | 'need-apr'
  | 'unpayable';

export type PayoffSnapshot = {
  payoffMonth: number | null;
  totalInterest: number;
  cashAtYear2: number;
  netAtTerm: number;
  balanceAtTerm: number;
  savingsAtTerm: number;
};

export type ExtraDollarComparison = {
  costTag: DebtCostTag;
  verdict: ExtraDollarVerdictId;
  headline: string;
  detail: string;
  assumptions: string;
  horizonMonths: number;
  termSource: 'given' | 'derived' | 'unpayable' | 'missing-apr';
  prepay: PayoffSnapshot;
  liquidity: PayoffSnapshot;
};

function cents(value: number): number {
  return Math.round(value * 100) / 100;
}

function emptySnapshot(): PayoffSnapshot {
  return {
    payoffMonth: null,
    totalInterest: 0,
    cashAtYear2: 0,
    netAtTerm: 0,
    balanceAtTerm: 0,
    savingsAtTerm: 0,
  };
}

function snapshotFromPath(
  path: ReturnType<typeof simulateLoanPath>,
  horizonMonths: number
): PayoffSnapshot {
  const throughTerm = path.months.slice(0, horizonMonths);
  const atTerm = throughTerm[throughTerm.length - 1];
  const atYear2 = path.months[23];
  const balanceAtTerm = atTerm?.balance ?? 0;
  const savingsAtTerm = atTerm?.savings ?? 0;
  const payoffMonth =
    path.payoffMonth != null && path.payoffMonth <= horizonMonths ? path.payoffMonth : path.payoffMonth === 0 ? 0 : null;
  return {
    payoffMonth,
    totalInterest: cents(throughTerm.reduce((sum, month) => sum + month.interest, 0)),
    cashAtYear2: cents(atYear2?.savings ?? savingsAtTerm),
    netAtTerm: cents(savingsAtTerm - balanceAtTerm),
    balanceAtTerm: cents(balanceAtTerm),
    savingsAtTerm: cents(savingsAtTerm),
  };
}

function runwayPhrase(months: number | null): string {
  if (months == null || !Number.isFinite(months)) return 'Cash coverage is unknown.';
  const rounded = months < 10 ? Math.round(months * 10) / 10 : Math.round(months);
  return `Savings cover ${rounded} ${rounded === 1 ? 'month' : 'months'} of fixed bills.`;
}

/**
 * Compares sending an extra monthly dollar to the loan versus to savings.
 * The floor wins first. A short runway blocks “pay only the minimum and hold cash”
 * on high-APR debt, and blocks aggressive prepay on a manageable rate.
 */
export function compareExtraDollar(input: {
  name: string;
  balance: number;
  aprPct: number | null;
  monthlyPayment: number;
  termMonths: number | null;
  extraMonthly: number;
  savingsApyPct: number;
  floorConfigured: boolean;
  floorSecured: boolean;
  runwayMonths: number | null;
  lifeStage: LifeStage;
}): ExtraDollarComparison {
  const stage = lifeStagePlan(input.lifeStage);
  const balance = Number.isFinite(input.balance) ? Math.max(0, input.balance) : 0;
  const payment = Number.isFinite(input.monthlyPayment) ? Math.max(0, input.monthlyPayment) : 0;
  const extra = Number.isFinite(input.extraMonthly) ? Math.max(0, input.extraMonthly) : 0;
  const apr = input.aprPct != null && Number.isFinite(input.aprPct) ? input.aprPct : null;
  const costTag = debtCostTag({ name: input.name, aprPct: apr, savingsApyPct: input.savingsApyPct });
  const highApr = costTag === 'high-apr';
  const floorOpen = !input.floorConfigured || !input.floorSecured;

  let horizonMonths = 0;
  let termSource: ExtraDollarComparison['termSource'] = 'missing-apr';
  let prepay = emptySnapshot();
  let liquidity = emptySnapshot();

  if (apr != null && balance > 0 && payment > 0) {
    const given = input.termMonths;
    if (given != null && Number.isFinite(given) && given > 0) {
      horizonMonths = Math.min(600, Math.round(given));
      termSource = 'given';
    } else {
      const derived = remainingAmortizationMonths(balance, apr, payment);
      if (derived == null || derived <= 0) {
        horizonMonths = 12;
        termSource = 'unpayable';
      } else {
        horizonMonths = Math.min(600, derived);
        termSource = 'derived';
      }
    }

    const simulatedMonths = Math.max(horizonMonths, 24);
    prepay = snapshotFromPath(
      simulateLoanPath({
        balance,
        aprPct: apr,
        monthlyPayment: payment,
        extraMonthly: extra,
        extraTo: 'loan',
        savingsApyPct: input.savingsApyPct,
        horizonMonths: simulatedMonths,
      }),
      horizonMonths
    );
    liquidity = snapshotFromPath(
      simulateLoanPath({
        balance,
        aprPct: apr,
        monthlyPayment: payment,
        extraMonthly: extra,
        extraTo: 'savings',
        savingsApyPct: input.savingsApyPct,
        horizonMonths: simulatedMonths,
      }),
      horizonMonths
    );
  }

  const runwayKnown = input.runwayMonths != null && Number.isFinite(input.runwayMonths);
  const runwayShort = runwayKnown && (input.runwayMonths ?? 0) + 1e-9 < stage.runwayMonths;
  let verdict: ExtraDollarVerdictId;
  if (floorOpen) verdict = 'floor-first';
  else if (apr == null) verdict = 'need-apr';
  else if (termSource === 'unpayable') verdict = 'unpayable';
  else if (runwayShort && !highApr) verdict = 'runway-first';
  else if (highApr) verdict = 'high-apr-prepay';
  else if (apr >= input.savingsApyPct + stage.prepaySpreadPct) verdict = 'prepay-first';
  else verdict = 'liquidity-first';

  const copy = verdictCopy(verdict, {
    highApr,
    card: isCreditCardName(input.name),
    runwayMonths: input.runwayMonths,
    targetRunway: stage.runwayMonths,
    floorConfigured: input.floorConfigured,
  });

  const termNote =
    termSource === 'given'
      ? `Term is ${horizonMonths} months, as entered.`
      : termSource === 'derived'
        ? `Term is ${horizonMonths} months, from the balance, APR, and minimum payment.`
        : termSource === 'unpayable'
          ? 'The minimum payment does not cover interest, so there is no payoff term.'
          : 'APR isn’t on file, so interest isn’t estimated.';

  const assumptions = [
    `Extra ${formatMoney(extra)}/mo on ${input.name || 'this balance'}.`,
    apr == null ? 'APR not set.' : `APR ${apr}%.`,
    `Balance ${formatMoney(balance)}. Minimum payment ${formatMoney(payment)}.`,
    termNote,
    `Savings APY ${input.savingsApyPct}%.`,
    `High-APR line is ${highAprCutoffPct(input.savingsApyPct)}% (above cash and a ${LONG_RUN_MARKET_RETURN_PCT}% long-run return).`,
    input.floorConfigured
      ? input.floorSecured
        ? 'Retirement savings are covered.'
        : 'Your retirement savings target has a shortfall.'
      : 'Retirement contribution isn’t set.',
    `${runwayPhrase(input.runwayMonths)} ${stage.label} target is ${stage.runwayMonths} months.`,
    'Both paths keep paying at least the minimum. Neither path is extra spending.',
  ].join(' ');

  return {
    costTag,
    verdict,
    headline: copy.headline,
    detail: `${copy.detail} ${stage.tone}`,
    assumptions,
    horizonMonths,
    termSource,
    prepay,
    liquidity,
  };
}

function verdictCopy(
  verdict: ExtraDollarVerdictId,
  input: {
    highApr: boolean;
    card: boolean;
    runwayMonths: number | null;
    targetRunway: number;
    floorConfigured: boolean;
  }
): { headline: string; detail: string } {
  switch (verdict) {
    case 'floor-first':
      return {
        headline: extraDollarCopy.floorFirstTitle,
        detail: input.floorConfigured
          ? extraDollarCopy.floorOpen(input.highApr)
          : extraDollarCopy.floorUnset(input.highApr),
      };
    case 'runway-first':
      return {
        headline: extraDollarCopy.runwayFirstTitle,
        detail: extraDollarCopy.runwayFirst(input.runwayMonths, input.targetRunway),
      };
    case 'high-apr-prepay':
      return { headline: extraDollarCopy.highAprTitle, detail: extraDollarCopy.highAprPrepay };
    case 'prepay-first':
      return { headline: extraDollarCopy.prepayTitle, detail: extraDollarCopy.prepayFirst };
    case 'liquidity-first':
      return { headline: extraDollarCopy.liquidityTitle, detail: extraDollarCopy.liquidityFirst };
    case 'need-apr':
      return {
        headline: extraDollarCopy.needAprTitle,
        detail: extraDollarCopy.needApr(input.card),
      };
    case 'unpayable':
      return { headline: extraDollarCopy.unpayableTitle, detail: extraDollarCopy.unpayable };
    default:
      return { headline: extraDollarCopy.liquidityTitle, detail: extraDollarCopy.liquidityFirst };
  }
}

export type PhilosophyInsight = {
  id: string;
  expression: 'default' | 'happy' | 'onTrack' | 'thinking' | 'concerned' | 'celebrating';
  priority: number;
  headline: string;
  detail: string;
};

function percentLabel(share: number): string {
  return `${Math.round(share * 1000) / 10}%`;
}

/**
 * Lifetime-utility notes Penny can say out loud. Manageable debt is described,
 * not scolded. High-APR is a priority, not a verdict on the person.
 */
export function philosophyInsights(input: {
  lifeStage: LifeStage;
  floorConfigured: boolean;
  floorSecured: boolean;
  inflationRatePct: number;
  obligations: {
    name: string;
    monthly: number;
    costTag: DebtCostTag;
    realInTenYears: number;
    shareToday: number | null;
    shareInTenYears: number | null;
  }[];
}): PhilosophyInsight[] {
  const stage = lifeStagePlan(input.lifeStage);
  const notes: PhilosophyInsight[] = [];

  if (input.floorConfigured && input.floorSecured) {
    notes.push({
      id: 'floor-secured',
      expression: 'celebrating',
      priority: 72,
      headline: philosophyInsightCopy.floorSecured,
      detail: stage.tone,
    });
  } else if (input.floorConfigured) {
    notes.push({
      id: 'floor-open',
      expression: 'thinking',
      priority: 84,
      headline: philosophyInsightCopy.floorOpen,
      detail: 'Extra spending and extra payoff both wait. The minimum payments stay on the plan.',
    });
  }

  const highApr = input.obligations.find((line) => line.costTag === 'high-apr');
  if (highApr) {
    notes.push({
      id: 'high-apr-priority',
      expression: 'thinking',
      priority: 90,
      headline: philosophyInsightCopy.highApr(highApr.name),
      detail: `That rate sits above cash and a ${LONG_RUN_MARKET_RETURN_PCT}% long-run return. Once retirement and emergency savings are covered, extra dollars go there before low-rate balances.`,
    });
  }

  const manageable = input.obligations.find((line) => line.costTag === 'manageable');
  if (manageable && !highApr && input.floorSecured) {
    notes.push({
      id: 'manageable-debt',
      expression: 'onTrack',
      priority: 34,
      headline: philosophyInsightCopy.manageable(manageable.name),
      detail: stage.tone,
    });
  }

  const shrinking = input.obligations
    .filter((line) => line.shareToday != null && line.shareInTenYears != null && line.shareToday > 0)
    .map((line) => ({
      line,
      drop: (line.shareToday ?? 0) - (line.shareInTenYears ?? 0),
    }))
    .sort((a, b) => b.drop - a.drop)[0];

  if (shrinking && shrinking.drop >= 0.005) {
    const line = shrinking.line;
    notes.push({
      id: 'obligation-decay',
      expression: 'happy',
      priority: 58,
      headline: philosophyInsightCopy.shrinkingShare(
        line.name,
        percentLabel(line.shareToday ?? 0),
        percentLabel(line.shareInTenYears ?? 0)
      ),
      detail: `The payment stays ${formatMoney(line.monthly)} on the statement. In today’s dollars, at ${input.inflationRatePct}% inflation, that’s about ${formatMoney(line.realInTenYears)} in 10 years. ${stage.tone}`,
    });
  } else {
    const lighter = input.obligations
      .filter((line) => line.monthly > 0 && line.realInTenYears + 1 < line.monthly * 0.95)
      .sort((a, b) => b.monthly - b.realInTenYears - (a.monthly - a.realInTenYears))[0];
    if (lighter) {
      notes.push({
        id: 'obligation-real-decay',
        expression: 'happy',
        priority: 46,
        headline: philosophyInsightCopy.shrinkingReal(lighter.name, formatMoney(lighter.realInTenYears)),
        detail: `Inflation is ${input.inflationRatePct}% in your retirement plan. The nominal payment does not change. ${stage.tone}`,
      });
    }
  }

  return notes;
}

export type LifetimeBadge = {
  id: 'floor-secured' | 'three-month-runway';
  title: string;
  requirement: string;
  unlocked: boolean;
};

export function lifetimeUtilityBadges(input: {
  floorSecured: boolean;
  runwayMonths: number | null;
}): LifetimeBadge[] {
  const runway = input.runwayMonths;
  return [
    {
      id: 'floor-secured',
      title: 'Retirement Target Met',
      requirement: 'Cover this month’s retirement savings target',
      unlocked: input.floorSecured,
    },
    {
      id: 'three-month-runway',
      title: 'Three Months of Savings',
      requirement: 'Keep 3 months of fixed bills in cash',
      unlocked: runway != null && Number.isFinite(runway) && runway + 1e-9 >= 3,
    },
  ];
}
