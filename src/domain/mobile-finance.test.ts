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
      lines: [{ name: 'Groceries', type: 'variable', match: [['Food', 'Groceries']] }],
    },
  ],
};

describe('safe to spend', () => {
  test('uses full prior months and ignores fixed bills', () => {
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
    expect(safe.remaining).toBe(600);
    expect(safe.perDay).toBeGreaterThan(0);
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
