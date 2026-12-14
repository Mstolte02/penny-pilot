# Zero Trust Access Architecture

**Owner:** Mark Stolte, Founder — markstolte02@gmail.com
**Last reviewed:** 2026-12-13
**Stage:** Pre-launch / active development

## Purpose

Describes how Penny Pilot applies zero-trust principles — *never trust, always verify;
no implicit trust from network location* — to both consumer access to data and operator
access to infrastructure. This document exists to satisfy the Plaid remediation item
"implemented a zero trust access architecture" and should be read alongside the
[Access Control Policy](access-control-policy.md) and [Encryption Standards](encryption-standards.md).

## What "zero trust" means for an app this size

Penny Pilot has no corporate network, no VPN, and no trusted internal perimeter to defend —
there is nothing that is "inside." Every request to every system is authenticated and
authorized on its own merits, over the public internet, with TLS. That is zero trust by
construction rather than by retrofit. The controls below make that concrete.

## The five zero-trust tenets, mapped to Penny Pilot

### 1. Every request is authenticated — no anonymous data access

- **Consumer data:** the backend is Nhost Postgres behind Hasura GraphQL. The app reads
  and writes data only through Hasura, as the `user` role. Hasura permissions on every
  user-owned table (`nhost/metadata/databases/default/tables/public_*.yaml`) add the row
  filter `user_id = X-Hasura-User-Id` (`id` on `profiles`). Hasura takes
  `X-Hasura-User-Id` from the signed Nhost session token, not from the request body. A
  request without a valid token gets no user rows. There is no "service account" path from
  the mobile client that bypasses this.
- **Backend functions:** each Nhost Function that the app calls (`functions/*.ts`) runs
  `requireUser` (`functions/_shared/http.ts`). It rejects a request that has no valid
  `Authorization` bearer token, and it verifies the RS256 signature of the Nhost token on
  every call. Plaid calls `plaid-webhook`, not the app. That function verifies the
  `Plaid-Verification` signature on every call. A browser call from an origin that is not
  on the allowlist gets a 403. A network position alone (for example, "the call came from
  our own app") grants nothing.

### 2. Authorization is least-privilege and per-resource

- The app ships no backend key. It holds only the Nhost subdomain and region. The user's
  session token is the only credential it sends, and Hasura permissions limit what that
  token can reach (see [Access Control Policy](access-control-policy.md)).
- Privileged secrets (the Hasura **admin secret**, the Plaid **client secret**,
  `PLAID_TOKEN_ENCRYPTION_KEY`, and `ANTHROPIC_API_KEY`) exist **only** on the Nhost side.
  The platform injects the admin secret into Functions as `NHOST_ADMIN_SECRET`. The other
  secrets reach Functions through `[[global.environment]]` in `nhost/nhost.toml`. None of
  them is bundled into the app, set on Vercel, or committed to git. Functions use the admin
  secret only for the operation that needs it. For example, `delete-account` uses it to
  read the caller's own Plaid Items and to delete the caller's own auth user.
- Writes that users must not control have no `user` role write permission. The `user` role
  can only select `entitlements`, `forecast_snapshots`, and `plaid_items`, and it cannot
  select the `plaid_items` ciphertext column. Consent rows are insert and select only, and
  Hasura sets their `version`. Only Functions write `plaid_items`.
- Intended state (changes in progress on this branch): the `user` role reads only its own
  `auth.users` row. It cannot insert or delete `transactions` or `bank_accounts`. It can
  update only the category and review columns of `transactions` and the `hidden` flag of
  `bank_accounts`. `categorize-merchants` has a per-user rate limit (400 calls an hour,
  1,500 a day).

### 3. Verify explicitly, using strong identity

- End-user identity is federated to Apple and Google through Nhost Auth with OAuth PKCE
  (`src/services/nhost-services.ts`, `src/services/nhost-client.ts`). The app has no
  password screen. MFA that a user has on their Apple or Google account applies to their
  Penny Pilot sign-in (see [Password & MFA Policy](password-mfa-policy.md)).
  TODO(owner): confirm that Nhost email-and-password sign-up is not open to real users.
  `nhost/nhost.toml` has an `emailPassword` section and `signUp.enabled = true`.
- Every operator/admin system (GitHub, Nhost, Plaid, Apple, Google, Expo) requires
  MFA on a named account — no shared logins, no long-lived trusted devices treated as an
  identity.

### 4. Assume breach — limit blast radius

- Plaid access tokens are stored as ciphertext (application-level AES-256-GCM on top of
  database encryption per [Encryption Standards](encryption-standards.md)), so a database
  read alone — even an authorized one — yields no usable bank credential.
- Hasura permissions mean that a compromised client or a bug in app code cannot list other
  users' data. Hasura applies the row filter on the server, not in app code. Postgres row
  security policies are not the enforcement layer. The admin secret bypasses Hasura
  permissions, so only Functions hold it.
- Session tokens on a phone live in the iOS Keychain / Android Keystore through
  `expo-secure-store`, not in general app storage. On web they live in `localStorage`.
  Access tokens expire after 15 minutes. Refresh tokens expire after 30 days.

### 5. Encrypt everywhere and verify continuously

- All traffic is TLS (client↔Nhost, Functions↔Plaid, Functions↔Anthropic). There is no
  unencrypted internal hop because there is no internal network.
- Access and secrets are re-verified at each [Risk Assessment Process](risk-assessment-process.md)
  review and whenever a vendor account or person changes.

## What is not yet in place (honest gaps)

- **Device posture / conditional access** (e.g., requiring a managed device for operator
  logins) is not implemented — appropriate for a solo operator, revisited when a second
  person joins.
- **Continuous session risk scoring** is delegated to the identity providers (Apple,
  Google, Nhost Auth) rather than implemented in-app.
- These gaps are tracked in the [Risk Assessment Process](risk-assessment-process.md) and
  will be reassessed before Penny Pilot moves real users onto production Plaid at scale.
