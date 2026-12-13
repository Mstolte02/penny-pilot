/**
 * Optimistic concurrency for the one JSON plan stored in `user_app_state`.
 * The account row is the source of truth. The phone keeps a cache and the
 * snapshot it last synced (`baseline`). `version` is the counter a save must
 * match so a stale device cannot overwrite a plan it has not read.
 *
 * A conflict prompt is only for a real split: this phone has user edits since
 * the baseline, and the account has different edits too. A relaunch, a derived
 * budget draft, a category rebuild, or a second write of the same snapshot
 * does not ask. Signing a pre-sign-in plan into an empty account just saves.
 */

export type CloudCopy = {
  state: unknown;
  updatedAt: string;
  version: number;
};

export type SaveSuccess = { status: 'saved'; updatedAt: string; version: number };
export type SaveConflict = { status: 'conflict' } & CloudCopy;
export type SaveResult = SaveSuccess | SaveConflict;

export const LOAD_APP_STATE = `query State { user_app_state(limit: 1) { state updated_at version } }`;

/** Insert only. The trigger stamps version 1. There is no on_conflict overwrite. */
export const INSERT_APP_STATE = `
  mutation Insert($state: jsonb!) {
    insert_user_app_state_one(object: {state: $state}) {
      updated_at
      version
    }
  }
`;

/** Updates the row only when `version` is still the one this device read. */
export const SAVE_APP_STATE = `
  mutation Save($state: jsonb!, $expectedVersion: bigint!) {
    update_user_app_state(
      where: {version: {_eq: $expectedVersion}}
      _set: {state: $state}
    ) {
      affected_rows
      returning { updated_at version }
    }
  }
`;

export type PlanSyncAction = 'inSync' | 'restore' | 'push' | 'ask';

export type PlanSyncInput = {
  /** JSON snapshot of the phone's cache. */
  localSnapshot: string;
  /** JSON snapshot of the account row, or null when the account has none. */
  remoteSnapshot: string | null;
  /** JSON of the last snapshot this phone successfully synced, or null. */
  baselineSnapshot: string | null;
  /**
   * False when the cache was saved before this account signed in.
   * Ignored once a baseline exists: that baseline is this phone's last sync
   * with this account, which is a stronger signal than the owner key.
   */
  sameOwner: boolean;
  /** The person changed the plan, budget, categories, or merchant rules since the last sync. */
  localUserEdited: boolean;
  /** Setup, goals, a transaction they entered, a non-zero budget, or a customized life profile. */
  localHasUserWork: boolean;
  remoteHasUserWork: boolean;
  /**
   * Server `updated_at` is strictly newer than this phone's last save.
   * Used only when this phone has never stored a baseline.
   */
  remoteIsNewer: boolean;
  /** Every budget line is missing or $0. A blank cache must not replace a saved plan. */
  localBudgetBlank: boolean;
};

/** Stable JSON so key order alone is not a different plan. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => canonicalize(entry));
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return Object.fromEntries(entries.map(([key, entry]) => [key, canonicalize(entry)]));
  }
  return value ?? null;
}

function canonicalSnapshot(snapshot: string | null): string | null {
  if (snapshot == null) return null;
  return canonicalJson(JSON.parse(snapshot) as unknown);
}

/** The untouched $0 template, or no lines yet. */
export function budgetIsBlank(amounts: readonly number[]): boolean {
  return amounts.length === 0 || amounts.every((amount) => amount === 0);
}

/**
 * How to line this phone's cache up with the account.
 * `ask` is the only action that may show the "which plan?" prompt.
 */
export function planSyncAction(input: PlanSyncInput): PlanSyncAction {
  const localSnapshot = canonicalSnapshot(input.localSnapshot);
  const remoteSnapshot = canonicalSnapshot(input.remoteSnapshot);
  const baselineSnapshot = canonicalSnapshot(input.baselineSnapshot);
  if (localSnapshot == null) return remoteSnapshot ? 'restore' : 'inSync';

  // An empty account adopts the plan the person built before signing in. No prompt.
  if (!remoteSnapshot) return input.localHasUserWork ? 'push' : 'inSync';
  // Same plan, including a second write of it. Do not bump the version or ask.
  if (localSnapshot === remoteSnapshot) return 'inSync';

  // The $0 starter is not a budget they built. Never upload it over a saved plan.
  if (input.localBudgetBlank && !input.localUserEdited && input.remoteHasUserWork) return 'restore';
  if (!input.localHasUserWork) return 'restore';

  if (!baselineSnapshot) {
    if (!input.remoteHasUserWork) return 'push';
    // Two real plans that this phone has never synced. That is a genuine split.
    if (!input.sameOwner) return 'ask';
    // Same account, but both an unsaved edit and a newer server copy exist, and
    // this phone has no record of the shared snapshot. That is also a split.
    if (input.localUserEdited && input.remoteIsNewer) return 'ask';
    if (input.localUserEdited) return 'push';
    // No recorded edit. A draft, a category rebuild, or a stale cache must not
    // replace the account. The first launch after this check starts recording one.
    return 'restore';
  }

  const remoteChanged = remoteSnapshot !== baselineSnapshot;
  const localChanged = localSnapshot !== baselineSnapshot;

  if (!input.localUserEdited) {
    // Derived draft or category rebuild, or a cache that drifted without an edit.
    // Save the drift only while the account is still the copy this phone synced.
    if (!remoteChanged) return localChanged ? 'push' : 'inSync';
    return 'restore';
  }

  if (!remoteChanged || !input.remoteHasUserWork) return 'push';
  if (!localChanged) return 'restore';
  return 'ask';
}

export type SaveConflictResolution = 'adopt' | 'retry' | 'restore' | 'ask';

/**
 * A save lost the version check. That is often this phone writing twice, or a
 * derived refresh, not two people editing. `ask` is the only resolution that
 * shows the prompt.
 */
export function resolveSaveConflict(input: {
  localSnapshot: string;
  remoteSnapshot: string;
  baselineSnapshot: string | null;
  localUserEdited: boolean;
  localHasUserWork: boolean;
  remoteHasUserWork: boolean;
  localBudgetBlank: boolean;
}): SaveConflictResolution {
  const action = planSyncAction({
    localSnapshot: input.localSnapshot,
    remoteSnapshot: input.remoteSnapshot,
    baselineSnapshot: input.baselineSnapshot,
    sameOwner: true,
    localUserEdited: input.localUserEdited,
    localHasUserWork: input.localHasUserWork,
    remoteHasUserWork: input.remoteHasUserWork,
    // The row moved, which is why the version check failed. Without a baseline
    // that still counts as "the server changed."
    remoteIsNewer: true,
    localBudgetBlank: input.localBudgetBlank,
  });
  if (action === 'inSync') return 'adopt';
  if (action === 'push') return 'retry';
  if (action === 'restore') return 'restore';
  return 'ask';
}

export function versionFrom(value: unknown): number {
  const version = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(version)) {
    throw new Error('The saved plan is missing a version. Apply the latest Nhost migration.');
  }
  return version;
}

export function isUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /uniqueness violation|duplicate key|user_app_state_pkey|constraint-violation/i.test(message);
}

/**
 * `affected_rows` 0 means the version changed (or the row is gone). That is a conflict,
 * not a successful overwrite. `current` is the row read after the missed update.
 */
export function resultFromUpdate(
  affectedRows: number,
  returning: { updated_at: string; version: unknown } | undefined,
  current: CloudCopy | null
): SaveResult | { status: 'missing' } {
  if (affectedRows === 1 && returning) {
    return {
      status: 'saved',
      updatedAt: returning.updated_at,
      version: versionFrom(returning.version),
    };
  }
  if (!current) return { status: 'missing' };
  return {
    status: 'conflict',
    state: current.state,
    updatedAt: current.updatedAt,
    version: current.version,
  };
}

export type ConflictAction =
  | { type: 'restore'; version: number; updatedAt: string; state: unknown }
  | { type: 'overwrite'; expectedVersion: number };

/** After the person chooses, restore their account's plan or retry against the version just read. */
export function planConflictResolution(
  choice: 'restore' | 'push',
  conflict: CloudCopy
): ConflictAction {
  if (choice === 'restore') {
    return {
      type: 'restore',
      version: conflict.version,
      updatedAt: conflict.updatedAt,
      state: conflict.state,
    };
  }
  return { type: 'overwrite', expectedVersion: conflict.version };
}
