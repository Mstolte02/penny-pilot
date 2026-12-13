import { normalizeRecurringStreams, recurringIsFresh } from './recurring';

describe('Plaid recurring streams', () => {
  test('keeps active paychecks and bills and drops tombstoned ones', () => {
    const streams = normalizeRecurringStreams({
      inflow_streams: [
        {
          merchant_name: 'Acme Payroll',
          frequency: 'BIWEEKLY',
          average_amount: { amount: 2000 },
          is_active: true,
          personal_finance_category: { primary: 'INCOME', detailed: 'INCOME_WAGES' },
        },
      ],
      outflow_streams: [
        {
          description: 'NETFLIX',
          frequency: 'MONTHLY',
          average_amount: 15.99,
          is_active: true,
          status: 'MATURE',
          personal_finance_category: { primary: 'ENTERTAINMENT', detailed: 'ENTERTAINMENT_TV_AND_MOVIES' },
        },
        {
          merchant_name: 'Old gym',
          frequency: 'MONTHLY',
          average_amount: 40,
          is_active: false,
          status: 'TOMBSTONED',
        },
      ],
    });

    expect(streams).toEqual([
      {
        direction: 'inflow',
        merchant: 'Acme Payroll',
        frequency: 'BIWEEKLY',
        averageAmount: 2000,
        pfcPrimary: 'INCOME',
        pfcDetailed: 'INCOME_WAGES',
        isActive: true,
      },
      {
        direction: 'outflow',
        merchant: 'NETFLIX',
        frequency: 'MONTHLY',
        averageAmount: 15.99,
        pfcPrimary: 'ENTERTAINMENT',
        pfcDetailed: 'ENTERTAINMENT_TV_AND_MOVIES',
        isActive: true,
      },
    ]);
  });

  test('a fetch from the last 12 hours does not need another Plaid call', () => {
    const now = Date.parse('2026-06-02T12:00:00Z');
    expect(recurringIsFresh({ fetchedAt: '2026-06-02T06:00:00Z', streams: [] }, now, 12 * 60 * 60 * 1000)).toBe(
      true
    );
    expect(recurringIsFresh({ fetchedAt: '2026-06-01T06:00:00Z', streams: [] }, now, 12 * 60 * 60 * 1000)).toBe(
      false
    );
    expect(recurringIsFresh([], now, 12 * 60 * 60 * 1000)).toBe(false);
  });
});
