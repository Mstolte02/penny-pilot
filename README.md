# Penny Pilot

Penny Pilot is a personal finance app built with Expo. It has light and dark modes (see `docs/design-system.md`).

The tab bar has 3 tabs:

- **Today** shows a daily budget estimate, upcoming bills, and shortcuts to log a purchase or check its impact.
- **Month** shows the plan by category, distinguishes received and expected pay, and links to the monthly report.
- **Bills** shows upcoming expenses, subscriptions, set-asides and charges to review.

Money tools in the Today menu include goals, debt payoff, net worth and settings. First-time users can preview an example before signing in, then link a bank, import a file or start with a monthly pay estimate. The main bill is optional.

## How the daily estimate works

Tap **See the math** on Today to see recorded spending, set-asides and the last bank sync. Fixed bills sit outside the flexible budget. A manual plan started mid-month uses the share of the month from setup onward, unless earlier transactions arrive.

Set a next payday within 62 days to compare the daily budget with checking funds after monthly set-asides and unpaid fixed bills through payday. The check reserves bills due on payday and treats undated bills as due in each covered month. It uses available balances from visible USD checking accounts after a successful sync within the past 24 hours. The lower daily estimate wins. This is a planning estimate and bank activity can lag. The date expires on payday. Without eligible balances you can try a temporary balance in the breakdown.

Morning and monthly reminders open the relevant screen without repeating a saved dollar figure. Bill alerts are selected individually on mobile.

The app has mock services for local work and an Nhost backend (Postgres, Hasura GraphQL, Nhost Auth, and Nhost Functions).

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

- `mock`: uses demo data and mock services. The app makes no backend calls. This is the default when `EXPO_PUBLIC_DATA_SOURCE` is not `nhost`.
- `nhost`: uses the Nhost GraphQL API, Nhost Auth, and Nhost Functions.

EAS development, preview, and production builds set `EXPO_PUBLIC_DATA_SOURCE=nhost` in `eas.json`. `scripts/check-build-env.js` stops those builds, and a Vercel production build, when a Nhost value is missing. This prevents a release build that runs on demo data.

To switch to Nhost mode on your computer, set these in `.env`:

```bash
EXPO_PUBLIC_DATA_SOURCE=nhost
EXPO_PUBLIC_NHOST_SUBDOMAIN=your-subdomain
EXPO_PUBLIC_NHOST_REGION=us-east-1
```

Plaid secrets, the Plaid token encryption key, the Anthropic API key, and the Hasura admin secret stay in Nhost. They are never in the Expo app.

## Transaction Setup

Penny Pilot has two transaction paths:

- Bank sync: connect an account through Plaid. Nhost Functions get new transactions from Plaid.
- Private bank export: download a CSV, XLS, or XLSX file from a bank or credit card website, and import it. This path does not link an account.

Both paths feed the same review queue. The user approves or corrects each category guess. For merchants that rules cannot sort, the `categorize-merchants` function can ask an AI model for a guess.

## Useful Files

- Product brief: `docs/penny-pilot-v1-brief.md`
- Technical architecture: `docs/technical-architecture.md`
- Domain model: `src/domain/finance.ts`
- Service contracts: `src/services/contracts.ts`
- Mock services: `src/services/mock-finance-service.ts`
- Nhost services: `src/services/nhost-services.ts`
- Nhost schema and Hasura permissions: `nhost/migrations` and `nhost/metadata`
- Nhost Functions (Plaid, account deletion, AI sorting): `functions/`
- Nhost setup checklist: `docs/nhost-setup.md`
- Security policies: `docs/security/`

## Checks

```bash
npm test
npx tsc --noEmit
npm run lint
```

## Near-Term Build Path

1. Create the Nhost Starter project and apply `nhost/` (see `docs/nhost-setup.md`).
2. Configure Apple and Google in Nhost Auth.
3. Set the Plaid and Anthropic secrets. Connect the GitHub repo so Nhost deploys `main`.
4. Put the Nhost public env vars on Vercel Production and on the EAS development, preview, and production environments. `EXPO_PUBLIC_DATA_SOURCE` is already in `eas.json`. The subdomain and region stay in EAS, not in git.
5. Add an Expo development build for native Plaid Link.
