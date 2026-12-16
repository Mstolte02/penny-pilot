import { financialJson, transactionsCsv } from './data-export';
import type { StoredTransaction } from '@/services/finance-store';
import { defaultLifeProfile } from './lifetime-utility';

const row: StoredTransaction = {
  id: 'bank-internal', source: 'bank', amount: -12.35, type: 'expense',
  item: 'Deli, "The Best"', date: '2026-12-15', category: 'Food', subcategory: null,
  moneyIn: 0, moneyOut: 12.35, pending: true,
};

test('CSV preserves money direction, quotes and cents, excluding samples', () => {
  const csv = transactionsCsv([row, { ...row, amount: 12.35, moneyOut: -12.35 },
    { ...row, source: 'sample', item: 'Example' }]);
  expect(csv).toContain('"Deli, ""The Best""",-12.35,"expense","Food","","bank",Yes');
  expect(csv).toContain('",12.35,');
  expect(csv).not.toContain('Example');
});

test.each(['=HYPERLINK("x")', ' +1', '-1', '\t@abc', '@test', '\r=1'])('CSV escapes spreadsheet expressions in %s', item => {
  expect(transactionsCsv([{ ...row, item }])).toContain(',"\'');
});

test('JSON includes the visible plan and omits session and provider fields', () => {
  const data = {
    transactions: [row], planLines: [], goals: [], plannedExpenses: [], adjustments: {},
    lifeProfile: defaultLifeProfile(), cancelFlags: {}, session: 'private',
    bankAccounts: [{ id: 'private', name: 'Checking', userId: 'private', providerAccountId: 'private',
      mask: 'private', officialName: null, institutionId: 'private', currentBalance: 42,
      availableBalance: 36, kind: 'checking' as const, isoCurrencyCode: 'USD', hidden: false }],
  };
  const json = financialJson(data);
  expect(JSON.parse(json).accounts[0].availableBalance).toBe(36);
  expect(json).not.toContain('private');
  expect(json).not.toContain('bank-internal');
});
