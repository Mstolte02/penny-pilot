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
npm audit --audit-level=moderate
npx expo install --check
eas config --platform ios --profile production
```

After release approval, create an iOS production build in EAS. Verify its commit and version before [submitting that specific build](https://docs.expo.dev/submit/ios/). No automatic submission is configured. Start with internal testers. Complete beta information and review instructions before [external testing](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers).

## TestFlight handoff

The owner should approve the build and distribution separately. Check existing automatic distribution groups before submitting. Keep the uncommitted design preview out of the upload. Use a fresh checkout of the approved commit with no local changes.

```sh
git status --porcelain
git rev-parse HEAD
eas whoami
eas build --platform ios --profile production --non-interactive
```

Verify the EAS build details against the recorded commit, app identifier and build number. If credentials are missing, finish signing with the Apple team owner. After distribution approval, use `eas submit --platform ios --profile production --id BUILD_ID` with the verified production build ID. Check processing in App Store Connect before assigning testers. Use the [session guide](beta-sessions.md) and [offline scorecard](beta-scorecard.html) for the first round.

### Suggested TestFlight description

Penny Pilot helps you plan bills, set money aside for bigger costs, and see how a purchase could change your daily budget. Start by entering sample monthly pay and a bill. Bank linking is optional.

### Suggested What to Test

Try the manual setup, preview a purchase, log it and undo it. Check how a split purchase and a reimbursement affect the monthly report. Tell us where you hesitated and which numbers were unclear. Please use made-up amounts and merchants. Keep account information and personal screenshots out of feedback.

## What to test

- Sign in with Apple and Google. Start without a bank. Enter monthly pay, check a purchase and explain today’s estimate.
- Check the estimate when bank data expires. Try a manual checking balance and confirm the preview stays temporary.
- Review merchants with AI off and confirm no categorization request occurs. Enable suggestions, review another merchant and switch them off. Confirm the suggestion cache clears.
- Correct a single purchase in a monthly report. Verify totals, a refund and the next sync.
- Save CSV and JSON to Files. Open both, check amounts and balances, cancel a share and retry.
- Switch between two authorized test accounts with distinct sample data. Check profile, transactions, exports and AI preferences for isolation after sign-out and after a cold launch.
- Test Plaid sandbox connection, redirect, refresh, reconnect and disconnect. Use synthetic data for feedback and screenshots.
