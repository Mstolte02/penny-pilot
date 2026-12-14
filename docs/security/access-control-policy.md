# Access Control Policy

**Owner:** Mark Stolte, Founder — markstolte02@gmail.com
**Last reviewed:** 2026-12-13
**Stage:** Pre-launch / active development

## Purpose

Defines who and what can access Penny Pilot's production systems and user data, and how
that access is enforced technically rather than only by policy.

## Two distinct access surfaces

Penny Pilot has two access surfaces that are easy to conflate and are deliberately kept
separate:

1. **End-user access to their own data** — enforced by the Hasura GraphQL engine in front
   of the database.
2. **Operator/admin access to the systems that run the app** — enforced by dashboard
   accounts at each vendor (GitHub, Nhost, Plaid, Apple, Google, Expo, Vercel, Anthropic).

### 1. End-user access (in-product)

The app reads and writes data only through Hasura GraphQL on Nhost. The app has no direct
Postgres connection. Each request carries the user's Nhost access token (a JWT signed with
RS256). Hasura checks the token and gives the request the `user` role and the user's id
as `X-Hasura-User-Id`. The permissions for each table are in
`nhost/metadata/databases/default/tables/`.

Every user-owned table (`profiles`, `setup_preferences`, `plaid_items`, `bank_accounts`,
`categories`, `subcategories`, `transactions`, `merchant_rules`, `budgets`, `budget_lines`,
`goals`, `forecast_snapshots`, `entitlements`, `user_consents`, `user_app_state`) has a
row filter of the form `user_id = X-Hasura-User-Id` (`id = X-Hasura-User-Id` on
`profiles`). This means:

- A user's session can read, change, or delete only rows where `user_id` is their own id.
  On insert, Hasura sets `user_id` from the session (a column preset). The client cannot
  choose it.
- Each role can use only the columns listed in its permission. A column that is not listed
  cannot be read or written.
- `plaid_items` is select-only for the `user` role. The `access_token_ciphertext` and
  `cursor` columns are not in its select columns. Only Nhost Functions insert, update, or
  delete Items.
- `entitlements` and `forecast_snapshots` are select-only for the `user` role, because
  the user must not edit entitlement state. `plan_tier` is not in the profile update
  columns.
- `user_consents` is insert and select only. Hasura sets `version` from a preset, and the
  database sets `created_at`. A user cannot change or delete a consent record.
- Intended state (the change is in progress on branch `fix/evaluation-findings`): the
  `user` role can read only its own `auth.users` row. The `user` role cannot insert or
  delete `transactions` or `bank_accounts`. On `transactions` it can update only the
  category and review columns (`category_id`, `subcategory_id`, `category_confidence`,
  `needs_review`). On `bank_accounts` it can update only the `hidden` flag. Plaid data in
  those tables (amounts, dates, balances, account details) changes only through Functions. TODO(owner): confirm these metadata changes are deployed before you sign an
  attestation that depends on them.
- Plaid access tokens are also encrypted (see [Encryption Standards](encryption-standards.md)).
  A row read with admin access still returns ciphertext, not a usable Plaid token.
- Postgres row level security is not the enforcement layer on Nhost. Hasura permissions
  are. The Hasura admin secret skips all permissions. Only Nhost Functions hold it (see
  below).

Nhost Functions (`functions/`) are the only server code. Each function that the app calls
checks the user's access token (`requireUser` in `functions/_shared/http.ts`) and uses
that user id in every query. `plaid-webhook` is called by Plaid. It checks the
`Plaid-Verification` signature before it does any work.

### 2. Operator/admin access (infrastructure)

| System | Current access holder(s) | Notes |
|---|---|---|
| GitHub org/repo (`Mstolte02/penny-pilot`) | Mark Stolte | Private repository. |
| Nhost project | Mark Stolte | Project owner. Can read and set secrets, run migrations, and query the database. The hosted Hasura console is off (`enableConsole = false` in `nhost/nhost.toml`, intended state on this branch). |
| Vercel project | Mark Stolte | Hosts the web app at `penny-pilot.net`. Holds only public `EXPO_PUBLIC_*` values. |
| Anthropic Console | Mark Stolte | Holds the API key for AI category guesses. |
| Plaid dashboard | Mark Stolte | Currently Sandbox environment only; production access will be requested from Plaid before real bank data is synced. |
| Apple Developer Program / App Store Connect | Mark Stolte | Controls the `com.pennypilot.finance` bundle ID and Sign in with Apple configuration. |
| Google Cloud Console (OAuth client) / Play Console | Mark Stolte | Controls the Google Sign-In OAuth client. |
| Expo/EAS account (`mstolte02s-team`) | Mark Stolte | Controls builds and OTA updates. |

Because there is currently one person, there is no separation-of-duties control between
"writes the code" and "approves the deploy" — that gap is acknowledged rather than papered
over, and is the first control introduced once a second person joins (see
[Employee Offboarding](employee-offboarding.md) for the mirrored onboarding/offboarding
checklist that will apply then).

## Principle of least privilege for future access

When Penny Pilot adds a second person (employee, contractor, or agency), the default grant
is the minimum needed for their function:

- Engineers: GitHub write access, the lowest Nhost role that lets them work, and
  Sandbox-only Plaid dashboard access. TODO(owner): confirm which Nhost member roles your
  plan offers before you add a second person.
- Support/operations (if ever added): no Nhost secret access, no Hasura console access,
  and no Plaid dashboard access.
- No one other than the founder holds the Plaid production secret, the Plaid
  token-encryption key, the Anthropic API key, or the Hasura admin secret without a
  documented, time-boxed reason.

## Admin secret and secret handling

- The app has no API key. The app finds the backend by its Nhost subdomain and region
  (`EXPO_PUBLIC_NHOST_SUBDOMAIN`, `EXPO_PUBLIC_NHOST_REGION`). These values are public.
  Each GraphQL request is allowed only by the user's access token and the Hasura
  permissions.
- The **Hasura admin secret** skips all Hasura permissions. Nhost creates it. Nhost Auth,
  Hasura, and Nhost Functions (as `NHOST_ADMIN_SECRET`) use it on the server only.
- The Plaid **client secret**, `PLAID_TOKEN_ENCRYPTION_KEY`, and `ANTHROPIC_API_KEY` are
  Nhost secrets. `nhost/nhost.toml` passes them to Functions only.
- None of these secrets is ever in an `EXPO_PUBLIC_*` variable, in the app bundle, in
  Vercel, or in git (`.env` is git-ignored; `.env.example` holds placeholders only).

## Review cadence

Access is reviewed whenever a person's role changes, whenever a vendor account is added or
removed, and at minimum annually as part of the [Risk Assessment Process](risk-assessment-process.md).
