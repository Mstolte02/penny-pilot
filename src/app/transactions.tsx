import AsyncStorage from '@react-native-async-storage/async-storage';
import { manualRow } from '@/domain/quick-entry';
import { splitDraft } from '@/domain/allocations';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';

import {
  Card,
  PANEL_BOTTOM_INSET,
  PennyBadge,
  Pill,
  PillButton,
  Screen,
  SpeechBubble,
  ToggleChip,
} from '@/components/penny-ui';
import {
  formatTransactionMoney,
  LocalReviewModal,
  ReviewModal,
  SimilarReviewModal,
  TransactionEditorModal,
  TransferReviewModal,
} from '@/components/transaction-review';
import type {
  CategoryWithSubcategories,
  SimilarReviewState,
  TransactionEditorDraft,
} from '@/components/transaction-review';
import { BankSyncCard } from '@/components/bank-sync-card';
import { BatchReviewModal, type FiledSnapshot } from '@/components/batch-review';
import { BillsBoard } from '@/components/bills-board';
import { ChargeHistorySheet, type ChargeHistory } from '@/components/charge-history-sheet';
import { groupKey } from '@/domain/review-groups';
import { annualIncrease, detectSubscriptions } from '@/domain/subscriptions';
import { buildCategoryOptions, categoryPatch, CategoryEditSheet } from '@/components/category-edit-sheet';
import { FadeInUp } from '@/components/penny-motion';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { emptyStates } from '@/constants/penny-voice';
import type { Transaction } from '@/domain/finance';
import { PlannedExpenseModal } from '@/components/plan-editors';
import type { PlannedExpenseDraft } from '@/components/plan-editors';
import {
  SET_ASIDE_OFF_KEY,
  mergeSetAsides,
  monthlySetAsideTotal,
  plannedSetAsides,
  yearlyFromCharges,
  yearlyFromStreams,
} from '@/domain/set-aside';
import { listUpcomingBills } from '@/domain/lifetime-utility';
import { daysFrom } from '@/domain/daily-plan';
import { requestReminderPermission, scheduleCurrentReminders } from '@/services/local-reminders';
import { usePlanClock } from '@/services/safe-to-spend';
import { formatMoney, todayLocal } from '@/domain/mobile-finance';
import { useTheme } from '@/hooks/use-theme';
import { env } from '@/config/env';
import { categorizationService, financeDataService } from '@/services';
import type { CategorizationSuggestion } from '@/services/contracts';
import type { ImportPreview } from '@/services/csv-import';
import {
  lineMatchesTransaction,
  useFinance,
  type StoredTransaction,
} from '@/services/finance-store';
import { importFailureNeedsRebuild, pickImportPreview } from '@/services/import-file';

const SEGMENTS = [
  { label: 'Bills', value: 'subscriptions' },
  { label: 'Charges', value: 'feed' },
];

const BILL_REMINDERS_KEY = 'penny:billReminders';

function dayLabel(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Can't load transactions right now.";
}

const REVIEW_STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'at',
  'bill',
  'card',
  'checkcard',
  'co',
  'com',
  'company',
  'corp',
  'debit',
  'from',
  'inc',
  'llc',
  'online',
  'pay',
  'payment',
  'pos',
  'purchase',
  'store',
  'the',
  'to',
  'transaction',
  'web',
  'www',
]);

const REVIEW_WEAK_TOKENS = new Set(['apple', 'cash', 'card', 'pay', 'paypal', 'venmo', 'zelle']);

function reviewTokens(item: string) {
  return item
    .toLowerCase()
    .replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, ' ')
    .replace(/\b\d{4,}\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 1 && !REVIEW_STOP_WORDS.has(token));
}

function merchantKey(item: string) {
  return item
    .toLowerCase()
    .replace(/\b\d{1,2}\/\d{1,2}\b/g, ' ')
    .replace(/\b\d{4,}\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(inc|llc|store|payment|online|transfer|to|from|the|bill|com)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function fuzzyReviewScore(base: StoredTransaction, candidate: StoredTransaction) {
  const exactish = merchantKey(base.item) === merchantKey(candidate.item) && merchantKey(base.item).length > 0;
  const baseTokens = new Set(reviewTokens(base.item));
  const candidateTokens = new Set(reviewTokens(candidate.item));
  if (baseTokens.size === 0 || candidateTokens.size === 0) return exactish ? 1 : 0;

  const shared = Array.from(baseTokens).filter((token) => candidateTokens.has(token));
  const unionSize = new Set([...baseTokens, ...candidateTokens]).size;
  const sharedStrong = shared.some((token) => !REVIEW_WEAK_TOKENS.has(token));
  const jaccard = shared.length / Math.max(unionSize, 1);
  const subset = shared.length / Math.max(Math.min(baseTokens.size, candidateTokens.size), 1);
  const amountDiff = Math.abs(Math.abs(base.amount) - Math.abs(candidate.amount));
  const amountScale = Math.max(Math.abs(base.amount), Math.abs(candidate.amount), 1);
  const amountCloseness = Math.max(0, 1 - amountDiff / amountScale);
  if (shared.length > 0 && !sharedStrong) {
    return amountCloseness >= 0.9 ? amountCloseness * 0.95 : 0;
  }
  return Math.max(
    exactish ? 0.92 : 0,
    jaccard * 0.45 + subset * 0.35 + amountCloseness * 0.2
  );
}

function isLocalReviewNeeded(transaction: StoredTransaction) {
  if (transaction.source === 'sample') return false;
  // Keyword guesses stay here until the user confirms the merchant.
  if (transaction.needsReview) return true;
  return (
    transaction.type === 'expense' &&
    (!transaction.category || transaction.category === 'Uncategorized')
  );
}

export default function TransactionsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ review?: string; add?: string; week?: string }>();
  const {
    transactions: storeTransactions,
    spending,
    planLines,
    setPlanLines,
    addTransactions,
    updateTransaction,
    deleteTransaction,
    cancelFlags,
    setCancelFlags,
    setTransactionEdits,
    resolvedReviewIds,
    markReviewResolved,
    guessCategory,
    refreshBank,
    recurringStreams,
    plannedExpenses,
    setPlannedExpenses,
  } = useFinance();
  const [active, setActive] = useState('subscriptions');
  const [billReminders, setBillReminders] = useState<Record<string, boolean>>({});
  const [setAsideOff, setSetAsideOff] = useState<string[]>([]);
  const [expenseDraft, setExpenseDraft] = useState<PlannedExpenseDraft | null>(null);
  const [reviewItems, setReviewItems] = useState<Transaction[]>([]);
  const [categories, setCategories] = useState<CategoryWithSubcategories[]>([]);
  const [suggestions, setSuggestions] = useState<Record<string, CategorizationSuggestion>>({});
  const [reviewOpen, setReviewOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editor, setEditor] = useState<TransactionEditorDraft | null>(null);
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [lastImport, setLastImport] = useState<string | null>(null);
  const [transferReviewQueue, setTransferReviewQueue] = useState<StoredTransaction[]>([]);
  const [localReviewOpen, setLocalReviewOpen] = useState(false);
  const [batchReviewOpen, setBatchReviewOpen] = useState(false);
  const [categoryEditFor, setCategoryEditFor] = useState<StoredTransaction | null>(null);
  /** Set when the one-by-one review only covers the rows batch review left over. */
  const [oneAtATimeIds, setOneAtATimeIds] = useState<string[] | null>(null);
  const [similarReview, setSimilarReview] = useState<SimilarReviewState>(null);
  const [showHistoricalSubscriptions, setShowHistoricalSubscriptions] = useState(false);
  const [showFormatHelp, setShowFormatHelp] = useState(false);
  const [weekOnly, setWeekOnly] = useState(false);
  const [showRecent, setShowRecent] = useState(false);

  const now = usePlanClock();
  const setAsides = useMemo(
    () =>
      mergeSetAsides(
        yearlyFromStreams(recurringStreams),
        yearlyFromCharges(storeTransactions),
        plannedSetAsides(plannedExpenses, now)
      ),
    [plannedExpenses, recurringStreams, storeTransactions, now]
  );

  const asOf = todayLocal(now);
  const subscriptions = useMemo(() => {
    const fixedLines = planLines.filter((line) => line.type === 'fixed');
    const real = storeTransactions.filter((row) => row.source !== 'sample');
    return detectSubscriptions(real, recurringStreams, (row) =>
      fixedLines.some((line) => lineMatchesTransaction(row as StoredTransaction, line)), asOf
    ).map((subscription) => {
      const sample = real.find((row) => row.item === subscription.name);
      return {
        ...subscription,
        activeAsOf: subscription.lastSeen,
        inBudget: sample ? planLines.some((line) => lineMatchesTransaction(sample, line)) : false,
      };
    });
  }, [storeTransactions, planLines, recurringStreams, asOf]);
  const activeSubscriptions = subscriptions.filter((subscription) => subscription.active);
  const horizon = daysFrom(now, 13);
  const renewals = activeSubscriptions.filter(item => item.nextExpected && item.nextExpected >= asOf && item.nextExpected <= horizon)
    .sort((a, b) => a.nextExpected!.localeCompare(b.nextExpected!));
  const increases = activeSubscriptions.filter(item => item.priceRise);
  const historicalSubscriptions = subscriptions.filter((subscription) => !subscription.active);
  const visibleSubscriptions = showHistoricalSubscriptions ? historicalSubscriptions : activeSubscriptions;
  const monthlyBurn = activeSubscriptions.reduce((sum, subscription) => sum + subscription.monthly, 0);
  const [showAllSubscriptions, setShowAllSubscriptions] = useState(false);
  const [history, setHistory] = useState<ChargeHistory | null>(null);
  const openBillHistory = (name: string) => {
    const line = planLines.find((candidate) => candidate.type === 'fixed' && candidate.name === name);
    const rows = storeTransactions.filter(
      (row) =>
        row.source !== 'sample' &&
        row.type === 'expense' &&
        (row.item === name || (line != null && lineMatchesTransaction(row, line)))
    );
    setHistory({ title: name, subtitle: line ? `Bill · ${formatMoney(line.amount)} planned a month` : 'Bill', rows });
  };
  const openSubscriptionHistory = (id: string) => {
    const subscription = subscriptions.find((candidate) => candidate.id === id);
    const rows = storeTransactions.filter(
      (row) => row.source !== 'sample' && row.type === 'expense' && groupKey(row.item) === id
    );
    setHistory({
      title: subscription?.name ?? id,
      subtitle: subscription
        ? `Subscription · ${subscription.cycle} · ${formatMoney(subscription.amount)} each`
        : 'Subscription',
      rows,
    });
  };
  // Only subscriptions that need a look show on the Bills board; the rest sit behind See all.
  const subscriptionFlags = activeSubscriptions
    .filter((subscription) => cancelFlags[subscription.id] || subscription.priceRise || !subscription.inBudget)
    .map((subscription) => ({
      id: subscription.id,
      name: subscription.name,
      monthly: subscription.monthly,
      note: cancelFlags[subscription.id]
        ? 'You flagged this to cancel'
        : subscription.priceRise
          ? `Price went up: ${formatMoney(subscription.priceRise.from, 2)} to ${formatMoney(subscription.priceRise.to, 2)}`
          : 'Not in your budget yet',
    }));
  const categoryOptions = useMemo(
    () => buildCategoryOptions(planLines, storeTransactions),
    [planLines, storeTransactions]
  );

  // Review decisions persist: anything already resolved stays off the radar.
  const pendingReview = useMemo(() => {
    const resolved = new Set(resolvedReviewIds);
    return reviewItems.filter((transaction) => !resolved.has(transaction.id));
  }, [reviewItems, resolvedReviewIds]);

  const userEntries = useMemo(
    () =>
      storeTransactions
        .filter((transaction) => transaction.source !== 'sample')
        .sort((a, b) => b.date.localeCompare(a.date)),
    [storeTransactions]
  );

  const weekStart = daysFrom(now, -6);
  const recentEntries = weekOnly
    ? userEntries.filter(row => row.type === 'expense' && row.date >= weekStart && row.date <= todayLocal(now))
    : userEntries.slice(0, 40);

  const localReviewItems = useMemo(
    () =>
      storeTransactions
        .filter(isLocalReviewNeeded)
        .sort((a, b) => b.date.localeCompare(a.date)),
    [storeTransactions]
  );
  const radarCount = pendingReview.length + localReviewItems.length;
  const sortedCount = resolvedReviewIds.length + userEntries.length - localReviewItems.length;

  const loadFeed = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true);
    else setLoading(true);
    setError(null);

    // The sample review cards (and their "AI" guesses) exist only for the local
    // demo service. Production builds run on Nhost; this screen does not ask
    // the demo queue for anything, including when a developer is still on mock data.
    if (env.dataSource !== 'nhost') {
      setCategories([]);
      setReviewItems([]);
      setSuggestions({});
      setLoading(false);
      setRefreshing(false);
      return;
    }

    try {
      const [loadedCategories, loadedTransactions] = await Promise.all([
        financeDataService.listCategories(),
        financeDataService.listTransactionsNeedingReview(),
      ]);
      const loadedSuggestions = await Promise.all(
        loadedTransactions.map(async (transaction) => {
          try {
            return await categorizationService.suggestCategory(transaction);
          } catch {
            return null;
          }
        })
      );

      setCategories(loadedCategories);
      setReviewItems(loadedTransactions);
      setSuggestions(
        Object.fromEntries(
          loadedSuggestions
            .filter((suggestion): suggestion is CategorizationSuggestion => suggestion !== null)
            .map((suggestion) => [suggestion.transactionId, suggestion])
        )
      );
    } catch (loadError) {
      setError(getErrorMessage(loadError));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    AsyncStorage.getItem(BILL_REMINDERS_KEY)
      .then((value) => {
        if (value) setBillReminders(JSON.parse(value) as Record<string, boolean>);
      })
      .catch(() => {});
    AsyncStorage.getItem(SET_ASIDE_OFF_KEY)
      .then((value) => {
        if (!value) return;
        const parsed = JSON.parse(value) as unknown;
        if (Array.isArray(parsed)) setSetAsideOff(parsed.filter((id) => typeof id === 'string'));
      })
      .catch(() => {});
  }, []));

  const toggleBillReminder = async (name: string) => {
    if (Platform.OS === 'web') {
      Alert.alert('Bill reminders', 'Use the Penny Pilot mobile app for reminders.');
      return;
    }
    if (!billReminders[name] && !(await requestReminderPermission())) {
      Alert.alert('Notifications are off', 'Allow Penny Pilot notifications in your device settings.');
      return;
    }
    const next = { ...billReminders, [name]: !billReminders[name] };
    await AsyncStorage.setItem(BILL_REMINDERS_KEY, JSON.stringify(next));
    setBillReminders(next);
    await scheduleCurrentReminders({
      bills: listUpcomingBills(new Date().getDate(), planLines, storeTransactions),
      paceCategory: null, goalNote: null,
    });
  };

  useEffect(() => {
    const timeout = setTimeout(() => void loadFeed(), 0);
    return () => clearTimeout(timeout);
  }, [loadFeed]);

  useEffect(() => {
    if (params.review !== '1' && params.add !== '1' && params.week !== '1') return;
    const timeout = setTimeout(() => {
      setWeekOnly(params.week === '1');
      if (params.week === '1') {
        setActive('feed');
        setShowRecent(true);
      }
      if (params.review === '1') {
        setActive('feed');
        setBatchReviewOpen(true);
      }
      if (params.add === '1') {
        setActive('feed');
        setEditor({
          mode: 'manual',
          title: 'Add manual transaction',
          date: todayLocal(),
          merchantName: '',
          category: 'Uncategorized',
          amount: '',
          kind: 'expense',
        });
      }
      router.setParams({ add: '', review: '', week: '' });
    }, 0);
    return () => clearTimeout(timeout);
  }, [params.add, params.review, params.week, router]);

  const openManualEditor = (transaction?: StoredTransaction) => {
    setEditor({
      mode: 'manual',
      title: transaction ? 'Edit entry' : 'Add manual transaction',
      id: transaction?.id,
      split: splitDraft(transaction?.split),
      reimbursement: (transaction?.moneyOut ?? 0) < 0,
      date: transaction?.date ?? todayLocal(),
      merchantName: transaction?.item ?? '',
      category: transaction?.category ?? 'Uncategorized',
      subcategory: transaction?.subcategory,
      amount: transaction ? String(Math.abs(transaction.amount)) : '',
      kind:
        transaction?.type === 'income'
          ? 'income'
          : transaction?.type === 'transfer'
            ? 'transfer'
            : 'expense',
    });
  };

  const saveEditor = () => {
    if (!editor) return;
    const merchantName = editor.merchantName.trim() || 'Untitled transaction';
    const category = editor.category.trim() || 'Uncategorized';

    if (editor.mode === 'manual') {
      const next = manualRow(editor, editor.id ?? 'manual-' + Date.now());
      if (!next) return;
      if (editor.id) {
        updateTransaction(editor.id, next);
      } else {
        addTransactions([next]);
      }
    } else if (editor.sourceId) {
      setTransactionEdits((current) => ({
        ...current,
        [editor.sourceId!]: { merchantName, category, amount: Number(editor.amount.replace(/[^0-9.-]/g, '')) || 0 },
      }));
    }

    setEditor(null);
  };

  const deleteManual = () => {
    if (!editor?.id) return;
    deleteTransaction(editor.id);
    setEditor(null);
  };

  const importCsv = async () => {
    setImportError(null);
    try {
      const preview = await pickImportPreview(storeTransactions, guessCategory);
      if (!preview) return;
      if ('error' in preview) {
        setImportError(preview.error);
        return;
      }
      if (preview.total === 0) {
        setImportError(
          preview.duplicates > 0
            ? 'Every row in that file is already imported.'
            : "Penny couldn't find any transactions in that file."
        );
        return;
      }
      setImportPreview(preview);
    } catch (importFailure) {
      if (importFailureNeedsRebuild(importFailure)) {
        setImportError(
          'This app build is missing the file picker and needs one rebuild (eas build --profile development-device). Until then, imports work on the web version, but each device keeps its own local data for now.'
        );
        return;
      }
      setImportError("Couldn't read that file. Check that it's a CSV or Excel export from your bank.");
    }
  };

  const confirmImport = () => {
    if (!importPreview) return;
    addTransactions(importPreview.transactions);
    const importedTransfers = importPreview.transactions.filter(
      (transaction) => transaction.type === 'transfer'
    );
    setTransferReviewQueue(importedTransfers);
    setLastImport(
      `${importPreview.total} transactions imported` +
        (importPreview.duplicates > 0 ? ` · ${importPreview.duplicates} duplicates skipped` : '') +
        (importPreview.uncategorized > 0
          ? ` · ${importPreview.uncategorized} need a category (tap them below to fix)`
          : '')
    );
    setImportPreview(null);
  };

  const addReviewCategory = (categoryName: string, subcategoryName: string | null) => {
    const category = categoryName.trim();
    const subcategory = subcategoryName?.trim() || 'General';
    if (!category) return;

    setPlanLines((current) => {
      const exists = current.some(
        (line) =>
          line.section.toLowerCase() === category.toLowerCase() &&
          line.name.toLowerCase() === subcategory.toLowerCase()
      );
      if (exists) return current;
      return [
        ...current,
        {
          id: `${category}::${subcategory}-${Date.now()}`,
          section: category,
          name: subcategory,
          type: 'fixed',
          amount: 0,
          method: 'avg6',
        },
      ];
    });
  };

  const closeLocalReview = () => {
    Keyboard.dismiss();
    setTimeout(() => setLocalReviewOpen(false), Platform.OS === 'ios' ? 80 : 0);
  };

  const applyLocalCategory = (
    transaction: StoredTransaction,
    category: string,
    subcategory: string | null,
    allowSimilar = true
  ) => {
    const candidates = allowSimilar
      ? localReviewItems
          .filter((candidate) => candidate.id !== transaction.id)
          .map((candidate) => ({
            transaction: candidate,
            score: fuzzyReviewScore(transaction, candidate),
          }))
          .filter((candidate) => candidate.score >= 0.34)
          .sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            return (
              Math.abs(Math.abs(a.transaction.amount) - Math.abs(transaction.amount)) -
              Math.abs(Math.abs(b.transaction.amount) - Math.abs(transaction.amount))
            );
          })
          .slice(0, 75)
      : [];

    updateTransaction(transaction.id, {
      category,
      subcategory,
      needsReview: false,
      type: category === 'Transfers' ? 'transfer' : transaction.type,
    });

    if (candidates.length > 0) {
      const nextSimilarReview = { base: transaction, category, subcategory, candidates };
      Keyboard.dismiss();
      setLocalReviewOpen(false);
      setTimeout(() => setSimilarReview(nextSimilarReview), Platform.OS === 'ios' ? 350 : 120);
    }
  };

  const applySimilarCategories = (ids: string[]) => {
    if (!similarReview) return;
    const reviewed = similarReview;
    for (const id of ids) {
      updateTransaction(id, {
        category: reviewed.category,
        subcategory: reviewed.subcategory,
        needsReview: false,
        type: reviewed.category === 'Transfers' ? 'transfer' : 'expense',
      });
    }
    setSimilarReview(null);
    setTimeout(() => setLocalReviewOpen(true), Platform.OS === 'ios' ? 300 : 120);
  };

  const restoreFiled = (snapshots: FiledSnapshot[]) => {
    for (const { id, ...previous } of snapshots) updateTransaction(id, previous);
  };

  const applyGroupCategory = (ids: string[], category: string, subcategory: string | null) => {
    const wanted = new Set(ids);
    for (const transaction of localReviewItems) {
      if (!wanted.has(transaction.id)) continue;
      updateTransaction(transaction.id, {
        category,
        subcategory,
        needsReview: false,
        type: category === 'Transfers' ? 'transfer' : transaction.type,
      });
    }
  };

  const openOneAtATime = (ids: string[]) => {
    setOneAtATimeIds(ids);
    setBatchReviewOpen(false);
    setTimeout(() => setLocalReviewOpen(true), Platform.OS === 'ios' ? 300 : 120);
  };

  const oneByOneItems = useMemo(() => {
    if (!oneAtATimeIds) return localReviewItems;
    const wanted = new Set(oneAtATimeIds);
    return localReviewItems.filter((transaction) => wanted.has(transaction.id));
  }, [localReviewItems, oneAtATimeIds]);

  const closeSimilarReview = () => {
    setSimilarReview(null);
    setTimeout(() => setLocalReviewOpen(true), Platform.OS === 'ios' ? 300 : 120);
  };

  return (
    <Screen
      eyebrow="Activity"
      title="Bills"
      subtitle="Recurring charges, due dates, and subscriptions"
      mascot={<PennyBadge expression={radarCount === 0 ? 'celebrating' : 'thinking'} />}
      segments={SEGMENTS}
      active={active}
      onSelect={setActive}>
      {active === 'feed' ? (
        <ScrollView
          style={styles.panel}
          contentContainerStyle={styles.body}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                // Pulling down also asks every connected bank for new transactions.
                void refreshBank({ sync: true });
                void loadFeed('refresh');
              }}
              tintColor={theme.primary}
            />
          }>
          <FadeInUp>
            <Card style={[styles.radarCard, radarCount > 0 && { borderColor: theme.primary }]}>
              <View style={styles.radarHead}>
                <PennyBadge
                  expression={radarCount === 0 ? 'celebrating' : 'thinking'}
                  size={54}
                  animated={false}
                />
                <View style={styles.manualCopy}>
                  <ThemedText type="section">
                    {radarCount === 0
                      ? 'Radar is clear'
                      : `${radarCount} ${radarCount === 1 ? 'transaction' : 'transactions'} on radar`}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {radarCount === 0
                      ? `${Math.max(0, sortedCount)} sorted. New imports land here when they need a category.`
                      : 'Sort them here. Penny remembers every fix you make.'}
                  </ThemedText>
                </View>
              </View>
              {radarCount > 0 ? (
                <PillButton
                  tone="primary"
                  onPress={() =>
                    localReviewItems.length > 0 ? setBatchReviewOpen(true) : setReviewOpen(true)
                  }>
                  Start reviewing
                </PillButton>
              ) : (
                <View style={styles.statusRow}>
                  <Pill label={`${Math.max(0, sortedCount)} sorted`} tone="good" />
                  <Pill label={`${userEntries.length} entries in reports`} tone="muted" />
                </View>
              )}
            </Card>
          </FadeInUp>

          <FadeInUp delay={50}>
            <BankSyncCard />
          </FadeInUp>

          <FadeInUp delay={80}>
            <Card style={styles.manualCard}>
              <View style={styles.manualTop}>
                <View style={styles.manualCopy}>
                  <ThemedText type="smallBold">Manual & imported</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    Import a CSV or Excel export from your bank, or add cash and Venmo by hand.
                    Review charges here or open your monthly report from Month.
                  </ThemedText>
                </View>
              </View>
              <View style={styles.importActions}>
                <PillButton tone="primary" onPress={() => void importCsv()}>
                  Import bank file
                </PillButton>
                <PillButton onPress={() => openManualEditor()}>Add by hand</PillButton>
              </View>
              {importError ? (
                <ThemedText type="small" style={{ color: theme.danger }}>
                  {importError}
                </ThemedText>
              ) : null}
              {lastImport ? (
                <ThemedText type="small" style={{ color: theme.success }}>
                  {lastImport}
                </ThemedText>
              ) : null}

              <Pressable
                onPress={() => setShowFormatHelp((value) => !value)}
                style={styles.disclosureRow}>
                <ThemedText type="smallBold" style={{ color: theme.secondary }}>
                  What does the file need?
                </ThemedText>
                <ThemedText type="smallBold" themeColor="textSecondary">
                  {showFormatHelp ? '⌃' : '⌄'}
                </ThemedText>
              </Pressable>
              {showFormatHelp ? (
                <View style={[styles.formatHelp, { backgroundColor: theme.backgroundSelected }]}>
                  <ThemedText type="small">
                    A CSV, XLS, or XLSX export with a header row and these columns. Most bank
                    exports already match.
                  </ThemedText>
                  <ThemedText type="small">
                    <ThemedText type="smallBold">1. Date:</ThemedText> called Date, Transaction
                    Date, Posted Date, or Posting Date.
                  </ThemedText>
                  <ThemedText type="small">
                    <ThemedText type="smallBold">2. Description:</ThemedText> called Description,
                    Merchant, Name, Payee, or Memo.
                  </ThemedText>
                  <ThemedText type="small">
                    <ThemedText type="smallBold">3. Amount:</ThemedText> either one signed Amount
                    column (negative = spent), or two columns like Debit/Credit, Money Out/Money
                    In, or Withdrawal/Deposit.
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    Penny ignores extra columns and skips duplicates. The file never leaves this
                    device.
                  </ThemedText>
                </View>
              ) : null}

              {userEntries.length > 0 ? (
                <>
                  <Pressable
                    accessibilityRole="button" accessibilityState={{ expanded: showRecent }}
                    onPress={() => setShowRecent((value) => !value)}
                    style={styles.disclosureRow}>
                    <ThemedText type="smallBold" style={{ color: theme.secondary }}>
                      {weekOnly ? 'Last 7 days (' + recentEntries.length + ')' : 'Recent entries (' + userEntries.length + ')'}
                    </ThemedText>
                    <ThemedText type="smallBold" themeColor="textSecondary">
                      {showRecent ? '⌃' : '⌄'}
                    </ThemedText>
                  </Pressable>
                  {weekOnly && <PillButton onPress={() => setWeekOnly(false)}>Show all recent entries</PillButton>}
                  {showRecent
                    ? recentEntries.map((transaction) => (
                        <Pressable
                          key={transaction.id}
                          accessibilityRole="button"
                          accessibilityHint="Edit this transaction"
                          onPress={() =>
                            transaction.source === 'bank'
                              ? setCategoryEditFor(transaction)
                              : openManualEditor(transaction)
                          }
                          style={({ pressed }) => [
                            styles.manualRow,
                            { borderTopColor: theme.border, opacity: pressed ? 0.72 : 1 },
                          ]}>
                          <View style={styles.feedCopy}>
                            <ThemedText type="smallBold" numberOfLines={1}>
                              {transaction.item}{transaction.split ? ' · Split' : transaction.moneyOut < 0 ? ' · Credit' : ''}
                            </ThemedText>
                            <ThemedText
                              type="small"
                              themeColor={
                                transaction.category === 'Uncategorized' ? 'warning' : 'textSecondary'
                              }
                              numberOfLines={1}>
                              {dayLabel(transaction.date)} · {transaction.category}
                              {transaction.source === 'import' ? ' · imported' : transaction.source === 'bank' ? ' · bank' : ''}
                            </ThemedText>
                          </View>
                          <ThemedText type="money" style={styles.feedAmount}>
                            {formatTransactionMoney(transaction.amount)}
                          </ThemedText>
                        </Pressable>
                      ))
                    : null}
                  {showRecent ? (
                    <ThemedText type="small" themeColor="textSecondary">
                      Tap an entry to fix it. See your monthly report in Month.
                    </ThemedText>
                  ) : null}
                </>
              ) : null}
            </Card>
          </FadeInUp>

          {error ? (
            <Card style={styles.gap}>
              <SpeechBubble expression="concerned">{emptyStates.syncFailed}</SpeechBubble>
              <ThemedText type="small" themeColor="textSecondary">
                {error}
              </ThemedText>
              <PillButton onPress={() => void loadFeed('refresh')}>Try again</PillButton>
            </Card>
          ) : null}

          {loading ? (
            <Card style={styles.loadingCard}>
              <ActivityIndicator color={theme.primary} />
              <ThemedText type="smallBold">Loading transactions…</ThemedText>
            </Card>
          ) : null}

          {!loading && radarCount === 0 && !error ? (
            <SpeechBubble expression="celebrating">{emptyStates.allReviewed}</SpeechBubble>
          ) : null}
        </ScrollView>
      ) : (
        <ScrollView
          style={styles.panel}
          contentContainerStyle={styles.body}
          showsVerticalScrollIndicator={false}>
          <Card>
            <ThemedText type="smallBold">
              Set aside · {formatMoney(monthlySetAsideTotal(setAsides, new Set(setAsideOff)), 2)} a month
            </ThemedText>
            {setAsides.length === 0 ? (
              <ThemedText type="small" themeColor="textSecondary">
                No yearly or planned costs yet.
              </ThemedText>
            ) : (
              setAsides.map((item) => {
                const on = !setAsideOff.includes(item.id);
                const expense = item.kind === 'planned' ? plannedExpenses.find(e => e.id === item.id) : null;
                return (
                  <View key={item.id}>
                    <Pressable
                      accessibilityRole="switch"
                      accessibilityState={{ checked: on }}
                      onPress={() => {
                        const next = on ? [...setAsideOff, item.id] : setAsideOff.filter((id) => id !== item.id);
                        setSetAsideOff(next);
                        AsyncStorage.setItem(SET_ASIDE_OFF_KEY, JSON.stringify(next)).catch(() => {});
                      }}>
                      <ThemedText type="small">
                        {item.name} · {formatMoney(item.monthlyAmount, 2)}/mo · {on ? 'On' : 'Off'}
                      </ThemedText>
                    </Pressable>
                    {expense ? (
                      <Pressable accessibilityRole="button" style={{ paddingVertical: 10 }}
                        onPress={() => setExpenseDraft({
                          ...expense, amount: String(expense.amount), saved: expense.saved ? String(expense.saved) : '',
                        })}>
                        <ThemedText type="smallBold" themeColor="primary">
                          {formatMoney(expense.saved ?? 0, 2)} saved · Due {expense.date} · Edit
                        </ThemedText>
                      </Pressable>
                    ) : null}
                  </View>
                );
              })
            )}
            <PillButton
              onPress={() =>
                setExpenseDraft({ name: '', amount: '', date: daysFrom(new Date(), 30) })
              }>
              Add one Penny missed
            </PillButton>
          </Card>
          {renewals.length > 0 && <Card>
            <ThemedText type="smallBold" themeColor="primary">Possible renewals · next 14 days</ThemedText>
            <ThemedText type="section">{formatMoney(renewals.reduce((sum, item) => sum + item.amount, 0), 2)} estimated</ThemedText>
            {renewals.map(item => <Pressable key={item.id} accessibilityRole="button"
              style={{ paddingVertical: 7 }} onPress={() => openSubscriptionHistory(item.id)}>
              <ThemedText type="smallBold">{item.name} · {formatMoney(item.amount, 2)}</ThemedText>
              <ThemedText type="small" themeColor="primary">{dayLabel(item.nextExpected!)} · {item.cycle} · View charges →</ThemedText>
            </Pressable>)}
            <ThemedText type="small" themeColor="textSecondary">
              One upcoming charge per subscription, estimated from past payments. This list does not change your budget.
            </ThemedText>
          </Card>}
          {increases.length > 0 && <Card>
            <ThemedText type="section">Subscription increases</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {formatMoney(increases.reduce((sum, item) => sum + annualIncrease(item), 0), 2)} more per year if these prices continue. Tap to check the charges.
            </ThemedText>
            {increases.map(item => item.priceRise && (
              <Pressable key={item.id} accessibilityRole="button" onPress={() => openSubscriptionHistory(item.id)}
                style={{ paddingVertical: 8 }}>
                <ThemedText type="smallBold" themeColor="primary">{item.name} · +{formatMoney(annualIncrease(item), 2)}/year →</ThemedText>
                <ThemedText type="small">{formatMoney(item.priceRise.from, 2)} → {formatMoney(item.priceRise.to, 2)} · {item.cycle}</ThemedText>
              </Pressable>
            ))}
          </Card>}
          <BillsBoard
            lines={planLines}
            transactions={spending}
            reminders={billReminders}
            onToggleReminder={toggleBillReminder}
            subscriptionMonthly={monthlyBurn}
            subscriptionCount={activeSubscriptions.length}
            flags={subscriptionFlags}
            showAllSubscriptions={showAllSubscriptions}
            onToggleAllSubscriptions={() => setShowAllSubscriptions((value) => !value)}
            onOpenFlag={openSubscriptionHistory}
            onOpenBill={openBillHistory}
          />
          {showAllSubscriptions ? (
          <>
          <Card style={[styles.burnCard, { borderColor: theme.primary }]}>
            <ThemedText type="small" themeColor="textSecondary">
              Subscriptions · per month and per year
            </ThemedText>
            <ThemedText type="hero" style={[styles.burnValue, { color: theme.primary }]}>
              {formatMoney(monthlyBurn)}
            </ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {activeSubscriptions.length} active {activeSubscriptions.length === 1 ? 'charge' : 'charges'} ·{' '}
              {formatMoney(monthlyBurn * 12)}/yr
            </ThemedText>
            <View style={styles.importActions}>
              <ToggleChip
                label="Active"
                selected={!showHistoricalSubscriptions}
                onPress={() => setShowHistoricalSubscriptions(false)}
              />
              <ToggleChip
                label={`Historical (${historicalSubscriptions.length})`}
                selected={showHistoricalSubscriptions}
                onPress={() => setShowHistoricalSubscriptions(true)}
              />
            </View>
          </Card>

          {visibleSubscriptions.length === 0 ? (
            <SpeechBubble expression="thinking">
              {showHistoricalSubscriptions ? 'No historical subscriptions yet.' : emptyStates.noSubscriptions}
            </SpeechBubble>
          ) : (
            visibleSubscriptions.map((subscription) => (
              <Card key={subscription.id} style={styles.subscriptionCard}>
                <View style={styles.subscriptionTop}>
                  <View style={styles.subscriptionCopy}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityHint="Shows past charges"
                      onPress={() => openSubscriptionHistory(subscription.id)}>
                      <ThemedText type="smallBold" numberOfLines={1} style={{ color: theme.primary }}>
                        {subscription.name} ›
                      </ThemedText>
                    </Pressable>
                    <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                      {subscription.category}
                      {subscription.subcategory ? ` · ${subscription.subcategory}` : ''}
                    </ThemedText>
                    <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                      {subscription.active
                        ? `Active as of ${dayLabel(subscription.activeAsOf)}`
                        : `${dayLabel(subscription.firstSeen)} to ${dayLabel(subscription.lastSeen)}`}
                    </ThemedText>
                    {subscription.nextExpected && subscription.nextExpected >= asOf &&
                      <ThemedText type="small" themeColor="textSecondary">Expected {dayLabel(subscription.nextExpected)}</ThemedText>}
                  </View>
                  <ThemedText type="money" style={{ fontSize: 17 }}>
                    {formatMoney(subscription.monthly)}/mo · {formatMoney(subscription.monthly * 12)}/yr
                  </ThemedText>
                </View>
                {subscription.active ? (
                  <View style={styles.subscriptionActions}>
                    <ToggleChip
                      label={
                        cancelFlags[subscription.id] ? 'Cancel reminder set ✓' : 'Remind me to cancel'
                      }
                      selected={!!cancelFlags[subscription.id]}
                      onPress={() =>
                        setCancelFlags((current) => ({
                          ...current,
                          [subscription.id]: !current[subscription.id],
                        }))
                      }
                    />
                    {!subscription.inBudget ? (
                      <Pressable
                        onPress={() =>
                          router.push({
                            pathname: '/budget',
                            params: {
                              addName: subscription.name,
                              addAmount: String(Math.round(subscription.monthly * 100) / 100),
                            },
                          })
                        }
                        style={({ pressed }) => [
                          styles.budgetFlag,
                          { borderColor: theme.warning, opacity: pressed ? 0.7 : 1 },
                        ]}>
                        <ThemedText type="small" style={{ color: theme.warning }} numberOfLines={1}>
                          Not in current budget · Add to Plan →
                        </ThemedText>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}
              </Card>
            ))
          )}
          </>
          ) : null}
        </ScrollView>
      )}

      <ReviewModal
        visible={reviewOpen}
        onClose={() => setReviewOpen(false)}
        transactions={pendingReview}
        categories={categories}
        suggestions={suggestions}
        sortedCount={resolvedReviewIds.length}
        onResolved={(id) => markReviewResolved(id)}
        onSkip={(id) => {
          setReviewItems((current) => {
            const index = current.findIndex((transaction) => transaction.id === id);
            if (index === -1) return current;
            return [...current.slice(0, index), ...current.slice(index + 1), current[index]];
          });
        }}
        onError={setError}
      />
      <ChargeHistorySheet history={history} onClose={() => setHistory(null)} />
      <CategoryEditSheet
        transaction={categoryEditFor}
        transactions={storeTransactions}
        categoryOptions={categoryOptions}
        onClose={() => setCategoryEditFor(null)}
        onSave={(rows, choice) => {
          for (const row of rows) updateTransaction(row.id, categoryPatch(row, choice));
          setCategoryEditFor(null);
        }}
      />
      {batchReviewOpen && <BatchReviewModal
        visible
        rows={localReviewItems}
        allTransactions={storeTransactions}
        categoryOptions={categoryOptions}
        onClose={() => setBatchReviewOpen(false)}
        onApplyGroup={applyGroupCategory}
        onRestore={restoreFiled}
        onOneAtATime={openOneAtATime}
      />}
      <LocalReviewModal
        visible={localReviewOpen}
        transactions={oneByOneItems}
        categoryOptions={categoryOptions}
        onClose={() => {
          setLocalReviewOpen(false);
          setOneAtATimeIds(null);
        }}
        onSave={(transaction, category, subcategory) =>
          applyLocalCategory(transaction, category, subcategory)
        }
        onAddCategory={addReviewCategory}
        onSkip={closeLocalReview}
      />
      <SimilarReviewModal
        state={similarReview}
        onClose={closeSimilarReview}
        onApply={applySimilarCategories}
      />
      <TransactionEditorModal
        draft={editor}
        ledger={storeTransactions}
        options={categoryOptions}
        onChange={setEditor}
        onClose={() => setEditor(null)}
        onSave={saveEditor}
        onDelete={editor?.mode === 'manual' && editor.id ? deleteManual : undefined}
      />
      <TransferReviewModal
        queue={transferReviewQueue}
        onAdvance={() => setTransferReviewQueue((current) => current.slice(1))}
        onConvert={(transaction, kind) => {
          const amount = Math.abs(transaction.amount);
          updateTransaction(transaction.id, {
            type: kind,
            category: kind === 'income' ? 'Income' : 'Uncategorized',
            subcategory: null,
            moneyIn: kind === 'income' ? amount : 0,
            moneyOut: kind === 'expense' ? amount : 0,
            amount: kind === 'income' ? amount : -amount,
          });
          setTransferReviewQueue((current) => current.slice(1));
        }}
        onAddRelated={(transaction) => {
          openManualEditor();
          setEditor((current) =>
            current
              ? {
                  ...current,
                  title: 'Add related transaction',
                  date: transaction.date,
                  amount: String(Math.abs(transaction.amount)),
                }
              : current
          );
          setTransferReviewQueue((current) => current.slice(1));
        }}
      />
      <Modal
        visible={importPreview !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setImportPreview(null)}>
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.reviewSheet,
              { backgroundColor: theme.backgroundElement, borderColor: theme.borderStrong },
            ]}>
            <ThemedText type="section">Ready to import</ThemedText>
            {importPreview ? (
              <>
                <ThemedText type="smallBold">
                  {importPreview.total} transactions
                  {importPreview.dateRange
                    ? ` · ${dayLabel(importPreview.dateRange.from)} → ${dayLabel(importPreview.dateRange.to)}`
                    : ''}
                </ThemedText>
                {importPreview.duplicates > 0 ? (
                  <ThemedText type="small" themeColor="textSecondary">
                    {importPreview.duplicates} already imported, so Penny will skip them.
                  </ThemedText>
                ) : null}
                {importPreview.uncategorized > 0 ? (
                  <ThemedText type="small" themeColor="warning">
                    {importPreview.uncategorized} new merchants Penny couldn&apos;t categorize yet.
                    They&apos;ll come in as Uncategorized for you to fix.
                  </ThemedText>
                ) : null}
                {importPreview.warnings.map((warning) => (
                  <ThemedText key={warning} type="small" themeColor="textSecondary">
                    {warning}
                  </ThemedText>
                ))}
                <SpeechBubble expression="happy">
                  Penny reads this file right on your device. It never gets uploaded.
                </SpeechBubble>
                <View style={styles.importActions}>
                  <PillButton tone="primary" onPress={confirmImport}>
                    Import {importPreview.total}
                  </PillButton>
                  <PillButton onPress={() => setImportPreview(null)}>Cancel</PillButton>
                </View>
              </>
            ) : null}
          </View>
        </View>
      </Modal>
      <PlannedExpenseModal
        draft={expenseDraft}
        onChange={setExpenseDraft}
        onClose={() => setExpenseDraft(null)}
        onSave={next => {
          setPlannedExpenses(current => expenseDraft?.id
            ? current.map(item => item.id === next.id ? next : item)
            : [...current, next]);
          setExpenseDraft(null);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  panel: {
    flex: 1,
    minHeight: 0,
  },
  body: {
    flexGrow: 1,
    gap: Spacing.three,
    paddingBottom: PANEL_BOTTOM_INSET,
  },
  gap: {
    gap: Spacing.three,
  },
  statusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  radarCard: {
    gap: Spacing.two,
  },
  radarHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  disclosureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    paddingVertical: 2,
  },
  formatHelp: {
    borderRadius: Radius.control,
    padding: Spacing.three,
    gap: Spacing.one,
  },
  importActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  manualCard: {
    gap: Spacing.two,
  },
  manualTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  manualCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  manualRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderTopWidth: 1,
    paddingTop: Spacing.two,
  },
  loadingCard: {
    minHeight: 140,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.three,
  },
  dayGroup: {
    gap: Spacing.two,
  },
  dayHeader: {
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    fontSize: 12,
  },
  dayCard: {
    gap: 0,
    paddingVertical: Spacing.one,
  },
  feedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.two,
  },
  feedCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
    alignItems: 'flex-start',
  },
  feedAmount: {
    flexShrink: 0,
  },
  feedTags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: Spacing.one,
  },
  burnCard: {
    alignItems: 'center',
    gap: Spacing.one,
  },
  burnValue: {
    fontSize: 40,
    lineHeight: 46,
  },
  subscriptionCard: {
    gap: Spacing.two,
  },
  subscriptionTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  subscriptionCopy: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  subscriptionActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: Spacing.two,
  },
  budgetFlag: {
    borderWidth: 1,
    borderRadius: 3,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one + 2,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(30, 24, 18, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.three,
  },
  modalKeyboard: {
    flex: 1,
  },
  reviewSheet: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '88%',
    borderWidth: 1,
    borderRadius: Radius.card,
    padding: Spacing.four,
    gap: Spacing.three,
  },
  editorSheet: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '88%',
    borderWidth: 1,
    borderRadius: Radius.card,
    padding: Spacing.four,
    gap: Spacing.three,
  },
  editorScrollBody: {
    gap: Spacing.three,
  },
  editorHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  editorField: {
    gap: Spacing.one,
  },
  addCategoryBox: {
    borderWidth: 1,
    borderRadius: Radius.control,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  editorInput: {
    borderWidth: 1,
    borderRadius: Radius.control,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    fontSize: 15,
  },
  dropdownButton: {
    minHeight: 46,
    borderWidth: 1,
    borderRadius: Radius.control,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  dropdownValue: {
    flex: 1,
    minWidth: 0,
  },
  dropdownList: {
    maxHeight: 180,
    borderWidth: 1,
    borderRadius: Radius.control,
  },
  dropdownOption: {
    minHeight: 42,
    justifyContent: 'center',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  editorActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  transferBox: {
    borderRadius: Radius.control,
    padding: Spacing.three,
    gap: Spacing.one,
  },
  similarList: {
    maxHeight: 280,
  },
  similarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderTopWidth: 1,
    paddingVertical: Spacing.two,
  },
  reviewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  closeGlyph: {
    fontSize: 17,
  },
  reviewScroll: {
    flexGrow: 0,
  },
  reviewBody: {
    gap: Spacing.three,
  },
  reviewTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.two,
  },
  reviewCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  reviewAmount: {
    fontSize: 18,
    flexShrink: 0,
  },
  guessBox: {
    borderRadius: Radius.control,
    padding: Spacing.three,
    gap: Spacing.one,
  },
  guessTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  section: {
    gap: Spacing.two,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  rememberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  rememberCopy: {
    flex: 1,
    gap: Spacing.half,
  },
  doneBody: {
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.three,
  },
  doneTitle: {
    textAlign: 'center',
  },
  reviewControls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
});
