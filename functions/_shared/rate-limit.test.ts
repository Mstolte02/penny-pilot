import { CATEGORIZE_LIMIT, overLimit, windowStarts } from './rate-limit';

describe('AI sorting rate limit', () => {
  test('windows start on the UTC hour and day', () => {
    expect(windowStarts(new Date('2026-12-13T15:42:10.123Z'))).toEqual({
      hour: '2026-12-13T15:00:00.000Z',
      day: '2026-12-13T00:00:00.000Z',
    });
  });

  test('a big first batch review fits; a runaway loop does not', () => {
    // 2,000 merchants at 12 per call.
    const firstReview = Math.ceil(2000 / 12);
    expect(overLimit(CATEGORIZE_LIMIT, firstReview, firstReview)).toBe(false);
    expect(overLimit(CATEGORIZE_LIMIT, CATEGORIZE_LIMIT.hourly + 1, 10)).toBe(true);
    expect(overLimit(CATEGORIZE_LIMIT, 10, CATEGORIZE_LIMIT.daily + 1)).toBe(true);
  });
});
