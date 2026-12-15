# Penny Pilot Technical Architecture

## App Layers

Penny Pilot should keep product logic independent from providers.

- `src/domain`: shared finance types and business vocabulary.
- `src/services/contracts.ts`: interfaces the app screens should depend on.
- `src/services/mock-finance-service.ts`: mock-backed implementation for prototype screens.
- `src/services/nhost-services.ts`: Nhost GraphQL, Auth, and Function calls.
- `src/services/index.ts`: service registry selected by `EXPO_PUBLIC_DATA_SOURCE`.
- `nhost/migrations`: Postgres schema.
- `nhost/metadata`: Hasura permissions. The `user` role owns its rows. `plaid_items` ciphertext is not in that role's select columns, and the role cannot insert, update, or delete items.
- `nhost/nhost.toml`: Nhost Auth, Hasura, and Functions configuration. It also passes Nhost secrets to Functions.
- `functions/`: Nhost Functions (Node). They hold the Plaid and Anthropic secrets.

The mock services and the Nhost services use the same contracts. The screens do not change when the data source changes.

## Hosting and deployment

The backend is Nhost. Until November 2026 it was Supabase. Nhost gives:

- Postgres for the data.
- Hasura for the GraphQL API. Hasura permissions control which rows each user can read and write.
- Nhost Auth for sign-in.
- Nhost Functions for server code.

The Nhost GitHub integration deploys `main`. Each deploy applies `nhost/migrations`, `nhost/metadata`, `nhost/nhost.toml`, and `functions/`. The web app is on Vercel. The phone apps are EAS builds.

## Environment

Use `.env.example` as the template.

- `EXPO_PUBLIC_DATA_SOURCE=mock`: prototype services.
- `EXPO_PUBLIC_DATA_SOURCE=nhost`: Nhost-backed services.
- `EXPO_PUBLIC_NHOST_SUBDOMAIN`: Nhost project subdomain.
- `EXPO_PUBLIC_NHOST_REGION`: Nhost region, `us-east-1` for the Starter project.

Only public client configuration belongs in Expo env vars. The Hasura admin secret, the Plaid client secret, the Plaid token encryption key, and the Anthropic API key are Nhost secrets. `nhost/nhost.toml` passes them to Functions. Plaid access tokens are stored encrypted in Postgres, not in env vars. Setup steps are in `docs/nhost-setup.md`.

## Core Backend Responsibilities

### Auth

Nhost Auth owns user identity. The app signs in with Apple or Google using PKCE. On a phone, the session is in the platform secure store (`expo-secure-store`). On web, the session is in `localStorage`. Access tokens expire after 15 minutes. Refresh tokens expire after 30 days.

V1 providers:

- Apple
- Google

Every finance table is scoped to `X-Hasura-User-Id` by Hasura permissions. Hasura sets `user_id` on inserts from the session, so a client cannot write a row for another user. `plan_tier` is not in the profile update columns. Entitlements are select-only. Consent rows are insert-only, with `version` and `created_at` set on the server. `user_app_state.updated_at` is set by a database trigger, and `user_app_state.version` increments on each update so a save must match the version the device read.

### Plaid

Plaid secrets must never live in the Expo app.

Nhost Functions in `functions/` handle Plaid:

- `plaid-create-link-token`
- `plaid-exchange-public-token`
- `plaid-sync-transactions`
- `plaid-remove-item`
- `plaid-webhook` (Plaid calls it. The app does not.)

`delete-account` also calls Plaid. It removes each Item before it deletes the user.

Each function that the app calls checks the user's Nhost access token. `plaid-webhook` checks the `Plaid-Verification` signature. The app receives only safe client-facing responses. Plaid access tokens are encrypted with AES-256-GCM (`functions/_shared/plaid.ts`) and stored in `plaid_items.access_token_ciphertext`. Only Functions can decrypt them.

### Private Bank Export

Private bank export is the no-link alternative for users who do not want bank sync.

The mobile app should support CSV/XLS/XLSX transaction files from bank and credit card websites. The ideal V1 path is local parsing for common files, with a backend parser only if a bank format is too inconsistent or too large for reliable on-device handling.

The import pipeline should:

1. Prompt the user to download a transaction export from their bank.
2. Parse flexible column names such as Date, Transaction Date, Description, Merchant, Amount, Debit, Credit, Money In, and Money Out.
3. Normalize rows into the same `Transaction` model used by Plaid sync.
4. Mark imported rows as `needsReview`.
5. Run the same categorization service used for synced transactions.

Bank-export uploads should not require account credentials, live account linking, or Plaid tokens.

### AI Categorization

AI categorization is a backend service, not a direct call from the device. The `categorize-merchants` Nhost Function calls Anthropic's Claude. The `ANTHROPIC_API_KEY` is a Nhost secret. It is never in the app. The function receives merchant names, rounded amounts, bank categories, the user's category list, and examples the user already sorted. It does not receive dates, account details, names, or email addresses.

Classifier order:

1. User merchant rules
2. Normalized merchant matching
3. Plaid category metadata
4. User category/subcategory plan
5. Backend AI fallback
6. Confidence scoring

High-confidence matches may be applied automatically later. Medium- and low-confidence matches should stay in the review queue.

### Forecasting

Forecasting should start simple and adapt:

1. Simple moving average for limited history
2. EWMA when behavior history is sufficient
3. Random walk with drift when trend matters
4. Backtesting to choose the lowest recent error model

Free users see friendly projections. Paid users may later see confidence ranges, model details, and scenario planning.

## First Integration Milestone

The first real milestone after the UI shell:

1. User completes setup preferences.
2. User signs in with Apple or Google.
3. User connects a Plaid sandbox institution.
4. Or user imports a private bank-export file instead of linking an account.
5. Backend syncs transactions or the app normalizes imported rows.
6. App creates starter categories/subcategories.
7. Transaction review queue uses categorization suggestions.
8. Budget is generated from fixed expenses, variable spending, and setup preferences.
9. Goals show first friendly projections.

## Open Implementation Questions

- Should setup preferences be saved before sign-in locally, then migrated after auth?
- Which free-tier limits should be enforced in-app versus backend?
- How much anonymized categorization learning is acceptable for privacy and App Store disclosure?
- Should private bank-export parsing ship fully on-device, or should the backend handle difficult formats after explicit user consent?
