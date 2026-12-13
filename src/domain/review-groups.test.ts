import { buildReviewGroups, merchantsToAsk, needsOneAtATime, sureGroups, type ReviewRow } from './review-groups';

function row(id: string, item: string, moneyOut: number, category = 'Uncategorized'): ReviewRow {
  return { id, date: `2026-12-${id.padStart(2, '0')}`, item, moneyOut, category, subcategory: null };
}

const known = new Set(['Food', 'Transport', 'Shopping']);

describe('buildReviewGroups', () => {
  const rows = [
    row('1', 'KROGER #123', 40),
    row('2', 'Kroger 4567', 60, 'Food'),
    row('3', 'SHELL OIL 5544', 30, 'Transport'),
    row('4', 'Venmo payment', 20),
    row('5', 'AMZN Mktp', 15),
  ];

  const { groups, oneAtATime } = buildReviewGroups(rows, {
    remembered: (merchant) => (merchant.toLowerCase().includes('kroger') ? { category: 'Food', subcategory: null } : null),
    aiGuesses: { 'amzn mktp': { category: 'Shopping', subcategory: null, confidence: 'low' } },
    isKnownCategory: (category) => known.has(category),
  });

  it('puts one merchant in one group, biggest first', () => {
    expect(groups.map((group) => group.ids.length)).toEqual([2, 1, 1]);
    expect(groups[0]).toMatchObject({ key: 'kroger', total: 100, latestDate: '2026-12-02' });
  });

  it('sends person-to-person money to one at a time', () => {
    expect(oneAtATime.map((item) => item.id)).toEqual(['4']);
  });

  it('prefers the person, then AI, then the bank', () => {
    const byKey = Object.fromEntries(groups.map((group) => [group.key, group.suggestion]));
    expect(byKey.kroger).toMatchObject({ category: 'Food', source: 'you', sure: true });
    expect(byKey['amzn mktp']).toMatchObject({ category: 'Shopping', source: 'ai', sure: false });
    expect(byKey['shell oil']).toMatchObject({ category: 'Transport', source: 'bank', sure: false });
  });

  it('only sure groups go into Accept all', () => {
    expect(sureGroups(groups).map((group) => group.key)).toEqual(['kroger']);
  });

  it('asks the AI only about merchants with no choice and no guess', () => {
    expect(merchantsToAsk(groups).map((group) => group.key)).toEqual(['shell oil']);
  });
});

describe('needsOneAtATime', () => {
  it('catches payment apps and cash', () => {
    expect(needsOneAtATime('Zelle to Sam')).toBe(true);
    expect(needsOneAtATime('ATM WITHDRAWAL 0042')).toBe(true);
    expect(needsOneAtATime('Target')).toBe(false);
  });
});
