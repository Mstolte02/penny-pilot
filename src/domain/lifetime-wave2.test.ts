import { extraDollarCopy, philosophyInsightCopy } from '@/constants/penny-voice';
import { defaultLifeProfile, careerIncomeGrowthAnnual, normalizeLifeProfile, projectGoalPath } from '@/domain/lifetime-utility';
import {
  levelPayment,
  projectSavings,
  remainingAmortizationMonths,
  simulateLoanPath,
} from '@/domain/mobile-finance';
import { pennyInsights } from '@/domain/penny-insights';
import {
  balanceInTodaysDollars,
  budgetBucket,
  buildObligationViews,
  compareExtraDollar,
  compoundHorizonYears,
  compoundingCurve,
  debtCostTag,
  fiftyThirtyTwentyAmounts,
  highAprCutoffPct,
  isFixedObligationLine,
  lifetimeUtilityBadges,
  lifeStagePlan,
  normalizeDebtPlanLines,
  normalizePlanLineDebt,
  obligationDecaySeries,
  philosophyInsights,
} from '@/domain/obligations';

const profile = (patch: Partial<ReturnType<typeof defaultLifeProfile>> = {}) => ({
  ...defaultLifeProfile(),
  ...patch,
});

describe('debt balance, APR, and 50/30/20', () => {
  test('older plan lines gain empty balance and APR instead of breaking', () => {
    const raw = [
      {
        id: 'Debt::Student Loans',
        section: 'Debt',
        name: 'Student Loans',
        type: 'fixed' as const,
        amount: 299,
        method: 'avg6' as const,
      },
    ];
    const stored = normalizeDebtPlanLines(raw);
    expect(stored[0].balance).toBeNull();
    expect(stored[0].apr).toBeNull();
    expect(stored[0].amount).toBe(299);

    expect(normalizePlanLineDebt({})).toEqual({ balance: null, apr: null });
    expect(normalizePlanLineDebt({ balance: '5000', apr: 18.9 })).toEqual({ balance: 5000, apr: 18.9 });
    expect(normalizePlanLineDebt({ balance: -20, apr: 140 })).toEqual({ balance: 0, apr: 100 });
    expect(normalizePlanLineDebt({ balance: 'nope', apr: Number.NaN })).toEqual({ balance: null, apr: null });
  });

  test('debt is a fixed need and is not counted as savings', () => {
    expect(budgetBucket('Debt')).toBe('needs');
    expect(budgetBucket('Savings')).toBe('savings');
    expect(budgetBucket('Food')).toBe('wants');
    expect(budgetBucket('Essentials')).toBe('needs');

    const totals = fiftyThirtyTwentyAmounts([
      { title: 'Essentials', amount: 1000 },
      { title: 'Debt', amount: 300 },
      { title: 'Food', amount: 200 },
      { title: 'Savings', amount: 100 },
    ]);
    expect(totals).toEqual({ needs: 1300, wants: 200, savings: 100 });
    expect(totals.savings).not.toBe(400);
  });

  test('high APR and credit cards are a priority, low rates are manageable', () => {
    expect(highAprCutoffPct(4.5)).toBe(9);
    expect(debtCostTag({ name: 'Student Loans', aprPct: 5, savingsApyPct: 4.5 })).toBe('manageable');
    expect(debtCostTag({ name: 'Personal Loans', aprPct: 18, savingsApyPct: 4.5 })).toBe('high-apr');
    expect(debtCostTag({ name: 'Visa', aprPct: null, savingsApyPct: 4.5 })).toBe('high-apr');
    expect(debtCostTag({ name: 'Student Loans', aprPct: null, savingsApyPct: 4.5 })).toBe('unknown');
  });

  test('only fixed debt and housing payments are obligations', () => {
    expect(isFixedObligationLine({ section: 'Essentials', name: 'Rent', type: 'fixed', amount: 1500 })).toBe(true);
    expect(isFixedObligationLine({ section: 'Essentials', name: 'Renters Insurance', type: 'fixed', amount: 7 })).toBe(
      false
    );
    expect(isFixedObligationLine({ section: 'Debt', name: 'Student Loans', type: 'fixed', amount: 299 })).toBe(true);
    expect(isFixedObligationLine({ section: 'Food', name: 'Groceries', type: 'flexible', amount: 400 })).toBe(false);
  });
});

describe('real fixed-payment decay and compounding horizon', () => {
  test('inflation shrinks a fixed payment and the career curve shrinks its share of income', () => {
    const series = obligationDecaySeries({
      monthlyPayment: 1000,
      inflationRatePct: 3,
      currentAnnualIncome: 60000,
      expectedAnnualIncome10Yr: 120000,
    });
    expect(series[0].realMonthly).toBeCloseTo(1000);
    expect(series[0].shareOfCareerIncome).toBeCloseTo(0.2);
    expect(series[10].realMonthly).toBeCloseTo(1000 / Math.pow(1.03, 10));
    expect(series[10].careerIncome).toBeCloseTo(120000);
    expect(series[10].shareOfCareerIncome).toBeCloseTo(0.1);
    expect(series[10].shareOfFlatIncome).toBeCloseTo(0.2);
    expect(series[10].nominalMonthly).toBe(1000);
  });

  test('a missing expected income keeps the income path flat', () => {
    const series = obligationDecaySeries({
      monthlyPayment: 500,
      inflationRatePct: 3,
      currentAnnualIncome: 60000,
      expectedAnnualIncome10Yr: null,
    });
    expect(series[10].shareOfCareerIncome).toBeCloseTo(series[10].shareOfFlatIncome ?? 0);
    expect(series[10].careerIncome).toBeCloseTo(60000);
  });

  test('the compounding curve runs to retirement age and can be read in today’s dollars', () => {
    expect(compoundHorizonYears(null)).toBe(10);
    expect(compoundHorizonYears(35)).toBe(30);
    expect(compoundHorizonYears(70)).toBe(1);
    expect(compoundHorizonYears(Number.NaN)).toBe(10);

    const curve = compoundingCurve({ weekly: 100, years: 10, annualReturnPct: 7, inflationRatePct: 3 });
    expect(curve).toHaveLength(10);
    expect(curve[9].nominal).toBeGreaterThan(curve[9].real);
    expect(curve[0].contributed).toBe(5200);
    expect(balanceInTodaysDollars(100, 0, 3)).toBe(100);
    expect(balanceInTodaysDollars(100, 12, 0)).toBe(100);
    expect(balanceInTodaysDollars(100, 12, 3)).toBeGreaterThan(100);
  });

  test('obligation views carry the real-cost tag for debt and skip flexible lines', () => {
    const views = buildObligationViews({
      lines: [
        { id: 'rent', section: 'Essentials', name: 'Rent', type: 'fixed', amount: 1500 },
        { id: 'card', section: 'Debt', name: 'Visa', type: 'fixed', amount: 200, apr: 22, balance: 4000 },
        { id: 'food', section: 'Food', name: 'Groceries', type: 'flexible', amount: 400 },
      ],
      inflationRatePct: 3,
      currentAnnualIncome: 60000,
      expectedAnnualIncome10Yr: 90000,
      savingsApyPct: 4.5,
    });
    expect(views.map((view) => view.id)).toEqual(['rent', 'card']);
    expect(views[1].costTag).toBe('high-apr');
    expect(views[0].kind).toBe('housing');
    expect(views[1].series).toHaveLength(11);
  });
});

describe('career income curve on goal projections', () => {
  test('pace growth is zero until both ends of the curve are set', () => {
    expect(careerIncomeGrowthAnnual(defaultLifeProfile())).toBe(0);
    expect(careerIncomeGrowthAnnual(profile({ monthlyTakeHome: 5000 }))).toBe(0);
    expect(careerIncomeGrowthAnnual(profile({ monthlyTakeHome: 5000, expectedAnnualIncome10Yr: 120000 }))).toBeCloseTo(
      Math.pow(2, 0.1) - 1
    );
  });

  test('a flat pace matches the original projection, and a rising income adds more later', () => {
    const base = {
      startBalance: 0,
      startDate: '2026-01-01',
      months: 120,
      budgetedMonthly: 100,
      actualMonthly: 100,
      plannedExpenses: [],
      recurringExpenses: [],
      apyMonthly: 0,
    };
    const flat = projectSavings(base);
    const explicitFlat = projectSavings({ ...base, paceGrowthAnnual: 0 });
    expect(explicitFlat.map((point) => point.actual)).toEqual(flat.map((point) => point.actual));
    expect(flat[120].actual).toBe(12000);

    const grown = projectSavings({ ...base, paceGrowthAnnual: Math.pow(2, 0.1) - 1 });
    const lastContribution = grown[120].actual - grown[119].actual;
    expect(Math.abs(lastContribution - 200)).toBeLessThanOrEqual(1);
    expect(grown[120].actual).toBeGreaterThan(flat[120].actual);
  });

  test('the career path reaches a goal sooner than a flat pace when income is expected to rise', () => {
    const goal = { id: 'trip', current: 0, target: 5000, monthlyTarget: 200 };
    const shared = {
      goal,
      goals: [goal],
      householdActualMonthly: 200,
      householdBudgetedMonthly: 200,
      plannedExpenses: [],
      savingsApyPct: 0,
      startDate: '2026-01-01',
      horizonMonths: 36,
    };
    const flat = projectGoalPath(shared);
    const career = projectGoalPath({ ...shared, paceGrowthAnnual: Math.pow(2, 0.1) - 1 });
    expect(flat.actualMonth).toBeTruthy();
    expect(career.actualMonth).toBeTruthy();
    expect(career.actualMonth! < flat.actualMonth!).toBe(true);
  });
});

describe('liquidity versus extra payoff', () => {
  test('the standard payment and remaining term round-trip', () => {
    const payment = levelPayment(200000, 6, 360);
    expect(payment).toBeCloseTo(1199.1, 0);
    expect(remainingAmortizationMonths(200000, 6, payment)).toBe(360);
    expect(remainingAmortizationMonths(10000, 20, 50)).toBeNull();
  });

  test('prepay cuts interest and liquidity holds more cash at year 2', () => {
    const payment = levelPayment(10000, 6, 60);
    const shared = {
      balance: 10000,
      aprPct: 6,
      monthlyPayment: payment,
      extraMonthly: 100,
      savingsApyPct: 4.5,
      horizonMonths: 60,
    };
    const prepay = simulateLoanPath({ ...shared, extraTo: 'loan' });
    const liquidity = simulateLoanPath({ ...shared, extraTo: 'savings' });
    expect(prepay.payoffMonth).toBeLessThan(liquidity.payoffMonth ?? 999);
    expect(prepay.totalInterest).toBeLessThan(liquidity.totalInterest);
    expect(liquidity.months[23].savings).toBeGreaterThan(prepay.months[23].savings);

    const same = simulateLoanPath({ ...shared, extraMonthly: 0, extraTo: 'loan' });
    const sameCash = simulateLoanPath({ ...shared, extraMonthly: 0, extraTo: 'savings' });
    expect(same.totalInterest).toBeCloseTo(sameCash.totalInterest, 4);
  });

  test('the floor, runway, and high APR decide the verdict before the interest math', () => {
    const base = {
      name: 'Student Loans',
      balance: 10000,
      aprPct: 5,
      monthlyPayment: 200,
      termMonths: 60,
      extraMonthly: 100,
      savingsApyPct: 4.5,
      floorConfigured: true,
      floorSecured: true,
      runwayMonths: 8,
      lifeStage: 'launch' as const,
    };

    const manageable = compareExtraDollar(base);
    expect(manageable.costTag).toBe('manageable');
    expect(manageable.verdict).toBe('liquidity-first');
    expect(manageable.prepay.totalInterest).toBeLessThan(manageable.liquidity.totalInterest);
    expect(manageable.liquidity.cashAtYear2).toBeGreaterThan(manageable.prepay.cashAtYear2);
    expect(manageable.assumptions).toContain('Retirement savings are covered');

    const floorOpen = compareExtraDollar({ ...base, floorSecured: false, aprPct: 22, name: 'Visa' });
    expect(floorOpen.verdict).toBe('floor-first');
    expect(floorOpen.costTag).toBe('high-apr');
    expect(floorOpen.detail.toLowerCase()).not.toContain('spend');

    const highApr = compareExtraDollar({ ...base, aprPct: 22, name: 'Visa' });
    expect(highApr.verdict).toBe('high-apr-prepay');
    expect(highApr.prepay.netAtTerm).toBeGreaterThan(highApr.liquidity.netAtTerm);

    const shortRunway = compareExtraDollar({ ...base, lifeStage: 'build', runwayMonths: 2 });
    expect(lifeStagePlan('build').runwayMonths).toBe(6);
    expect(shortRunway.verdict).toBe('runway-first');

    const shortRunwayCard = compareExtraDollar({
      ...base,
      lifeStage: 'build',
      runwayMonths: 2,
      aprPct: 22,
      name: 'Credit card',
    });
    expect(shortRunwayCard.verdict).toBe('high-apr-prepay');

    expect(compareExtraDollar({ ...base, aprPct: null }).verdict).toBe('need-apr');
    expect(compareExtraDollar({ ...base, monthlyPayment: 10, aprPct: 24, termMonths: null }).verdict).toBe(
      'unpayable'
    );
  });

  test('copy stays educational and does not shame a manageable balance', () => {
    const blob = JSON.stringify({ extraDollarCopy, philosophyInsightCopy });
    expect(blob).not.toMatch(/shame|stupid|irresponsible|bad debt|you failed/i);
  });
});

describe('life stage, insights, and hangar badges', () => {
  test('an old life profile defaults to Launch and a 3-month runway', () => {
    const stored = normalizeLifeProfile({ age: null, inflationRatePct: 3, savingsApyPct: 4.5 });
    expect(stored.lifeStage).toBe('launch');
    expect(lifeStagePlan(stored.lifeStage).runwayMonths).toBe(3);
    expect(lifeStagePlan('build').runwayMonths).toBe(6);
    expect(lifeStagePlan('peak').runwayMonths).toBe(9);
    expect(lifeStagePlan('pre-retirement').runwayMonths).toBe(12);
    expect(normalizeLifeProfile({ lifeStage: 'peak' }).lifeStage).toBe('peak');
    expect(normalizeLifeProfile({ lifeStage: 'nope' }).lifeStage).toBe('launch');
  });

  test('badges unlock the floor and a three-month runway independently', () => {
    expect(lifetimeUtilityBadges({ floorSecured: true, runwayMonths: 2 }).map((badge) => badge.unlocked)).toEqual([
      true,
      false,
    ]);
    expect(lifetimeUtilityBadges({ floorSecured: false, runwayMonths: 3.2 }).map((badge) => [badge.title, badge.unlocked])).toEqual([
      ['Retirement Target Met', false],
      ['Three Months of Savings', true],
    ]);
    expect(lifetimeUtilityBadges({ floorSecured: false, runwayMonths: null })[1].unlocked).toBe(false);
  });

  test('insights celebrate a secured floor, flag high APR, and describe manageable debt without scolding', () => {
    const notes = philosophyInsights({
      lifeStage: 'build',
      floorConfigured: true,
      floorSecured: true,
      inflationRatePct: 3,
      obligations: [
        {
          name: 'Student Loans',
          monthly: 300,
          costTag: 'manageable',
          realInTenYears: 220,
          shareToday: 0.08,
          shareInTenYears: 0.04,
        },
      ],
    });
    expect(notes.map((note) => note.id)).toEqual(['floor-secured', 'manageable-debt', 'obligation-decay']);
    expect(notes.find((note) => note.id === 'manageable-debt')?.headline).toMatch(/manageable/i);
    expect(notes.map((note) => `${note.headline} ${note.detail}`).join(' ')).not.toMatch(/shame|stupid|bad debt/i);

    const priority = pennyInsights({
      transactions: [],
      goals: [],
      flexBudget: 0,
      flexSpent: 0,
      philosophy: {
        lifeStage: 'launch',
        floorConfigured: true,
        floorSecured: false,
        inflationRatePct: 3,
        obligations: [
          {
            name: 'Visa',
            monthly: 150,
            costTag: 'high-apr',
            realInTenYears: 110,
            shareToday: 0.05,
            shareInTenYears: 0.04,
          },
        ],
      },
    });
    expect(priority[0].id).toBe('high-apr-priority');
    expect(priority.some((note) => note.id === 'floor-open')).toBe(true);
  });
});
