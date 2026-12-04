import { drainSync } from '@/services/sync-pages';

describe('drainSync', () => {
  test('adds every page until Plaid is caught up', async () => {
    const pages = [
      { added: 2, modified: 0, removed: 0, partial: true },
      { added: 1, modified: 1, removed: 0, partial: false },
    ];
    let calls = 0;
    const total = await drainSync(async () => {
      const page = pages[calls];
      calls += 1;
      return page;
    });
    expect(calls).toBe(2);
    expect(total).toMatchObject({ added: 3, modified: 1, removed: 0, partial: false });
  });
});