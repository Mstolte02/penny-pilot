import { mergeSetAsides, monthlySetAsideTotal, omitYearlyBillLines, plannedSetAsides, yearlyFromCharges, yearlyFromStreams } from '@/domain/set-aside';
import { safeToSpendToday, type BudgetPlan, type MobileTransaction } from '@/domain/mobile-finance';

function expense(date: string, item: string, amount: number): MobileTransaction {
  return {
    id: `${date}-${item}`,
    date,
    item,
    moneyIn: 0,
    moneyOut: amount,
    amount: -amount,
    category: 'Insurance',
    subcategory: 'Car',
    type: 'expense',
  };
}

const plan: BudgetPlan = {
  income: [{ name: 'Pay', biweekly: 0, monthly: 4000 }],
  sections: [
    {
      title: 'Food',
      lines: [{ name: 'Groceries', type: 'variable', monthly: 300, match: [['Food', 'Groceries']] }],
    },
  ],
};

describe('yearly set-aside', () => {
  test('a yearly stream and a planned cost become a monthly amount', () => {
    const streams = yearlyFromStreams([
      {
        direction: 'outflow',
        merchant: 'Car insurance',
        frequency: 'ANNUALLY',
        averageAmount: 1032,
        pfcPrimary: null,
        pfcDetailed: null,
        isActive: true,
      },
    ]);
    const planned = plannedSetAsides(
      [{ id: 'tires', name: 'New tires', date: '2026-09-01', amount: 400 }],
      new Date(2026, 5, 15)
    );
    const items = mergeSetAsides(streams, [], planned);
    expect(streams[0]?.monthlyAmount).toBe(86);
    expect(planned[0]?.monthlyAmount).toBe(100);
    expect(monthlySetAsideTotal(items)).toBe(186);
    expect(monthlySetAsideTotal(items, new Set(['tires']))).toBe(86);
  });

  test('a new planned expense keeps its original monthly installment', () => {
    const charges = [{ id: 'tires', name: 'Tires', date: '2027-02-18', amount: 300, startMonth: '2026-12' }];
    expect(plannedSetAsides(charges, new Date(2026, 11, 21))[0].monthlyAmount).toBe(100);
    expect(plannedSetAsides(charges, new Date(2027, 0, 15))[0].monthlyAmount).toBe(100);
    expect(plannedSetAsides(charges, new Date(2027, 1, 1))[0].monthlyAmount).toBe(100);
  });

  test('a planned cost stops being held back once its day has passed', () => {
    const before = plannedSetAsides(
      [{ id: 'trip', name: 'Trip', date: '2026-06-20', amount: 600 }],
      new Date(2026, 5, 15)
    );
    const after = plannedSetAsides(
      [{ id: 'trip', name: 'Trip', date: '2026-06-20', amount: 600 }],
      new Date(2026, 5, 21)
    );
    expect(before[0]?.monthlyAmount).toBe(600);
    expect(after).toHaveLength(0);
  });

  test('the same merchant about a year apart is a yearly charge', () => {
    const found = yearlyFromCharges(
      [
        { date: '2025-03-02', item: 'State Farm', type: 'expense', moneyOut: 480 },
        { date: '2026-03-04', item: 'State Farm', type: 'expense', moneyOut: 490 },
        { date: '2026-03-04', item: 'Coffee', type: 'expense', moneyOut: 5 },
      ],
      new Date(2026, 5, 1)
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.name).toBe('State Farm');
    expect(found[0]?.monthlyAmount).toBeCloseTo(490 / 12);
  });

  test('safe to spend subtracts the monthly set-aside', () => {
    const transactions: MobileTransaction[] = [
      {
        ...expense('2026-06-02', 'Groceries', 40),
        category: 'Food',
        subcategory: 'Groceries',
      },
    ];
    const without = safeToSpendToday(plan, transactions, new Date(2026, 5, 15));
    const withSetAside = safeToSpendToday(plan, transactions, new Date(2026, 5, 15), 86);
    expect(withSetAside.remaining).toBeCloseTo(without.remaining - 86);
    expect(withSetAside.setAside).toBe(86);
    expect(withSetAside.perDay).toBeCloseTo(withSetAside.remaining / withSetAside.daysLeft);
  });

  test('a yearly charge is not also kept as a monthly bill', () => {
    const yearly = yearlyFromStreams([
      {
        direction: 'outflow',
        merchant: 'Car insurance',
        frequency: 'YEARLY',
        averageAmount: 1032,
        pfcPrimary: null,
        pfcDetailed: null,
        isActive: true,
      },
    ]);
    const lines = omitYearlyBillLines(
      [
        { name: 'Rent', type: 'fixed', amount: 1500 },
        { name: 'Car insurance', type: 'fixed', amount: 86 },
        { name: 'Groceries', type: 'flexible', amount: 400 },
      ],
      yearly
    );
    expect(lines.map((line) => line.name)).toEqual(['Rent', 'Groceries']);
  });
});

test('fund before the due month and recalculate only from confirmed savings', () => {
  const trip = { id: 'trip', name: 'Trip', amount: 400, date: '2027-03-01', saved: 100 };
  const monthly = (month: number, saved = trip.saved) =>
    plannedSetAsides([{ ...trip, saved }], new Date(2026, month, 1))[0].monthlyAmount;
  expect(monthly(11)).toBe(100);
  expect(monthly(12)).toBe(150);
  expect(monthly(12, 200)).toBe(100);
  expect(monthly(14, 350)).toBe(50);
  expect(monthly(11, 400)).toBe(0);
  expect(monthly(11, 0)).toBe(133.34);
});
