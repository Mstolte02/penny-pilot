import {
  initialSyncChoice,
  INSERT_APP_STATE,
  isUniqueViolation,
  planConflictResolution,
  resultFromUpdate,
  SAVE_APP_STATE,
  versionFrom,
} from '@/services/cloud-sync';

describe('cloud sync concurrency', () => {
  test('the save mutation matches the version that was read and does not upsert over it', () => {
    expect(SAVE_APP_STATE).toContain('version: {_eq: $expectedVersion}');
    expect(SAVE_APP_STATE).not.toContain('on_conflict');
    expect(INSERT_APP_STATE).not.toContain('version:');
    expect(INSERT_APP_STATE).not.toContain('on_conflict');
  });

  test('a missed version check is a conflict, not a saved overwrite', () => {
    const current = { state: { plan: 'remote' }, updatedAt: '2026-12-10T00:00:00.000Z', version: 4 };
    expect(resultFromUpdate(0, undefined, current)).toEqual({ status: 'conflict', ...current });
    expect(resultFromUpdate(1, { updated_at: '2026-12-10T00:00:01.000Z', version: 5 }, current)).toEqual({
      status: 'saved',
      updatedAt: '2026-12-10T00:00:01.000Z',
      version: 5,
    });
    expect(resultFromUpdate(0, undefined, null)).toEqual({ status: 'missing' });
  });

  test('overwrite retries against the version just read, not the stale one', () => {
    const conflict = { state: { plan: 'remote' }, updatedAt: '2026-12-10T00:00:00.000Z', version: 7 };
    expect(planConflictResolution('push', conflict)).toEqual({ type: 'overwrite', expectedVersion: 7 });
    expect(planConflictResolution('restore', conflict)).toEqual({
      type: 'restore',
      version: 7,
      updatedAt: conflict.updatedAt,
      state: conflict.state,
    });
  });

  test('sign-in still prefers the newer server copy and asks before a web overwrite', () => {
    const remoteUpdatedAt = '2026-12-10T12:00:00.000Z';
    expect(
      initialSyncChoice({
        localHasData: false,
        sameOwner: true,
        localSavedAt: null,
        remoteUpdatedAt,
        confirmOnWebPush: true,
      })
    ).toBe('restore');
    expect(
      initialSyncChoice({
        localHasData: true,
        sameOwner: true,
        localSavedAt: '2026-12-09T12:00:00.000Z',
        remoteUpdatedAt,
        confirmOnWebPush: false,
      })
    ).toBe('restore');
    expect(
      initialSyncChoice({
        localHasData: true,
        sameOwner: true,
        localSavedAt: '2026-12-11T12:00:00.000Z',
        remoteUpdatedAt,
        confirmOnWebPush: false,
      })
    ).toBe('push');
    expect(
      initialSyncChoice({
        localHasData: true,
        sameOwner: true,
        localSavedAt: '2026-12-11T12:00:00.000Z',
        remoteUpdatedAt,
        confirmOnWebPush: true,
      })
    ).toBe('ask');
    expect(
      initialSyncChoice({
        localHasData: true,
        sameOwner: false,
        localSavedAt: '2026-12-11T12:00:00.000Z',
        remoteUpdatedAt,
        confirmOnWebPush: false,
      })
    ).toBe('ask');
  });

  test('reads a numeric version and recognizes a unique-key race', () => {
    expect(versionFrom('3')).toBe(3);
    expect(isUniqueViolation(new Error('Uniqueness violation. duplicate key value violates unique constraint "user_app_state_pkey"'))).toBe(
      true
    );
    expect(isUniqueViolation(new Error('Could not save your plan.'))).toBe(false);
  });
});
