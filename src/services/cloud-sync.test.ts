import {
  budgetIsBlank,
  canonicalJson,
  INSERT_APP_STATE,
  isUniqueViolation,
  planConflictResolution,
  planSyncAction,
  resolveSaveConflict,
  resultFromUpdate,
  SAVE_APP_STATE,
  versionFrom,
  type PlanSyncInput,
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

  test('key order is not a different plan', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
    expect(budgetIsBlank([])).toBe(true);
    expect(budgetIsBlank([0, 0])).toBe(true);
    expect(budgetIsBlank([0, 40])).toBe(false);
  });

  test('reads a numeric version and recognizes a unique-key race', () => {
    expect(versionFrom('3')).toBe(3);
    expect(isUniqueViolation(new Error('Uniqueness violation. duplicate key value violates unique constraint "user_app_state_pkey"'))).toBe(
      true
    );
    expect(isUniqueViolation(new Error('Could not save your plan.'))).toBe(false);
  });
});

const savedPlan = JSON.stringify({
  version: 1,
  prefs: { setupComplete: '2026-12-01T00:00:00.000Z', budgetStyle: 'envelope' },
  collections: {
    planLines: [{ id: 'Food::Groceries', amount: 400 }],
    transactions: [{ id: 'bank-1', source: 'bank', categorySource: 'user', category: 'Food', item: 'Kroger' }],
  },
});

const editedPlan = JSON.stringify({
  version: 1,
  prefs: { setupComplete: '2026-12-01T00:00:00.000Z', budgetStyle: 'envelope' },
  collections: {
    planLines: [{ id: 'Food::Groceries', amount: 450 }],
    transactions: [{ id: 'bank-1', source: 'bank', categorySource: 'user', category: 'Food', item: 'Kroger' }],
  },
});

const draftedPlan = JSON.stringify({
  version: 1,
  prefs: { setupComplete: '2026-12-01T00:00:00.000Z', budgetStyle: 'envelope' },
  collections: {
    planLines: [{ id: 'Food::Groceries', amount: 380 }],
    transactions: [{ id: 'bank-1', source: 'bank', categorySource: 'user', category: 'Food', item: 'Kroger' }],
  },
});

const otherDevicePlan = JSON.stringify({
  version: 1,
  prefs: { setupComplete: '2026-12-01T00:00:00.000Z', budgetStyle: 'envelope' },
  collections: {
    planLines: [{ id: 'Food::Groceries', amount: 500 }],
    transactions: [{ id: 'bank-1', source: 'bank', categorySource: 'user', category: 'Essentials', item: 'Kroger' }],
  },
});

const blankPlan = JSON.stringify({
  version: 1,
  prefs: { setupComplete: '2026-12-01T00:00:00.000Z', budgetStyle: null },
  collections: { planLines: [{ id: 'Food::Groceries', amount: 0 }], transactions: [] },
});

const merchantEdit = JSON.stringify({
  version: 1,
  prefs: { setupComplete: '2026-12-01T00:00:00.000Z', budgetStyle: 'envelope' },
  collections: {
    planLines: [{ id: 'Food::Groceries', amount: 400 }],
    transactions: [{ id: 'bank-1', source: 'bank', categorySource: 'user', category: 'Essentials', item: 'Kroger' }],
  },
});

function decision(overrides: Partial<PlanSyncInput> = {}): PlanSyncInput {
  return {
    localSnapshot: savedPlan,
    remoteSnapshot: savedPlan,
    baselineSnapshot: savedPlan,
    sameOwner: true,
    localUserEdited: false,
    localHasUserWork: true,
    remoteHasUserWork: true,
    remoteIsNewer: false,
    localBudgetBlank: false,
    ...overrides,
  };
}

describe('plan sync prompt', () => {
  test('a relaunch of the same plan does not ask and does not need a write', () => {
    // Clocks match after a successful save. The old check treated that as "push",
    // and the second launch write then lost the version check and opened the prompt.
    expect(planSyncAction(decision())).toBe('inSync');
    expect(planSyncAction(decision({ remoteIsNewer: false, sameOwner: true }))).toBe('inSync');
    expect(
      planSyncAction(
        decision({
          localSnapshot: JSON.stringify({ b: 1, a: 2 }),
          remoteSnapshot: JSON.stringify({ a: 2, b: 1 }),
          baselineSnapshot: null,
        })
      )
    ).toBe('inSync');
  });

  test('a missed version check on this phone\'s own duplicate write does not ask', () => {
    expect(
      resolveSaveConflict({
        localSnapshot: savedPlan,
        remoteSnapshot: savedPlan,
        baselineSnapshot: savedPlan,
        localUserEdited: false,
        localHasUserWork: true,
        remoteHasUserWork: true,
        localBudgetBlank: false,
      })
    ).toBe('adopt');
  });

  test('a derived budget draft is saved quietly when the account is still the last sync', () => {
    expect(
      planSyncAction(
        decision({
          localSnapshot: draftedPlan,
          remoteSnapshot: savedPlan,
          baselineSnapshot: savedPlan,
          localUserEdited: false,
        })
      )
    ).toBe('push');
    expect(
      resolveSaveConflict({
        localSnapshot: draftedPlan,
        remoteSnapshot: savedPlan,
        baselineSnapshot: savedPlan,
        localUserEdited: false,
        localHasUserWork: true,
        remoteHasUserWork: true,
        localBudgetBlank: false,
      })
    ).toBe('retry');
  });

  test('a derived draft does not win when the account changed, and it does not ask', () => {
    expect(
      planSyncAction(
        decision({
          localSnapshot: draftedPlan,
          remoteSnapshot: otherDevicePlan,
          baselineSnapshot: savedPlan,
          localUserEdited: false,
        })
      )
    ).toBe('restore');
  });

  test('without a recorded edit, a drifted cache restores the account instead of asking', () => {
    // Before a baseline exists, an auto-draft or category rebuild can make the
    // phone differ while the clocks still match. That used to upload the drift
    // or open the prompt. The account copy wins until a person actually edits.
    expect(
      planSyncAction(
        decision({
          localSnapshot: draftedPlan,
          remoteSnapshot: savedPlan,
          baselineSnapshot: null,
          localUserEdited: false,
          remoteIsNewer: false,
        })
      )
    ).toBe('restore');
  });

  test('a blank cache restores the saved plan instead of uploading the blank one', () => {
    // Equal clocks used to push. A $0 template (or a draft that had not run yet)
    // then replaced the account's budget.
    expect(
      planSyncAction(
        decision({
          localSnapshot: blankPlan,
          remoteSnapshot: savedPlan,
          baselineSnapshot: null,
          localBudgetBlank: true,
          localUserEdited: false,
          remoteIsNewer: false,
        })
      )
    ).toBe('restore');
  });

  test('a category rebuild that does not change the stored snapshot is not a conflict', () => {
    // Plaid-sourced bank rows are rebuilt on open and are not part of the snapshot.
    // User categories and merchant rules are. An unchanged snapshot stays in sync.
    expect(planSyncAction(decision({ localUserEdited: false }))).toBe('inSync');
  });

  test('an unsaved budget, category, or merchant edit is pushed when the account has not moved', () => {
    expect(
      planSyncAction(
        decision({
          localSnapshot: editedPlan,
          remoteSnapshot: savedPlan,
          baselineSnapshot: savedPlan,
          localUserEdited: true,
        })
      )
    ).toBe('push');
    expect(
      planSyncAction(
        decision({
          localSnapshot: merchantEdit,
          remoteSnapshot: savedPlan,
          baselineSnapshot: savedPlan,
          localUserEdited: true,
        })
      )
    ).toBe('push');
  });

  test('the prompt appears only when both sides have real edits since the last sync', () => {
    expect(
      planSyncAction(
        decision({
          localSnapshot: editedPlan,
          remoteSnapshot: otherDevicePlan,
          baselineSnapshot: savedPlan,
          localUserEdited: true,
        })
      )
    ).toBe('ask');
    expect(
      resolveSaveConflict({
        localSnapshot: editedPlan,
        remoteSnapshot: otherDevicePlan,
        baselineSnapshot: savedPlan,
        localUserEdited: true,
        localHasUserWork: true,
        remoteHasUserWork: true,
        localBudgetBlank: false,
      })
    ).toBe('ask');
  });

  test('a missing owner key on this phone does not ask when the cache matches the account', () => {
    expect(planSyncAction(decision({ sameOwner: false }))).toBe('inSync');
    expect(
      planSyncAction(
        decision({
          sameOwner: false,
          localSnapshot: editedPlan,
          remoteSnapshot: savedPlan,
          baselineSnapshot: savedPlan,
          localUserEdited: true,
        })
      )
    ).toBe('push');
  });

  test('signing a pre-sign-in plan into an empty account is a silent save', () => {
    expect(
      planSyncAction(
        decision({
          remoteSnapshot: null,
          baselineSnapshot: null,
          sameOwner: false,
          localHasUserWork: true,
          remoteHasUserWork: false,
          localUserEdited: true,
        })
      )
    ).toBe('push');
  });

  test('a pre-sign-in plan and a different saved plan still ask', () => {
    expect(
      planSyncAction(
        decision({
          localSnapshot: editedPlan,
          remoteSnapshot: savedPlan,
          baselineSnapshot: null,
          sameOwner: false,
          localUserEdited: true,
          remoteIsNewer: true,
        })
      )
    ).toBe('ask');
  });

  test('restart keeps a saved plan, and sign-out then sign-in restores the account copy', () => {
    expect(planSyncAction(decision())).toBe('inSync');
    const afterSignOut = planSyncAction(
      decision({
        localSnapshot: blankPlan,
        remoteSnapshot: editedPlan,
        baselineSnapshot: null,
        localHasUserWork: false,
        localBudgetBlank: true,
        localUserEdited: false,
        sameOwner: false,
      })
    );
    expect(afterSignOut).toBe('restore');
  });

  test('a newer server copy restores when this phone has no unsaved edit', () => {
    expect(
      planSyncAction(
        decision({
          localSnapshot: savedPlan,
          remoteSnapshot: otherDevicePlan,
          baselineSnapshot: null,
          localUserEdited: false,
          remoteIsNewer: true,
        })
      )
    ).toBe('restore');
  });

  test('zeroing the budget on purpose is an edit that saves', () => {
    expect(
      planSyncAction(
        decision({
          localSnapshot: blankPlan,
          remoteSnapshot: savedPlan,
          baselineSnapshot: savedPlan,
          localBudgetBlank: true,
          localUserEdited: true,
        })
      )
    ).toBe('push');
  });
});
