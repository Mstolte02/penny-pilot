# Data Classification & Handling

**Owner:** Mark Stolte, Founder — markstolte02@gmail.com
**Last reviewed:** 2026-12-13
**Stage:** Pre-launch / active development

## Purpose

Defines the sensitivity tiers Penny Pilot uses for its data, maps the data the app actually
stores today into those tiers, and states the handling rule for each tier.

## Tiers

| Tier | Definition |
|---|---|
| **Restricted** | Data that would let someone access a user's money or impersonate them if exposed. Highest protection. |
| **Confidential** | Personal or financial data specific to a user, not directly usable to move money, but still private. |
| **Internal** | Operational data about the app itself, not tied to an identifiable user in a sensitive way. |
| **Public** | Anything intended for public consumption (marketing copy, App Store listing). |

## Data map

| Data | Tier | Where it lives | Notes |
|---|---|---|---|
| Plaid access tokens | **Restricted** | `plaid_items.access_token_ciphertext` (Nhost Postgres) | Application-layer AES-256-GCM encrypted; see [Encryption Standards](encryption-standards.md). Never sent to the client. The Hasura `user` role cannot read this column. |
| Nhost session tokens | **Restricted** | Device secure storage (Keychain/Keystore via `expo-secure-store`); `localStorage` on web | Grants API access as the user; treated like a credential. Access token expires after 15 minutes, refresh token after 30 days. |
| Server secrets (Plaid secret, token-encryption key, Anthropic API key, Hasura admin secret) | **Restricted** | Nhost secrets, passed only to Nhost Functions | Never in the app, in Vercel, or in git. |
| Bank account numbers/routing | **Restricted** | Not stored by Penny Pilot at all | Plaid Link collects bank credentials directly with the institution; Penny Pilot never receives or stores raw account/routing numbers or bank login credentials. |
| Bank account balances, mask, institution name | **Confidential** | `bank_accounts` table | Needed for the product's core budgeting/forecasting features. |
| Transaction detail (merchant, amount, date, category) | **Confidential** | `transactions` for bank sync, and `user_app_state` plus the device cache for the plan. A CSV import is parsed on the device and then saved to the account. `mock` is a local developer mode, not a release build. | The core financial data of the product. Sign-in is required before use. |
| User email, display name | **Confidential** | `profiles` table (populated from the OAuth provider) | Minimal — Penny Pilot does not request additional profile scopes beyond what Apple/Google provide by default. |
| Merchant categorization rules, budget/goal configuration | **Confidential** | `merchant_rules`, `budgets`, `budget_lines`, `goals` tables | Reveals spending habits and financial goals even without raw transactions. |
| Locally-imported CSV/XLS bank exports (no-link path) | **Confidential** | Parsed on-device (`src/services/csv-import.ts`); persisted locally, and in `user_app_state` when the user is signed in to `nhost` mode | Chosen by users who don't want to link a bank account at all; handling should be at least as protective as synced data, not less. |
| Merchant names, rounded amounts, bank category, prior pick, category list, and up to 40 sorting examples sent for AI category guesses | **Confidential** | Sent by the `categorize-merchants` Nhost Function to Anthropic's API; the guess is saved on the device | No dates, account details, names, email addresses, or user ids are in the prompt. Anthropic's retention of the request is not recorded here. See [Vendor Risk Management](vendor-risk-management.md). |
| Aggregated/anonymized categorization patterns | **Internal** | Not currently collected | `docs/technical-architecture.md` lists this as an open question. Until a specific anonymization approach and disclosure are defined and shipped, no cross-user learning happens, and none should. |
| App Store listing, marketing site, README | **Public** | GitHub, App Store Connect, Play Console | No handling restriction. |

## No cardholder data

Penny Pilot does not accept, process, or store payment card data (PAN, CVV, expiry) for
end users' linked bank accounts — PCI DSS scope does not apply to that flow. (If Penny
Pilot later adds paid subscriptions, that payment flow will go through a PCI-compliant
processor such as Apple/Google's in-app purchase or Stripe, and this document will be
updated before that ships.)

## Handling rules by tier

- **Restricted:** Encrypted at rest with an application-layer key the client never
  receives; never logged (see [Logging & Monitoring](logging-monitoring.md)); access
  limited to Nhost Functions (the Hasura `user` role cannot read the ciphertext column);
  deleted when the corresponding Plaid item is removed or the account is deleted.
- **Confidential:** Protected by Hasura permissions that scope each row to
  `user_id = X-Hasura-User-Id` (`nhost/metadata/databases/default/tables/`); transmitted
  only over TLS; retained for
  as long as the user's account exists, deleted on account deletion (see
  [Business Continuity & Disaster Recovery](business-continuity-disaster-recovery.md) for
  backup-retention interaction).
- **Internal:** Not yet collected; if introduced, must be genuinely de-identified before
  storage and disclosed in the app's privacy policy first.
- **Public:** No special handling.

## Retention and deletion

Deleting a user's `auth.users` row cascades to `profiles`. Deleting the `profiles` row
cascades to every dependent table (`setup_preferences`, `plaid_items`, `bank_accounts`,
`categories`, `subcategories`, `transactions`, `merchant_rules`, `budgets`, `budget_lines`,
`goals`, `forecast_snapshots`, `entitlements`, `user_consents`, `user_app_state`) via
`on delete cascade` foreign keys in the schema
(`nhost/migrations/default/1733356800000_penny_pilot_schema/up.sql`). The
`delete-account` Nhost Function calls Plaid `/item/remove` for each Item first, so the
bank connection is revoked at Plaid, not just deleted here. See
[Data Retention & Deletion](data-retention-deletion.md).
