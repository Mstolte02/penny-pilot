import {
  draftCategoryNames,
  draftSafeToSpend,
  linesFromSuggestion,
  manualDraft,
  moveDraftLine,
  newCategoryProblem,
  presentBills,
  type DraftLine,
} from '@/domain/budget-draft';
import type { MobileTransaction } from '@/domain/mobile-finance';

function expense(date: string, amount: number, category: string, subcategory: string): MobileTransaction {
  return {
    id: `${date}-${subcategory}`,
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

describe('budget draft', () => {
  test('rolls small bills into one subscriptions line and keeps rent on its own', () => {
    const lines = linesFromSuggestion({
      incomeMonthly: 4000,
      lines: [
        { section: 'Housing', name: 'Rent', type: 'fixed', amount: 1500 },
        { section: 'Bills', name: 'Phone', type: 'fixed', amount: 45 },
        { section: 'Fun', name: 'Music', type: 'fixed', amount: 11 },
        { section: 'Fun', name: 'Streaming', type: 'fixed', amount: 16 },
        { section: 'Food', name: 'Groceries', type: 'flexible', amount: 420 },
      ],
    });
    const bills = presentBills(lines);
    expect(bills.map((bill) => bill.name)).toEqual(['Rent', 'Phone', 'Subscriptions']);
    expect(bills.find((bill) => bill.name === 'Subscriptions')?.amount).toBe(27);
  });

  test('starting rent-free creates no phantom fixed bills', () => {
    const draft = manualDraft(3100, 0);
    expect(draft.lines.map(line => line.type)).toEqual(['flexible']);
    expect(draftSafeToSpend(draft.lines, [], new Date(2026, 11, 14)).perDay).toBeCloseTo(100);
  });

  test('a manual pay and rent produce a draft with something left to spend', () => {
    const draft = manualDraft(4000, 1500, 'Rent');
    expect(draft.incomeMonthly).toBe(4000);
    expect(draft.lines.map((line) => [line.name, line.amount])).toEqual([
      ['Rent', 1500],
      ['Everything else', 2500],
    ]);
    const safe = draftSafeToSpend(draft.lines, [], new Date(2026, 5, 1));
    expect(safe.flexBudget).toBe(2500);
    expect(safe.perDay).toBeGreaterThan(0);
  });

  test('today’s number uses real flexible spending when history exists', () => {
    const lines = linesFromSuggestion({
      incomeMonthly: 4000,
      lines: [
        { section: 'Housing', name: 'Rent', type: 'fixed', amount: 1500 },
        { section: 'Food', name: 'Groceries', type: 'flexible', amount: 400 },
      ],
    });
    const transactions = [
      expense('2026-04-02', 100, 'Food', 'Groceries'),
      expense('2026-05-02', 100, 'Food', 'Groceries'),
      expense('2026-06-04', 40, 'Food', 'Groceries'),
    ];
    const safe = draftSafeToSpend(lines, transactions, new Date(2026, 5, 15));
    expect(safe.flexSpent).toBe(40);
    expect(safe.remaining).toBeGreaterThan(0);
  });
});

describe('changing a draft line', () => {
  const draft: DraftLine[] = [
    { id: 'Bills::Rent', section: 'Bills', name: 'Rent', type: 'fixed', amount: 1200 },
    { id: 'Food::Groceries', section: 'Food', name: 'Groceries', type: 'flexible', amount: 400 },
    { id: 'Food::Dining', section: 'Food', name: 'Dining', type: 'flexible', amount: 150 },
  ];

  it('lists each category once', () => {
    expect(draftCategoryNames([...draft, { ...draft[1], id: 'x', name: ' groceries ' }])).toEqual([
      'Rent',
      'Groceries',
      'Dining',
    ]);
  });

  it('refuses an empty or existing name for a new category', () => {
    expect(newCategoryProblem('  ', draft)).toMatch(/Type a name/);
    expect(newCategoryProblem('dining', draft)).toMatch(/already a category/);
    expect(newCategoryProblem('Gas', draft)).toBeNull();
  });

  it('merges a line into an existing category', () => {
    const next = moveDraftLine(draft, 'Food::Dining', 'Groceries', 150);
    expect(next).toHaveLength(2);
    expect(next.find((line) => line.name === 'Groceries')?.amount).toBe(550);
  });

  it('renames a line into a new category and keeps the amount', () => {
    const next = moveDraftLine(draft, 'Food::Dining', 'Takeout', 175);
    expect(next.find((line) => line.id === 'Food::Dining')).toMatchObject({ name: 'Takeout', amount: 175 });
  });
});
