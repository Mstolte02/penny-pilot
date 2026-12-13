import { pullUntilHistoryReady, shortHistoryNote, shouldForceHistorySync } from '@/services/history-sync';
import type { SyncPage } from '@/services/sync-pages';

const page = (patch: Partial<SyncPage>): SyncPage => ({
  added: 0,
  modified: 0,
  removed: 0,
  partial: false,
  historicalComplete: false,
  ...patch,
});

describe('history backfill', () => {
  test('keeps pulling after the first recent transactions until the historical update is in', async () => {
    const pages = [
      page({ added: 40, historicalComplete: false, updateStatus: 'INITIAL_UPDATE_COMPLETE' }),
      page({ added: 400, historicalComplete: true, updateStatus: 'HISTORICAL_UPDATE_COMPLETE' }),
    ];
    const waits: number[] = [];
    let calls = 0;
    const total = await pullUntilHistoryReady(
      async () => {
        const next = pages[calls];
        calls += 1;
        return next;
      },
      {
        waits: [0, 5000, 5000],
        sleep: async (ms) => {
          waits.push(ms);
        },
      }
    );
    expect(calls).toBe(2);
    expect(waits).toEqual([5000]);
    expect(total.added).toBe(440);
    expect(total.historicalComplete).toBe(true);
  });

  test('stops on the first response when Plaid already finished history', async () => {
    let calls = 0;
    const total = await pullUntilHistoryReady(
      async () => {
        calls += 1;
        return page({ added: 12, historicalComplete: true });
      },
      { waits: [0, 5000], sleep: async () => undefined }
    );
    expect(calls).toBe(1);
    expect(total.added).toBe(12);
    expect(total.historicalComplete).toBe(true);
  });

  test('a partial page is fetched again without waiting out the history delay', async () => {
    const waits: number[] = [];
    const pages = [
      page({ added: 100, partial: true, historicalComplete: false }),
      page({ added: 20, partial: false, historicalComplete: true }),
    ];
    let calls = 0;
    await pullUntilHistoryReady(
      async () => {
        const next = pages[calls];
        calls += 1;
        return next;
      },
      {
        waits: [0, 9000],
        sleep: async (ms) => {
          waits.push(ms);
        },
      }
    );
    expect(calls).toBe(2);
    expect(waits).toEqual([]);
  });

  test('an open app keeps syncing while history is pending, then returns to the normal interval', () => {
    expect(
      shouldForceHistorySync({ pending: true, pendingUntil: 2_000, now: 1_000, stale: false })
    ).toBe(true);
    expect(
      shouldForceHistorySync({ pending: true, pendingUntil: 2_000, now: 3_000, stale: false })
    ).toBe(false);
    expect(
      shouldForceHistorySync({ pending: false, pendingUntil: null, now: 3_000, stale: true })
    ).toBe(true);
  });

  test('a finished short window asks for a new link, and an unfinished pull asks to sync again', () => {
    expect(
      shortHistoryNote({
        oldestDate: '2026-11-02',
        statuses: [null],
        daysRequested: [null],
        today: '2026-12-13',
      })
    ).toMatch(/Disconnect this bank/);
    expect(
      shortHistoryNote({
        oldestDate: '2026-11-02',
        statuses: ['INITIAL_UPDATE_COMPLETE'],
        daysRequested: [365],
        today: '2026-12-13',
      })
    ).toMatch(/still pulling/);
    expect(
      shortHistoryNote({
        oldestDate: '2025-12-01',
        statuses: ['HISTORICAL_UPDATE_COMPLETE'],
        daysRequested: [730],
        today: '2026-12-13',
      })
    ).toBeNull();
  });
});
