import type { SyncPage } from '@/services/sync-pages';

/**
 * Waits between history pulls after a bank is linked.
 * The first call is immediate. Later calls keep going until Plaid says the
 * historical update is complete, not until the first page of recent transactions arrives.
 * About 84 seconds in total. After that the app keeps checking in the background.
 */
export const HISTORY_PULL_WAITS_MS = [0, 4_000, 8_000, 12_000, 20_000, 20_000, 20_000];

export const HISTORY_PENDING_KEY = 'penny:historyPending';
export const HISTORY_PENDING_UNTIL_KEY = 'penny:historyPendingUntil';
/** Stop the aggressive foreground retry a day after the link, and fall back to the normal sync interval. */
export const HISTORY_PENDING_WINDOW_MS = 24 * 60 * 60 * 1000;

const INCOMPLETE_STATUSES = new Set([
  'NOT_READY',
  'INITIAL_UPDATE_COMPLETE',
  'TRANSACTIONS_UPDATE_STATUS_UNKNOWN',
]);

export function shouldForceHistorySync(input: {
  pending: boolean;
  pendingUntil: number | null;
  now: number;
  stale: boolean;
}) {
  if (input.stale) return true;
  if (!input.pending) return false;
  if (input.pendingUntil == null) return true;
  return input.now < input.pendingUntil;
}

/**
 * Pulls until Plaid reports the historical update is in, paging immediately when a
 * response is only partial. Stops early once history is complete, even if the first
 * response already contained recent transactions.
 */
export async function pullUntilHistoryReady(
  sync: () => Promise<SyncPage>,
  options?: { waits?: number[]; sleep?: (ms: number) => Promise<void> }
): Promise<SyncPage> {
  const waits = options?.waits ?? HISTORY_PULL_WAITS_MS;
  const sleep = options?.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const total: SyncPage = {
    added: 0,
    modified: 0,
    removed: 0,
    partial: false,
    historicalComplete: false,
    failures: [],
  };

  for (let attempt = 0; attempt < waits.length; attempt += 1) {
    if (attempt > 0) {
      const wait = total.partial ? 0 : waits[attempt];
      if (wait > 0) await sleep(wait);
    }
    const page = await sync();
    total.added += page.added;
    total.modified += page.modified;
    total.removed += page.removed;
    total.partial = page.partial === true;
    total.historicalComplete = page.historicalComplete === true;
    total.updateStatus = page.updateStatus;
    if (page.failures?.length) total.failures = [...(total.failures ?? []), ...page.failures];
    if ((total.historicalComplete && !total.partial) || attempt === waits.length - 1) return total;
  }

  return total;
}

function utcDay(isoDate: string) {
  const [year, month, day] = isoDate.slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return null;
  return Date.UTC(year, month - 1, day);
}

/**
 * What to tell someone about a connection that does not yet have a long window.
 * `days_requested` is fixed when the Item is created, so a short completed pull
 * needs a fresh link. An unfinished pull should be synced again, not re-linked.
 */
export function shortHistoryNote(input: {
  oldestDate: string | null;
  statuses: (string | null | undefined)[];
  daysRequested: (number | null | undefined)[];
  today: string;
}): string | null {
  if (input.statuses.some((status) => status && INCOMPLETE_STATUSES.has(status))) {
    return 'Penny is still pulling older transactions from your bank. Sync now checks again, and Penny also checks when you open the app.';
  }
  const canExtend =
    input.daysRequested.length === 0 ||
    input.daysRequested.some((days) => days == null || days < 700);
  if (!canExtend || !input.oldestDate) return null;
  const oldest = utcDay(input.oldestDate);
  const today = utcDay(input.today);
  if (oldest == null || today == null) return null;
  const ageDays = Math.round((today - oldest) / 86_400_000);
  if (ageDays >= 300) return null;
  return 'This connection was created with a shorter history window, so older months are not available from Plaid. Disconnect this bank and connect it again to request up to 24 months. Sync now pulls whatever Plaid already has, without reconnecting.';
}
