import { chooseCategory, mapPlaidCategory, pfcFromPayload, plaidConfidenceIsWeak } from '@/services/plaid-category-map';

describe('Plaid category mapping', () => {
  test('uses the detailed category, then the primary', () => {
    expect(mapPlaidCategory('FOOD_AND_DRINK_GROCERIES', 'FOOD_AND_DRINK')).toEqual({
      category: 'Food and dining',
      subcategory: 'Groceries',
    });
    expect(mapPlaidCategory('ENTERTAINMENT_TV_AND_MOVIES', 'ENTERTAINMENT')).toEqual({
      category: 'Entertainment',
      subcategory: 'Streaming',
    });
    expect(mapPlaidCategory('NOT_A_REAL_CODE', 'TRANSPORTATION')).toEqual({
      category: 'Transportation',
      subcategory: 'Gas',
    });
    expect(mapPlaidCategory(null, 'RENT_AND_UTILITIES')).toEqual({
      category: 'Housing',
      subcategory: 'Utilities',
    });
    expect(mapPlaidCategory(null, null)).toBeNull();
  });

  test('a confident Plaid label beats a keyword, and a weak one does not', () => {
    const groceries = { category: 'Food and dining', subcategory: 'Groceries' };
    const dining = { category: 'Food and dining', subcategory: 'Dining out' };
    expect(
      chooseCategory({
        planChoice: null,
        canonical: dining,
        rules: groceries,
        confidence: 'HIGH',
      })
    ).toEqual({ choice: dining, source: 'plaid' });
    expect(
      chooseCategory({
        planChoice: dining,
        canonical: dining,
        rules: groceries,
        confidence: 'LOW',
      })
    ).toEqual({ choice: groceries, source: 'rules' });
    expect(plaidConfidenceIsWeak('UNKNOWN')).toBe(true);
    expect(plaidConfidenceIsWeak('VERY_HIGH')).toBe(false);
  });

  test('keywords run when Plaid sent no category', () => {
    expect(
      chooseCategory({
        planChoice: null,
        canonical: null,
        rules: { category: 'Food', subcategory: 'Groceries' },
        confidence: null,
      })
    ).toEqual({ choice: { category: 'Food', subcategory: 'Groceries' }, source: 'rules' });
  });

  test('reads the category from the stored payload, including an older plaid_category array', () => {
    expect(
      pfcFromPayload(
        { personal_finance_category: { primary: 'MEDICAL', detailed: 'MEDICAL_DENTAL_CARE', confidence_level: 'HIGH' } },
        ['FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES']
      )
    ).toEqual({ primary: 'MEDICAL', detailed: 'MEDICAL_DENTAL_CARE', confidence: 'HIGH' });
    expect(pfcFromPayload({}, ['TRANSPORTATION', 'TRANSPORTATION_GAS'])).toEqual({
      primary: 'TRANSPORTATION',
      detailed: 'TRANSPORTATION_GAS',
      confidence: null,
    });
  });
});
