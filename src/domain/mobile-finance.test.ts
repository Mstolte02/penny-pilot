import {
  forecastMonths,
  monthlyMortgagePayment,
  netWorthFromAccounts,
  safeToSpendToday,
  type BudgetPlan,
  type MobileTransaction,
  type SavingsConfig,
} from '@/domain/mobile-finance';

function expense(
  date: string,
  amount: number,
  category: string,
  subcategory: string
): MobileTransaction {
  return {
    id: `${date}-${category}-${amount}`,
    date,
    item: subcategory,
    moneyIn: 0,
    moneyOut: amount,
    amount: -amount,
    category,
    subcategory,
    type: 'expense',
  };
}

const plan: BudgetPlan = {
  income: [{ name: 'Pay', biweekly: 0, monthly: 4000 }],
  sections: [
    {
      title: 'Essentials',
      lines: [{ name: 'Rent', type: 'fixed', monthly: 1500 }],
    },
    {
      title: 'Food',
      lines: [{ name: 'Groceries', type: 'variable', monthly: 100, match: [['Food', 'Groceries']] }],
    },
  ],
};

describe('safe to spend', () => {
  test('a partial manual plan does not regain the first half of the budget overnight', () => {
    const rows = [expense('2026-06-16', 5, 'Food', 'Groceries')];
    const options = { manualStart: '2026-06-16' };
    const first = safeToSpendToday(plan, rows, new Date(2026, 5, 16), options);
    const second = safeToSpendToday(plan, rows, new Date(2026, 5, 17), options);
    expect(first.remaining).toBe(45);
    expect(second.remaining).toBe(45);
    expect(second.perDay).toBeCloseTo(45 / 14);
    expect(safeToSpendToday(plan, rows, new Date(2026, 6, 1), options).remaining).toBe(100);
  });

  test('a manual purchase outside plan categories still lowers the daily budget', () => {
    const manual = { ...expense('2026-06-04', 24, 'Other', 'Coffee'), subcategory: null };
    const safe = safeToSpendToday(plan, [manual], new Date(2026, 5, 15));
    expect(safe.remaining).toBe(76);
    expect(safe.perDay).toBeCloseTo(76 / 16);
  });

  test('uses the plan amount and ignores fixed bills', () => {
    const transactions = [
      expense('2026-01-02', 100, 'Food', 'Groceries'),
      expense('2026-02-02', 100, 'Food', 'Groceries'),
      expense('2026-03-02', 100, 'Food', 'Groceries'),
      expense('2026-04-02', 100, 'Food', 'Groceries'),
      expense('2026-05-02', 100, 'Food', 'Groceries'),
      expense('2026-06-02', 40, 'Food', 'Groceries'),
      expense('2026-06-01', 1500, 'Essentials', 'Rent'),
    ];
    const safe = safeToSpendToday(plan, transactions, new Date(2026, 5, 15));

    expect(safe.month).toBe('2026-06');
    expect(safe.flexBudget).toBe(100);
    expect(safe.flexSpent).toBe(40);
    expect(safe.remaining).toBe(60);
    expect(safe.daysLeft).toBe(16);
    expect(safe.perDay).toBeCloseTo(60 / 16);
    expect(safe.setAside).toBe(0);
  });

  test('subtracts a monthly set-aside from what is safe to spend', () => {
    const transactions = [
      expense('2026-01-02', 100, 'Food', 'Groceries'),
      expense('2026-02-02', 100, 'Food', 'Groceries'),
      expense('2026-03-02', 100, 'Food', 'Groceries'),
      expense('2026-04-02', 100, 'Food', 'Groceries'),
      expense('2026-05-02', 100, 'Food', 'Groceries'),
      expense('2026-06-02', 40, 'Food', 'Groceries'),
    ];
    const safe = safeToSpendToday(plan, transactions, new Date(2026, 5, 15), 20);

    expect(safe.flexBudget).toBe(100);
    expect(safe.flexSpent).toBe(40);
    expect(safe.setAside).toBe(20);
    expect(safe.remaining).toBe(40);
    expect(safe.perDay).toBeCloseTo(40 / 16);
  });

  test('uses the planned flexible amount when there is no spending history', () => {
    const emptyPlan: BudgetPlan = {
      income: [],
      sections: [
        {
          title: 'Spending',
          lines: [{ name: 'Everything else', type: 'variable', monthly: 600 }],
        },
      ],
    };
    const safe = safeToSpendToday(emptyPlan, [], new Date(2026, 5, 15));
    expect(safe.flexBudget).toBe(600);
    expect(safe.flexSpent).toBe(0);
    // Nothing known about June 1-14, so only the 16 days left get their share.
    expect(safe.prorated).toBe(true);
    expect(safe.remaining).toBeCloseTo(600 * (16 / 30));
    expect(safe.perDay).toBeCloseTo(20);
  });

  test('the plan amount wins over a higher spending history', () => {
    const twoLines: BudgetPlan = {
      income: [],
      sections: [
        {
          title: 'Food',
          lines: [
            { name: 'Groceries', type: 'variable', monthly: 400, match: [['Food', 'Groceries']] },
            { name: 'Vacation', type: 'variable', monthly: 300, match: [['Travel', 'Vacation']] },
          ],
        },
      ],
    };
    const transactions = [
      expense('2026-04-02', 600, 'Food', 'Groceries'),
      expense('2026-05-02', 600, 'Food', 'Groceries'),
      expense('2026-06-02', 50, 'Food', 'Groceries'),
    ];
    const safe = safeToSpendToday(twoLines, transactions, new Date(2026, 5, 15));
    expect(safe.flexBudget).toBe(700);
    expect(safe.prorated).toBe(false);
    expect(safe.remaining).toBe(650);
  });

  test('a new link with only this month is not $0', () => {
    const transactions = [
      expense('2026-12-03', 100, 'Food', 'Groceries'),
      expense('2026-12-10', 50, 'Food', 'Groceries'),
    ];
    const safe = safeToSpendToday(plan, transactions, new Date(2026, 11, 13));
    expect(safe.flexBudget).toBe(100);
    expect(safe.flexSpent).toBe(150);
    expect(safe.remaining).toBe(-50);
  });

  test('charges still waiting for a category count as flexible spend', () => {
    const transactions = [
      expense('2026-06-02', 40, 'Food', 'Groceries'),
      expense('2026-06-05', 25, 'Uncategorized', 'Uncategorized'),
      expense('2026-06-06', 1500, 'Essentials', 'Rent'),
    ];
    const safe = safeToSpendToday(plan, transactions, new Date(2026, 5, 15));
    expect(safe.flexSpent).toBe(65);
  });

  test('a yearly charge that has a set-aside does not also count as flexible spend', () => {
    const transactions = [
      { ...expense('2026-06-02', 40, 'Food', 'Groceries') },
      { ...expense('2026-06-04', 139, 'Food', 'Groceries'), item: 'Amazon Prime' },
    ];
    const safe = safeToSpendToday(plan, transactions, new Date(2026, 5, 15), {
      monthlySetAside: 11.58,
      setAsideMerchants: ['AMAZON PRIME'],
    });
    expect(safe.flexSpent).toBe(40);
    expect(safe.setAside).toBe(11.58);
  });
});

describe('forecast months', () => {
  test('drops the in-progress month and a partial first month', () => {
    const transactions = [
      expense('2026-01-20', 10, 'Food', 'Groceries'),
      expense('2026-02-02', 10, 'Food', 'Groceries'),
      expense('2026-03-02', 10, 'Food', 'Groceries'),
      expense('2026-06-02', 10, 'Food', 'Groceries'),
    ];
    expect(forecastMonths(transactions, new Date(2026, 5, 15))).toEqual(['2026-02', '2026-03']);
  });

  test('has no full month to average when history is only this month', () => {
    const transactions = [expense('2026-12-03', 10, 'Food', 'Groceries')];
    expect(forecastMonths(transactions, new Date(2026, 11, 13))).toEqual([]);
  });

  test('a single late-starting first month is not a full month', () => {
    const transactions = [
      expense('2026-11-20', 10, 'Food', 'Groceries'),
      expense('2026-12-03', 10, 'Food', 'Groceries'),
    ];
    expect(forecastMonths(transactions, new Date(2026, 11, 13))).toEqual([]);
  });
});

describe('synced account balances', () => {
  test('adds deposits and subtracts credit cards and loans', () => {
    expect(
      netWorthFromAccounts([
        { kind: 'checking', currentBalance: 1500.25, hidden: false },
        { kind: 'savings', currentBalance: 800, hidden: false },
        { kind: 'credit', currentBalance: 200.1, hidden: false },
        { kind: 'loan', currentBalance: 100, hidden: false },
        { kind: 'checking', currentBalance: 9999, hidden: true },
      ])
    ).toBeCloseTo(2000.15);
    expect(netWorthFromAccounts([])).toBeNull();
  });
});

describe('mortgage payment', () => {
  test('matches the standard amortizing payment when tax and insurance are zero', () => {
    const mortgage: SavingsConfig['mortgage'] = {
      aprDefault: 0.06,
      termYears: 30,
      propertyTaxRate: 0,
      homeInsuranceYearly: 0,
      closingCostRate: 0,
    };
    expect(monthlyMortgagePayment(300000, 0.2, mortgage)).toBeCloseTo(1438.92, 1);
  });
});
