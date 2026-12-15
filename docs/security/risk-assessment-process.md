# Risk Assessment Process

**Owner:** Mark Stolte, Founder — markstolte02@gmail.com
**Last reviewed:** 2026-12-13
**Stage:** Pre-launch / active development

## Purpose

Defines a lightweight, recurring process for identifying and tracking security/privacy
risk as Penny Pilot grows — sized for a solo team today, built to scale into something more
formal without starting over.

## When a risk assessment happens

- At minimum **annually**.
- Before any **material architecture change**: e.g., changing the backend platform (the
  move from Supabase to Nhost in November 2026 was one), requesting Plaid production access
  (vs. Sandbox), adding a new vendor (see [Vendor Risk Management](vendor-risk-management.md)),
  or sending new data to the AI provider.
- Before **onboarding the first real user** onto production Plaid credentials.
- Whenever team size changes (see [Employee Offboarding](employee-offboarding.md) for the
  departure side; growing the team triggers a review of every policy in this folder for
  what's still solo-operator-only language and needs a named second owner).
- After any security incident (as a required step in the
  [Incident Response Plan](incident-response-plan.md#5-post-incident-review)).

## Process

1. **List what changed** since the last assessment (new feature, new vendor, new data
   collected, new team member).
2. **Identify what's now at risk** — walk the data map in
   [Data Classification & Handling](data-classification-handling.md) and ask whether the
   change touches Restricted or Confidential-tier data, and whether existing controls
   ([Access Control](access-control-policy.md), [Encryption](encryption-standards.md)) still
   cover it.
3. **Rate each identified risk** informally as Low / Medium / High on likelihood and
   impact. A one-person team doesn't need a scoring rubric with decimal weights — the goal
   is to force a plain-language judgment call, not theater.
4. **Record it** in a running risk register (a simple table; can live as an appendix to
   this file or a separate tracked list once there's enough volume to warrant it):

   | Date identified | Risk | Likelihood | Impact | Mitigation | Owner | Target date | Status |
   |---|---|---|---|---|---|---|---|
   | 2026-07-05 | Dependabot alerts not enabled on the repo | Medium | Medium | Enable Dependabot alerts | Mark Stolte | 2026-07-12 | **Closed** — enabled 2026-07-05 |
   | 2026-07-05 | Single point of failure: founder holds all vendor account access, no documented recovery path | Low | High | Establish a secure credential-recovery record with a trusted contact | Mark Stolte | Before first production Plaid user | Open |
   | 2026-07-05 | No confirmed Supabase backup/PITR window documented (the backend is now Nhost, so this applies to the Nhost plan) | Medium | Medium | Confirm Nhost plan backup settings and document them in [Business Continuity & Disaster Recovery](business-continuity-disaster-recovery.md) | Mark Stolte | Before first production Plaid user | Open |
   | 2026-07-05 | MFA not confirmed enabled on GitHub/Supabase/Plaid/Google admin dashboards (surfaced by [Plaid vendor questionnaire](plaid-vendor-questionnaire-2026-07-05.md) Q4) | Medium | High | Enable MFA on all four admin accounts | Mark Stolte | 2026-07-12 | **Closed** — 2FA enabled on all admin accounts 2026-07-05 (founder-attested) |
   | 2026-07-05 | No endpoint protection/disk encryption confirmed on development machine (Plaid questionnaire Q7) | Low | Medium | Enable FileVault and confirm automatic OS security updates | Mark Stolte | 2026-07-12 | Open |
   | 2026-07-05 | No published `SECURITY.md`; GitHub private vulnerability reporting not enabled (API returned 404, possibly plan-gated for a private repo) | Low | Medium | Publish `.github/SECURITY.md`; check **Settings → Security → Private vulnerability reporting** manually | Mark Stolte | 2026-07-12 | Partially closed — `SECURITY.md` published 2026-07-05; private vulnerability reporting still needs manual check |
   | 2026-07-05 | No published privacy policy or in-app consent step (Plaid questionnaire Q8/Q9) | High | High | Draft and publish a privacy policy; add an in-app consent step | Mark Stolte | Before Plaid Link is used with real consumer accounts | **Closed** — privacy policy published 2026-07-05; in-app consent gate + versioned server-side tracking (`user_consents`) and a Plaid data-sharing acknowledgment shipped 2026-07-19 |
   | 2026-07-05 | Account deletion doesn't call Plaid `/item/remove`; no law-specific retention schedule or self-service export/delete flow (Plaid questionnaire Q10; in-app account deletion is also mandatory per App Store guideline 5.1.1(v) before public release) | Medium | High | Wire `/item/remove` into an in-app "Delete account" action; write a retention schedule; add a data export path | Mark Stolte | Before Plaid Link is used with real consumer accounts / before App Store release | Partially closed — in-app "Delete account" action + `delete-account` function (revokes Plaid Items, cascades all data; now a Nhost Function, `functions/delete-account.ts`) and a dedicated [Data Retention & Deletion](data-retention-deletion.md) schedule shipped 2026-07-19; self-service **data export** flow still open |
   | 2026-12-13 | Backend moved from Supabase to Nhost (November 2026). MFA not yet confirmed on the new Nhost, Vercel, and Anthropic accounts | Medium | High | Turn on MFA and record it in the [Password & MFA Policy](password-mfa-policy.md) table | Mark Stolte | Before the Plaid attestations are signed (2027-01-07) | Open |
   | 2026-12-13 | Nhost Auth sign-up is open and the email-and-password method is configured, but the app has no email sign-in screen | Low | Medium | Confirm no real user can create an email-and-password account, or turn that method off | Mark Stolte | Before the Plaid attestations are signed (2027-01-07) | Open |
   | 2026-12-13 | Hasura `user` role could read other users' `auth.users` rows (id, email, display name) and could update Plaid-sourced columns on `transactions` and `bank_accounts` | Medium | High | Limit `auth.users` to the user's own row; remove user insert and delete on those tables, and limit updates to the transaction category and review columns and the account `hidden` flag; turn on `concealErrors` and HIBP, turn off Gravatar and the hosted Hasura console; add a per-user rate limit to `categorize-merchants` | Mark Stolte | Before first production Plaid user | In progress on branch `fix/evaluation-findings` |
   | 2026-12-13 | New AI vendor (Anthropic) receives merchant names and rounded amounts | Low | Medium | Record Anthropic's API data-retention terms in [Vendor Risk Management](vendor-risk-management.md); keep the hosted privacy policy current | Mark Stolte | Before the Plaid attestations are signed (2027-01-07) | Open — privacy policy updated 2026-12-14 to describe the fields actually sent and to stop claiming a retention period or a no-training term. The vendor's own terms are still unconfirmed. |

5. **Decide**: fix now, schedule for later with a target date, or explicitly accept the
   risk with a documented reason (per
   [Information Security Policy](information-security-policy.md#exceptions)).
6. **Review previously recorded risks** for whether they're closed, still open, or need a
   new target date.

## What this process is not

This is not a formal enterprise risk-management framework (no FAIR/ISO 27005 quantitative
modeling, no cross-functional risk committee) — that level of process doesn't fit a
one-person team and pretending otherwise would make this document less credible, not more.
It is a recurring, written habit of asking "what changed, and what does that put at risk,"
which is the part that actually needs to happen regardless of team size.

## Escalation as the team grows

Once Penny Pilot has more than one person with system access, this process gains a second
required participant (not just the founder) for any risk rated High impact, so no single
person's blind spot goes unreviewed.
