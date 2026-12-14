import { failureFor } from '../plaid-sync-transactions';
import { PlaidError } from './plaid';
import {
  buildApplyRequests,
  claimItem,
  claimItemWithWait,
  MUTATION_DURING_PAGINATION,
  pendingPairs,
  pendingRenames,
  pullChanges,
  SYNCED_ROW_NEEDS_REVIEW,
  TRANSACTION_UPDATE_COLUMNS,
  type Graphql,
  type PlaidTransaction,
  type SyncResponse,
} from './transactions-sync';

function tx(id: string, patch: Partial<PlaidTransaction> = {}): PlaidTransaction {
  return {
    account_id: 'acc-1',
    amount: 10,
    category: null,
    date: '2026-12-01',
    merchant_name: 'Kroger',
    name: 'KROGER',
    pending: false,
    transaction_id: id,
    ...patch,
  };
}

function page(patch: Partial<SyncResponse>): SyncResponse {
  return { accounts: [], added: [], modified: [], removed: [], next_cursor: 'c', has_more: false, ...patch };
}

describe('Plaid synced transaction review', () => {
  test('the server row does not enter the server queue, and a re-sync does not clear a finished review', () => {
    expect(SYNCED_ROW_NEEDS_REVIEW).toBe(false);
    expect(TRANSACTION_UPDATE_COLUMNS).not.toContain('needs_review');
    expect(TRANSACTION_UPDATE_COLUMNS).not.toContain('category_id');
  });
});

describe('pullChanges', () => {
  test('collects every page before returning, later pages winning', async () => {
    const pages: Record<string, SyncResponse> = {
      start: page({ added: [tx('a'), tx('p', { pending: true })], next_cursor: 'c1', has_more: true }),
      c1: page({ modified: [tx('a', { amount: 12 })], removed: [{ transaction_id: 'p' }], next_cursor: 'c2' }),
    };
    const pull = await pullChanges(async (cursor) => pages[cursor], 'start', 'start', () => false);
    expect(pull.nextCursor).toBe('c2');
    expect(pull.hasMore).toBe(false);
    expect([...pull.upserts.keys()]).toEqual(['a']);
    expect(pull.upserts.get('a')?.amount).toBe(12);
    expect([...pull.removed]).toEqual(['p']);
  });

  test('a row removed and then added again ends up added', async () => {
    const pages: Record<string, SyncResponse> = {
      s: page({ removed: [{ transaction_id: 'x' }], next_cursor: 'c1', has_more: true }),
      c1: page({ added: [tx('x')], next_cursor: 'c2' }),
    };
    const pull = await pullChanges(async (cursor) => pages[cursor], 's', 's', () => false);
    expect(pull.upserts.has('x')).toBe(true);
    expect(pull.removed.has('x')).toBe(false);
  });

  test('on a mutation during pagination it drops what it read and restarts from the start cursor', async () => {
    const calls: string[] = [];
    let failed = false;
    const fetchPage = async (cursor: string) => {
      calls.push(cursor);
      if (cursor === 'mid' && !failed) {
        failed = true;
        throw new PlaidError('changed', MUTATION_DURING_PAGINATION, 'TRANSACTIONS_ERROR');
      }
      if (cursor === 'base') return page({ added: [tx('fresh')], next_cursor: 'mid', has_more: true });
      if (cursor === 'mid') return page({ added: [tx('after')], next_cursor: 'end' });
      // Only reached from 'mid' before the restart.
      return page({ added: [tx('stale')], next_cursor: 'mid', has_more: true });
    };
    // An earlier request stopped at 'resume'; the pagination began at 'base'.
    const pull = await pullChanges(fetchPage, 'resume', 'base', () => false);
    expect(calls).toEqual(['resume', 'mid', 'base', 'mid']);
    expect([...pull.upserts.keys()].sort()).toEqual(['after', 'fresh']);
    expect(pull.restarts).toBe(1);
    expect(pull.nextCursor).toBe('end');
  });

  test('stops when the time budget is spent and reports more to come', async () => {
    const fetchPage = jest.fn(async () => page({ added: [tx('a')], next_cursor: 'next', has_more: true }));
    const pull = await pullChanges(fetchPage, '', '', () => true);
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(pull.hasMore).toBe(true);
    expect(pull.nextCursor).toBe('next');
  });

  test('other Plaid errors are not retried', async () => {
    const fetchPage = jest.fn(async () => {
      throw new PlaidError('gone', 'ITEM_NOT_FOUND', 'ITEM_ERROR');
    });
    await expect(pullChanges(fetchPage, '', '', () => false)).rejects.toBeInstanceOf(PlaidError);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });
});

describe('pending to posted', () => {
  test('moves the stored pending row onto the posted id once', () => {
    const pairs = pendingPairs([
      tx('posted-1', { pending_transaction_id: 'pending-1' }),
      tx('posted-2', { pending_transaction_id: 'pending-2' }),
      tx('pending-3', { pending: true }),
      tx('posted-4', { pending_transaction_id: 'pending-4' }),
    ]);
    expect(pairs).toEqual([
      ['pending-1', 'posted-1'],
      ['pending-2', 'posted-2'],
      ['pending-4', 'posted-4'],
    ]);
    // pending-2 was never stored; posted-4 is already stored (a replayed page).
    const stored = new Set(['pending-1', 'pending-4', 'posted-4']);
    expect(pendingRenames(pairs, stored)).toEqual([{ from: 'pending-1', to: 'posted-1' }]);
  });
});

describe('buildApplyRequests', () => {
  const base = {
    userId: 'u1',
    itemId: 'item-1',
    lockId: 'lock-1',
    itemSet: { cursor: 'c2' },
  };

  test('one request holds renames, rows, deletes and the cursor', () => {
    const requests = buildApplyRequests({
      ...base,
      rows: [{ provider_transaction_id: 'a' }],
      renames: [{ from: 'p', to: 'a' }],
      removedIds: ['p', 'x'],
    });
    expect(requests).toHaveLength(1);
    const [only] = requests;
    const order = ['update_transactions_many', 'insert_transactions', 'delete_transactions', 'update_plaid_items'].map(
      (field) => only.query.indexOf(field)
    );
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(only.query).toContain('sync_lock_id: {_eq: $lockId}');
    expect(only.variables.removed).toEqual(['p', 'x']);
  });

  test('large pulls are split, and the cursor goes only with the last chunk', () => {
    const rows = Array.from({ length: 1200 }, (_, index) => ({ provider_transaction_id: `t${index}` }));
    const requests = buildApplyRequests({ ...base, rows, renames: [{ from: 'p', to: 't1' }], removedIds: [] });
    expect(requests).toHaveLength(3);
    expect(requests[0].query).toContain('update_transactions_many');
    expect(requests[1].query).not.toContain('update_transactions_many');
    expect(requests[0].query).not.toContain('update_plaid_items');
    expect(requests[1].query).not.toContain('update_plaid_items');
    expect(requests[2].query).toContain('update_plaid_items');
    expect((requests[2].variables.rows as unknown[]).length).toBe(200);
  });

  test('a pull with no rows still saves the cursor', () => {
    const requests = buildApplyRequests({ ...base, rows: [], renames: [], removedIds: [] });
    expect(requests).toHaveLength(1);
    expect(requests[0].query).toContain('update_plaid_items');
    expect(requests[0].query).not.toContain('insert_transactions');
  });
});

describe('per-Item sync claim', () => {
  test('a second sync does not get the Item while the first holds it', async () => {
    let holder: string | null = null;
    const gql = (async (_query: string, variables?: Record<string, unknown>) => {
      if (holder === null) {
        holder = variables?.lockId as string;
        return { update_plaid_items: { returning: [{ id: 'item-1', cursor: 'c' }] } };
      }
      return { update_plaid_items: { returning: [] } };
    }) as Graphql;
    expect(await claimItem(gql, 'item-1', 'first')).toMatchObject({ id: 'item-1' });
    expect(await claimItem(gql, 'item-1', 'second')).toBeNull();
    expect(holder).toBe('first');
  });

  test('the claim asks for a free or stale lock', async () => {
    const gql = jest.fn(async () => ({ update_plaid_items: { returning: [] } }));
    await claimItem(gql as unknown as Graphql, 'item-1', 'lock', Date.parse('2026-12-01T00:00:30Z'));
    const [query, variables] = gql.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(query).toContain('sync_started_at: {_is_null: true}');
    expect(variables.staleBefore).toBe('2026-12-01T00:00:00.000Z');
  });

  test('waits for a running sync, then gives up', async () => {
    let tries = 0;
    const gql = (async () => {
      tries += 1;
      return { update_plaid_items: { returning: tries === 3 ? [{ id: 'item-1' }] : [] } };
    }) as Graphql;
    const sleep = jest.fn(async () => undefined);
    await expect(claimItemWithWait(gql, 'item-1', 'lock', Date.now() + 60_000, sleep)).resolves.toMatchObject({
      id: 'item-1',
    });
    expect(sleep).toHaveBeenCalledTimes(2);

    const busy = (async () => ({ update_plaid_items: { returning: [] } })) as Graphql;
    await expect(claimItemWithWait(busy, 'item-1', 'lock', Date.now(), sleep)).resolves.toBeNull();
  });
});

describe('sync failure status', () => {
  test('ITEM_NOT_FOUND says the bank is gone and must be connected again', () => {
    const failure = failureFor(new PlaidError('gone', 'ITEM_NOT_FOUND', 'ITEM_ERROR'), 'Chase');
    expect(failure.status).toBe('needs-reconnect');
    expect(failure.code).toBe('ITEM_NOT_FOUND');
    expect(failure.message).toMatch(/Disconnect/);
  });

  test('a login problem asks for Reconnect', () => {
    const failure = failureFor(new PlaidError('login', 'ITEM_LOGIN_REQUIRED', 'ITEM_ERROR'), 'Chase');
    expect(failure).toMatchObject({ status: 'needs-reconnect', code: 'ITEM_LOGIN_REQUIRED', relogin: true });
  });

  test('anything else is a plain error', () => {
    expect(failureFor(new Error('boom'), 'Chase')).toMatchObject({ status: 'error', code: null, relogin: false });
  });
});
