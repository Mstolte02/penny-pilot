# Plaid Sandbox Setup

Penny Pilot keeps Plaid secrets in Nhost Functions. The app only asks Nhost for a short-lived Link token. Full project setup is `docs/nhost-setup.md`.

## 1. Plaid Dashboard

Create a Plaid account and use Sandbox first.

Add these app identifiers in Plaid when you are ready to test native OAuth flows:

- iOS bundle identifier: `com.pennypilot.finance`
- Android package name: `com.pennypilot.finance`
- OAuth redirect URI: `https://penny-pilot.net/plaid/oauth`

Plaid OAuth redirect URIs must use HTTPS. On iOS/React Native this HTTPS URL must
be configured as a Universal Link for the app. Custom URI schemes such as
`pennypilot://plaid/oauth` are not supported for Plaid OAuth.

For iOS Universal Links, host these files on the same HTTPS domain:

- `/.well-known/apple-app-site-association`
- `/plaid/oauth`

The local copies live in `public/.well-known/apple-app-site-association` and
`public/plaid/oauth/index.html`.

## 2. Nhost secrets

Set these in the Nhost project under **Settings → Secrets** (not in the Expo app):

- `PLAID_CLIENT_ID`
- `PLAID_SECRET` (the sandbox secret until production is approved)
- `PLAID_ENV=sandbox`
- `PLAID_PRODUCTS=transactions`
- `PLAID_COUNTRY_CODES=US`
- `PLAID_REDIRECT_URI=https://penny-pilot.net/plaid/oauth`
- `PLAID_ANDROID_PACKAGE_NAME=com.pennypilot.finance`
- `PLAID_TOKEN_ENCRYPTION_KEY` from `openssl rand -base64 32`
- `PLAID_WEBHOOK_URL=https://<subdomain>.functions.<region>.nhost.run/v1/plaid-webhook`

Create the webhook secret before deploying the config that references it. In the Plaid dashboard for this environment, set the same URL as the webhook endpoint so `SYNC_UPDATES_AVAILABLE` and `HISTORICAL_UPDATE` reach Penny. Transactions must stay enabled. Recurring bills use `/transactions/recurring/get`, which is part of Transactions. If Plaid says that product is not ready, Penny detects bills from the transactions instead.

## 3. Deploy Functions

Connect the GitHub repository. A push deploys:

- `plaid-create-link-token`
- `plaid-exchange-public-token`
- `plaid-sync-transactions`
- `plaid-webhook`
- `plaid-remove-item`
- `delete-account`

They live in `functions/` and run on Node.js. The Starter plan stops a function at 10 seconds, so sync saves the Plaid cursor after each page and the app calls again when the response says `partial: true`.

## 4. Native Build

Plaid Link uses native code, so it will not open inside Expo Go or the web build.

Use an EAS development build. The iOS Associated Domains entitlement is native,
so changing the Universal Link domain requires a fresh iOS build:

```sh
eas build --profile development-device --platform ios
```

After installing the development build on a simulator or device, run:

```sh
npx expo start --dev-client
```
