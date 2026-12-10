# Penny Pilot

Penny Pilot is a friendly personal finance app prototype built with Expo, in a warm penny-copper palette with light and dark modes (see `docs/design-system.md`). The app is 4 tabs + a center action: **Overview** (safe-to-spend + month-pace gauge), **Transactions** (quizlet-style review + subscriptions), **Can I afford this?** (center button), **Plan** (budget envelopes + goal destinations), and **Logbook** (drillable reports + net worth). Setup runs as Penny the Wizard before handing off to the everyday app; settings live behind Penny's avatar. Includes mock service boundaries, mascot assets, and an Nhost (Postgres + Hasura + Auth + Functions) backend.

## Get started

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy environment defaults:

   ```bash
   cp .env.example .env
   ```

   Keep `EXPO_PUBLIC_DATA_SOURCE=mock` until an Nhost project is ready. The owner checklist is `docs/nhost-setup.md`.

3. Start the app:

   ```bash
   npm run web
   ```

## Data Modes

The app uses a switchable service registry in `src/services/index.ts`.

- `mock`: uses in-app prototype data and mock services.
- `nhost`: uses the Nhost GraphQL API, Auth, and Functions.

To switch to Nhost mode:

```bash
EXPO_PUBLIC_DATA_SOURCE=nhost
EXPO_PUBLIC_NHOST_SUBDOMAIN=your-subdomain
EXPO_PUBLIC_NHOST_REGION=us-east-1
```

Plaid secrets and the Hasura admin secret stay in Nhost, never in the Expo app.

## Transaction Setup

Penny Pilot supports two intended transaction paths:

- Bank sync: connect an account through Plaid for automatic transaction updates.
- Private bank export: download CSV/XLS/XLSX transactions from a bank or credit card website and import them without linking a live account.

Both paths should feed the same review queue so users can approve or correct Penny's category guesses.

## Useful Files

- Product brief: `docs/penny-pilot-v1-brief.md`
- Technical architecture: `docs/technical-architecture.md`
- Domain model: `src/domain/finance.ts`
- Service contracts: `src/services/contracts.ts`
- Mock services: `src/services/mock-finance-service.ts`
- Nhost services: `src/services/nhost-services.ts`
- Nhost schema and Hasura permissions: `nhost/migrations` and `nhost/metadata`
- Nhost setup checklist: `docs/nhost-setup.md`

## Checks

```bash
npm run lint
npx tsc --noEmit
```

## Near-Term Build Path

1. Create the Nhost Starter project and apply `nhost/` (see `docs/nhost-setup.md`).
2. Configure Apple and Google in Nhost Auth.
3. Set the Plaid secrets and connect the GitHub repo so Functions deploy.
4. Put the Nhost public env vars on Vercel Production and on the EAS development, preview, and production environments. `EXPO_PUBLIC_DATA_SOURCE` is already in `eas.json`. The subdomain and region stay in EAS, not in git.
5. Add an Expo development build for native Plaid Link.
