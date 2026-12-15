import { guessFromRules } from '@/services/category-rules';
import { buildImportPreview, buildImportPreviewFromRows, inferAmountConvention } from '@/services/csv-import';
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
    // Money arriving on the card keeps its direction, the way a bank transfer row does.
    expect(payment.moneyIn).toBe(200);
    expect(payment.moneyOut).toBe(0);
    expect(payment.needsReview).toBe(false);
    expect(result.accountKind).toBe('card');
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

    // Probably a card payment, so it is kept out of spending, but the person confirms it.
    expect(row(result, 'DISCOVER').type).toBe('transfer');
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

describe('CSV import: card money in and card payments', () => {
  test('card export (purchases positive): a return is a refund, not income', () => {
    const result = preview(`Date,Description,Amount
01/02/2026,AMAZON MARKETPLACE,54.00
01/03/2026,CITY GROCERY,22.00
01/05/2026,AMAZON RETURN,-45.00
01/06/2026,PAYMENT THANK YOU,-200.00`);

    expect(result.accountKind).toBe('card');
    const refund = row(result, 'AMAZON RETURN');
    expect(refund.type).toBe('expense');
    expect(refund.moneyIn).toBe(0);
    expect(refund.moneyOut).toBe(-45);
    expect(refund.amount).toBe(45);
    expect(refund.category).toBe('Daily Living');
    expect(refund.needsReview).toBe(true);
    expect(result.transactions.some((entry) => entry.type === 'income')).toBe(false);
  });

  test('card export with the sign reversed (purchases negative): a credit is still a refund', () => {
    const result = preview(`Date,Description,Card No.,Amount
01/02/2026,TARGET STORE,1234,-30.00
01/04/2026,TARGET STORE CREDIT,1234,12.00
01/06/2026,ONLINE PAYMENT,1234,150.00`);

    expect(result.accountKind).toBe('card');
    const refund = row(result, 'TARGET STORE CREDIT');
    expect(refund.type).toBe('expense');
    expect(refund.moneyOut).toBe(-12);
    expect(row(result, 'ONLINE PAYMENT').type).toBe('transfer');
    expect(row(result, 'ONLINE PAYMENT').moneyIn).toBe(150);
  });

  test('card payments received in a card file are transfers', () => {
    const result = preview(`Date,Description,Amount
01/02/2026,COFFEE SHOP,6.50
01/03/2026,GAS STATION,40.00
01/04/2026,AUTOPAY PAYMENT - THANK YOU,-300.00
01/20/2026,ONLINE PAYMENT,-50.00`);

    for (const item of ['AUTOPAY', 'ONLINE PAYMENT']) {
      const payment = row(result, item);
      expect(payment.type).toBe('transfer');
      expect(payment.category).toBe('Transfers');
      expect(payment.moneyOut).toBe(0);
    }
    expect(result.transactions.filter((entry) => entry.type === 'income')).toHaveLength(0);
  });

  test('checking export: autopay to a card is a transfer, a bill on autopay is spending', () => {
    const result = preview(`Date,Description,Amount,Balance
01/02/2026,KROGER #123,-42.50,1957.50
01/05/2026,CHASE CREDIT CRD AUTOPAY PPD ID: 123456,-500.00,1457.50
01/06/2026,COMCAST AUTOPAY,-80.00,1377.50
01/07/2026,ONLINE TRANSFER TO SAV ...1234,-100.00,1277.50
01/15/2026,ACME PAYROLL DIRECT DEPOSIT,2000.00,3277.50`);

    expect(result.accountKind).toBe('checking');
    const card = row(result, 'CHASE CREDIT CRD');
    expect(card.type).toBe('transfer');
    expect(card.category).toBe('Transfers');
    expect(card.moneyOut).toBe(500);
    expect(card.needsReview).toBe(false);

    expect(row(result, 'COMCAST').type).toBe('expense');
    expect(row(result, 'COMCAST').moneyOut).toBe(80);
    expect(row(result, 'ONLINE TRANSFER').type).toBe('transfer');
    expect(row(result, 'KROGER').type).toBe('expense');
    expect(row(result, 'PAYROLL').type).toBe('income');
    expect(result.warnings.some((warning) => warning.includes('positive amounts'))).toBe(false);
  });

  test('checking export: a merchant refund is a refund, a tax refund is income', () => {
    const result = preview(`Date,Description,Amount
01/02/2026,KROGER,-42.50
01/03/2026,AMAZON REFUND,19.99
01/04/2026,IRS TREAS 310 TAX REF,600.00
01/15/2026,PAYROLL,2000.00`);

    expect(row(result, 'AMAZON REFUND').type).toBe('expense');
    expect(row(result, 'AMAZON REFUND').moneyOut).toBe(-19.99);
    expect(row(result, 'IRS').type).toBe('income');
  });

  test('money in that Penny cannot place goes to review', () => {
    const result = preview(`Date,Description,Amount
01/02/2026,KROGER,-42.50
01/03/2026,MYSTERY CO,75.00`);

    const mystery = row(result, 'MYSTERY');
    expect(mystery.type).toBe('income');
    expect(mystery.needsReview).toBe(true);
  });
});

describe('CSV import: files and bank rows already present', () => {
  const file = `Date,Description,Amount
01/02/2026,STARBUCKS STORE 1234,-5.00
01/02/2026,STARBUCKS STORE 1234,-5.00
01/03/2026,KROGER #123,-42.50`;

  function bankRow(id: string, date: string, item: string, amount: number): StoredTransaction {
    return {
      id: `bank-${id}`,
      date,
      item,
      moneyIn: amount > 0 ? amount : 0,
      moneyOut: amount < 0 ? -amount : 0,
      amount,
      category: 'Food',
      subcategory: null,
      type: 'expense',
      source: 'bank',
    };
  }

  test('re-importing the same file adds nothing, both same-day coffees included', () => {
    const first = preview(file);
    expect(first.transactions).toHaveLength(3);
    const again = buildImportPreview(file, first.transactions as StoredTransaction[], guess);
    if ('error' in again) throw new Error(again.error);
    expect(again.transactions).toHaveLength(0);
    expect(again.duplicates).toBe(3);
  });

  test('an import after the bank is linked skips rows the bank already has (1-day posting lag)', () => {
    const bank = [bankRow('a', '2026-01-03', 'Starbucks', -5), bankRow('b', '2026-01-04', 'Kroger', -42.5)];
    const result = buildImportPreview(file, bank, guess);
    if ('error' in result) throw new Error(result.error);

    // The bank has one coffee, so one of the two imported coffees stays.
    expect(result.alreadyInBank).toBe(2);
    expect(result.transactions).toHaveLength(1);
    expect(result.transactions[0].item).toContain('STARBUCKS');
    expect(result.warnings.some((warning) => warning.includes('already in your bank feed'))).toBe(true);
  });

  test('two same-day coffees collapse only when the bank also has two', () => {
    const bank = [bankRow('a', '2026-01-02', 'Starbucks', -5), bankRow('b', '2026-01-02', 'Starbucks', -5)];
    const result = buildImportPreview(file, bank, guess);
    if ('error' in result) throw new Error(result.error);
    expect(result.alreadyInBank).toBe(2);
    expect(result.transactions.map((entry) => entry.item)).toEqual(['KROGER #123']);
  });

  test('a bank row in the other direction or with another amount is not a match', () => {
    const bank = [bankRow('a', '2026-01-02', 'Starbucks', 5), bankRow('b', '2026-01-03', 'Kroger', -42.49)];
    const result = buildImportPreview(file, bank, guess);
    if ('error' in result) throw new Error(result.error);
    expect(result.alreadyInBank).toBe(0);
    expect(result.transactions).toHaveLength(3);
  });
});

describe('Excel dates', () => {
  const header = ['Date', 'Description', 'Amount'];

  test('an Excel serial date is the same calendar day in every time zone', () => {
    // 46024 is 2026-01-02 in Excel.
    const result = buildImportPreviewFromRows([header, [46024, 'Kroger', -10]], [], guess);
    if ('error' in result) throw new Error(result.error);
    expect(result.transactions[0].date).toBe('2026-01-02');
  });

  test('a serial with a time part, or as "General" text, keeps its day', () => {
    const result = buildImportPreviewFromRows(
      [header, [46024.99, 'Kroger', -10], ['46025', 'Aldi', -12]],
      [],
      guess
    );
    if ('error' in result) throw new Error(result.error);
    expect(row(result, 'Kroger').date).toBe('2026-01-02');
    expect(row(result, 'Aldi').date).toBe('2026-01-03');
  });

  test('Date cells at local midnight, UTC midnight, or a few seconds early keep their day', () => {
    const result = buildImportPreviewFromRows(
      [
        header,
        [new Date(2026, 0, 2), 'Local', -1],
        [new Date(Date.UTC(2026, 0, 3)), 'Utc', -2],
        [new Date(2026, 0, 3, 23, 59, 43), 'Early', -3],
      ],
      [],
      guess
    );
    if ('error' in result) throw new Error(result.error);
    expect(row(result, 'Local').date).toBe('2026-01-02');
    expect(row(result, 'Utc').date).toBe('2026-01-03');
    expect(row(result, 'Early').date).toBe('2026-01-04');
  });
});
