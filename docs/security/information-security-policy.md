# Information Security Policy

**Owner:** Mark Stolte, Founder — markstolte02@gmail.com
**Applies to:** Penny Pilot (mobile and web app, Nhost backend, Nhost Functions, Plaid integration, Anthropic AI integration)
**Last reviewed:** 2026-12-13
**Stage:** Pre-launch / active development

## Purpose

This policy states Penny Pilot's commitment to protecting the confidentiality, integrity,
and availability of user data — principally financial transaction data, bank connection
metadata, and account credentials for identity providers — and describes how the more
specific policies in this folder implement that commitment.

## Scope

Applies to:

- The Penny Pilot mobile/web client (`src/`)
- The Nhost project backing it (Postgres database, Hasura GraphQL, Auth, Storage,
  Functions), configured in `nhost/`
- The Plaid integration (`functions/plaid-*.ts`)
- The AI category integration with Anthropic (`functions/categorize-merchants.ts`)
- Source control, build, and distribution tooling (GitHub, Expo/EAS, Vercel, App Store
  Connect, Google Play Console)
- Any future employee, contractor, or agent (human or automated) with access to the above

Does not apply to end users' own devices or bank accounts, which remain under the user's
and their financial institution's control.

## Organizational structure

Today, Mark Stolte is the founder, sole engineer, and sole operator of every system listed
above. He holds the responsibilities that a larger organization would split across a CISO,
a data protection officer, an on-call engineer, and IT — this is stated plainly rather than
invented as separate roles. As the team grows, this policy will be updated to name
additional owners for specific responsibilities (e.g., a security lead, an on-call
rotation), and the subordinate policies (particularly Access Control and Employee
Offboarding) already describe what changes when that happens.

## Principles

1. **Least privilege.** Access to production systems, user data, and vendor secrets is
   granted only to the person(s) who need it to do their job, and only for as long as they
   need it. See [Access Control Policy](access-control-policy.md).
2. **Defense of financial data in particular.** Plaid access tokens and bank account
   metadata are the most sensitive data Penny Pilot holds. They are encrypted at rest with
   an application-layer key that never leaves the backend, and are never returned to the
   client. See [Encryption Standards](encryption-standards.md) and
   [Data Classification & Handling](data-classification-handling.md).
3. **No home-grown credential storage.** Penny Pilot does not implement its own password
   hashing or storage. In the app, user sign-in is delegated to Apple and Google through
   Nhost Auth. See [Password & MFA Policy](password-mfa-policy.md).
4. **Secrets stay out of the client and out of git.** Plaid's client secret, the Plaid
   token-encryption key, and the Anthropic API key exist only as Nhost secrets, which
   `nhost/nhost.toml` passes to Nhost Functions. The Hasura admin secret is created by
   Nhost and used only on the server. None of them is ever an `EXPO_PUBLIC_*` variable or
   committed to source control (`.env` is git-ignored; only `.env.example`, with
   placeholder values, is tracked).
5. **Honesty about current maturity.** Where a control described in a larger company's
   security program doesn't exist yet at Penny Pilot's current size (a SIEM, a dedicated
   on-call rotation, background checks, a bug bounty), the relevant policy says so and
   states the plan for when it will be introduced, instead of describing it as already in
   place.

## Policy set

This policy is the umbrella for:

- [Access Control Policy](access-control-policy.md)
- [Password & MFA Policy](password-mfa-policy.md)
- [Data Classification & Handling](data-classification-handling.md)
- [Encryption Standards](encryption-standards.md)
- [Secure Software Development Lifecycle](secure-software-development-lifecycle.md)
- [Vulnerability Management](vulnerability-management.md)
- [Incident Response Plan](incident-response-plan.md)
- [Business Continuity & Disaster Recovery](business-continuity-disaster-recovery.md)
- [Logging & Monitoring](logging-monitoring.md)
- [Vendor Risk Management](vendor-risk-management.md)
- [Employee Offboarding](employee-offboarding.md)
- [Risk Assessment Process](risk-assessment-process.md)

Where a subordinate policy is more specific than this one, the subordinate policy governs.

## Exceptions

Any deviation from these policies (e.g., a temporary manual workaround during an incident)
must be documented in the relevant policy or in the incident record, with a reason and a
remediation date. Given the current team size, exceptions are self-approved by the founder
and revisited at the next policy review.

## Enforcement and review

This policy set is reviewed at minimum annually, and immediately after any material change
to architecture, vendors, or team size. Non-compliance by any future employee or contractor
is grounds for revoking system access pending review.
