# Encryption Standards

**Owner:** Mark Stolte, Founder — markstolte02@gmail.com
**Last reviewed:** 2026-12-13
**Stage:** Pre-launch / active development

## Purpose

States how Penny Pilot encrypts data in transit, at rest, and on-device, with specific
reference to the current implementation rather than generic requirements.

## In transit

- The app talks to Nhost (Hasura GraphQL, Nhost Auth, Nhost Functions) only over HTTPS/TLS,
  at `https://<subdomain>.<service>.<region>.nhost.run`. Nhost Functions call Plaid's API
  and Anthropic's API over HTTPS. The app does not make cleartext HTTP calls to any backend.
- The iOS app declares `ITSAppUsesNonExemptEncryption: false` (`app.json`). The app does
  not use its own cryptography. It uses only the standard TLS/HTTPS of the OS and of the
  Apple, Google, Nhost, and Plaid SDKs. This keeps the app out of the U.S. export
  compliance documents that apply to custom encryption. (The AES-GCM token encryption
  below runs on the server, in Nhost Functions, not in the app.)
- Plaid Link's OAuth redirect uses an HTTPS Universal Link
  (`https://penny-pilot.net/plaid/oauth`), not a custom URL scheme, per Plaid's requirement
  that OAuth redirects be HTTPS (`docs/plaid-sandbox-setup.md`).

## At rest

- **Plaid access tokens** are the most sensitive value Penny Pilot stores. A Nhost
  Function encrypts each token with **AES-256-GCM** before it writes the token to
  `plaid_items.access_token_ciphertext` (`functions/_shared/plaid.ts`, Node `webcrypto`).
  The key is `PLAID_TOKEN_ENCRYPTION_KEY`: 32 random bytes, base64, made with
  `openssl rand -base64 32`. The key is a Nhost secret. `nhost/nhost.toml` passes it to
  Functions only. Each encryption uses a new random 12-byte IV. The IV is stored with the
  ciphertext as `iv.ciphertext` (both base64). GCM also checks that the ciphertext was not
  changed.
- Only Nhost Functions decrypt a token, and only to call Plaid for an existing Item:
  `plaid-sync-transactions`, `plaid-webhook` (it runs the same sync), `plaid-create-link-token`
  (update mode), `plaid-remove-item`, `delete-account`, and `plaid-exchange-public-token`
  (when it replaces a duplicate Item).
  The raw Plaid access token is never sent to the app or stored on the device. The Hasura
  `user` role cannot read the `access_token_ciphertext` column (see
  [Access Control Policy](access-control-policy.md)).
- **Everything else in Postgres** (transactions, accounts, categories, goals, profile data)
  relies on the storage encryption at rest of the Nhost managed Postgres.
  TODO(owner): confirm with Nhost that their Postgres disks and backups are encrypted at
  rest, and record the source here. Hasura permissions (see
  [Access Control Policy](access-control-policy.md)) are the main control on *who* can
  query that data. Disk encryption protects against loss of the storage media.
- Function secrets (`PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_TOKEN_ENCRYPTION_KEY`,
  `PLAID_WEBHOOK_URL`, `ANTHROPIC_API_KEY`, and the other `PLAID_*` values) are set in the
  Nhost dashboard (**Settings → Secrets**). `nhost/nhost.toml` refers to them by name only
  (`{{ secrets.NAME }}`). They are not in the Postgres tables, in the app bundle, or in git.
  Nhost gives Functions the Hasura admin secret as `NHOST_ADMIN_SECRET`. The admin secret
  is also never in the app, in Vercel, or in git.

## On-device

- On a phone, the Nhost session (access token and refresh token) is stored with
  `expo-secure-store`, which uses the iOS Keychain and the Android Keystore
  (`src/services/nhost-client.ts`). The OAuth PKCE verifier is stored the same way.
- On web (`https://penny-pilot.net`), the session is in `localStorage` and the PKCE
  verifier is in `sessionStorage`. A browser has no secure store. Access tokens expire
  after 15 minutes. Refresh tokens expire after 30 days (`nhost/nhost.toml`).
- The app keeps its working copy of the plan, goals, and imported CSV/XLS transactions in
  `AsyncStorage` on the device (`src/services/finance-store.tsx`). This is true in `mock`
  mode and in `nhost` mode. `AsyncStorage` is not encrypted by default on either platform.
  This is an accepted limitation today. It is the same tier of data that a user's own
  banking app or spreadsheet keeps on the device. Sign-in is required before the app is
  used, so this cache belongs to an account. Sign-out and account deletion clear the plan
  the app treats as that account's data.

## Key management

- The Plaid token-encryption key is made once with `openssl rand -base64 32` and set as a
  Nhost secret (`docs/nhost-setup.md`, step 3). It does not rotate automatically today.
  The code supports one key at a time, with no key version in the stored value. The
  rotation steps after a suspected compromise (remove the affected Items at Plaid with the
  old key, change the key, and ask users to link again) are in the
  [Incident Response Plan](incident-response-plan.md).
- No cryptographic key is ever committed to source control. `.env` is git-ignored;
  `.env.example` contains only placeholder values.

## What's explicitly out of scope

Penny Pilot does not implement its own TLS termination, certificate management, or HSM-backed
key storage — those come from the Nhost, Vercel, and Plaid infrastructure. This is a
deliberate build-vs-buy choice appropriate to team size, not an oversight.
