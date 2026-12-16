import {
  allocateGoalPaces,
  defaultLifeProfile,
  evaluateAfford,
  formatBillDue,
  formatRunwayMonths,
  goalArrivalLabel,
  lifetimePlanSummary,
  lifeProfileIsCustomized,
  liquidCash,
  listUpcomingBills,
  nextUpcomingBill,
  normalizeLifeProfile,
  planObligationTotals,
  projectGoalPath,
  readRunway,
  resolveBillDueDay,
  retirementFloorMonthly,
  runwayMeterFill,
  savingsApyMonthlyRate,
  unpaidFixedBills,
  type BillLine,
  type LifeProfile,
} from '@/domain/lifetime-utility';

const profile = (patch: Partial<LifeProfile> = {}): LifeProfile => ({
  ...defaultLifeProfile(),
  ...patch,
});

describe('life profile defaults and snapshot compatibility', () => {
  test('a missing profile is the first-run default', () => {
    expect(normalizeLifeProfile(undefined)).toEqual(defaultLifeProfile());
    expect(normalizeLifeProfile(null)).toEqual(defaultLifeProfile());
    expect(normalizeLifeProfile('nope')).toEqual(defaultLifeProfile());
    expect(defaultLifeProfile().inflationRatePct).toBe(3);
    expect(defaultLifeProfile().savingsApyPct).toBe(4.5);
    expect(lifeProfileIsCustomized(defaultLifeProfile())).toBe(false);
  });

  test('an older snapshot can carry only the fields it knew', () => {
    const stored = normalizeLifeProfile({
      age: 34,
      monthlyTakeHome: 5200,
    });
    expect(stored.age).toBe(34);
    expect(stored.monthlyTakeHome).toBe(5200);
    expect(stored.currentAnnualIncome).toBeNull();
    expect(stored.expectedAnnualIncome10Yr).toBeNull();
    expect(stored.retirementContributionPct).toBeNull();
    expect(stored.employerMatchPct).toBeNull();
    expect(stored.inflationRatePct).toBe(3);
    expect(stored.savingsApyPct).toBe(4.5);
    expect(lifeProfileIsCustomized(stored)).toBe(true);
  });

  test('bad numbers fall back instead of leaking NaN', () => {
    const stored = normalizeLifeProfile({
      age: 400,
      currentAnnualIncome: -50,
      retirementContributionPct: 250,
      inflationRatePct: Number.NaN,
      savingsApyPct: '4.5',
      monthlyTakeHome: 'nope',
    });
    expect(stored.age).toBeNull();
    expect(stored.currentAnnualIncome).toBe(0);
    expect(stored.retirementContributionPct).toBe(100);
    expect(stored.inflationRatePct).toBe(3);
    expect(stored.savingsApyPct).toBe(4.5);
    expect(stored.monthlyTakeHome).toBeNull();
  });

  test('the default savings APY matches the old template monthly rate', () => {
    expect(savingsApyMonthlyRate(defaultLifeProfile().savingsApyPct)).toBeCloseTo(0.045 / 12);
    expect(savingsApyMonthlyRate(Number.NaN)).toBe(0);
  });
});

describe('retirement floor and free-to-live surplus', () => {
  test('the cash floor is the contribution; employer match is not subtracted twice', () => {
    const floor = retirementFloorMonthly(
      profile({ retirementContributionPct: 10, employerMatchPct: 4 }),
      6000
    );
    expect(floor.cashTarget).toBe(600);
    expect(floor.employerMonthly).toBe(240);
    expect(floor.fundedMonthly).toBe(840);
    expect(floor.configured).toBe(true);

    const summary = lifetimePlanSummary({
      profile: profile({ retirementContributionPct: 10, employerMatchPct: 4, inflationRatePct: 3 }),
      observedMonthlyIncome: 1000,
      fixedObligations: 2000,
      flexibleBudget: 1500,
    });
    // Take-home isn't set, so observed income would apply — but annual isn't set and
    // observed is passed explicitly. 1000 is observed. Floor is 10% of 1000.
    expect(summary.incomeSource).toBe('observed');
    expect(summary.retirementFloor).toBe(100);
    expect(summary.employerMatchMonthly).toBe(40);
    expect(summary.freeToLive).toBe(1000 - 2000 - 1500 - 100);
    expect(summary.floorSecured).toBe(false);
  });

  test('monthly take-home wins over annual income and observed deposits', () => {
    const summary = lifetimePlanSummary({
      profile: profile({
        monthlyTakeHome: 5000,
        currentAnnualIncome: 120000,
        retirementContributionPct: 10,
        employerMatchPct: 5,
      }),
      observedMonthlyIncome: 1000,
      fixedObligations: 2000,
      flexibleBudget: 1500,
    });
    expect(summary.incomeSource).toBe('take-home');
    expect(summary.monthlyIncome).toBe(5000);
    expect(summary.retirementFloor).toBe(500);
    expect(summary.freeToLive).toBe(5000 - 2000 - 1500 - 500);
    expect(summary.floorSecured).toBe(true);
    expect(summary.freeToLive).toBe(1000);
  });

  test('annual income is divided by 12 when take-home is empty', () => {
    const summary = lifetimePlanSummary({
      profile: profile({ currentAnnualIncome: 60000, retirementContributionPct: 10 }),
      observedMonthlyIncome: 1000,
      fixedObligations: 2000,
      flexibleBudget: 1500,
    });
    expect(summary.incomeSource).toBe('annual');
    expect(summary.monthlyIncome).toBe(5000);
    expect(summary.retirementFloor).toBe(500);
  });

  test('an unset contribution does not pretend the floor is secured', () => {
    const summary = lifetimePlanSummary({
      profile: profile(),
      observedMonthlyIncome: 4000,
      fixedObligations: 1500,
      flexibleBudget: 1000,
    });
    expect(summary.floorConfigured).toBe(false);
    expect(summary.floorSecured).toBe(false);
    expect(summary.retirementFloor).toBe(0);
    expect(summary.freeToLive).toBe(1500);
  });

  test('a zero contribution is not a secured floor', () => {
    const floor = retirementFloorMonthly(profile({ retirementContributionPct: 0 }), 5000);
    expect(floor.configured).toBe(false);
    expect(floor.cashTarget).toBe(0);
  });

  test('non-finite plan amounts do not poison the surplus', () => {
    expect(
      planObligationTotals([
        { type: 'fixed', amount: 1000 },
        { type: 'fixed', amount: Number.NaN },
        { type: 'flexible', amount: 400 },
        { type: 'flexible', amount: Number.POSITIVE_INFINITY },
      ])
    ).toEqual({ fixedObligations: 1000, flexibleBudget: 400 });
  });
});

describe('runway', () => {
  test('divides available liquid cash by monthly fixed bills', () => {
    const cash = liquidCash([
      { kind: 'checking', availableBalance: 4200, currentBalance: 4500 },
      { kind: 'savings', availableBalance: null, currentBalance: 800 },
      { kind: 'credit', availableBalance: 9000, currentBalance: 200 },
      { kind: 'loan', availableBalance: null, currentBalance: 10000 },
      { kind: 'checking', availableBalance: 9999, currentBalance: 9999, hidden: true },
    ]);
    expect(cash.amount).toBe(5000);
    const runway = readRunway(cash.amount, 1000);
    expect(runway).toEqual({ months: 5, reason: 'ok' });
    expect(formatRunwayMonths(runway.months)).toBe('5 months');
    expect(runwayMeterFill(3)).toBe(0.5);
    expect(runwayMeterFill(12)).toBe(1);
  });

  test('no linked cash, zero bills, and non-finite inputs stay null', () => {
    expect(liquidCash([])).toEqual({ amount: null, accountCount: 0 });
    expect(readRunway(null, 800)).toEqual({ months: null, reason: 'no-cash' });
    expect(readRunway(5000, 0)).toEqual({ months: null, reason: 'no-bills' });
    expect(readRunway(5000, Number.NaN)).toEqual({ months: null, reason: 'no-bills' });
    expect(readRunway(Number.POSITIVE_INFINITY, 100)).toEqual({ months: null, reason: 'no-cash' });
    expect(readRunway(0, 500)).toEqual({ months: 0, reason: 'ok' });
    expect(formatRunwayMonths(null)).toBe('');
    expect(Number.isFinite(readRunway(5000, 0).months ?? 0)).toBe(true);
  });

  test('balances that are all missing stay unknown instead of zero', () => {
    expect(
      liquidCash([{ kind: 'checking', availableBalance: null, currentBalance: null }])
    ).toEqual({ amount: null, accountCount: 1 });
  });
});

describe('goal pace is not double-counted', () => {
  const home = { id: 'home', current: 1000, target: 20000, monthlyTarget: 300 };
  const trip = { id: 'trip', current: 200, target: 3000, monthlyTarget: 100 };

  test('two goals split one household pace in proportion to their monthly plans', () => {
    const shares = allocateGoalPaces({
      goals: [home, trip],
      householdActualMonthly: 400,
      householdBudgetedMonthly: 800,
    });
    const homeShare = shares.find((share) => share.id === 'home');
    const tripShare = shares.find((share) => share.id === 'trip');
    expect(homeShare?.actualMonthly).toBeCloseTo(300);
    expect(tripShare?.actualMonthly).toBeCloseTo(100);
    expect((homeShare?.actualMonthly ?? 0) + (tripShare?.actualMonthly ?? 0)).toBeCloseTo(400);
    expect(homeShare?.budgetedMonthly).toBe(300);
    expect(tripShare?.budgetedMonthly).toBe(100);
  });

  test('monthly plans that exceed free-to-live are scaled down instead of inventing dollars', () => {
    const shares = allocateGoalPaces({
      goals: [home, trip],
      householdActualMonthly: 400,
      householdBudgetedMonthly: 200,
    });
    const budgeted = shares.reduce((sum, share) => sum + share.budgetedMonthly, 0);
    expect(budgeted).toBeCloseTo(200);
    expect(shares.find((share) => share.id === 'home')?.budgetedMonthly).toBeCloseTo(150);
    expect(shares.find((share) => share.id === 'trip')?.budgetedMonthly).toBeCloseTo(50);
  });

  test('goals with no monthly plan split the pace equally', () => {
    const shares = allocateGoalPaces({
      goals: [
        { ...home, monthlyTarget: 0 },
        { ...trip, monthlyTarget: 0 },
      ],
      householdActualMonthly: 500,
      householdBudgetedMonthly: 200,
    });
    expect(shares[0].actualMonthly).toBeCloseTo(250);
    expect(shares[1].actualMonthly).toBeCloseTo(250);
    expect(shares[0].budgetedMonthly + shares[1].budgetedMonthly).toBeCloseTo(200);
  });

  test('a negative household pace is shared, not handed in full to every goal', () => {
    const shares = allocateGoalPaces({
      goals: [home, trip],
      householdActualMonthly: -200,
      householdBudgetedMonthly: 0,
    });
    expect(shares.reduce((sum, share) => sum + share.actualMonthly, 0)).toBeCloseTo(-200);
  });

  test('a finished goal does not keep collecting the household pace', () => {
    const shares = allocateGoalPaces({
      goals: [{ ...home, current: 20000 }, trip],
      householdActualMonthly: 400,
      householdBudgetedMonthly: 400,
    });
    expect(shares.find((share) => share.id === 'home')?.actualMonthly).toBe(0);
    expect(shares.find((share) => share.id === 'trip')?.actualMonthly).toBeCloseTo(400);
  });

  test('the projection uses the life-profile APY and only this goal’s share of a planned expense', () => {
    const slow = projectGoalPath({
      goal: home,
      goals: [home, trip],
      householdActualMonthly: 400,
      householdBudgetedMonthly: 400,
      plannedExpenses: [{ date: '2026-03-01', description: 'Trip deposit', amount: 400 }],
      savingsApyPct: 0,
      startDate: '2026-01-15',
      horizonMonths: 4,
    });
    const fast = projectGoalPath({
      goal: home,
      goals: [home, trip],
      householdActualMonthly: 400,
      householdBudgetedMonthly: 400,
      plannedExpenses: [],
      savingsApyPct: 4.5,
      startDate: '2026-01-15',
      horizonMonths: 4,
    });
    // Home's share of a $400 pace is $300. March's $400 expense is charged at 75% = $300.
    const march = slow.points.find((point) => point.month === '2026-03');
    expect(slow.share?.actualMonthly).toBeCloseTo(300);
    expect(march?.planned).toBe(300);
    expect(fast.points[fast.points.length - 1].actual).toBeGreaterThan(
      slow.points[slow.points.length - 1].actual
    );
  });

  test('projected arrival follows the split pace, not the whole household pace', () => {
    const alone = projectGoalPath({
      goal: { id: 'trip', current: 0, target: 1000, monthlyTarget: 100 },
      goals: [{ id: 'trip', current: 0, target: 1000, monthlyTarget: 100 }],
      householdActualMonthly: 100,
      householdBudgetedMonthly: 100,
      plannedExpenses: [],
      savingsApyPct: 0,
      startDate: '2026-01-15',
      horizonMonths: 24,
    });
    const shared = projectGoalPath({
      goal: { id: 'trip', current: 0, target: 1000, monthlyTarget: 100 },
      goals: [
        { id: 'trip', current: 0, target: 1000, monthlyTarget: 100 },
        { id: 'home', current: 0, target: 5000, monthlyTarget: 100 },
      ],
      householdActualMonthly: 100,
      householdBudgetedMonthly: 200,
      plannedExpenses: [],
      savingsApyPct: 0,
      startDate: '2026-01-15',
      horizonMonths: 24,
    });
    expect(alone.actualMonth).toBe('2026-11');
    expect(shared.actualMonth).toBe('2027-09');
    expect(goalArrivalLabel(shared.actualMonth, false)).toBe('Projected arrival Sep 2027');
    expect(goalArrivalLabel(null, false)).toBe('Projected arrival is still out of view');
    expect(goalArrivalLabel(null, true)).toBe('Already arrived');
  });
});

describe('afford checks bills, goals, runway, and spread it', () => {
  const base = {
    amount: 80,
    flexibleRemaining: 400,
    daysLeft: 10,
    perDay: 40,
    upcomingBillsTotal: 500,
    goalMonthlyReserve: 200,
    liquidCash: 8000,
    monthlyFixed: 1000,
    freeToLive: 600,
    floorSecured: true,
    floorConfigured: true,
  };

  test('a purchase that fits bills, budget, goals, and runway is clear', () => {
    const result = evaluateAfford(base);
    expect(result.verdict).toBe('clear');
    expect(result.spread).toBeNull();
    expect(result.checks.map((check) => check.status)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
  });

  test('draining cash below upcoming bills grounds the purchase even when the flexible budget fits', () => {
    const result = evaluateAfford({
      ...base,
      amount: 200,
      liquidCash: 600,
      monthlyFixed: 500,
      upcomingBillsTotal: 500,
    });
    expect(result.verdict).toBe('grounded');
    expect(result.checks.find((check) => check.id === 'bills')?.status).toBe('blocked');
    expect(result.reason).toContain('Upcoming bills');
  });

  test('busting the month offers 3, 6, and 12 slices from free-to-live surplus', () => {
    const result = evaluateAfford({
      ...base,
      amount: 900,
      flexibleRemaining: 100,
      freeToLive: 180,
      goalMonthlyReserve: 50,
      liquidCash: 9000,
      monthlyFixed: 1000,
      upcomingBillsTotal: 400,
    });
    expect(result.verdict).toBe('grounded');
    expect(result.spread?.map((option) => option.months)).toEqual([3, 6, 12]);
    const six = result.spread?.find((option) => option.months === 6);
    expect(six?.monthlySlice).toBeCloseTo(150);
    expect(six?.fitsSurplus).toBe(true);
    expect(six?.slowsGoals).toBe(true);
    expect(six?.allowed).toBe(true);
    expect(six?.runwayBeforeMonths).toBeCloseTo(9);
    expect(six?.runwayAfterMonths).toBeCloseTo(8.1);
    const twelve = result.spread?.find((option) => option.months === 12);
    expect(twelve?.monthlySlice).toBeCloseTo(75);
    expect(twelve?.slowsGoals).toBe(false);
    expect(twelve?.allowed).toBe(true);
    const three = result.spread?.find((option) => option.months === 3);
    expect(three?.fitsSurplus).toBe(false);
    expect(three?.allowed).toBe(false);
  });

  test('spread it stays unavailable until the retirement floor and runway are on track', () => {
    const unmetFloor = evaluateAfford({
      ...base,
      amount: 600,
      flexibleRemaining: 100,
      freeToLive: 300,
      floorSecured: false,
      floorConfigured: true,
    });
    expect(unmetFloor.spread?.every((option) => option.allowed === false)).toBe(true);
    expect(unmetFloor.spread?.[0].note).toContain('retirement savings target');

    const shortRunway = evaluateAfford({
      ...base,
      amount: 600,
      flexibleRemaining: 100,
      freeToLive: 400,
      liquidCash: 2000,
      monthlyFixed: 1000,
      upcomingBillsTotal: 200,
    });
    expect(shortRunway.spread?.every((option) => option.allowed === false)).toBe(true);
    expect(shortRunway.spread?.[0].note).toContain('3 months');

    const unlinked = evaluateAfford({
      ...base,
      amount: 600,
      flexibleRemaining: 100,
      freeToLive: 400,
      liquidCash: null,
    });
    expect(unlinked.spread?.every((option) => option.allowed === false)).toBe(true);
    expect(unlinked.checks.find((check) => check.id === 'runway')?.status).toBe('unknown');
  });

  test('a tight flexible budget is caution, not grounded', () => {
    const result = evaluateAfford({ ...base, amount: 250, flexibleRemaining: 400, perDay: 20 });
    expect(result.verdict).toBe('caution');
    expect(result.spread).toBeNull();
  });
});

describe('bill due dates are real or unknown', () => {
  const rent: BillLine = {
    name: 'Rent',
    section: 'Essentials',
    type: 'fixed',
    amount: 1500,
    match: [['Essentials', 'Rent']],
  };
  const power: BillLine = {
    name: 'Electricity',
    section: 'Essentials',
    type: 'fixed',
    amount: 110,
  };

  test('uses a matching transaction and never a fabricated day', () => {
    const due = resolveBillDueDay(rent, [
      {
        date: '2026-05-01',
        item: 'Landlord',
        type: 'expense',
        category: 'Essentials',
        subcategory: 'Rent',
      },
      {
        date: '2026-06-03',
        item: 'Landlord',
        type: 'expense',
        category: 'Essentials',
        subcategory: 'Rent',
      },
    ]);
    expect(due).toEqual({ dueDay: 3, source: 'transaction' });

    const lines = [rent, power, { ...power, name: 'Water', amount: 30 }, { ...power, name: 'Internet', amount: 65 }];
    const unresolved = lines.map((line) => resolveBillDueDay({ ...line, match: undefined }, []));
    expect(unresolved.every((entry) => entry.dueDay === null && entry.source === 'unknown')).toBe(true);
    const fabricated = lines.map((_, index) => ((index * 7) % 27) + 2);
    expect(unresolved.map((entry) => entry.dueDay)).not.toEqual(fabricated);
  });

  test('a confirmed plan due day wins, and unknown stays unknown on the overview list', () => {
    expect(resolveBillDueDay({ ...rent, dueDay: 1 }, [])).toEqual({ dueDay: 1, source: 'plan' });
    const bills = listUpcomingBills(15, [rent, power], []);
    expect(bills.every((bill) => bill.dueDay === null && bill.monthOffset === null)).toBe(true);
    expect(formatBillDue(bills[0], 'Jun')).toBe('Due date unknown');
    const known = listUpcomingBills(15, [{ ...rent, dueDay: 20 }, power], []);
    expect(nextUpcomingBill(known)?.name).toBe('Rent');
    expect(formatBillDue(known[0], 'Jun')).toBe('Due Jun 20');
    expect(known.find((bill) => bill.name === 'Electricity')?.source).toBe('unknown');
  });

  test('a bill already paid this month is not still due', () => {
    const unpaid = unpaidFixedBills(
      [rent, power],
      [
        {
          date: '2026-06-03',
          item: 'Rent',
          type: 'expense',
          category: 'Essentials',
          subcategory: 'Rent',
        },
      ],
      new Date(2026, 5, 15)
    );
    expect(unpaid).toEqual({ total: 110, count: 1 });
  });
});
