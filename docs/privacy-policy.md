# Penny Pilot Privacy Policy

**Last updated:** December 14, 2026
**Contact:** markstolte02@gmail.com

Penny Pilot is a personal finance app operated by Mark Stolte ("we," "us"). This policy
describes what data the app handles, where it goes, and what your choices are. It's written
to be read, not skimmed past — it is short because the app collects little.

## The short version

- **You need an account to use Penny Pilot.** Sign in with Apple or Google. We store the
  email and name they share, and the budget, transactions, and goals you keep, so your
  plan is saved to your account.
- **Connecting a bank is optional.** If you connect one through Plaid, transaction and
  balance data flows from your bank to our backend. We never see or store your bank
  username or password. You can also import a bank export, or type your pay and main
  bill, instead of linking.
- **Sorting charges can use AI.** When you review a batch, Penny sends merchant names and
  rounded amounts to Anthropic to suggest categories. It does not send your name, email,
  dates, or account numbers. There is no separate on/off switch. If the request fails, you
  sort those charges yourself.
- **Reminders stay on your phone.** On iPhone and Android, bill and spending reminders are
  scheduled on the device. They are not sent to us.
- We don't sell your data, we don't show ads, and we don't share your data with anyone
  except the service providers listed below who are required to run the app.

## What we collect, and when

**An account is required.** Setup starts with sign-in. The rest of the app does not open
until that succeeds. Sign-in is Apple or Google, through Nhost. We don't ask you for a
password.

**What we store for the account:**

- Your email address and display name, as shared by Apple or Google. With Apple you can
  use "Hide My Email," and the app works with a relay address.
- A user ID that ties your data to your account.
- The financial data you create or import: transactions (merchant, amount, date,
  category), budgets, goals, categories, and rules that remember how you sorted a
  merchant. This is stored in our database so it is there when you come back or switch
  devices. The app also keeps a working copy on your device.
- A record that you agreed to this policy: which version, and when.

**If you connect a bank account through Plaid:**

- Account metadata (institution name, account name, last-four mask, balances) and
  transaction history, provided by Plaid from your financial institution.
- Your bank sign-in credentials are entered directly with Plaid or your bank — **we never
  receive, see, or store them**. Plaid's handling of your data is described in
  [Plaid's End User Privacy Policy](https://plaid.com/legal/#end-user-privacy-policy).
- The credential Plaid issues us for ongoing sync (an "access token") is stored encrypted
  with AES-256-GCM, on top of whatever encryption the database host provides.

**If you skip the bank link:** you can import a CSV or Excel export from your bank, or
type your pay and main bill. The file is read on your device. What you keep is still
saved to your account, because you are signed in.

**Reminders:** On iPhone and Android you can turn on local reminders: a daily safe-to-spend
number, a bill name and amount the day before it is due, and optional notes about a
category or a goal. The app asks for notification permission first. The text is scheduled
on the phone with Expo's notification library. It is not uploaded to us or to Expo. The
website does not schedule these reminders. Deleting the app removes them.

**What we never collect:** your location, contacts, photos, browsing history, health data,
or payment card numbers. The app contains no advertising or cross-app tracking SDKs.

## How we use your data

Solely to provide the app's features: showing your transactions, suggesting categories,
building budgets, and projecting savings. Forecasting runs on your device. We do not use
your data to train our own models or build profiles across users. If that ever changes, it
will be disclosed here first, before it ships.

When you sort transactions in a batch, merchants the app could not place are sent to an
AI model (Anthropic's Claude) through our backend. The phone does not call Anthropic
directly. For each merchant we send:

- the merchant name
- purchase amounts, rounded to the nearest dollar
- the bank's category, when there is one
- the category you picked for that merchant before, when there is one
- the names of your budget categories and subcategories
- up to 40 other merchants you already sorted, with the category you chose

We do not send dates, account numbers, balances, your name, your email, or your user id
in that request. The guess is saved on your device so the same merchant is not asked
again. If the guess matches a category you already picked for that merchant, Penny files
it and shows an Undo button. Everything else waits until you accept it. If the request
fails, you sort those charges by hand.

We do not keep a separate copy of the text sent to Anthropic. An accepted category is
saved with your transactions, like any other category you choose. How long Anthropic keeps
API inputs, and whether they use them for training, is not recorded in this app's code.
We are not promising a retention period or a no-training term.
[Anthropic's privacy policy](https://www.anthropic.com/legal/privacy) is where they
describe API data.

## Who we share data with

Only the service providers required to operate the app:

| Provider | Role | What they process |
|---|---|---|
| [Nhost](https://nhost.io/legal/privacy-policy) | Accounts, database, and backend functions | Your account, the financial data listed above, and the calls that talk to Plaid and Anthropic |
| [Plaid](https://plaid.com/legal/#end-user-privacy-policy) | Bank connections | Your bank credentials (directly with your bank) and the account and transaction data it provides to us |
| [Anthropic](https://www.anthropic.com/legal/privacy) | AI category suggestions | The merchant fields listed above. We do not state how long they keep that request. |
| Apple / Google | Sign-in | The email and name they share when you choose them |
| [Vercel](https://vercel.com/legal/privacy-notice) | Website hosting | The public website at penny-pilot.net, including this page and the web app files. Your account and bank data are stored at Nhost, not on Vercel. |
| [Expo](https://expo.dev/privacy) | App builds and on-device reminders | Expo builds the iPhone and Android apps. Reminder text stays on your phone. Expo does not receive your bank data through this app. |

We may also disclose data if legally required to (for example, a valid subpoena). We have
never received such a request as of the date above.

We do not sell personal data and have not sold it in the past, as "sell" is defined under
the California Consumer Privacy Act (CCPA).

## Data retention and deletion

- **On this device:** a working copy of your plan stays on the phone or in the browser
  until you sign out, erase it, or delete the app. In Settings, **Erase and start fresh**
  clears that on-device plan (transactions, budget, goals, and imports) and runs setup
  again. It does not delete your account or disconnect a bank. Data already saved to your
  account, including bank transactions we have stored, can still be there.
- **Your account:** kept until you delete it. In Settings, open **Delete account** and
  confirm by typing Delete Account. The app then:
  1. Asks Plaid to disconnect each linked bank. If a bank cannot be disconnected, the
     account is not deleted, and you can try again.
  2. Deletes the account. That removes your profile and the records tied to it:
     transactions, bank accounts, categories, budgets, goals, merchant rules, the saved
     plan, consent records, and the related rows in our database.
  3. Clears the plan stored on this device and ends the sign-in session.
- A few things on the phone are not wiped by that button: notification switches, category
  guesses already saved on the device, and reminders the phone has already scheduled.
  Turn reminders off in Settings, or delete the app, to clear those.
- **If you cannot open the app:** email markstolte02@gmail.com from the address on the
  account. We aim to complete emailed requests within 30 days.
- **A bank, without deleting the account:** use **Disconnect** on that bank in Settings,
  email us at the address above, or use
  [Plaid Portal](https://my.plaid.com) — Plaid's own tool for viewing and revoking an
  app's connection to your bank.
- **AI requests:** we don't keep a separate log of what was sent. The guess saved on your
  device, and any category you accept, follow the deletion rules above. We can't say how
  long Anthropic keeps the request.
- **Backups:** we don't keep our own backup archive. If the database host keeps backups,
  deleted rows age out on their schedule. We have not confirmed that window.

## Security

Data in transit uses HTTPS. Your session can only read your own rows. Plaid access tokens
are encrypted with AES-256-GCM before they are stored. Sign-in sessions on your phone are
stored in the iOS Keychain / Android Keystore. On the website, the session is stored in
the browser. No security is perfect, but if we learn of a breach affecting your data, we
will notify you directly at the email on your account.

## Children

Penny Pilot is not directed at children under 13, and we do not knowingly collect data
from them. If you believe a child has created an account, contact us and we will delete it.

## Your rights

Depending on where you live (e.g., California, the EU/UK), you may have rights to access,
correct, export, or delete your personal data. Penny Pilot is small enough that there's no
form or portal — email markstolte02@gmail.com and a human (the developer) will handle it.
Deleting your account in the app is the fastest way to delete.

## Changes to this policy

If this policy changes materially, the date above will be updated and the app will ask you
to agree again before you continue. The current version is always at this URL.
