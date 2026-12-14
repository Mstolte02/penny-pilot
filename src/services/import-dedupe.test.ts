import type { StoredTransaction } from '@/services/finance-store';
import {
  dropRowsAlreadyPresent,
  merchantsAgree,
  mergeBankRowsOverImports,
} from '@/services/import-dedupe';

function tx(
  id: string,
  source: StoredTransaction['source'],
  date: string,
  item: string,
  amount: number,
  extra: Partial<StoredTransaction> = {}
): StoredTransaction {
  return {
    id,
    date,
    item,
    moneyIn: amount > 0 ? amount : 0,
    moneyOut: amount < 0 ? -amount : 0,
    amount,
    category: 'Food',
    subcategory: null,
    type: amount < 0 ? 'expense' : 'income',
    source,
    ...extra,
  };
}

const imp = (id: string, date: string, item: string, amount: number) => tx(`import-${id}`, 'import', date, item, amount);
const bank = (id: string, date: string, item: string, amount: number, extra: Partial<StoredTransaction> = {}) =>
  tx(`bank-${id}`, 'bank', date, item, amount, extra);

describe('merchantsAgree', () => {
  test('loose merchant text agrees, different payees do not', () => {
    expect(merchantsAgree('STARBUCKS STORE 01234', 'Starbucks')).toBe(true);
    expect(merchantsAgree('AMZN Mktp US*2K4AB', 'Amazon')).toBe(true);
    expect(merchantsAgree('SQ *BLUE BOTTLE', 'Blue Bottle Coffee')).toBe(true);
    expect(merchantsAgree('PAYMENT THANK YOU', 'AUTOPAY PAYMENT')).toBe(true);
    expect(merchantsAgree('VENMO PAYMENT', 'PAYPAL PAYMENT')).toBe(false);
    expect(merchantsAgree('KROGER', 'SHELL OIL')).toBe(false);
  });
});

describe('dropRowsAlreadyPresent (import after the bank)', () => {
  test('a 2-day lag matches a bank row, a 3-day lag does not', () => {
    const result = dropRowsAlreadyPresent(
      [imp('1', '2026-01-02', 'KROGER #1', -20), imp('2', '2026-01-02', 'SHELL', -30)],
      [bank('a', '2026-01-04', 'Kroger', -20), bank('b', '2026-01-05', 'Shell', -30)]
    );
    expect(result.dropped.map((row) => row.id)).toEqual(['import-1']);
    expect(result.alreadyInBank).toBe(1);
    expect(result.matches).toEqual([{ droppedId: 'import-1', matchedId: 'bank-a', matchedSource: 'bank' }]);
  });

  test('an earlier import absorbs only a same-day row; manual rows never absorb', () => {
    const result = dropRowsAlreadyPresent(
      [imp('1', '2026-01-02', 'KROGER', -20), imp('2', '2026-01-03', 'KROGER', -20), imp('3', '2026-01-04', 'ALDI', -9)],
      [imp('old', '2026-01-02', 'KROGER', -20), tx('m', 'manual', '2026-01-04', 'ALDI', -9)]
    );
    expect(result.dropped.map((row) => row.id)).toEqual(['import-1']);
    expect(result.alreadyImported).toBe(1);
    expect(result.alreadyInBank).toBe(0);
  });

  test('a refund matches a bank refund, not a purchase of the same amount', () => {
    const refund = tx('import-r', 'import', '2026-01-05', 'AMAZON RETURN', 45, {
      type: 'expense',
      moneyIn: 0,
      moneyOut: -45,
    });
    const purchase = bank('p', '2026-01-05', 'Amazon', -45);
    expect(dropRowsAlreadyPresent([refund], [purchase]).dropped).toHaveLength(0);
    const bankRefund = bank('r', '2026-01-06', 'Amazon', 45, { type: 'expense', moneyIn: 0, moneyOut: -45 });
    expect(dropRowsAlreadyPresent([refund], [bankRefund]).dropped).toHaveLength(1);
  });
});

describe('mergeBankRowsOverImports (bank rows arrive after an import)', () => {
  test('the bank row wins over the imported copy, with a 1-day lag', () => {
    const previous = [imp('1', '2026-01-02', 'STARBUCKS STORE 1234', -5), imp('2', '2026-01-03', 'KROGER', -42.5)];
    const bankRows = [bank('a', '2026-01-03', 'Starbucks', -5)];
    const result = mergeBankRowsOverImports(previous, bankRows);

    expect(result.alreadyInBank).toBe(1);
    expect(result.dropped.map((row) => row.id)).toEqual(['import-1']);
    expect(result.transactions.map((row) => row.id)).toEqual(['import-2', 'bank-a']);
  });

  test('two same-day coffees: one bank coffee absorbs one, and the next sync absorbs nothing more', () => {
    const previous = [
      imp('1', '2026-01-02', 'STARBUCKS', -5),
      imp('2', '2026-01-02', 'STARBUCKS', -5),
      tx('m', 'manual', '2026-01-02', 'Cash coffee', -5),
    ];
    const first = mergeBankRowsOverImports(previous, [bank('a', '2026-01-02', 'Starbucks', -5)]);
    expect(first.dropped).toHaveLength(1);
    expect(first.transactions.filter((row) => row.item.toLowerCase().includes('starbucks'))).toHaveLength(2);

    // Same bank rows again: bank-a already had its match.
    const second = mergeBankRowsOverImports(first.transactions, [bank('a', '2026-01-02', 'Starbucks', -5)]);
    expect(second.dropped).toHaveLength(0);
    expect(second.transactions).toHaveLength(first.transactions.length);
  });

  test('both coffees go when the bank also has two', () => {
    const previous = [imp('1', '2026-01-02', 'STARBUCKS', -5), imp('2', '2026-01-02', 'STARBUCKS', -5)];
    const result = mergeBankRowsOverImports(previous, [
      bank('a', '2026-01-02', 'Starbucks', -5),
      bank('b', '2026-01-03', 'Starbucks', -5),
    ]);
    expect(result.dropped).toHaveLength(2);
    expect(result.transactions.map((row) => row.id)).toEqual(['bank-a', 'bank-b']);
  });

  test('a posted row that replaces a pending one does not absorb another import', () => {
    const previous = [
      imp('1', '2026-01-02', 'STARBUCKS', -5),
      bank('pend', '2026-01-02', 'Starbucks', -5, { pending: true }),
    ];
    const result = mergeBankRowsOverImports(previous, [bank('posted', '2026-01-03', 'Starbucks', -5)]);
    expect(result.dropped).toHaveLength(0);
    expect(result.transactions.map((row) => row.id)).toEqual(['import-1', 'bank-posted']);
  });
});
