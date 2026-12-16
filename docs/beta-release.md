# Penny Pilot iOS beta

The production profile builds for the App Store and TestFlight. The preview and development profiles use internal distribution. Build a new native binary for the export share sheet.

## Release checks

1. Check GitHub CI, Nhost and Vercel for the exact commit. Confirm that the public privacy page agrees with sign-in and Settings. The [Plaid checklist](security/plaid-remediation-attestations-2027.md) tracks the January 7, 2027 deadline.
2. Verify Nhost permissions and sign-in methods in the deployed project. The general sign-up setting allows new users. Apple and Google buttons alone cannot establish whether password sign-up is closed.
3. Verify administrator MFA with each provider on the checklist. Keep evidence private. Confirm the intended Plaid environment before connecting accounts.
4. In App Store Connect, check the Apple team, signing credentials, associated domains and bundle ID `com.pennypilot.finance`. EAS manages build numbers remotely. If Apple already has a build and EAS has no remote version, initialize EAS with the last uploaded number following [Expo’s build version guide](https://docs.expo.dev/build-reference/app-versions/).

## Build and delivery

Use a clean checkout and the intended EAS account. Check the production Nhost region and subdomain. Run the following local checks before building.

```sh
npm ci
npm test -- --runInBand
npx tsc --noEmit
npm run lint
npm audit --omit=dev --audit-level=high
npx expo install --check
eas config --platform ios --profile production
```

After release approval, create an iOS production build in EAS. Verify its commit and version before [submitting that specific build](https://docs.expo.dev/submit/ios/). No automatic submission is configured. Start with internal testers. Complete beta information and review instructions before [external testing](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers).

## What to test

- Sign in with Apple and Google. Start without a bank. Enter monthly pay, check a purchase and explain today’s estimate.
- Check the estimate when bank data expires. Try a manual checking balance and confirm the preview stays temporary.
- Review merchants with AI off and confirm no categorization request occurs. Enable suggestions, review another merchant and switch them off. Confirm the suggestion cache clears.
- Correct a single purchase in a monthly report. Verify totals, a refund and the next sync.
- Save CSV and JSON to Files. Open both, check amounts and balances, cancel a share and retry.
- Switch between two authorized test accounts with distinct sample data. Check profile, transactions, exports and AI preferences for isolation after sign-out and after a cold launch.
- Test Plaid sandbox connection, redirect, refresh, reconnect and disconnect. Use synthetic data for feedback and screenshots.
