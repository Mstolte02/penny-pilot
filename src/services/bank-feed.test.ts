import { buildBankTransactions, type BankFeedRow } from '@/services/bank-feed';
import type { PlanLine, StoredTransaction } from '@/services/finance-store';

const groceries: PlanLine = {
  id: 'Food::Groceries',
  section: 'Food',
  name: 'Groceries',
  type: 'flexible',
  amount: 400,
  method: 'avg6',
};

function row(patch: Partial<BankFeedRow> & Pick<BankFeedRow, 'id'>): BankFeedRow {
  return {
    date: '2026-06-02',
    merchantName: 'Kroger',
    originalDescription: 'KROGER',
    amount: 42.5,
    kind: 'expense',
    pending: false,
    excludedFromBudget: false,
    serverCategory: null,
    serverSubcategory: null,
    pfcPrimary: 'FOOD_AND_DRINK',
    pfcDetailed: 'FOOD_AND_DRINK_GROCERIES',
    pfcConfidence: 'HIGH',
    ...patch,
  };
}

describe('bank feed mapping', () => {
  test('maps a grocery charge onto the matching budget line', () => {
    const [transaction] = buildBankTransactions([row({ id: 'g1' })], [], [groceries], () => null);
    expect(transaction).toMatchObject({
      id: 'bank-g1',
      type: 'expense',
      category: 'Food',
      subcategory: 'Groceries',
      moneyOut: 42.5,
      moneyIn: 0,
      categorySource: 'plaid',
      needsReview: true,
    });
  });

  test('a refund lowers spending instead of counting as income', () => {
    const [transaction] = buildBankTransactions(
      [
        row({
          id: 'r1',
          merchantName: 'Kroger refund',
          amount: 10,
          kind: 'income',
          pfcPrimary: 'FOOD_AND_DRINK',
          pfcDetailed: 'FOOD_AND_DRINK_GROCERIES',
        }),
      ],
      [],
      [groceries],
      () => null
    );
    expect(transaction.type).toBe('expense');
    expect(transaction.moneyOut).toBe(-10);
    expect(transaction.moneyIn).toBe(0);
    expect(transaction.category).toBe('Food');
    expect(transaction.needsReview).toBe(true);
  });

  test('an account transfer is not spending', () => {
    const [transaction] = buildBankTransactions(
      [
        row({
          id: 't1',
          merchantName: 'Online transfer',
          amount: 200,
          kind: 'expense',
          excludedFromBudget: true,
          pfcPrimary: 'TRANSFER_OUT',
          pfcDetailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER',
        }),
      ],
      [],
      [groceries],
      () => null
    );
    expect(transaction.type).toBe('transfer');
    expect(transaction.category).toBe('Transfers');
    expect(transaction.needsReview).toBe(false);
  });

  test('a category the user already chose survives the next sync', () => {
    const existing: StoredTransaction[] = [
      {
        id: 'bank-g1',
        date: '2026-06-02',
        item: 'Kroger',
        moneyIn: 0,
        moneyOut: 42.5,
        amount: -42.5,
        category: 'Fun',
        subcategory: 'Treats',
        type: 'expense',
        source: 'bank',
        categorySource: 'user',
      },
    ];
    const [transaction] = buildBankTransactions([row({ id: 'g1' })], existing, [groceries], () => null);
    expect(transaction.category).toBe('Fun');
    expect(transaction.subcategory).toBe('Treats');
    expect(transaction.categorySource).toBe('user');
    expect(transaction.needsReview).toBe(false);
  });

  test('Venmo stays uncategorized so it can be reviewed', () => {
    const [transaction] = buildBankTransactions(
      [
        row({
          id: 'v1',
          merchantName: 'Venmo',
          amount: 18,
          kind: 'expense',
          pfcPrimary: 'TRANSFER_OUT',
          pfcDetailed: 'TRANSFER_OUT_OTHER_TRANSFER_OUT',
        }),
      ],
      [],
      [groceries],
      () => null
    );
    expect(transaction.type).toBe('expense');
    expect(transaction.category).toBe('Uncategorized');
    expect(transaction.categorySource).toBe('none');
    expect(transaction.needsReview).toBe(true);
  });

  test('categorizes from Plaid even when no budget line matches yet', () => {
    const [transaction] = buildBankTransactions([row({ id: 'g2' })], [], [], () => null);
    expect(transaction.category).toBe('Food and dining');
    expect(transaction.subcategory).toBe('Groceries');
    expect(transaction.categorySource).toBe('plaid');
    expect(transaction.needsReview).toBe(true);
  });

  test('rebuilds a stored uncategorized row from the Plaid category it already has', () => {
    const existing: StoredTransaction[] = [
      {
        id: 'bank-g1',
        date: '2026-06-02',
        item: 'Kroger',
        moneyIn: 0,
        moneyOut: 42.5,
        amount: -42.5,
        category: 'Uncategorized',
        subcategory: null,
        type: 'expense',
        source: 'bank',
        categorySource: 'plaid',
      },
    ];
    const [transaction] = buildBankTransactions([row({ id: 'g1' })], existing, [], () => null);
    expect(transaction.category).toBe('Food and dining');
    expect(transaction.subcategory).toBe('Groceries');
  });

  test('uses a keyword, including a counterparty name, when Plaid has no category', () => {
    const [transaction] = buildBankTransactions(
      [
        row({
          id: 'n1',
          merchantName: 'CHECKCARD',
          originalDescription: 'POS DEBIT',
          pfcPrimary: null,
          pfcDetailed: null,
          pfcConfidence: null,
          counterpartyNames: ['Netflix'],
        }),
      ],
      [],
      [],
      () => null
    );
    expect(transaction.category).toBe('Subscriptions & Fun');
    expect(transaction.subcategory).toBe('Streaming');
    expect(transaction.categorySource).toBe('rules');
    expect(transaction.needsReview).toBe(true);
  });

  test('a merchant the user already filed does not go back on the radar', () => {
    const [transaction] = buildBankTransactions(
      [row({ id: 'h1', pfcPrimary: null, pfcDetailed: null, pfcConfidence: null })],
      [],
      [groceries],
      () => ({ category: 'Food', subcategory: 'Groceries' })
    );
    expect(transaction.categorySource).toBe('history');
    expect(transaction.needsReview).toBe(false);
  });
});
