import { detectSubscriptions, type SubscriptionRow } from '@/domain/subscriptions';
import type { RecurringStream } from '@/domain/suggested-budget';

const row = (item: string, date: string, moneyOut: number, category = 'Subscriptions & Fun'): SubscriptionRow => ({
  date,
  item,
  type: 'expense',
  category,
  subcategory: null,
  moneyOut,
});

const stream = (merchant: string, frequency: string, extra: Partial<RecurringStream> = {}): RecurringStream => ({
  direction: 'outflow',
  merchant,
  frequency,
  averageAmount: 15,
  pfcPrimary: 'ENTERTAINMENT',
  pfcDetailed: 'ENTERTAINMENT_TV_AND_MOVIES',
  isActive: true,
  ...extra,
});

const noBills = () => false;

describe('detectSubscriptions', () => {
  it('finds a monthly charge at a steady amount', () => {
    const found = detectSubscriptions(
      [row('Netflix', '2026-09-05', 15.49), row('Netflix', '2026-10-05', 15.49), row('Netflix', '2026-11-05', 15.49)],
      [],
      noBills
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ name: 'Netflix', cycle: 'monthly', source: 'penny', active: true, priceRise: null });
  });

  it('flags a price rise instead of dropping it', () => {
    const found = detectSubscriptions(
      [
        row('Peacock', '2026-08-10', 7.99),
        row('Peacock', '2026-09-10', 7.99),
        row('Peacock', '2026-10-10', 10.99),
        row('Peacock', '2026-11-10', 10.99),
      ],
      [],
      noBills
    );
    expect(found[0].priceRise).toEqual({ from: 7.99, to: 10.99 });
    expect(found[0].amount).toBe(10.99);
  });

  it('finds a yearly charge from two charges a year apart', () => {
    const found = detectSubscriptions(
      [row('Amazon Prime', '2025-11-20', 139), row('Amazon Prime', '2026-11-20', 139)],
      [],
      noBills
    );
    expect(found[0].cycle).toBe('yearly');
    expect(found[0].monthly).toBeCloseTo(139 / 12);
  });

  it('does not call a steady weekly coffee a subscription unless Plaid agrees', () => {
    const coffee = ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23'].map((date) => row('Corner Cafe', date, 5));
    expect(detectSubscriptions(coffee, [], noBills)).toHaveLength(0);
    expect(detectSubscriptions(coffee, [stream('Corner Cafe', 'WEEKLY')], noBills)[0]).toMatchObject({
      cycle: 'weekly',
      source: 'both',
    });
  });

  it('takes a subscription Plaid lists even with little history', () => {
    const found = detectSubscriptions([row('Spotify', '2026-11-12', 11.99)], [stream('Spotify', 'MONTHLY')], noBills);
    expect(found[0]).toMatchObject({ name: 'Spotify', source: 'plaid', cycle: 'monthly' });
  });

  it('counts a twice-a-month charge twice a month', () => {
    const found = detectSubscriptions(
      [row('Meal kit', '2026-11-01', 20), row('Meal kit', '2026-11-15', 20)],
      [stream('Meal kit', 'SEMI_MONTHLY', { averageAmount: 20 })],
      noBills
    );
    expect(found[0]).toMatchObject({ cycle: 'twice-monthly' });
    expect(found[0]?.monthly).toBeCloseTo(40);
  });

  it('keeps a Plaid stream active when no charge is in the window yet', () => {
    const found = detectSubscriptions(
      [row('Netflix', '2026-11-05', 15.49)],
      [stream('Spotify', 'MONTHLY', { averageAmount: 11.99 })],
      noBills
    );
    expect(found.find((item) => item.name === 'Spotify')).toMatchObject({ active: true });
  });

  it('leaves bills out', () => {
    const rent = ['2026-09-01', '2026-10-01', '2026-11-01'].map((date) => row('Oak Apartments', date, 1500));
    expect(detectSubscriptions(rent, [], (r) => r.item === 'Oak Apartments')).toHaveLength(0);
    const insurance = ['2026-09-03', '2026-10-03', '2026-11-03'].map((date) => row('State Farm Insurance', date, 120));
    expect(detectSubscriptions(insurance, [], noBills)).toHaveLength(0);
    expect(
      detectSubscriptions([], [stream('Duke Energy', 'MONTHLY', { pfcDetailed: 'RENT_AND_UTILITIES_GAS_AND_ELECTRICITY' })], noBills)
    ).toHaveLength(0);
  });

  it('drops a charge with no regular cycle or a wandering amount', () => {
    const groceries = [
      row('Kroger', '2026-11-01', 84),
      row('Kroger', '2026-11-04', 22),
      row('Kroger', '2026-11-15', 131),
    ];
    expect(detectSubscriptions(groceries, [], noBills)).toHaveLength(0);
  });
});
