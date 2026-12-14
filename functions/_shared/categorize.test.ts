import { categorizePrompt, checkGuesses, readCategorizeRequest } from './categorize';

const categories = [
  { category: 'Food', subcategories: ['Groceries', 'Snacks'] },
  { category: 'Transport', subcategories: ['Gas'] },
];

describe('readCategorizeRequest', () => {
  it('trims, drops blanks and repeats, and rounds amounts', () => {
    const input = readCategorizeRequest({
      merchants: [{ merchant: ' Shell ', amounts: [4.4, -52.6, 'x'], bankCategory: 'Gas', yourPick: null }, 'Shell', ''],
      categories,
    });
    expect(input.merchants).toEqual([{ merchant: 'Shell', amounts: [4, 53], bankCategory: 'Gas', yourPick: null }]);
  });

  it('refuses a request with nothing to sort', () => {
    expect(() => readCategorizeRequest({ merchants: [], categories })).toThrow(/at least one merchant/);
    expect(() => readCategorizeRequest({ merchants: ['Kroger'], categories: [] })).toThrow(/at least one category/);
    expect(() => readCategorizeRequest(null)).toThrow(/Send merchants/);
  });

  it('puts every signal in the prompt', () => {
    const { merchants } = readCategorizeRequest({
      merchants: [{ merchant: 'Shell', amounts: [5, 50], bankCategory: 'Gas', yourPick: 'Transport › Gas' }],
      categories,
    });
    expect(categorizePrompt(merchants, categories)).toContain(
      '- Shell | amounts: $5, $50 | bank says: Gas | person picked before: Transport › Gas'
    );
  });
});

it('adds the person\'s sorting habits to the prompt', () => {
  const { merchants, examples } = readCategorizeRequest({
    merchants: ['Wendys'],
    categories,
    examples: [{ merchant: 'Chick-fil-A', choice: 'Food › Snacks' }, { merchant: '', choice: 'x' }],
  });
  expect(examples).toEqual([{ merchant: 'Chick-fil-A', choice: 'Food › Snacks' }]);
  expect(categorizePrompt(merchants, categories, examples)).toContain(
    'How this person sorted other merchants:\n- Chick-fil-A → Food › Snacks'
  );
});

describe('checkGuesses', () => {
  const merchants = ['Kroger', 'Shell', 'AMZN'].map((merchant) => ({
    merchant,
    amounts: [],
    bankCategory: null,
    yourPick: null,
  }));

  it('keeps known categories, fixes spelling and keeps a good split', () => {
    const guesses = checkGuesses(
      {
        guesses: [
          { merchant: 'kroger', splitAt: null, over: { category: 'food', subcategory: 'groceries', confidence: 'high' }, under: null },
          {
            merchant: 'Shell',
            splitAt: 14.6,
            over: { category: 'Transport', subcategory: 'Gas', confidence: 'high' },
            under: { category: 'Food', subcategory: 'Snacks', confidence: 'low' },
          },
          { merchant: 'AMZN', splitAt: null, over: { category: 'Shopping', subcategory: null, confidence: 'low' }, under: null },
        ],
      },
      merchants,
      categories
    );
    expect(guesses).toEqual([
      { merchant: 'Kroger', splitAt: null, over: { category: 'Food', subcategory: 'Groceries', confidence: 'high' }, under: null },
      {
        merchant: 'Shell',
        splitAt: 15,
        over: { category: 'Transport', subcategory: 'Gas', confidence: 'high' },
        under: { category: 'Food', subcategory: 'Snacks', confidence: 'low' },
      },
    ]);
  });

  it('drops a split whose lower part is not a known category', () => {
    const [guess] = checkGuesses(
      {
        guesses: [
          {
            merchant: 'Shell',
            splitAt: 15,
            over: { category: 'Transport', subcategory: 'Gas', confidence: 'high' },
            under: { category: 'Candy', subcategory: null, confidence: 'low' },
          },
        ],
      },
      merchants,
      categories
    );
    expect(guess).toMatchObject({ splitAt: null, under: null });
  });

  it('returns nothing for an answer of the wrong shape', () => {
    expect(checkGuesses('nope', merchants, categories)).toEqual([]);
  });
});
