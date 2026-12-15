# Secure Software Development Lifecycle (SSDLC)

**Owner:** Mark Stolte, Founder — markstolte02@gmail.com
**Last reviewed:** 2026-12-13
**Stage:** Pre-launch / active development

## Purpose

Describes how a code or schema change moves from a laptop to production, and what checks
run along the way. Written for the current solo-developer reality, with the checks that
become required (rather than best-effort) once a second contributor joins.

## Environment separation

- `EXPO_PUBLIC_DATA_SOURCE=mock` runs the app entirely against local prototype data
  (`src/services/mock-finance-service.ts`), with no network calls to Nhost or Plaid.
  This is the default while a feature is being built, so new UI and business logic can be
  exercised without touching a real backend or real financial data.
- `EXPO_PUBLIC_DATA_SOURCE=nhost` runs against a real Nhost project
  (`src/services/nhost-services.ts`). The development, preview, and production EAS
  profiles and the Vercel production build must use `nhost`. `scripts/check-build-env.js`
  stops those builds if the value or the Nhost subdomain and region are missing. Sandbox
  Plaid credentials
  (`PLAID_ENV=sandbox`) are used for all development and testing; production Plaid
  credentials are requested from Plaid separately and are not used in local development.
- No real user's production financial data is used for development or debugging.

## Source control and change flow

- Source is tracked in a private GitHub repository (`Mstolte02/penny-pilot`), with `main`
  as the default branch.
- Secrets are never committed: `.env` is git-ignored, and only `.env.example` (placeholder
  values) is tracked. Nhost secrets are set in the Nhost dashboard (**Settings →
  Secrets**), not in files in the repo. `nhost/nhost.toml` holds only
  `{{ secrets.NAME }}` references.
- Database schema changes are versioned SQL files under `nhost/migrations/`. Hasura
  permissions are YAML files under `nhost/metadata/`. The Nhost GitHub integration applies
  `nhost/nhost.toml`, migrations, metadata, and `functions/` on each push to `main`. Review
  each change for Hasura permission correctness before it reaches `main`. Every new
  user-data table must ship with `user` role permissions that filter on
  `user_id = X-Hasura-User-Id` in the same change that creates the table.
- Given the current team size, code review is currently self-review plus AI-assisted
  review (this project uses Claude Code, including its `/code-review` tooling) rather than
  a second human reviewer. A second human reviewer becomes a hard requirement for changes
  touching authentication, Hasura permissions, or Plaid token handling as soon as a second
  contributor is available.

## Pre-merge checks

GitHub Actions (`.github/workflows/ci.yml`) runs these checks on every push to `main` and
on every pull request:

- `npm test` — the Jest test suite.
- `npx tsc --noEmit` — the project is TypeScript-strict; this must be clean.
- `npm run lint` (`expo lint`) — ESLint via `eslint-config-expo`.
- `npm audit --omit=dev` — reported, but it does not fail the build.

Before merging, also verify any UI-affecting change by hand in the Expo web/dev-client
preview, including checking the browser console for runtime errors.

**Planned:** make the CI job a required status check on `main`. TODO(owner): confirm
whether branch protection on `main` already requires it.

## Dependency management

- Dependencies are pinned via `package-lock.json` and managed through `npm`.
- The Expo SDK is upgraded deliberately (the project currently targets SDK 56) rather than
  auto-upgraded, since Expo SDK bumps can change native behavior.
- See [Vulnerability Management](vulnerability-management.md) for how known-vulnerable
  dependencies are tracked.

## Secure coding practices specific to this codebase

- Hasura permissions on the `user` role are the primary authorization boundary for user
  data. Postgres row security policies are not used for this. Application code must not
  assume it is the only thing preventing cross-user data access, and new tables must not
  skip `user` role permissions.
- Anything that talks to Plaid directly (the client secret, the token-encryption key,
  access-token decryption) lives only in Nhost Functions (`functions/plaid-*.ts`,
  `functions/_shared/plaid.ts`), never in client-side code. The same rule applies to the
  Anthropic API key (`functions/categorize-merchants.ts`) and to the Hasura admin secret
  (`functions/_shared/graphql.ts`).
- Every Function that the app calls must start with `guardRequest` and `requireUser`
  (`functions/_shared/http.ts`), so it checks the origin and verifies the caller's Nhost
  token.
- Only `EXPO_PUBLIC_*`-prefixed environment variables are safe to reference from the
  mobile app, since Expo inlines them into the client bundle at build time
  (`docs/technical-architecture.md`). Anything else (Plaid secret, AI provider keys, the
  token-encryption key) must be read only inside a backend function.

## Testing

The project has a Jest test suite (`*.test.ts` files). It covers `src/domain` finance
calculations, the CSV import parser (`src/services/csv-import.test.ts`), and shared
Function code such as Plaid sync, webhook checks, and categorization
(`functions/**/*.test.ts`). CI runs it on every push to `main` and every pull request.
Type-checking, linting, and manual browser-preview checks run as well.
