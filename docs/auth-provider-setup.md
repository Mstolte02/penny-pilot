# Auth Provider Setup

Apple and Google sign-in go through Nhost Auth. Use `docs/nhost-setup.md` for the callback URLs (`https://<subdomain>.auth.<region>.nhost.run/v1/signin/provider/apple/callback` and the same path with `google`), the Nhost secrets, and the app redirect allow-list. The dashboard clicks below are unchanged; replace the old Supabase callback host with the Nhost auth host above.

## Current App Values

- Nhost subdomain: `hmkyetqzfjnivqsakqfh`
- Nhost region: `us-east-1`
- App scheme: `pennypilot`
- Local web callback: `http://localhost:8081/auth/callback`
- Production web callback: `https://penny-pilot.net/auth/callback`
- Native callback (the exact URL the app sends, including on an iOS dev build): `pennypilot://auth/callback`
- Google redirect URI in Google Cloud: `https://hmkyetqzfjnivqsakqfh.auth.us-east-1.nhost.run/v1/signin/provider/google/callback`
- Apple return URL: `https://hmkyetqzfjnivqsakqfh.auth.us-east-1.nhost.run/v1/signin/provider/apple/callback`
- Apple Services ID domain: `hmkyetqzfjnivqsakqfh.auth.us-east-1.nhost.run`

The deleted Supabase project is not a callback host. A dev build pointed at it fails with a hostname error.

## Nhost redirect allow-list

`nhost/nhost.toml` already allows the callbacks above, plus `http://127.0.0.1:8081/auth/callback`. Deploy that file (Git or `nhost up cloud`) so the running project matches it. Preview `*.vercel.app` URLs are not allowed.

## Google Provider

In Google Cloud:

1. Create or select a Google Cloud project.
2. Configure OAuth consent screen.
3. Create OAuth credentials for a web application.
4. Add authorized redirect URI:
   - `https://hmkyetqzfjnivqsakqfh.auth.us-east-1.nhost.run/v1/signin/provider/google/callback`
5. Copy the Google Client ID and Client Secret.

In Nhost (**Settings → Secrets**), set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. `nhost.toml` turns the Google provider on and reads those secrets. Also add `https://hmkyetqzfjnivqsakqfh.auth.us-east-1.nhost.run` as an authorized JavaScript origin on the Google client.

## Apple Provider

The app code is already complete — `signInWithApple` uses the same Nhost PKCE browser
flow as Google (`src/services/nhost-services.ts`), so this is configuration only.
App Store guideline 4.8 requires Sign in with Apple to *work* (not just render a button)
in any build that offers Google sign-in, so finish this before submitting to review.

### Apple Developer portal (developer.apple.com/account)

1. **App ID capability:** Certificates, Identifiers & Profiles → **Identifiers** → open
   `com.pennypilot.finance` → check **Sign in with Apple** → Save.
2. **Services ID** (this is the OAuth client for the browser-based flow the app uses):
   Identifiers → **+** → **Services IDs** → identifier `com.pennypilot.finance.web`
   (must differ from the App ID), description "Penny Pilot Sign In" → Register.
3. Open the new Services ID → check **Sign in with Apple** → **Configure**:
   - Primary App ID: `com.pennypilot.finance`
   - Domains: `hmkyetqzfjnivqsakqfh.auth.us-east-1.nhost.run`
   - Return URLs: `https://hmkyetqzfjnivqsakqfh.auth.us-east-1.nhost.run/v1/signin/provider/apple/callback`
   - Save.
4. **Private key:** **Keys** → **+** → name "Penny Pilot SIWA" → check
   **Sign in with Apple** → Configure → Primary App ID `com.pennypilot.finance` →
   Register → **Download the `.p8` file** (Apple only lets you download it once — store
   it in your password manager, never commit it; `.p8` is already git-ignored). Note the
   **Key ID** shown on that page and your **Team ID** (top-right of the portal).

### Generate the client secret

Apple doesn't hand you a client secret like Google does — it's a JWT you sign yourself
with the `.p8` key. Use the zero-dependency script in this repo:

```sh
node scripts/generate-apple-client-secret.mjs \
  --key ~/path/to/AuthKey_XXXXXXXXXX.p8 \
  --key-id XXXXXXXXXX \
  --team-id YOURTEAMID \
  --services-id com.pennypilot.finance.web
```

Nhost does not use that JWT. Put the `.p8` itself in the `APPLE_PRIVATE_KEY` secret (include the BEGIN/END lines), and set `APPLE_CLIENT_ID` (the Services ID), `APPLE_TEAM_ID`, and `APPLE_KEY_ID`. `nhost.toml` enables Apple and reads those secrets. The JWT script is only a fallback if a dashboard ever asks for a client secret. Never paste the `.p8` into a web-based JWT generator.

Test on the web (`/setup` or `/auth` → Continue with Apple) and in an iOS development build.

Note: users may choose Apple's **Hide My Email**, so `profiles.email` can be a
`@privaterelay.appleid.com` address — the app treats it like any other email.

## App Mode Switch

Local demo mode stays on mock data and does not call Nhost:

```bash
EXPO_PUBLIC_DATA_SOURCE=mock
```

The iOS dev build, preview, production, and penny-pilot.net use:

```bash
EXPO_PUBLIC_DATA_SOURCE=nhost
EXPO_PUBLIC_NHOST_SUBDOMAIN=hmkyetqzfjnivqsakqfh
EXPO_PUBLIC_NHOST_REGION=us-east-1
```

Restart the Expo dev server after changing `.env` so the values reload. `docs/nhost-setup.md` lists the Nhost secrets and the allow-list in `nhost/nhost.toml`.
