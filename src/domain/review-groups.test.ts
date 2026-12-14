import {
  agreedGroups,
  buildReviewGroups,
  needsOneAtATime,
  sortingExamples,
  sureGroups,
  type AiGuess,
  type ReviewRow,
} from './review-groups';

function row(id: string, item: string, moneyOut: number, category = 'Uncategorized', subcategory: string | null = null): ReviewRow {
  return { id, date: `2026-12-${id.padStart(2, '0')}`, item, moneyOut, category, subcategory };
}

const known = new Set(['Food::', 'Food::Snacks', 'Food::Groceries', 'Transport::', 'Transport::Gas', 'Shopping::']);
const isKnownCategory = (category: string, subcategory: string | null) => known.has(`${category}::${subcategory ?? ''}`);

const rows = [
  row('1', 'KROGER #123', 40),
  row('2', 'Kroger 4567', 60, 'Food'),
  row('3', 'SHELL OIL 5544', 52, 'Transport', 'Gas'),
  row('4', 'Shell Oil 5544', 5, 'Transport', 'Gas'),
  row('5', 'Shell Oil 5544', 48, 'Transport', 'Gas'),
  row('6', 'Venmo payment', 20),
  row('7', 'AMZN Mktp', 15, 'Shopping'),
];

const krogerPick = (merchant: string) =>
  merchant.toLowerCase().includes('kroger') ? { category: 'Food', subcategory: 'Groceries' } : null;

describe('before the AI answers', () => {
  const { groups, oneAtATime, toAsk } = buildReviewGroups(rows, {
    remembered: krogerPick,
    aiGuesses: {},
    isKnownCategory,
  });

  it('puts one merchant in one group, biggest first', () => {
    expect(groups.map((group) => [group.key, group.ids.length])).toEqual([
      ['shell oil', 3],
      ['kroger', 2],
      ['amzn mktp', 1],
    ]);
  });

  it('sends person-to-person money to one at a time', () => {
    expect(oneAtATime.map((item) => item.id)).toEqual(['6']);
  });

  it('trusts your earlier pick and leaves the bank unsure', () => {
    const byKey = Object.fromEntries(groups.map((group) => [group.key, group.suggestion]));
    expect(byKey.kroger).toEqual({ category: 'Food', subcategory: 'Groceries', sure: true, agreed: false });
    expect(byKey['shell oil']).toEqual({ category: 'Transport', subcategory: 'Gas', sure: false, agreed: false });
  });

  it('asks the AI with amounts, the bank hint and your pick', () => {
    expect(toAsk.find((entry) => entry.key === 'kroger')).toEqual({
      key: 'kroger',
      merchant: 'KROGER #123',
      amounts: [40, 60],
      bankCategory: 'Food',
      yourPick: 'Food › Groceries',
    });
    expect(toAsk.find((entry) => entry.key === 'shell oil')?.amounts).toEqual([52, 5, 48]);
  });
});

describe('after the AI answers', () => {
  const aiGuesses: Record<string, AiGuess> = {
    'shell oil': {
      splitAt: 15,
      over: { category: 'Transport', subcategory: 'Gas', confidence: 'high' },
      under: { category: 'Food', subcategory: 'Snacks', confidence: 'low' },
    },
    kroger: { splitAt: null, over: { category: 'Food', subcategory: 'Groceries', confidence: 'low' }, under: null },
    'amzn mktp': { splitAt: null, over: { category: 'Shopping', subcategory: null, confidence: 'low' }, under: null },
  };
  const { groups, toAsk } = buildReviewGroups(rows, { remembered: krogerPick, aiGuesses, isKnownCategory });
  const byKey = Object.fromEntries(groups.map((group) => [group.key, group]));

  it('splits a merchant by amount', () => {
    expect(byKey['shell oil|over']).toMatchObject({ band: '$15 and up', ids: ['3', '5'], merchantKey: 'shell oil' });
    expect(byKey['shell oil|under']).toMatchObject({ band: 'under $15', ids: ['4'] });
  });

  it('is sure when the AI agrees with you, or is confident and you never picked', () => {
    expect(byKey.kroger.suggestion?.sure).toBe(true);
    expect(byKey['shell oil|over'].suggestion).toEqual({ category: 'Transport', subcategory: 'Gas', sure: true, agreed: false });
    expect(agreedGroups(groups).map((group) => group.key)).toEqual(['kroger']);
    expect(byKey['shell oil|under'].suggestion?.sure).toBe(false);
    expect(byKey['amzn mktp'].suggestion?.sure).toBe(false);
    expect(sureGroups(groups).map((group) => group.key).sort()).toEqual(['kroger', 'shell oil|over']);
  });

  it('does not ask again', () => {
    expect(toAsk).toEqual([]);
  });

  it('is not sure when the AI disagrees with your pick', () => {
    const { groups: disagreeing } = buildReviewGroups([row('1', 'Kroger', 40)], {
      remembered: krogerPick,
      aiGuesses: { kroger: { splitAt: null, over: { category: 'Shopping', subcategory: null, confidence: 'high' }, under: null } },
      isKnownCategory,
    });
    expect(disagreeing[0].suggestion).toEqual({ category: 'Shopping', subcategory: null, sure: false, agreed: false });
  });
});

describe('needsOneAtATime', () => {
  it('catches payment apps and cash', () => {
    expect(needsOneAtATime('Zelle to Sam')).toBe(true);
    expect(needsOneAtATime('ATM WITHDRAWAL 0042')).toBe(true);
    expect(needsOneAtATime('Target')).toBe(false);
  });
});

describe('sortingExamples', () => {
  const sorted = (item: string, category: string, subcategory: string | null, extra: Record<string, unknown> = {}) => ({
    item,
    type: 'expense',
    source: 'bank',
    category,
    subcategory,
    categorySource: 'user',
    ...extra,
  });

  it('lists your own picks, most-used first, with your usual category', () => {
    expect(
      sortingExamples([
        sorted('CHICK-FIL-A #01', 'Food', 'Dining out'),
        sorted('Chick-fil-A 0042', 'Food', 'Dining out'),
        sorted('Chick-fil-A 0042', 'Food', 'Snacks'),
        sorted('Kroger', 'Food', 'Groceries'),
        sorted('Shell', 'Transport', 'Gas', { categorySource: 'plaid' }),
        sorted('Venmo', 'Gifts', null),
        sorted('Target', 'Shopping', null, { needsReview: true }),
      ])
    ).toEqual([
      { merchant: 'CHICK-FIL-A #01', choice: 'Food › Dining out' },
      { merchant: 'Kroger', choice: 'Food › Groceries' },
    ]);
  });
});
