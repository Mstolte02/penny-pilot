# Vendor Risk Management

**Owner:** Mark Stolte, Founder — markstolte02@gmail.com
**Last reviewed:** 2026-12-13
**Stage:** Pre-launch / active development

## Purpose

Lists every third party with access to Penny Pilot's systems or user data, what they can
access, and how that relationship is reviewed. Penny Pilot's product is only as trustworthy
as this list, since financial data flows through several of these vendors by design.

## Vendor inventory

| Vendor | Role | Data it can access | Why chosen |
|---|---|---|---|
| **Plaid** | Bank account linking and transaction sync (`functions/plaid-*.ts`) | Bank login credentials (handled entirely within Plaid Link, never seen by Penny Pilot), account/transaction data it returns to Penny Pilot's backend | Industry-standard bank-data aggregator for consumer fintech apps; publishes its own security/compliance documentation (reviewed as part of vendor selection). |
| **Nhost** | Database (Postgres), Hasura GraphQL API, authentication (Nhost Auth), and Functions hosting. Replaced Supabase in November 2026. | Everything in the schema (see [Data Classification & Handling](data-classification-handling.md)) and the Nhost secrets; Nhost, as infrastructure operator, has the technical ability to access underlying storage, subject to Nhost's own controls | Managed Postgres + GraphQL + Auth + serverless functions in one platform, with per-role, per-row Hasura permissions that map well to a user-owned-data model, and deploys from GitHub. TODO(owner): record which Nhost security/compliance documents were reviewed. |
| **Anthropic** | AI category guesses for merchants the user has not sorted (`functions/categorize-merchants.ts`, Claude Haiku model `claude-haiku-5-5`) | Merchant names, rounded purchase amounts, the bank's category, the user's prior pick, the user's category list, and up to 40 merchants the user already sorted. No dates, account details, names, email addresses, or user ids are in the prompt. The request is sent from the Nhost Function; the app never calls Anthropic directly. | Fast, low-cost model for short sorting tasks; disclosed in the hosted privacy policy (`public/privacy/index.html`). This repo does not record Anthropic's API retention period or a no-training term for this account. The privacy policy does not promise either. Confirm the current commercial terms and write them here before stating them publicly. |
| **Vercel** | Hosts the web app and the static pages at `penny-pilot.net` (privacy policy, Plaid OAuth return page) | Public build output and public `EXPO_PUBLIC_*` values; no server secrets and no stored user data | Simple static hosting with deploys from GitHub. |
| **Apple** (Sign in with Apple, App Store, EAS code signing) | Identity provider for sign-in; app distribution | Apple ID identity claims (name/email, per Apple's privacy-relay options); no financial data | Required for iOS distribution and offered as a privacy-forward sign-in option for users. |
| **Google** (Google Sign-In, Play Console) | Identity provider for sign-in; app distribution | Google account identity claims (name/email); no financial data | Required for Android distribution and the most common alternative sign-in option. |
| **Expo / EAS** | Build and OTA update infrastructure | Source code at build time; no end-user financial data | Chosen as the React Native tooling and build platform for the whole app. |
| **GitHub** | Source control | Full source code, including infrastructure-as-code (`nhost/` migrations, Hasura metadata, `nhost.toml`, and `functions/`); no end-user data (secrets are git-ignored) | Standard source control; private repository. |
| **npm ecosystem (open-source dependencies)** | Libraries the app is built on | Runs as part of the app/build; see [Vulnerability Management](vulnerability-management.md) for how known-vulnerable packages are tracked | Standard for any React Native/Node project; risk is managed via dependency review, not vendor contract. |

## What's explicitly not a vendor here

Forecasting runs on the device. No third party receives data for forecasting. AI
categorization now uses Anthropic, which is listed in the inventory above with the data it
receives. Any new AI provider, or any new data sent to Anthropic, must be added to this
document and to the privacy policy before it goes live.

## Review criteria for a new vendor

Before adding a new vendor with access to Confidential or Restricted-tier data (per
[Data Classification & Handling](data-classification-handling.md)):

1. Does the vendor publish a security/compliance posture (SOC 2 report, security
   whitepaper, or equivalent)?
2. What is the minimum data/scope Penny Pilot needs to grant it, and can access be scoped
   to that minimum (API keys, OAuth scopes, IAM roles)?
3. Where are its secrets stored, and does that fit the pattern in
   [Access Control Policy](access-control-policy.md) (backend-only, never in the client)?
4. What is Penny Pilot's process if the vendor has an incident? (At minimum: monitor their
   status page/security advisories; assess exposure using the
   [Incident Response Plan](incident-response-plan.md).)

## Review cadence

This inventory is reviewed whenever a vendor is added or removed, and at minimum annually
alongside the [Risk Assessment Process](risk-assessment-process.md).
