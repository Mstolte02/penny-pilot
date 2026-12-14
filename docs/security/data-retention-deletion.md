# Data Retention & Deletion Policy

**Owner:** Mark Stolte, Founder — markstolte02@gmail.com
**Last reviewed:** 2026-12-13
**Stage:** Pre-launch / active development

## Purpose

Defines how long Penny Pilot keeps each kind of data, how it is deleted, and the timelines
for honoring deletion requests. This satisfies the Plaid remediation item "implemented a
data deletion and retention policy" and is the operational companion to the deletion
commitments in the [Privacy Policy](../privacy-policy.md) and the tiers in
[Data Classification & Handling](data-classification-handling.md).

## Guiding principle

Penny Pilot retains the **minimum data needed to provide the app**, for **only as long as
the account that owns it exists**, and gives users a **self-service way to delete
everything**. There is no secondary use (no ad profiles, no model training, no data sales),
so there is no reason to retain data beyond the account's life.

## Retention schedule

| Data | Where it lives | Retention | Deletion trigger |
|---|---|---|---|
| On-device data (no account): transactions, budgets, goals, imports | The device only | Until the user erases it or removes the app | "Erase and start fresh" (`src/app/auth.tsx`) or app deletion — immediate |
| Sign-in identity (user id, email, display name, linked Apple/Google id) | Nhost Auth `auth.users` | Life of the account | Account deletion |
| Profile (email, display name, user id) | Nhost Postgres `profiles` | Life of the account | Account deletion (cascade from `auth.users`) |
| Financial records: transactions, accounts, categories, budgets, goals, merchant rules, forecasts, saved app state | Nhost Postgres (user-owned tables) | Life of the account | Account deletion (cascade) |
| Plaid Item + encrypted access token | Nhost Postgres `plaid_items` | Until the bank is disconnected or the account is deleted | Disconnect request, or account deletion — token also revoked at Plaid |
| Consent records | Nhost Postgres `user_consents` | Life of the account (immutable audit trail while it exists) | Account deletion (cascade) |
| Auth session tokens | Device Keychain/Keystore (phone); `localStorage` (web) | Until sign-out or session expiry (refresh token: 30 days) | Sign-out, account deletion |
| Merchant data sent for AI category guesses | Anthropic API (in transit to the `categorize-merchants` function) | Penny Pilot keeps only the returned guess, in the user's own data | TODO(owner): confirm Anthropic's API retention period and record it here |
| Backend logs / operational telemetry | Nhost platform defaults | Per Nhost's retention | Aged out by the platform. TODO(owner): confirm the Nhost log retention period for the current plan |

Penny Pilot keeps **no independent backups outside Nhost**. TODO(owner): confirm whether
the current Nhost plan takes database backups, and for how long Nhost keeps them (see
[Business Continuity & Disaster Recovery](business-continuity-disaster-recovery.md)).
Deleted data ages out of any Nhost backup on Nhost's schedule. Penny Pilot does not
archive it separately.

## How deletion works

### Self-service, in-app (primary path)

- **On-device data:** Settings → *Start fresh* → "Erase and start fresh" clears all locally
  stored data immediately.
- **Full account deletion:** Settings (the gear icon, or the flight bag menu) → *Delete
  account* → "Delete my account" (visible when signed in). The app calls the
  `delete-account` Nhost Function (`functions/delete-account.ts`). The function:
  1. Checks the caller's access token. It acts only on that user's id.
  2. Revokes every connected Plaid Item at Plaid (`/item/remove`), so no further bank data
     can be pulled. When Plaid confirms that an Item is closed, the function deletes that
     Item's row. An Item that Plaid no longer knows counts as closed. If Plaid cannot close
     an Item, the function stops before step 3, and the account stays. The user sees which
     banks closed and is asked to try again. A second run continues from where the first
     stopped (`functions/_shared/disconnect.ts`, in progress on this branch).
  3. Deletes the user's `auth.users` row with the Hasura `deleteUser` mutation and the
     admin secret. `profiles.id` references `auth.users(id)` with `ON DELETE CASCADE`.
     Every user-owned table references `profiles(id)` with `ON DELETE CASCADE`. So the
     delete **cascades** through `profiles` to `setup_preferences`, `plaid_items`,
     `bank_accounts`, `transactions`, `categories`, `subcategories`, `merchant_rules`,
     `budgets`, `budget_lines`, `goals`, `forecast_snapshots`, `entitlements`,
     `user_consents`, and `user_app_state`
     (`nhost/migrations/default/1733356800000_penny_pilot_schema/up.sql`).
  Then the app removes the stored session and clears the data on the device.
  This is effectively immediate. Any copy in a Nhost backup ages out on the platform
  schedule.

### By request (fallback)

- Users can also email **markstolte02@gmail.com** from their account address to request
  deletion, or use [Plaid Portal](https://my.plaid.com) to revoke Penny Pilot's bank
  connection directly.

## Service-level timelines

| Request | Target |
|---|---|
| In-app account deletion | Immediate (synchronous). Plaid revocation runs first, in the same call. If a bank cannot be closed, the account is not deleted and the user tries again. |
| Emailed deletion request | Acknowledged within 7 days, completed within **30 days** |
| Bank-disconnect request | Completed within 7 days (or immediately via Plaid Portal) |

## Retention exceptions

The only reason data would be retained past a deletion request is a specific legal
obligation (e.g., a preservation order). None exist as of the review date above. Any such
exception would be documented, time-boxed, and limited to the specific records named, per
the [Information Security Policy](information-security-policy.md#exceptions).

## Review

This policy is reviewed whenever the data model changes materially (a new table, a new
vendor, a new data use) and at minimum annually via the
[Risk Assessment Process](risk-assessment-process.md).
