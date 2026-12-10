/**
 * Optimistic concurrency for the one JSON plan stored in `user_app_state`.
 * `updated_at` is the server clock (which copy is newer on sign-in).
 * `version` is a monotonic counter the save must match, so a stale device
 * cannot overwrite a plan it has not read.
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

export type InitialSyncChoice = 'restore' | 'push' | 'ask';

/**
 * Which copy to keep when a phone signs in and both sides already have a plan.
 * A newer server timestamp restores. Replacing the account's plan on the web asks first.
 * A different account on the phone always asks. The version check happens on the write.
 */
export function initialSyncChoice(input: {
  localHasData: boolean;
  sameOwner: boolean;
  localSavedAt: string | null;
  remoteUpdatedAt: string;
  confirmOnWebPush: boolean;
}): InitialSyncChoice {
  if (!input.localHasData) return 'restore';
  if (!input.sameOwner) return 'ask';
  const remoteIsNewer = !input.localSavedAt || input.remoteUpdatedAt > input.localSavedAt;
  if (remoteIsNewer) return 'restore';
  return input.confirmOnWebPush ? 'ask' : 'push';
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
