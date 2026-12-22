import { computeSafeToSpend, type SafeToSpendInput } from '@/services/safe-to-spend';
import type { MobileTransaction } from '@/domain/mobile-finance';
import type { PlanLine } from '@/services/finance-store';

jest.mock('expo-router', () => ({ useFocusEffect: jest.fn() }));
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn(), setItem: jest.fn() }));
jest.mock('@/services/finance-store', () => ({
  useFinance: jest.fn(),
  planFromLines: (lines: PlanLine[]) => ({
    income: [],
    sections: lines.map((line) => ({
      title: line.section,
      lines: [{
        name: line.name, type: line.type === 'fixed' ? 'fixed' : 'variable', monthly: line.amount, match: line.match,
      }],
    })),
  }),
}));

const line = (section: string, name: string, type: PlanLine['type'], amount: number): PlanLine => ({
  id: section + name, section, name, type, amount, method: 'avg6', match: [[section, name]],
});
const row = (date: string, item: string, category: string, subcategory: string, moneyOut: number): MobileTransaction => ({
  id: date + item, date, item, category, subcategory, type: 'expense', moneyIn: 0, moneyOut, amount: -moneyOut,
});
const pay = (date: string, moneyIn: number): MobileTransaction => ({
  id: date + 'pay', date, item: 'Pay', category: 'Income', subcategory: null, type: 'income', moneyIn, moneyOut: 0, amount: moneyIn,
});

const rent = line('Housing', 'Rent', 'fixed', 1000);
const bigPlan = [rent, line('Food', 'Groceries', 'flexible', 1500), line('Fun', 'Out', 'flexible', 1500)];
const spent = [row('2026-12-02', 'Store', 'Food', 'Groceries', 700), row('2026-12-10', 'Movies', 'Fun', 'Out', 500)];
const now = new Date(2026, 11, 22, 12);
const compute = (patch: Partial<SafeToSpendInput>) => computeSafeToSpend({
  planLines: bigPlan, transactions: spent, recurringStreams: [], plannedExpenses: [], setAsideOff: [], now, ...patch,
});

describe('pay limits the daily number', () => {
  test('a plan bigger than pay cannot promise money that is not there', () => {
    const view = compute({ expectedMonthlyIncome: 2000 });
    expect(view.safe.planRemaining).toBe(1800);
    expect(view.safe.remaining).toBe(-200);
    expect(view.safe.limitedByIncome).toBe(true);
    // Today and "After bills" agree.
    expect(view.left).toBe(view.safe.remaining);
  });

  test('paying the rent does not change the number', () => {
    const paid = compute({
      expectedMonthlyIncome: 2000,
      transactions: [...spent, row('2026-12-20', 'Landlord', 'Housing', 'Rent', 1000)],
    });
    expect(paid.billsToGo).toBe(0);
    expect(paid.safe.remaining).toBe(-200);
  });

  test('a plan inside pay keeps its own number', () => {
    const view = compute({ expectedMonthlyIncome: 6000 });
    expect(view.safe.remaining).toBe(1800);
    expect(view.safe.limitedByIncome).toBe(false);
  });

  test('a first paycheck alone sets no limit', () => {
    const view = compute({ transactions: [...spent, pay('2026-12-04', 1000)] });
    expect(view.safe.affordable).toBeNull();
    expect(view.safe.remaining).toBe(1800);
  });

  test('usual pay from past months sets the limit when none was given', () => {
    const history = ['2026-09', '2026-10', '2026-11'].flatMap((month) => [
      pay(month + '-01', 2000), row(month + '-28', 'Store', 'Food', 'Groceries', 300),
    ]);
    const view = compute({ transactions: [...history, ...spent] });
    expect(view.safe.limitedByIncome).toBe(true);
    expect(view.safe.remaining).toBeLessThanOrEqual(-200);
  });

  test('set-asides come out of pay too', () => {
    const plannedExpenses = [{ id: 'trip', name: 'Trip', date: '2027-03-22', amount: 300 }];
    const view = compute({ expectedMonthlyIncome: 2500, plannedExpenses });
    expect(view.setAsideMonthly).toBeGreaterThan(0);
    expect(view.safe.remaining).toBeCloseTo(300 - view.setAsideMonthly);
  });

  test('a partial first month only gets its share of pay', () => {
    const view = compute({ expectedMonthlyIncome: 2000, transactions: [], manualStart: '2026-12-22' });
    expect(view.safe.remaining).toBeCloseTo(1000 * (10 / 31));
  });
});
