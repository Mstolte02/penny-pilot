# Incident Response Plan

**Owner:** Mark Stolte, Founder — markstolte02@gmail.com
**Last reviewed:** 2026-12-13
**Stage:** Pre-launch / active development
**Incident contact:** markstolte02@gmail.com

## Purpose

Defines what counts as a security incident for Penny Pilot, and the concrete steps taken
in response, so that a response doesn't have to be improvised from scratch under pressure.

## What counts as an incident

- Unauthorized access to, or exfiltration of, any Restricted or Confidential-tier data as
  defined in [Data Classification & Handling](data-classification-handling.md) — most
  importantly, Plaid access tokens, transaction data, or Nhost session tokens.
- Compromise of any operator/admin account listed in the
  [Access Control Policy](access-control-policy.md) table (GitHub, Nhost, Plaid, Apple
  Developer, Google Cloud/Play Console, Expo/EAS, Anthropic).
- Suspected compromise of the Plaid token-encryption key, the Hasura admin secret, or the
  Anthropic API key.
- A vulnerability that is confirmed to have been actively exploited (as opposed to merely
  discovered — see [Vulnerability Management](vulnerability-management.md) for the
  non-exploited case).
- Loss of availability of the app or backend that is caused by malicious activity rather
  than ordinary operational failure (the latter is covered by
  [Business Continuity & Disaster Recovery](business-continuity-disaster-recovery.md)).

## Response steps

### 1. Identify and contain

- Confirm the scope: which system, which data tier, which users (if any) are affected.
- If a **Plaid access token or the token-encryption key** is suspected compromised:
  rotate `PLAID_TOKEN_ENCRYPTION_KEY` in the Nhost dashboard (**Settings → Secrets**), then
  redeploy so Functions get the new value (`[[global.environment]]` in `nhost/nhost.toml`).
  A new key cannot decrypt the old `access_token_ciphertext` values, and `/item/remove`
  needs the plaintext token. So call Plaid's `/item/remove` for affected items with the old
  key first, then rotate. Prompt affected users to re-link. Do not try in-place
  re-encryption under incident pressure.
- If the **Hasura admin secret** is suspected compromised: change
  `HASURA_GRAPHQL_ADMIN_SECRET` in **Settings → Secrets** and redeploy. Only Hasura and the
  Functions (as `NHOST_ADMIN_SECRET`) use it, so a new value and a redeploy contain this
  vector. TODO(owner): confirm that Nhost passes the new value to Functions as
  `NHOST_ADMIN_SECRET` after the redeploy.
- If the **Anthropic API key** is suspected compromised: revoke it in the Anthropic
  Console, create a new key, set it as `ANTHROPIC_API_KEY` in **Settings → Secrets**, and
  redeploy.
- If an **operator/admin account** (GitHub, Nhost, Plaid, Apple, Google, Expo, Anthropic)
  is suspected compromised: revoke its active sessions, rotate its password, and review its
  audit log (where the vendor provides one) for unauthorized changes.
- If an **Nhost session token** is suspected compromised for a specific user: revoke that
  user's refresh tokens (the `auth.refresh_tokens` rows for that user) or disable the user
  in the Nhost dashboard (**Auth → Users**). An access token that is already issued stays
  valid until it expires, which is at most 15 minutes. Prompt the user to sign in again.
  TODO(owner): confirm the exact Nhost dashboard control for this.

### 2. Eradicate

Remove the root cause — patch the vulnerability, revoke the compromised credential
permanently (not just rotate), or close the misconfiguration (e.g., a gap in a Hasura
`user` role permission in `nhost/metadata`).

### 3. Recover

Restore normal operation: redeploy Nhost Functions with rotated secrets, confirm the
deployed Hasura permissions match `nhost/metadata`, confirm Plaid items affected users need to re-link are surfaced to
them in-app rather than silently failing.

### 4. Notify

- **Users:** if the incident exposed Restricted or Confidential-tier data belonging to
  identifiable users, they are notified directly (email, using the address Nhost Auth
  already has for them) describing what happened, what data was involved, and what action
  they should take (e.g., re-link their bank).
- **Vendors:** Plaid, Nhost, and Anthropic are notified if the incident involves their systems or
  credentials they issued, since they may have their own obligations or mitigations.
- **Legal/regulatory:** once Penny Pilot has real users, applicable breach-notification
  law (state-level in the U.S., and any jurisdiction-specific requirement for users
  elsewhere) is assessed per-incident. No specific regulatory notification process is
  pre-built yet, since there are no production users as of this review — this is flagged
  as a pre-launch action item, not an oversight to be discovered later.

### 5. Post-incident review

Every incident gets a short written record: what happened, root cause, what was done,
what will change (a code fix, a new alert, a policy update) to prevent recurrence. This
document and the relevant subordinate policy are updated if the incident revealed a gap.

## Known current limitation

As a solo-operator team, there is no on-call rotation and no guarantee of immediate
response outside the founder's availability. This is disclosed rather than hidden; it is
the first process gap to close as the team grows or as the app takes on production
financial data at scale.
