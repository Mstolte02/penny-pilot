# Plaid Remediation — Attestation Readiness

**Owner:** Mark Stolte, Founder — markstolte02@gmail.com
**Prepared:** 2026-07-19
**Updated:** 2026-12-13 (backend moved from Supabase to Nhost in November 2026)
**All items due:** 2027-01-07

## What this is

Plaid's remediation program requires Penny Pilot to attest to eleven security and privacy
controls by **2027-01-07**. This document maps each required attestation to the concrete
evidence that supports it — policy documents, code, and configuration — and states honestly
whether Penny Pilot can attest today, can attest with a caveat, or still has work to do.

Penny Pilot is a pre-launch, single-founder app; every attestation is founder-attested
rather than independently audited, which is appropriate at this stage and disclosed as such
throughout the [security policy set](README.md). "Attest" here means the founder can
truthfully sign that the control is in place as described.

## Readiness at a glance

| # | Attestation | Status |
|---|---|---|
| 1 | Role-based access control (RBAC) | ✅ Ready (confirm the permission changes are deployed) |
| 2 | Process to obtain and track consent | ✅ Ready |
| 3 | Zero trust access architecture | ✅ Ready |
| 4 | Robust MFA on the consumer-facing app (Plaid Link) | ✅ Ready (delegated MFA; confirm email sign-up is closed) |
| 5 | Robust MFA on internal systems handling consumer data | ⚠️ Ready after MFA check on Nhost, Vercel, Anthropic |
| 6 | EOL software monitoring + policy | ✅ Ready |
| 7 | Data deletion and retention policy | ✅ Ready (export flow is a follow-up) |
| 8 | Automated de-provisioning for terminated/transferred employees | ✅ Ready (N/A — solo team, policy in place) |
| 9 | Vulnerability scanning | ✅ Ready |
| 10 | Patch vulnerabilities within a defined SLA | ✅ Ready |
| 11 | Published privacy policy | ✅ Ready |

## Item-by-item evidence

### 1. Role-based access control (RBAC)

**Evidence:** [Access Control Policy](access-control-policy.md).
Two enforced access surfaces:
- *Consumer data:* Hasura permissions for the `user` role on every user-owned table
  (`nhost/metadata/databases/default/tables/public_*.yaml`), row filter
  `user_id = X-Hasura-User-Id`. Hasura sets `user_id` on insert from the session.
  `entitlements`, `forecast_snapshots`, and `plaid_items` are select-only for the `user`
  role. Only Nhost Functions write them, with the admin secret, which never leaves the
  server. The `user` role cannot read `plaid_items.access_token_ciphertext`.
- Intended state, in progress on this branch: the `user` role reads only its own
  `auth.users` row. It cannot insert or delete `transactions` or `bank_accounts`. It can
  update only the category and review columns of `transactions` and the `hidden` flag of
  `bank_accounts`. `categorize-merchants` has a per-user limit (400 calls an hour, 1,500 a
  day). TODO(owner): confirm this is deployed before you sign.
- *Operator/admin:* per-vendor named accounts with least-privilege grants documented for
  when a second person joins.

**Attest?** Yes.

### 2. Process to obtain and track consent

**Evidence:** [Privacy Policy](../privacy-policy.md); code — `src/constants/consent.ts`,
`src/components/consent-gate.tsx`, `src/hooks/use-consent.ts`,
`src/components/bank-link-button.native.tsx`; schema —
`nhost/migrations/default/1733356800000_penny_pilot_schema/up.sql` (`user_consents`);
permissions — `nhost/metadata/databases/default/tables/public_user_consents.yaml` (insert
and select only; Hasura sets `version` from a preset).
Consent is *obtained* on the sign-in screen and again when the policy version changes, plus
a Plaid data-sharing acknowledgment, and *tracked* as versioned, timestamped, immutable
rows in `user_consents` (plus a local record). Sign-in is required before the rest of the
app. Bumping `CONSENT_VERSION` re-prompts users who already finished setup and preserves
the prior record. See Plaid questionnaire Q9.

**Attest?** Yes.

### 3. Zero trust access architecture

**Evidence:** [Zero Trust Access Architecture](zero-trust-architecture.md).
No trusted internal network exists; every request is authenticated and authorized on its
own merits (Hasura permissions on data, access-token verification in every Nhost Function
the app calls, a signature check on the Plaid webhook), secrets are least-privilege and
held only by Nhost Functions, and "assume breach" is handled by
encrypting Plaid tokens at the application layer so an authorized DB read still yields no
usable credential.

**Attest?** Yes.

### 4. Robust MFA on the consumer-facing app where Plaid Link is deployed

**Evidence:** [Password & MFA Policy](password-mfa-policy.md) (end-user section);
`src/services/nhost-services.ts` and `src/services/nhost-client.ts` (OAuth PKCE);
`nhost/nhost.toml` (`[auth.method.oauth.apple]`, `[auth.method.oauth.google]`).
The app asks for no password. Sign-in is delegated to Apple and Google through Nhost Auth
with OAuth PKCE. Any MFA a user has on their Apple ID or Google account applies to their
Penny Pilot sign-in, and Penny Pilot cannot weaken or bypass it. Nhost Auth's own TOTP MFA
is off (`[auth.totp] enabled = false`). TODO(owner): `nhost.toml` keeps sign-up open and
has an `[auth.method.emailPassword]` section, but the app has no email sign-in screen.
Confirm that no real user can create an email-and-password account, or turn that method
off, before you sign the "stores no passwords" wording.

**Attest?** Yes, on the basis of delegated/federated MFA. **Caveat to note in the
attestation:** MFA is provided by the identity providers, not enforced by a first-party
factor. If Plaid requires app-enforced step-up MFA specifically, that would be new work —
flag this wording with Plaid rather than over-claiming.

### 5. Robust MFA on internal systems that store or process consumer data

**Evidence:** [Password & MFA Policy](password-mfa-policy.md) (operator/admin section);
[Access Control Policy](access-control-policy.md).
Every internal system (GitHub, Nhost, Plaid dashboard, Apple, Google Cloud/Play, Expo,
Vercel, Anthropic Console) requires MFA on a unique, password-manager-generated
credential — authenticator app or hardware key over SMS where supported. MFA enrollment
was confirmed on the admin accounts that existed on 2026-07-05 (founder-attested) and is
re-verified each review. Nhost, Vercel, and Anthropic were not part of that check.

**Attest?** Yes, after the check below. TODO(owner): confirm MFA on the Nhost, Vercel, and
Anthropic accounts and record it in the [Password & MFA Policy](password-mfa-policy.md)
table.

### 6. Monitors EOL software and includes EOL in policy

**Evidence:** [End-of-Life Software Management](eol-software-management.md).
Software inventory with per-component EOL/support model and tracking source; practices for
6-month advance warning, no shipping on EOL runtimes, and store minimum-SDK deadlines. No
component is currently past end-of-support.

**Attest?** Yes.

### 7. Data deletion and retention policy

**Evidence:** [Data Retention & Deletion](data-retention-deletion.md); code —
`functions/delete-account.ts`, `src/app/auth.tsx`; schema —
`nhost/migrations/default/1733356800000_penny_pilot_schema/up.sql` (`ON DELETE CASCADE`
from `auth.users` to `profiles`, and from `profiles` to every user-owned table);
[Data Classification & Handling](data-classification-handling.md).
Per-category retention schedule and deletion SLAs, an in-app self-service account-deletion
action that revokes Plaid Items and then deletes the `auth.users` row, which
cascade-deletes all data, plus on-device erase and an email fallback. See Plaid
questionnaire Q10.

**Attest?** Yes for retention + deletion. **Follow-up (not required for this attestation):**
a self-service in-app *data export* flow is still open.

### 8. Automated de-provisioning / modification of access for terminated or transferred employees

**Evidence:** [Employee Offboarding](employee-offboarding.md); [Access Control Policy](access-control-policy.md).
Penny Pilot has no employees today — there is no one to de-provision. The offboarding
checklist (revoke each named vendor account, rotate any shared secrets, remove repo/deploy
access) is written and ready to apply the moment a second person joins, at which point
named-account access makes revocation immediate and independent of the founder.

**Attest?** Yes — attest to the *policy and process being in place*; note that it is
currently not-applicable (zero employees) rather than actively running. Do not claim an
automated tool (e.g., an IdP with SCIM de-provisioning) is running, because none is yet.

### 9. Vulnerability scanning

**Evidence:** [Vulnerability Management](vulnerability-management.md).
GitHub Dependabot alerts enabled on `Mstolte02/penny-pilot` (2026-07-05); `npm audit` before
dependency upgrades, and a non-blocking `npm audit --omit=dev` step in CI
(`.github/workflows/ci.yml`); Expo/Nhost/Plaid/Apple/Google advisories reviewed on their
triggers.

**Attest?** Yes. **Note:** automated dependency-update PRs (Dependabot version updates /
Renovate) and a third-party penetration test are documented follow-ups, not blockers for
this attestation.

### 10. Patches identified vulnerabilities within a defined SLA

**Evidence:** [Vulnerability Management](vulnerability-management.md) (triage table:
Critical same-day, High 7 days, Medium 30 days, Low opportunistic).
A defined, severity-based remediation SLA exists and has been exercised (the `xlsx` upgrade
that closed two high-severity advisories).

**Attest?** Yes.

### 11. Published privacy policy

**Evidence:** [Privacy Policy](../privacy-policy.md), hosted at
`https://penny-pilot.net/privacy` (`public/privacy/index.html`); linked from the in-app
consent gate. See Plaid questionnaire Q8.

**Attest?** Yes — confirm the hosted URL is live before signing.

## Before signing any attestation

A short pre-signature checklist so each "yes" above is true on the day it's signed:

1. Confirm `https://penny-pilot.net/privacy` is live and current (item 11).
2. Re-verify MFA is enrolled on every admin account in the
   [Password & MFA Policy](password-mfa-policy.md) table (items 4, 5).
3. Confirm on the Nhost **Deployments** page that the latest `main` deploy succeeded. That
   deploy applies the `user_consents` table, the Hasura permissions, and the
   `delete-account` function to the project the attestation covers (items 1, 2, 7). Nhost
   gives Functions the admin secret (`NHOST_ADMIN_SECRET`); there is no secret to set by
   hand for `delete-account`.
4. Confirm Dependabot alerts are still enabled (item 9).
5. For items 4 and 8, use the exact wording noted above (delegated MFA; policy-in-place /
   not-yet-applicable) so the attestation is accurate rather than aspirational.
6. Clear every `TODO(owner)` note in the documents that an item cites as evidence.
