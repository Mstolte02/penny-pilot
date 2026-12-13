import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';
import { createPlaidLinkSession, type LinkExit, type LinkSuccess } from 'react-native-plaid-link-sdk';

import { PillButton } from '@/components/penny-ui';
import { bankConnectIntent } from '@/domain/setup-wizard';
import { useConsent } from '@/hooks/use-consent';
import { authService, bankSyncService } from '@/services';
import { useFinance } from '@/services/finance-store';
import { pullUntilHistoryReady } from '@/services/history-sync';
import { userFacingError, userFacingMessage } from '@/services/user-facing-error';

type BankLinkButtonProps = {
  label?: string;
  onStatusChange?: (message: string) => void;
  /** Called after a bank is connected (or found to be connected already). */
  onConnected?: () => void;
  /** Called once, when a signed-in tap is about to open Plaid. */
  onStart?: () => void;
};

/**
 * Opens Plaid Link on the first tap. Success, cancel, and error still use a native
 * alert. A signed-out tap never asks the server for a link token.
 */
export function BankLinkButton({
  label = 'Connect bank',
  onStatusChange,
  onConnected,
  onStart,
}: BankLinkButtonProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const { grant } = useConsent();
  const { refreshBank } = useFinance();

  const updateStatus = (message: string) => {
    onStatusChange?.(message);
  };

  const fail = (message: string) => {
    const friendly = userFacingMessage(message, "Couldn't connect your bank.");
    setBusy(false);
    updateStatus(friendly);
    Alert.alert("Couldn't connect your bank", friendly);
  };

  const handleSuccess = async (success: LinkSuccess) => {
    try {
      updateStatus('Bank connected. Pulling your first transactions...');
      const institution = await bankSyncService.exchangePublicToken(success.publicToken);
      if (institution.duplicate) {
        const message = `${institution.name} is already connected, so Penny kept the one you had. If it stopped syncing, tap Reconnect next to it under Bank Accounts.`;
        updateStatus(message);
        Alert.alert('Already connected', message);
        onConnected?.();
        return;
      }
      // The first response is usually the last month or so. Plaid keeps preparing the
      // rest (up to the days_requested window) and reports it as a later sync. Keep
      // pulling until that historical update is in, instead of stopping at the first rows.
      updateStatus(`Pulling history from ${institution.name}...`);
      const syncResult = await pullUntilHistoryReady(() => bankSyncService.syncTransactions(institution.id), {
        sleep: (ms) =>
          new Promise((resolve) => {
            updateStatus(`Still pulling older transactions from ${institution.name}...`);
            setTimeout(resolve, ms);
          }),
      });
      // Pull the new rows into the phone right away, sorted against the budget, and draft
      // a plan from them. If older months are still coming, the next open keeps pulling.
      await refreshBank({ fillEmptyLines: true, historyPending: syncResult.historicalComplete !== true });
      const message = syncResult.historicalComplete
        ? syncResult.added > 0
          ? `${institution.name} synced. ${syncResult.added} transactions came in. Penny drafted a budget from them. Anything still unsorted is on your radar.`
          : `${institution.name} is connected. Penny didn't find any transactions in the history Plaid returned.`
        : syncResult.added > 0
          ? `${institution.name} synced ${syncResult.added} recent transactions. Older months are still on the way, and Penny will keep pulling them.`
          : `${institution.name} is connected, but your history is still on its way. Penny will pull it in the background.`;
      updateStatus(message);
      Alert.alert('Bank connected', message);
      onConnected?.();
    } catch (error) {
      fail(userFacingError(error, "Bank sync didn't finish."));
    } finally {
      setBusy(false);
    }
  };

  const handleExit = (exit: LinkExit) => {
    setBusy(false);
    if (exit.error) {
      fail(exit.error.displayMessage || exit.error.errorMessage || 'Plaid closed with an error.');
    } else {
      updateStatus('Bank connection cancelled.');
    }
  };

  const startLink = async () => {
    setBusy(true);
    updateStatus('Creating a secure Plaid connection...');
    try {
      // Record the Plaid-specific consent (locally + server audit trail) before linking.
      await grant(['privacy_terms', 'plaid_data_sharing'], 'plaid_link_prompt');
      const { linkToken } = await bankSyncService.createLinkToken();
      const session = await createPlaidLinkSession({
        token: linkToken,
        onSuccess: (success) => void handleSuccess(success),
        onExit: handleExit,
        onEvent: () => undefined,
        onLoad: () => updateStatus('Plaid is ready. Choose your bank to continue.'),
      });
      await session.open(true);
    } catch (error) {
      fail(userFacingError(error, "Couldn't open Plaid Link."));
    }
  };

  const onPress = async () => {
    if (busy) return;
    setBusy(true);
    // The server only makes a Plaid link for a signed-in account. A miss here must
    // not call create-link-token (that fetch is what surfaces a raw network error).
    let signedIn = false;
    try {
      signedIn = Boolean(await authService.getCurrentUser());
    } catch (error) {
      fail(userFacingError(error, "Couldn't check your account."));
      return;
    }
    if (bankConnectIntent(signedIn) === 'require-sign-in') {
      setBusy(false);
      updateStatus('Sign in before connecting a bank.');
      Alert.alert(
        'Sign in first',
        'Your bank connects to your Penny Pilot account. Sign in with Apple or Google, then come back and connect.',
        [
          { text: 'Not now', style: 'cancel' },
          { text: 'Go to sign in', onPress: () => router.push('/auth') },
        ]
      );
      return;
    }
    onStart?.();
    await startLink();
  };

  return (
    <PillButton tone="primary" disabled={busy} onPress={() => void onPress()}>
      {busy ? 'Connecting...' : label}
    </PillButton>
  );
}

type ReconnectBankButtonProps = {
  institutionId: string;
  institutionName: string;
  onStatusChange?: (message: string) => void;
  onDone?: () => void;
};

/**
 * Repairs a bank that needs the user to sign in again (a changed password, an expired
 * consent). Plaid's update mode keeps the same connection, so no transaction is duplicated.
 */
export function ReconnectBankButton({
  institutionId,
  institutionName,
  onStatusChange,
  onDone,
}: ReconnectBankButtonProps) {
  const [busy, setBusy] = useState(false);
  const { refreshBank } = useFinance();

  const finish = (message: string, title?: string) => {
    setBusy(false);
    onStatusChange?.(message);
    if (title) Alert.alert(title, message);
  };

  const start = async () => {
    if (busy) return;
    setBusy(true);
    onStatusChange?.(`Opening ${institutionName}...`);
    try {
      const { linkToken } = await bankSyncService.createLinkToken({ itemId: institutionId });
      const session = await createPlaidLinkSession({
        token: linkToken,
        onSuccess: () => {
          void (async () => {
            try {
              onStatusChange?.(`${institutionName} is back. Catching up on your transactions...`);
              await bankSyncService.syncTransactions(institutionId);
              await refreshBank();
              finish(`${institutionName} is reconnected and up to date.`, 'Bank reconnected');
              onDone?.();
            } catch (error) {
              finish(userFacingError(error, "Sync didn't finish."), "Couldn't sync");
            }
          })();
        },
        onExit: (exit) =>
          exit.error
            ? finish(
                exit.error.displayMessage || exit.error.errorMessage || 'Plaid closed with an error.',
                "Couldn't reconnect"
              )
            : finish('Reconnect cancelled.'),
        onEvent: () => undefined,
      });
      await session.open(true);
    } catch (error) {
      finish(userFacingError(error, "Couldn't open Plaid Link."), "Couldn't reconnect");
    }
  };

  return (
    <PillButton tone="primary" disabled={busy} onPress={() => void start()}>
      {busy ? 'Reconnecting...' : 'Reconnect'}
    </PillButton>
  );
}
