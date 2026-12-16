import { reportCorrection, reportDraft } from '@/domain/report-edit';
import { rememberedMerchantChoice } from '@/services/merchant-memory';
import {
  bankRowNeedsReview,
  buildBankTransactions,
  orphanedUserEdits,
  type BankFeedRow,
} from '@/services/bank-feed';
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
  test('split and reimbursement survive refreshing original bank amounts', () => {
    const feed = [row({ id: 'spend' }), row({ id: 'credit', kind: 'income', amount: 10 })];
    const [charge, credit] = buildBankTransactions(feed, [], [], () => null);
    const split = { category: 'Travel', subcategory: null, amount: 10 };
    const edited = [charge, credit].map(entry => ({ ...entry, singleEntry: true, categorySource: 'user' as const,
      category: 'Food', type: 'expense' as const, split: entry === charge ? split : undefined }));
    const refreshed = buildBankTransactions(feed, edited, [], () => null);
    expect(refreshed[0]).toMatchObject({ split, moneyOut: 42.5 });
    expect(refreshed[1]).toMatchObject({ moneyOut: -10, moneyIn: 0 });
  });

  test('a one-off report correction survives sync without teaching a rule for other charges', () => {
    const feed = [row({ id: '1' }), row({ id: '2' })];
    const original = buildBankTransactions(feed, [], [groceries], () => null);
    const patch = reportCorrection(original[0], {
      ...reportDraft(original[0]), merchantName: 'Override', amount: '900',
      date: '2026-03-03', category: 'Home', subcategory: 'Cleaning',
    });
    const edited = { ...original[0], ...patch };
    expect(edited).toMatchObject({ amount: -42.5, item: 'Kroger', date: '2026-06-02' });
    const synced = buildBankTransactions(feed, [edited, original[1]], [groceries],
      name => rememberedMerchantChoice([edited], name));
    expect(synced[0]).toMatchObject({ category: 'Home', subcategory: 'Cleaning', singleEntry: true });
    expect(synced[1].category).toBe('Food');
    expect(rememberedMerchantChoice(synced, 'Kroger')).toBeNull();
  });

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
      // High-confidence Plaid categories are filed without review (commit dee779f).
      needsReview: false,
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
    expect(transaction.needsReview).toBe(false);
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
    expect(transaction.needsReview).toBe(false);
  });

  test('a less sure Plaid category still waits for review', () => {
    const [transaction] = buildBankTransactions([row({ id: 'g3', pfcConfidence: 'MEDIUM' })], [], [], () => null);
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

describe('phone review radar', () => {
  test('only unsure guesses wait for the person', () => {
    expect(bankRowNeedsReview('expense', 'plaid')).toBe(true);
    expect(bankRowNeedsReview('expense', 'plaid', 'MEDIUM')).toBe(true);
    expect(bankRowNeedsReview('expense', 'plaid', 'HIGH')).toBe(false);
    expect(bankRowNeedsReview('expense', 'plaid', 'VERY_HIGH')).toBe(false);
    expect(bankRowNeedsReview('expense', 'rules', 'VERY_HIGH')).toBe(true);
    expect(bankRowNeedsReview('expense', 'rules')).toBe(true);
    expect(bankRowNeedsReview('expense', 'none')).toBe(true);
    expect(bankRowNeedsReview('expense', 'user')).toBe(false);
    expect(bankRowNeedsReview('expense', 'history')).toBe(false);
    expect(bankRowNeedsReview('expense', 'server')).toBe(false);
    expect(bankRowNeedsReview('transfer', 'plaid')).toBe(false);
    expect(bankRowNeedsReview('income', 'plaid')).toBe(false);
  });
});

describe('money back from a person', () => {
  test('a Venmo or Zelle payment in is not income; it waits as a possible repayment', () => {
    const [transaction] = buildBankTransactions(
      [
        row({
          id: 'z1',
          merchantName: 'Zelle from Sam',
          amount: 25,
          kind: 'income',
          pfcPrimary: 'TRANSFER_IN',
          pfcDetailed: 'TRANSFER_IN_OTHER_TRANSFER_IN',
        }),
      ],
      [],
      [groceries],
      () => ({ category: 'Food', subcategory: 'Groceries' })
    );
    expect(transaction.type).not.toBe('income');
    expect(transaction.moneyIn).toBe(0);
    expect(transaction.category).toBe('Uncategorized');
    expect(transaction.categorySource).toBe('none');
    expect(transaction.needsReview).toBe(true);
  });

  test('a paycheck is still income', () => {
    const [transaction] = buildBankTransactions(
      [row({ id: 'i1', amount: 900, kind: 'income', pfcPrimary: 'INCOME', pfcDetailed: 'INCOME_WAGES' })],
      [],
      [],
      () => null
    );
    expect(transaction.type).toBe('income');
    expect(transaction.moneyIn).toBe(900);
  });
});

describe('edits follow the charge', () => {
  const edited = (patch: Partial<StoredTransaction> & Record<string, unknown>): StoredTransaction =>
    ({
      id: 'bank-old',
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
      ...patch,
    }) as StoredTransaction;

  test('rows saved by server id keep their edit and gain the stable keys', () => {
    const [transaction] = buildBankTransactions(
      [row({ id: 'old', providerTransactionId: 'plaid-1', accountMask: '1234' })],
      [edited({})],
      [groceries],
      () => null
    );
    expect(transaction).toMatchObject({ category: 'Fun', categorySource: 'user', providerTransactionId: 'plaid-1', accountMask: '1234' });
  });

  test('a pending charge that posts under a new id keeps the edit', () => {
    const [transaction] = buildBankTransactions(
      [row({ id: 'new-uuid', providerTransactionId: 'posted-1', pendingTransactionId: 'pending-1', amount: 45 })],
      [edited({ providerTransactionId: 'pending-1', pending: true })],
      [groceries],
      () => null
    );
    expect(transaction.id).toBe('bank-new-uuid');
    expect(transaction.category).toBe('Fun');
    expect(transaction.categorySource).toBe('user');
  });

  test('a pending row still in the feed keeps its own edit before the posted row borrows it', () => {
    const result = buildBankTransactions(
      [
        row({ id: 'posted', providerTransactionId: 'posted-1', pendingTransactionId: 'pending-1' }),
        row({ id: 'old', providerTransactionId: 'pending-1', pending: true }),
      ],
      [edited({ providerTransactionId: 'pending-1' })],
      [groceries],
      () => null
    );
    expect(result.find((t) => t.id === 'bank-old')?.categorySource).toBe('user');
    expect(result.find((t) => t.id === 'bank-posted')?.categorySource).not.toBe('user');
  });

  test('after the bank is linked again, mask + date + amount + merchant find the edit', () => {
    const [transaction] = buildBankTransactions(
      [row({ id: 'relinked', providerTransactionId: 'other-item-id', accountMask: '1234' })],
      [edited({ providerTransactionId: 'plaid-1', accountMask: '1234' })],
      [groceries],
      () => null
    );
    expect(transaction.categorySource).toBe('user');
    expect(transaction.category).toBe('Fun');
  });

  test('two identical charges after a re-link are not guessed', () => {
    const result = buildBankTransactions(
      [
        row({ id: 'r1', providerTransactionId: 'x1', accountMask: '1234' }),
        row({ id: 'r2', providerTransactionId: 'x2', accountMask: '1234' }),
      ],
      [edited({ providerTransactionId: 'plaid-1', accountMask: '1234' })],
      [groceries],
      () => null
    );
    expect(result.every((t) => t.categorySource !== 'user')).toBe(true);
  });

  test('a different account mask does not match', () => {
    const [transaction] = buildBankTransactions(
      [row({ id: 'relinked', providerTransactionId: 'x', accountMask: '9999' })],
      [edited({ providerTransactionId: 'plaid-1', accountMask: '1234' })],
      [groceries],
      () => null
    );
    expect(transaction.categorySource).not.toBe('user');
  });

  test('edits whose rows left the feed are handed back for safekeeping', () => {
    const built = buildBankTransactions([row({ id: 'g1' })], [], [groceries], () => null);
    const kept = orphanedUserEdits([edited({}), edited({ id: 'bank-g1' })], built);
    expect(kept.map((t) => t.id)).toEqual(['bank-old']);
  });
});
