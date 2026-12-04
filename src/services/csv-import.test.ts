import { guessFromRules } from '@/services/category-rules';
import { buildImportPreview, inferAmountConvention } from '@/services/csv-import';
import type { StoredTransaction } from '@/services/finance-store';

function guess(item: string) {
  const rule = guessFromRules(item);
  return rule ? { ...rule, confirmed: false } : null;
}

function preview(csv: string, guessCategory = guess) {
  const result = buildImportPreview(csv, [], guessCategory);
  if ('error' in result) throw new Error(result.error);
  return result;
}

function row(result: ReturnType<typeof preview>, item: string) {
  const transaction = result.transactions.find((entry) => entry.item.includes(item));
  if (!transaction) throw new Error(`Missing ${item}`);
  return transaction;
}

describe('CSV import sign', () => {
  test('checking export: negative purchases stay spending and paychecks stay income', () => {
    const result = preview(`Date,Description,Amount
01/02/2026,Kroger,-42.50
01/15/2026,Payroll direct deposit,2000.00`);

    const kroger = row(result, 'Kroger');
    expect(kroger.type).toBe('expense');
    expect(kroger.moneyOut).toBe(42.5);
    expect(kroger.category).toBe('Food');
    expect(kroger.needsReview).toBe(true);

    const pay = row(result, 'Payroll');
    expect(pay.type).toBe('income');
    expect(pay.moneyIn).toBe(2000);
    expect(pay.needsReview).toBe(true);
    expect(result.warnings.some((warning) => warning.includes('positive amounts'))).toBe(false);
  });

  test('Chase credit export: Sale is spending and Payment is a transfer', () => {
    const result = preview(`Transaction Date,Post Date,Description,Category,Type,Amount,Memo
01/02/2026,01/03/2026,AMAZON MARKETPLACE,Shopping,Sale,42.11,
01/05/2026,01/06/2026,AUTOMATIC PAYMENT - THANK,Payment,Payment,-200.00,`);

    const amazon = row(result, 'AMAZON');
    expect(amazon.type).toBe('expense');
    expect(amazon.moneyOut).toBe(42.11);
    expect(amazon.category).toBe('Daily Living');
    expect(amazon.needsReview).toBe(true);

    const payment = row(result, 'AUTOMATIC PAYMENT');
    expect(payment.type).toBe('transfer');
    expect(payment.category).toBe('Transfers');
    expect(payment.moneyIn).toBe(0);
  });

  test('Amex-style file with no type column treats positive charges as spending', () => {
    const result = preview(`Date,Description,Amount
01/02/2026,AMAZON MARKETPLACE,54.00
01/03/2026,COFFEE SHOP,6.50
01/04/2026,CITY GROCERY,22.00
01/05/2026,PAYMENT RECEIVED,-200.00`);

    expect(row(result, 'AMAZON').type).toBe('expense');
    expect(row(result, 'AMAZON').moneyOut).toBe(54);
    expect(row(result, 'COFFEE').moneyOut).toBe(6.5);
    expect(row(result, 'PAYMENT RECEIVED').type).toBe('transfer');
    expect(result.warnings.some((warning) => warning.includes('Chase and Amex'))).toBe(true);
  });

  test('debit and credit columns do not depend on a sign guess', () => {
    const result = preview(`Date,Description,Debit,Credit
01/02/2026,Kroger,10.00,
01/03/2026,Paycheck,,2000.00`);

    expect(row(result, 'Kroger').type).toBe('expense');
    expect(row(result, 'Kroger').moneyOut).toBe(10);
    expect(row(result, 'Paycheck').type).toBe('income');
    expect(row(result, 'Paycheck').moneyIn).toBe(2000);
  });

  test('parentheses are negative, and a confirmed merchant skips review', () => {
    const result = preview(
      `Date,Description,Amount
01/02/2026,Kroger,"(12.34)"`,
      () => ({ category: 'Food', subcategory: 'Groceries', confirmed: true })
    );
    const kroger = row(result, 'Kroger');
    expect(kroger.moneyOut).toBe(12.34);
    expect(kroger.needsReview).toBe(false);
  });

  test('Discover and Venmo are not silently filed', () => {
    const result = preview(`Date,Description,Amount
01/02/2026,DISCOVER E-PAYMENT,-40.00
01/03/2026,VENMO,-15.00`);

    expect(row(result, 'DISCOVER').category).toBe('Uncategorized');
    expect(row(result, 'DISCOVER').needsReview).toBe(true);
    expect(row(result, 'VENMO').category).toBe('Uncategorized');
    expect(row(result, 'VENMO').type).toBe('expense');
  });

  test('inferAmountConvention votes from a negative card payment', () => {
    expect(
      inferAmountConvention([
        { signed: 20, description: 'STORE', direction: '' },
        { signed: -100, description: 'PAYMENT RECEIVED', direction: '' },
      ])
    ).toBe('positive-outflow');
    expect(
      inferAmountConvention([
        { signed: -20, description: 'STORE', direction: '' },
        { signed: 100, description: 'PAYROLL', direction: '' },
      ])
    ).toBe('negative-outflow');
  });
});

describe('CSV import duplicates', () => {
  test('the same row in a second file is skipped', () => {
    const first = preview(`Date,Description,Amount
01/02/2026,Kroger,-5.00`);
    const second = buildImportPreview(
      `Date,Description,Amount
01/02/2026,Kroger,-5.00`,
      first.transactions as StoredTransaction[],
      guess
    );
    if ('error' in second) throw new Error(second.error);
    expect(second.transactions).toHaveLength(0);
    expect(second.duplicates).toBe(1);
  });
});
