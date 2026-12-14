# Password & MFA Policy

**Owner:** Mark Stolte, Founder — markstolte02@gmail.com
**Last reviewed:** 2026-12-13
**Stage:** Pre-launch / active development

## Purpose

Describes how Penny Pilot authenticates end users and what MFA is required for the
operator/admin accounts that run the product. Split into those two halves deliberately,
since they work differently.

## End-user authentication

Penny Pilot **does not implement its own password store**. The app has no password screen,
no password hashing routine, and no "forgot password" flow. Sign-in goes through Nhost
Auth. The app offers Apple and Google as the only providers (`nhost/nhost.toml`,
`docs/nhost-setup.md`) and uses the OAuth PKCE flow (`src/services/nhost-services.ts`,
`src/services/nhost-client.ts`).

Nhost Auth owns the `auth.users` table, and that table has a `password_hash` column. Penny
Pilot does not write to it. `nhost/nhost.toml` keeps an `emailPassword` section (minimum
length 9, email verification required) and `signUp.enabled = true`. The intended state is
`hibpEnabled = true` (breach-list check). Anonymous, passwordless email, SMS, email OTP,
and WebAuthn sign-in are off. TODO(owner): confirm that email-and-password sign-up is not
open to real users, or turn it off in Nhost. The app has no screen for it, but the config
does not show it as disabled.

Practical consequences:

- Password strength, password rotation, and account-recovery flows are Apple's and Google's
  responsibility, not Penny Pilot's — both providers already meet or exceed typical
  password-policy requirements (length, breach-list checks, recovery flows) for their own
  accounts.
- **MFA for end users** is likewise delegated: any user who has 2-factor authentication
  enabled on their Apple ID or Google account gets that protection on their Penny Pilot
  sign-in automatically, with no additional configuration in this app. Penny Pilot cannot
  weaken or bypass a user's Apple/Google MFA.
- Nhost Auth has its own TOTP MFA. It is off (`[auth.totp] enabled = false` in
  `nhost/nhost.toml`). Penny Pilot does not add a first-party MFA factor.
- The session that Nhost Auth issues after sign-in is stored with `expo-secure-store` (iOS
  Keychain / Android Keystore) on native platforms (`src/services/nhost-client.ts`). The
  web build stores it in `localStorage`. The web build is deployed to `penny-pilot.net`, so
  this is a known, accepted limitation of the web target.
- Access tokens expire after 15 minutes. Refresh tokens expire after 30 days. Penny Pilot
  does not persist the underlying Apple/Google credential, only the Nhost session.
- Nhost Auth limits sign-in attempts: 10 per 5 minutes for brute-force protection, 10
  sign-ups per 5 minutes, and 100 requests per minute overall (`[auth.rateLimit]`). The
  intended state also sets `concealErrors = true` and turns Gravatar off.

If Penny Pilot ever offers email/password sign-in in the app, this policy must be updated
first to define a password policy (minimum length, breach-list check, hashing algorithm)
and to require MFA enrollment, before that flow ships.

## Operator/admin account requirements

Every system listed in the [Access Control Policy](access-control-policy.md) table (GitHub,
Nhost, Plaid, Apple Developer, Google Cloud/Play Console, Expo/EAS, Anthropic Console) must
have:

- A unique, randomly generated password stored in a password manager — no reused or
  human-memorable passwords for these accounts.
- Multi-factor authentication enabled, using an authenticator app or hardware key rather
  than SMS where the provider supports it.

| System | MFA required | Status |
|---|---|---|
| GitHub | Yes | Founder-managed; verify enrollment at each policy review. |
| Nhost dashboard | Yes | Founder-managed. TODO(owner): confirm MFA is on for the Nhost account. It replaced Supabase in November 2026. |
| Plaid dashboard | Yes | Founder-managed; verify enrollment at each policy review. |
| Apple Developer / App Store Connect | Yes (Apple ID 2FA is mandatory) | Enforced by Apple. |
| Google Cloud / Play Console | Yes | Founder-managed; verify enrollment at each policy review. |
| Expo/EAS | Yes | Founder-managed; verify enrollment at each policy review. |
| Vercel (hosts `penny-pilot.net`) | Yes | Founder-managed. TODO(owner): confirm MFA is on for the Vercel account. |
| Anthropic Console (holds `ANTHROPIC_API_KEY`) | Yes | Founder-managed. TODO(owner): confirm MFA is on for the Anthropic account. |

"Founder-managed" statuses above are self-attested rather than independently audited, which
is appropriate for a one-person team; this table is re-verified at each policy review (see
[Risk Assessment Process](risk-assessment-process.md)) rather than assumed.

## Future team growth

When a second person is granted access to any operator/admin system, they must enable MFA
on that system before receiving credentials, and their access must be revocable
independently of the founder's (i.e., a named account, not a shared login).
