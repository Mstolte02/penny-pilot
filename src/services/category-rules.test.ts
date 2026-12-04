import { guessFromRules } from '@/services/category-rules';

describe('keyword categorization', () => {
  test('matches a specific merchant and leaves the guess unconfirmed by the caller', () => {
    expect(guessFromRules('KROGER #123')).toEqual({
      category: 'Food',
      subcategory: 'Groceries',
    });
    expect(guessFromRules('NETFLIX.COM')).toEqual({
      category: 'Subscriptions & Fun',
      subcategory: 'Streaming',
    });
  });

  test('does not file broad bank text as debt, insurance, or a transfer', () => {
    expect(guessFromRules('DISCOVER E-PAYMENT 4832')).toBeNull();
    expect(guessFromRules('VENMO PAYMENT')).toBeNull();
    expect(guessFromRules('PAYPAL *JANE DOE')).toBeNull();
    expect(guessFromRules('ZELLE TO JANE')).toBeNull();
    expect(guessFromRules('HEALTH INSURANCE PREMIUM')).toBeNull();
    expect(guessFromRules('ATM DEPOSIT')).toBeNull();
  });

  test('still recognizes an obvious paycheck and a real account transfer', () => {
    expect(guessFromRules('PAYROLL DIRECT DEPOSIT')).toEqual({
      category: 'Income',
      subcategory: null,
    });
    expect(guessFromRules('ONLINE TRANSFER TO SAVINGS')).toEqual({
      category: 'Transfers',
      subcategory: 'Transfers',
    });
  });
});
