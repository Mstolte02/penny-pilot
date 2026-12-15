import {
  applySuggestedPlan,
  monthlyFromFrequency,
  readRecurringStreams,
  rememberAutoPlan,
  suggestBudget,
} from '@/domain/suggested-budget';

const now = new Date('2026-04-10T12:00:00Z');

function expense(
  date: string,
  item: string,
  amount: number,
  category: string,
  subcategory: string
) {
  return {
    date,
    item,
    type: 'expense' as const,
    category,
    subcategory,
    moneyIn: 0,
    moneyOut: amount,
  };
}

function paycheck(date: string, amount: number) {
  return {
    date,
    item: 'ACME PAYROLL',
    type: 'income' as const,
    category: 'Income',
    subcategory: null,
    moneyIn: amount,
    moneyOut: 0,
  };
}

describe('suggested budget', () => {
  test('turns paychecks, a repeating bill, and average spend into a draft', () => {
    const draft = suggestBudget(
      [
        paycheck('2026-01-15', 4000),
        paycheck('2026-02-15', 4000),
        paycheck('2026-03-15', 4200),
        paycheck('2026-04-15', 9000),
        expense('2026-01-01', 'Landlord', 1500, 'Housing', 'Rent'),
        expense('2026-02-01', 'Landlord', 1500, 'Housing', 'Rent'),
        expense('2026-03-01', 'Landlord', 1500, 'Housing', 'Rent'),
        expense('2026-01-12', 'Kroger', 400, 'Food and dining', 'Groceries'),
        expense('2026-02-12', 'Kroger', 500, 'Food and dining', 'Groceries'),
        expense('2026-03-12', 'Kroger', 600, 'Food and dining', 'Groceries'),
        expense('2026-02-02', 'Transfer to savings', 800, 'Transfers', 'Transfers'),
      ],
      [],
      now
    );

    expect(draft.incomeMonthly).toBe(4000);
    expect(draft.lines).toEqual(
      expect.arrayContaining([
        { section: 'Housing', name: 'Rent', type: 'fixed', amount: 1500 },
        { section: 'Food and dining', name: 'Groceries', type: 'flexible', amount: 500 },
      ])
    );
    expect(draft.lines.some((line) => line.section === 'Transfers')).toBe(false);
  });

  test('uses a Plaid recurring stream for income and for a bill the transactions have not categorized yet', () => {
    const draft = suggestBudget(
      [expense('2026-01-04', 'Coffee shop', 40, 'Food and dining', 'Coffee / snacks')],
      [
        {
          direction: 'inflow',
          merchant: 'Payroll',
          frequency: 'BIWEEKLY',
          averageAmount: 2000,
          pfcPrimary: 'INCOME',
          pfcDetailed: 'INCOME_WAGES',
          isActive: true,
        },
        {
          direction: 'outflow',
          merchant: 'Netflix',
          frequency: 'MONTHLY',
          averageAmount: 15.99,
          pfcPrimary: 'ENTERTAINMENT',
          pfcDetailed: 'ENTERTAINMENT_TV_AND_MOVIES',
          isActive: true,
        },
      ],
      now
    );

    expect(monthlyFromFrequency(2000, 'BIWEEKLY')).toBeCloseTo((2000 * 26) / 12);
    expect(draft.incomeMonthly).toBe(Math.round((2000 * 26) / 12));
    expect(draft.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ section: 'Entertainment', name: 'Streaming', type: 'fixed', amount: 16 }),
      ])
    );
  });

  test('a credit-card autopay stream is not drafted as a debt bill', () => {
    const draft = suggestBudget(
      [expense('2026-01-04', 'Kroger', 300, 'Food and dining', 'Groceries')],
      [
        {
          direction: 'outflow',
          merchant: 'Chase Credit Crd Autopay',
          frequency: 'MONTHLY',
          averageAmount: 1500,
          pfcPrimary: 'LOAN_PAYMENTS',
          pfcDetailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT',
          isActive: true,
        },
      ],
      now
    );
    expect(draft.lines.some((line) => line.section === 'Debt')).toBe(false);
  });

  test('a grocery store every month keeps Groceries flexible', () => {
    const draft = suggestBudget(
      [
        expense('2026-01-12', 'Kroger', 700, 'Food and dining', 'Groceries'),
        expense('2026-02-12', 'Kroger', 650, 'Food and dining', 'Groceries'),
        expense('2026-03-12', 'Kroger', 680, 'Food and dining', 'Groceries'),
      ],
      [],
      now
    );
    expect(draft.lines).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'Groceries', type: 'flexible' })])
    );
  });

  test('one repeating charge does not make a mostly one-off line fixed', () => {
    const draft = suggestBudget(
      [
        expense('2026-01-03', 'Gym', 30, 'Health', 'Fitness'),
        expense('2026-02-03', 'Gym', 30, 'Health', 'Fitness'),
        expense('2026-03-03', 'Gym', 30, 'Health', 'Fitness'),
        expense('2026-01-20', 'Bike shop', 400, 'Health', 'Fitness'),
        expense('2026-03-18', 'Race entry', 200, 'Health', 'Fitness'),
      ],
      [],
      now
    );
    expect(draft.lines).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'Fitness', type: 'flexible', amount: 230 })])
    );
  });

  test('part of a month is scaled to a whole month, not read as one', () => {
    const draft = suggestBudget(
      [
        expense('2026-04-02', 'Kroger', 100, 'Food and dining', 'Groceries'),
        expense('2026-04-08', 'Kroger', 100, 'Food and dining', 'Groceries'),
      ],
      [],
      new Date(2026, 3, 10)
    );
    // $200 in the first 10 of 30 days is about $600 a month.
    expect(draft.lines).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'Groceries', amount: 600 })])
    );
  });

  test('a yearly renewal is left out of the monthly lines', () => {
    const draft = suggestBudget(
      [
        expense('2025-02-01', 'Target', 100, 'Shopping', 'Household'),
        expense('2025-02-14', 'Amazon Prime', 139, 'Shopping', 'Household'),
        expense('2026-01-10', 'Target', 100, 'Shopping', 'Household'),
        expense('2026-02-14', 'Amazon Prime', 139, 'Shopping', 'Household'),
        expense('2026-02-10', 'Target', 100, 'Shopping', 'Household'),
        expense('2026-03-10', 'Target', 100, 'Shopping', 'Household'),
      ],
      [],
      now
    );
    expect(draft.lines).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'Household', amount: 100 })])
    );
  });

  test('reads streams stored as { fetchedAt, streams }', () => {
    expect(
      readRecurringStreams({
        fetchedAt: '2026-04-01T00:00:00Z',
        streams: [
          {
            direction: 'outflow',
            merchant: 'Rent',
            frequency: 'MONTHLY',
            averageAmount: 1500,
            pfcPrimary: 'RENT_AND_UTILITIES',
            pfcDetailed: 'RENT_AND_UTILITIES_RENT',
            isActive: true,
          },
        ],
      })
    ).toHaveLength(1);
  });

  test('replaces a blank plan, keeps an edited amount, and fills a new line while history is pending', () => {
    const current = [
      { id: 'Housing::Rent', amount: 1500 },
      { id: 'Food and dining::Groceries', amount: 400 },
    ];
    const previousAuto = [
      { id: 'Housing::Rent', amount: 1400 },
      { id: 'Food and dining::Groceries', amount: 400 },
    ];
    const next = [
      { id: 'Housing::Rent', amount: 1600 },
      { id: 'Food and dining::Groceries', amount: 450 },
      { id: 'Entertainment::Streaming', amount: 16 },
    ];
    expect(applySuggestedPlan([], next, null, { addLines: true })).toEqual(next);
    const merged = applySuggestedPlan(current, next, previousAuto, { addLines: true });
    expect(merged.find((line) => line.id === 'Housing::Rent')?.amount).toBe(1500);
    expect(merged.find((line) => line.id === 'Food and dining::Groceries')?.amount).toBe(450);
    expect(merged.find((line) => line.id === 'Entertainment::Streaming')?.amount).toBe(16);
  });

  test('an edited amount stays edited on the next draft', () => {
    const current = [
      { id: 'Housing::Rent', amount: 1500 },
      { id: 'Food and dining::Groceries', amount: 400 },
    ];
    const previousAuto = [
      { id: 'Housing::Rent', amount: 1400 },
      { id: 'Food and dining::Groceries', amount: 400 },
    ];
    const next = [
      { id: 'Housing::Rent', amount: 1600 },
      { id: 'Food and dining::Groceries', amount: 450 },
    ];
    const drafted = applySuggestedPlan(current, next, previousAuto, { addLines: false });
    const remembered = rememberAutoPlan(drafted, next, previousAuto);
    expect(remembered).toEqual([
      { id: 'Housing::Rent', amount: 1400 },
      { id: 'Food and dining::Groceries', amount: 450 },
    ]);
    const later = [
      { id: 'Housing::Rent', amount: 1700 },
      { id: 'Food and dining::Groceries', amount: 500 },
    ];
    const again = applySuggestedPlan(drafted, later, remembered, { addLines: false });
    expect(again.find((line) => line.id === 'Housing::Rent')?.amount).toBe(1500);
    expect(again.find((line) => line.id === 'Food and dining::Groceries')?.amount).toBe(500);
  });
});
