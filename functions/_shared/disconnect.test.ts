import { disconnectAllItems, type DisconnectDeps } from './disconnect';

const items = [
  { id: 'r1', access_token_ciphertext: 'tok-1', institution_name: 'Chase' },
  { id: 'r2', access_token_ciphertext: 'tok-2', institution_name: 'Ally' },
  { id: 'r3', access_token_ciphertext: 'broken', institution_name: 'Old Bank' },
];

function deps(failRemoveFor: string[] = []) {
  const dropped: string[] = [];
  const removed: string[] = [];
  const value: DisconnectDeps = {
    decrypt: async (ciphertext) => {
      if (ciphertext === 'broken') throw new Error('bad tag');
      return `access-${ciphertext}`;
    },
    remove: async (token) => {
      if (failRemoveFor.includes(token)) throw new Error('Plaid down');
      removed.push(token);
    },
    dropRow: async (_userId, itemId) => {
      dropped.push(itemId);
    },
  };
  return { value, dropped, removed };
}

describe('disconnectAllItems', () => {
  beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  test('deletes each row right after its Plaid Item closes and reports the ones that did not', async () => {
    const { value, dropped, removed } = deps(['access-tok-2']);
    const result = await disconnectAllItems('u1', items, value);
    expect(removed).toEqual(['access-tok-1']);
    // Ally stays so a retry can close it. Old Bank's token can never be used, so its row goes.
    expect(dropped.sort()).toEqual(['r1', 'r3']);
    expect(result.removed.sort()).toEqual(['Chase', 'Old Bank']);
    expect(result.failed).toEqual(['Ally']);
  });

  test('a retry finishes the job', async () => {
    const { value, dropped } = deps();
    const result = await disconnectAllItems('u1', [items[1]], value);
    expect(dropped).toEqual(['r2']);
    expect(result.failed).toEqual([]);
  });
});
