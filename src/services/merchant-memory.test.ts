import { rememberedMerchantChoice } from '@/services/merchant-memory';

describe('remembered merchant categories', () => {
  test('reuses a category the person chose and ignores an automatic guess', () => {
    const choice = rememberedMerchantChoice(
      [
        {
          item: 'Kroger #1234',
          type: 'expense',
          source: 'bank',
          category: 'Food and dining',
          subcategory: 'Groceries',
          categorySource: 'user',
          needsReview: false,
        },
        {
          item: 'Kroger',
          type: 'expense',
          source: 'bank',
          category: 'Shopping',
          subcategory: 'Household',
          categorySource: 'plaid',
          needsReview: true,
        },
      ],
      'KROGER'
    );
    expect(choice).toEqual({ category: 'Food and dining', subcategory: 'Groceries' });
  });

  test('does not learn from a row nobody confirmed', () => {
    expect(
      rememberedMerchantChoice(
        [
          {
            item: 'Netflix',
            type: 'expense',
            source: 'bank',
            category: 'Entertainment',
            subcategory: 'Streaming',
            categorySource: 'plaid',
            needsReview: true,
          },
        ],
        'Netflix'
      )
    ).toBeNull();
  });
});
