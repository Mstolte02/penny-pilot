import { bankRowNeedsReview } from '@/services/bank-feed';

import { SYNCED_ROW_NEEDS_REVIEW, TRANSACTION_UPDATE_COLUMNS } from './plaid-sync-transactions';

describe('Plaid synced transaction review', () => {
  test('the server row does not enter the server queue, and a re-sync does not clear a finished review', () => {
    expect(SYNCED_ROW_NEEDS_REVIEW).toBe(false);
    expect(TRANSACTION_UPDATE_COLUMNS).not.toContain('needs_review');
    expect(TRANSACTION_UPDATE_COLUMNS).not.toContain('category_id');
  });

  test('a new Plaid expense guess stays on the phone radar until the person confirms it', () => {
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
