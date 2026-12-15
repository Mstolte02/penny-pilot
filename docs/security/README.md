# Penny Pilot Security Policies

This folder is the security and compliance policy set for Penny Pilot. It exists so that
a third party (a banking/data partner like Plaid, an app store reviewer, an investor, or a
future customer) can see how the app actually handles data today, not an aspirational
enterprise program Penny Pilot doesn't have yet.

**Organizational context (read this first):** Penny Pilot is a pre-launch personal finance
app built and operated by a single founder, Mark Stolte (markstolte02@gmail.com). There is
no dedicated security team, CISO, or IT department — the founder holds every role described
below. Every policy in this set is written to reflect that reality: roles are named by
person, not by title, and any control that would normally be handled by a team (change
approval, incident response, offboarding) is written as a solo-operator procedure with a
note on what changes once the team grows. Where a control doesn't exist yet, the policy
says so explicitly rather than describing it as already in place.

Policies are reviewed whenever the architecture changes materially (e.g., a backend
change, a new default data source, adding a new vendor, or bringing on a second person)
and at minimum annually. Last full review: 2026-07-05. Updated 2026-12-13 for the move
from Supabase to Nhost (November 2026) and the new Anthropic AI vendor. The PDF copies in
`pdf/` are from the July review and do not show these changes.
TODO(owner): rebuild the PDFs from these Markdown files before you send them to Plaid.

> **Attesting to Plaid's remediation program?** Start with
> [Plaid Remediation — Attestation Readiness](plaid-remediation-attestations-2027.md),
> which maps all eleven required attestations (due 2027-01-07) to the evidence below.

## Index

1. [Information Security Policy](information-security-policy.md) — the umbrella policy; scope, ownership, and how the rest of this set fits together.
2. [Access Control Policy](access-control-policy.md) — who/what can reach production systems and user data, and how that's enforced.
3. [Zero Trust Access Architecture](zero-trust-architecture.md) — how never-trust/always-verify is applied across consumer and operator access.
4. [Password & MFA Policy](password-mfa-policy.md) — end-user auth (delegated to Apple/Google via Nhost Auth) and operator/admin account requirements.
5. [Data Classification & Handling](data-classification-handling.md) — what data Penny Pilot holds, its sensitivity tier, and handling rules per tier.
6. [Data Retention & Deletion](data-retention-deletion.md) — how long each kind of data is kept, how it's deleted, and deletion SLAs.
7. [Encryption Standards](encryption-standards.md) — encryption in transit, at rest, and on-device, including how Plaid access tokens are protected.
8. [Secure Software Development Lifecycle](secure-software-development-lifecycle.md) — how code, secrets, and schema changes move from a laptop to production.
9. [Vulnerability Management](vulnerability-management.md) — how dependency and platform vulnerabilities are tracked and patched.
10. [End-of-Life Software Management](eol-software-management.md) — how EOL/support status of dependencies and platforms is tracked and acted on.
11. [Incident Response Plan](incident-response-plan.md) — what happens if something goes wrong, step by step.
12. [Business Continuity & Disaster Recovery](business-continuity-disaster-recovery.md) — what keeps the app and its data recoverable.
13. [Logging & Monitoring](logging-monitoring.md) — what's observed today and what isn't yet.
14. [Vendor Risk Management](vendor-risk-management.md) — every third party with access to Penny Pilot data, and why.
15. [Employee Offboarding](employee-offboarding.md) — not yet applicable (solo team), with the checklist ready for when it is.
16. [Risk Assessment Process](risk-assessment-process.md) — the lightweight, recurring process for reassessing risk as the app grows.

## Current architecture, for grounding

- **Client:** Expo/React Native app (`src/`) for iOS, Android, and web
  (`penny-pilot.net`, on Vercel). Two data-source modes are selected by
  `EXPO_PUBLIC_DATA_SOURCE`: `mock` (local demo data, no backend calls) and `nhost` (real
  backend). Mock is the default for local work. EAS development, preview, and production
  builds set `nhost` in `eas.json`, and `scripts/check-build-env.js` stops a release build
  that would run on demo data.
- **Backend:** Nhost (Postgres, Hasura GraphQL, Nhost Auth, Nhost Functions), deployed from
  `main` by the Nhost GitHub integration. Hasura permissions for the `user` role scope every
  user-owned table to `user_id = X-Hasura-User-Id`
  (`nhost/metadata/databases/default/tables/`). The schema is in `nhost/migrations/`.
- **Bank data:** Plaid, accessed only from Nhost Functions (`functions/plaid-*.ts`). The
  mobile app never sees a Plaid secret or a raw Plaid access token — only user-scoped
  responses from Functions.
- **AI category guesses:** the `categorize-merchants` Nhost Function sends merchant names,
  rounded amounts, the bank's category, a prior pick, the user's category list, and up to
  40 sorting examples to Anthropic's API. It sends no dates, account details, names, email
  addresses, or user ids in the prompt. The Anthropic API key is a Nhost secret. Anthropic's
  retention of that request is not recorded in this repo.
- **Identity:** Nhost Auth, with Apple and Google as the only sign-in providers in the app
  (`nhost/nhost.toml`, `docs/nhost-setup.md`). The app asks for no password.
- **Manual/local data path:** users can skip bank linking entirely and import a CSV/XLS
  export from their bank, parsed on-device (`src/services/csv-import.ts`).
