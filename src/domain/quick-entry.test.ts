import { manualRow, matchingPurchase, purchaseDraft, recentPurchases } from './quick-entry';

const day = '2026-12-15';
const draft = purchaseDraft(day, '10.35', 'Cafe');
const row = manualRow(draft, 'a')!;

test('a checked price is recorded exactly once as an outflow', () => {
  expect(row).toMatchObject({ id: 'a', amount: -10.35, moneyOut: 10.35, moneyIn: 0, date: day });
  expect(manualRow({ ...draft, reimbursement: true }, 'b')).toMatchObject({ amount: 10.35, moneyOut: -10.35, moneyIn: 0 });
  expect(manualRow({ ...draft, kind: 'income' }, 'c')).toMatchObject({ amount: 10.35, moneyIn: 10.35, moneyOut: 0 });
  expect(manualRow({ ...draft, amount: '10.355' }, 'd')).toBeNull();
  expect(manualRow({ ...draft, date: '2026-02-30' }, 'e')).toBeNull();
});

test('duplicate warning matches on merchant, day and cents, excluding edits and credits', () => {
  const bank = { ...row, source: 'bank' as const, pending: true };
  expect(matchingPurchase([bank], { ...draft, merchantName: '  CAFE ' })).toBe(bank);
  expect(matchingPurchase([row], { ...draft, date: '2026-12-14' })).toBeUndefined();
  expect(matchingPurchase([row], { ...draft, amount: '10.34' })).toBeUndefined();
  expect(matchingPurchase([row], { ...draft, id: 'a' })).toBeUndefined();
  expect(matchingPurchase([row], { ...draft, reimbursement: true })).toBeUndefined();
});

test('recent shortcuts keep the latest settled purchase per merchant without copying splits', () => {
  const older = { ...row, item: 'CAFE', date: '2026-12-14' };
  const other = { ...older, item: 'Books' };
  expect(recentPurchases([older, other, row, { ...row, item: 'Future', date: '2027-01-01' },
    { ...row, item: 'Pending', pending: true }, { ...row, item: 'Credit', moneyOut: -10 },
    { ...row, item: 'Sample', source: 'sample' },
    { ...row, item: 'Split', split: { category: 'Food', subcategory: null, amount: 2 } }], day)).toEqual([row, other]);
});
