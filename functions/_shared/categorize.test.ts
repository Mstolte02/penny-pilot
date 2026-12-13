import { checkGuesses, readCategorizeRequest } from './categorize';

const categories = [
  { category: 'Food', subcategories: ['Groceries', 'Dining out'] },
  { category: 'Transport', subcategories: ['Gas'] },
];

describe('readCategorizeRequest', () => {
  it('trims, drops blanks and repeats', () => {
    const input = readCategorizeRequest({ merchants: [' Kroger ', 'Kroger', '', 7], categories });
    expect(input.merchants).toEqual(['Kroger']);
    expect(input.categories).toHaveLength(2);
  });

  it('refuses a request with nothing to sort', () => {
    expect(() => readCategorizeRequest({ merchants: [], categories })).toThrow(/at least one merchant/);
    expect(() => readCategorizeRequest({ merchants: ['Kroger'], categories: [] })).toThrow(/at least one category/);
    expect(() => readCategorizeRequest(null)).toThrow(/Send merchants/);
  });
});

describe('checkGuesses', () => {
  it('keeps answers in known categories and fixes the spelling', () => {
    const guesses = checkGuesses(
      {
        guesses: [
          { merchant: 'kroger', category: 'food', subcategory: 'groceries', confidence: 'high' },
          { merchant: 'Shell', category: 'Transport', subcategory: 'Parking', confidence: 'high' },
          { merchant: 'Nobody asked', category: 'Food', subcategory: null, confidence: 'high' },
          { merchant: 'AMZN', category: 'Shopping', subcategory: null, confidence: 'low' },
        ],
      },
      ['Kroger', 'Shell', 'AMZN'],
      categories
    );
    expect(guesses).toEqual([
      { merchant: 'Kroger', category: 'Food', subcategory: 'Groceries', confidence: 'high' },
      { merchant: 'Shell', category: 'Transport', subcategory: null, confidence: 'high' },
    ]);
  });

  it('returns nothing for an answer of the wrong shape', () => {
    expect(checkGuesses('nope', ['Kroger'], categories)).toEqual([]);
  });
});
