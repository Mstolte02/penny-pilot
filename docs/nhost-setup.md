# Nhost setup

Penny Pilot's backend is Nhost (Postgres, Hasura GraphQL, Auth, and Functions) on the Starter plan. This is the checklist for creating the project. The app cannot create the project or set secrets itself.

Starter limits that matter here: one active project, paused after 7 days without traffic, 1 GB database, 5 GB egress, 10 functions, and a **10 second** function timeout. Transaction sync saves the Plaid cursor after every page and returns early so the phone can call again before that timeout.

Recommended region: `us-east-1` (closest to the Vercel `iad1` deployments).

## 1. Create the project

1. Sign in at [https://app.nhost.io](https://app.nhost.io).
2. Create a **Starter** organization if you do not already have one. A Starter organization can have only one project running.
3. Create a project named `penny-pilot` in region **us-east-1** (N. Virginia).
4. Copy the project **subdomain** from the dashboard URL or the project settings. It is the `<subdomain>` in `https://<subdomain>.graphql.us-east-1.nhost.run`.

## 2. Connect GitHub and deploy this repo

1. In the project, open **Settings → Git** and connect `Mstolte02/penny-pilot`.
2. Set the deployment branch to the branch you want live (`main` after this pull request merges).
3. Nhost applies `nhost/migrations`, `nhost/metadata`, `nhost/nhost.toml`, and `functions/` on each push.

Do not push until the secrets in step 3 exist if Auth is configured to require them. `nhost.toml` turns Apple and Google on and reads their credentials from secrets. Add those secrets first, or the Auth service will fail to boot.

You can also apply the same files locally and push them with the CLI:

```bash
npm install -g @nhost/cli
nhost login
cd /path/to/penny-pilot
nhost link          # pick the penny-pilot project
nhost up cloud --subdomain <subdomain> --region us-east-1
```

`nhost up cloud` reapplies config, migrations, and metadata. A normal Git deploy does the same thing when the repository is connected.

## 3. Nhost secrets

In **Settings → Secrets**, set:

| Name | Value |
| --- | --- |
| `APPLE_CLIENT_ID` | Apple Services ID, for example `com.pennypilot.finance.web` |
| `APPLE_TEAM_ID` | 10-character Apple Team ID |
| `APPLE_KEY_ID` | Sign in with Apple key id |
| `APPLE_PRIVATE_KEY` | Contents of the Apple `.p8` key, including the BEGIN/END lines |
| `GOOGLE_CLIENT_ID` | Google OAuth web client id |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret |
| `PLAID_CLIENT_ID` | Plaid client id |
| `PLAID_SECRET` | Plaid secret for the environment below |
| `PLAID_ENV` | `sandbox` until Plaid production is approved, then `production` |
| `PLAID_PRODUCTS` | `transactions` |
| `PLAID_COUNTRY_CODES` | `US` |
| `PLAID_REDIRECT_URI` | `https://penny-pilot.net/plaid/oauth` |
| `PLAID_ANDROID_PACKAGE_NAME` | `com.pennypilot.finance` |
| `PLAID_TOKEN_ENCRYPTION_KEY` | `openssl rand -base64 32` |
| `PLAID_WEBHOOK_URL` | `https://<subdomain>.functions.us-east-1.nhost.run/v1/plaid-webhook` |
| `ANTHROPIC_API_KEY` | Anthropic API key for `categorize-merchants`. Server-side only. Never put it in the Expo app. |

Create `PLAID_WEBHOOK_URL` before the deploy that adds it to `nhost.toml`. Nhost renders that file with the secret, and a missing secret fails the functions deploy. The value is the function URL below, with this project's subdomain.

Hasura verifies session tokens with RS256. `nhost.toml` reads `NHOST_JWT_PUBLIC_KEY`, `NHOST_JWT_PRIVATE_KEY`, and `NHOST_JWT_KID`, which the platform creates with the project. Do not add a secret named `HASURA_GRAPHQL_JWT_SECRET`.

`NHOST_ADMIN_SECRET`, `NHOST_JWT_SECRET` (the rendered RS256 config), `NHOST_GRAPHQL_URL`, and `NHOST_AUTH_URL` are injected into Functions. Do not copy the admin secret into the Expo app or into Vercel.

The consent version `2026-12-14` is a Hasura column preset in `nhost/metadata/databases/default/tables/public_user_consents.yaml`. When `CONSENT_VERSION` in `src/constants/consent.ts` changes, change that preset in the same commit. Clients cannot write `version` or `created_at`. Deploy this metadata with the app, or new consent rows stay stamped with the previous version.

## 4. Auth redirect URLs

`nhost.toml` sets the client URL to `https://penny-pilot.net` and allows:

- `https://penny-pilot.net` and `https://penny-pilot.net/auth/callback`
- `http://localhost:8081` and `http://127.0.0.1:8081` (and those origins' `/auth/callback`)
- `pennypilot://auth/callback`

`https://*.vercel.app` is not allowed. Preview deployments are not an auth redirect target. Hasura CORS uses the same web origins. Requests with no `Origin` header (the native app) are still served. Nhost Functions echo only an allowlisted `Origin` and answer other browser origins with 403.

Replace `<subdomain>` below with the real subdomain. Region is `us-east-1`.

**Apple** (Services ID → Sign in with Apple → Configure):

- Domains: `<subdomain>.auth.us-east-1.nhost.run`
- Return URL: `https://<subdomain>.auth.us-east-1.nhost.run/v1/signin/provider/apple/callback`
- The App ID bundle is `com.pennypilot.finance`. The Services ID is what you put in `APPLE_CLIENT_ID`.

**Google** (OAuth client, type Web application):

- Authorized JavaScript origin: `https://<subdomain>.auth.us-east-1.nhost.run`
- Authorized redirect URI: `https://<subdomain>.auth.us-east-1.nhost.run/v1/signin/provider/google/callback`

The app sends the user back to exactly `pennypilot://auth/callback` on a phone (a dev build included; it does not put the Metro host in that URL), or to the web origin's `/auth/callback`, using PKCE. The verifier is kept in the iOS Keychain / Android Keystore, and in `sessionStorage` on web.

**Plaid** (dashboard, not Nhost):

- Redirect URI: `https://penny-pilot.net/plaid/oauth`
- iOS bundle id and Android package: `com.pennypilot.finance`
- That HTTPS page is the static file in `public/plaid/oauth`. It is not an Nhost URL.

## 5. Vercel and EAS env vars

Vercel **Production** and EAS **development**, **preview**, and **production** must have:

| Name | Value |
| --- | --- |
| `EXPO_PUBLIC_DATA_SOURCE` | `nhost` |
| `EXPO_PUBLIC_NHOST_SUBDOMAIN` | the subdomain from step 1 |
| `EXPO_PUBLIC_NHOST_REGION` | `us-east-1` |

`eas.json` sets `EXPO_PUBLIC_DATA_SOURCE=nhost` on the development, development-device, preview, and production profiles, and selects the matching EAS environment (`development`, `preview`, or `production`). Do not commit the subdomain or region. Create them as plaintext EAS environment variables:

```bash
eas env:create --environment development --name EXPO_PUBLIC_NHOST_SUBDOMAIN --value <subdomain> --visibility plaintext
eas env:create --environment development --name EXPO_PUBLIC_NHOST_REGION --value us-east-1 --visibility plaintext
```

Repeat for `preview` and `production` if those are not set yet. `scripts/check-build-env.js` fails a development, preview, production, or Vercel production build when any of the three values are missing. There is no anon key. The GraphQL API is authorized by the user's JWT.

## 6. Deploy Functions

Functions deploy with the Git integration. Endpoints:

- `https://<subdomain>.functions.us-east-1.nhost.run/v1/plaid-create-link-token`
- `https://<subdomain>.functions.us-east-1.nhost.run/v1/plaid-exchange-public-token`
- `https://<subdomain>.functions.us-east-1.nhost.run/v1/plaid-sync-transactions`
- `https://<subdomain>.functions.us-east-1.nhost.run/v1/plaid-webhook`
- `https://<subdomain>.functions.us-east-1.nhost.run/v1/plaid-remove-item`
- `https://<subdomain>.functions.us-east-1.nhost.run/v1/delete-account`
- `https://<subdomain>.functions.us-east-1.nhost.run/v1/categorize-merchants`

`categorize-merchants` answers 503 ("AI sorting is not set up yet") until `ANTHROPIC_API_KEY` is set.

`plaid-webhook` is called by Plaid, not by the app. It checks the `Plaid-Verification` signature, then continues `/transactions/sync` for that Item. New links send the webhook URL on the link token. The next sync also calls `/item/webhook/update` so a bank that is already connected starts receiving `SYNC_UPDATES_AVAILABLE` without a new link. Plaid only accepts an https URL.

In the Plaid dashboard, open the API keys / webhook settings for the same environment as `PLAID_ENV` and set the webhook URL to that same `plaid-webhook` address. The link-token field is what each Item uses. The dashboard value is the fallback for any Item that does not get one.

`days_requested` is 730 (24 months) and is sent only when an Item is created. A bank linked earlier keeps the shorter window from that link. Sync now backfills whatever Plaid already prepared for the original window. To ask for 24 months, disconnect that bank and connect it again. Update mode (Reconnect) does not change the window.

Confirm on **Deployments** that the Functions service succeeded. The phone calls them with the user access token. They use the admin secret only on the server, to read and write Plaid Items, accounts, and synced transactions.

## What Nhost does not mirror from Supabase

- There is no `anon` key. The public client is identified by subdomain and region.
- Postgres row level security is not the enforcement layer. Hasura permissions on the `user` role are. The Hasura admin secret bypasses them and is only used inside Functions.
- Account deletion is the Hasura `deleteUser` mutation on `auth.users` (tracked in metadata), after each Plaid item is revoked. That cascades to `public.profiles` and the finance tables.
- Forecasting stays on the device. The old Supabase forecast function names were never implemented, and the Starter plan's function cap is better spent on Plaid.
- Starter projects pause after a week of inactivity. Open the dashboard or send a request to wake one.
- Custom domains are a paid add-on. Auth and Functions stay on `*.nhost.run`. Plaid's OAuth return stays on `penny-pilot.net`, which is already serving the static association files.
