import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PlannedExpenseModal, type PlannedExpenseDraft } from '@/components/plan-editors';
import { daysFrom } from '@/domain/daily-plan';
import { BankLinkButton } from '@/components/bank-link-button';
import { ExternalLink } from '@/components/external-link';
import { Card, PennyBadge, PillButton, StepDots } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { consentCopy, PRIVACY_POLICY_URL } from '@/constants/consent';
import { BUDGET_STYLE_KEY, SETUP_COMPLETE_KEY, WIZARD_STATE_KEY } from '@/constants/penny-voice';
import { BottomTabInset, MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import {
  draftCategoryNames,
  draftIsTight,
  draftSafeToSpend,
  flexibleMonthly,
  linesFromSuggestion,
  manualDraft,
  moveDraftLine,
  newCategoryProblem,
  presentBills,
  type DraftLine,
} from '@/domain/budget-draft';
import type { GoalKind, SetupPreferences } from '@/domain/finance';
import { formatMoney, todayLocal } from '@/domain/mobile-finance';
import {
  SET_ASIDE_OFF_KEY,
  mergeSetAsides,
  monthlySetAsideTotal,
  omitYearlyBillLines,
  plannedSetAsides,
  yearlyFromCharges,
  yearlyFromStreams,
} from '@/domain/set-aside';
import {
  BANK_CONNECT_STEP,
  DRAFT_STEP,
  SIGN_IN_STEP,
  WIZARD_FLOW_VERSION,
  WIZARD_STEPS,
  canLeaveBankStep,
  manualBankReady,
  resolveWizardStep,
} from '@/domain/setup-wizard';
import { rememberAutoPlan, suggestBudget } from '@/domain/suggested-budget';
import { billsForMonth } from '@/domain/lifetime-utility';
import { useConsent } from '@/hooks/use-consent';
import { useTheme } from '@/hooks/use-theme';
import { authService, financeDataService } from '@/services';
import { AUTO_PLAN_KEY, useFinance, type PlanLine, type PlannedExpensePlan } from '@/services/finance-store';
import { importFailureNeedsRebuild, pickImportPreview } from '@/services/import-file';
import { userFacingError } from '@/services/user-facing-error';

function parseAmount(value: string) {
  const amount = Number(value.replace(/[^0-9.]/g, ''));
  return Number.isFinite(amount) ? amount : 0;
}

export default function SetupScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { status: consentStatus, grant, syncToServer: syncConsentToServer } = useConsent();
  const {
    transactions: storeTransactions,
    addTransactions,
    guessCategory,
    setPlanLines,
    setLifeProfile,
    plannedExpenses,
    setPlannedExpenses,
    lifeProfile,
    recurringStreams,
    bankSync,
  } = useFinance();

  const [bankMethod, setBankMethod] = useState(false);
  const [expenseDraft, setExpenseDraft] = useState<PlannedExpenseDraft | null>(null);
  const [upcoming, setUpcoming] = useState<PlannedExpensePlan | null>(null);
  const [step, setStep] = useState(SIGN_IN_STEP);
  const [hydrated, setHydrated] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [agreedOverride, setAgreedOverride] = useState<boolean | null>(null);
  const [consentBusy, setConsentBusy] = useState(false);
  const [bankNote, setBankNote] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [preview, setPreview] = useState(false);
  const [variablePay, setVariablePay] = useState(false);
  const [payText, setPayText] = useState('');
  const [billText, setBillText] = useState('');
  const [billName, setBillName] = useState('Rent');
  const [usedManual, setUsedManual] = useState(false);
  const [lines, setLines] = useState<DraftLine[] | null>(null);
  const [incomeMonthly, setIncomeMonthly] = useState(0);
  const [changingLine, setChangingLine] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  // The category the line moves to: one picked from the list, or a new one typed in.
  const [editCategory, setEditCategory] = useState('');
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategory, setNewCategory] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [setAsideOff, setSetAsideOff] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const realTransactions = useMemo(
    () => storeTransactions.filter((transaction) => transaction.source !== 'sample'),
    [storeTransactions]
  );
  const suggestion = useMemo(
    () => suggestBudget(realTransactions, recurringStreams),
    [realTransactions, recurringStreams]
  );
  const agreed = agreedOverride ?? consentStatus === 'granted';
  const readMoney = (text: string) => {
    const clean = text.trim().replace(/^\$/, '');
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{0,2})?$/.test(clean)) return NaN;
    const amount = Number(clean.replace(/,/g, ''));
    return Number.isSafeInteger(Math.round(amount * 100)) ? amount : NaN;
  };
  const pay = readMoney(payText);
  const mainBill = billText.trim() ? readMoney(billText) : 0;
  const manualReady = manualBankReady(pay, mainBill) && pay >= 1;
  const bankReady = canLeaveBankStep({
    transactionCount: realTransactions.length,
    manualReady,
  });

  useEffect(() => {
    let mounted = true;
    Promise.all([
      authService
        .getCurrentUser()
        .then((currentUser) => ({ hasSession: Boolean(currentUser) }))
        .catch((error: unknown) => {
          if (mounted) setSignInError(userFacingError(error, "Couldn't check your account."));
          return { hasSession: true };
        }),
      AsyncStorage.getItem(WIZARD_STATE_KEY).catch(() => null),
      AsyncStorage.getItem(SETUP_COMPLETE_KEY).catch(() => null),
    ])
      .then(([session, raw, setupComplete]) => {
        if (!mounted) return;
        setSignedIn(session.hasSession);
        if (setupComplete) {
          setStep(session.hasSession ? BANK_CONNECT_STEP : SIGN_IN_STEP);
          setHydrated(true);
          return;
        }
        let savedStep: number | null = null;
        let savedVersion: number | null = null;
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as Partial<{ version: number; step: number }>;
            if (typeof parsed.step === 'number') savedStep = parsed.step;
            if (typeof parsed.version === 'number') savedVersion = parsed.version;
          } catch {
            savedStep = null;
          }
        }
        const resume = resolveWizardStep({ savedStep, savedVersion, signedIn: session.hasSession });
        // Unsaved manual amounts live only on this screen.
        setStep(resume === DRAFT_STEP ? BANK_CONNECT_STEP : resume);
        setHydrated(true);
      })
      .catch(() => {
        if (mounted) setHydrated(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    AsyncStorage.setItem(
      WIZARD_STATE_KEY,
      JSON.stringify({ version: WIZARD_FLOW_VERSION, step })
    ).catch(() => {});
  }, [hydrated, step]);

  const openDraftFromData = () => {
    const next = linesFromSuggestion(suggestion);
    setLines(next);
    setIncomeMonthly(suggestion.incomeMonthly);
    setUsedManual(false);
    setEditingId(null);
    setStep(DRAFT_STEP);
  };

  const openDraftFromManual = () => {
    const draft = manualDraft(pay, mainBill, billName);
    setLines(draft.lines);
    setIncomeMonthly(draft.incomeMonthly);
    setUsedManual(true);
    setEditingId(null);
    setStep(DRAFT_STEP);
  };

  useEffect(() => {
    if (!hydrated || step !== BANK_CONNECT_STEP) return;
    if (realTransactions.length === 0) return;
    if (!reading && !bankNote) return;
    const timeout = setTimeout(() => {
      setLines(linesFromSuggestion(suggestion));
      setIncomeMonthly(suggestion.incomeMonthly);
      setUsedManual(false);
      setEditingId(null);
      setChangingLine(false);
      setReading(false);
      setStep(DRAFT_STEP);
    }, 0);
    return () => clearTimeout(timeout);
  }, [bankNote, hydrated, reading, realTransactions.length, step, suggestion]);

  useEffect(() => {
    if (step !== DRAFT_STEP || lines != null) return;
    if (suggestion.lines.length === 0) return;
    const timeout = setTimeout(() => {
      setLines(linesFromSuggestion(suggestion));
      setIncomeMonthly(suggestion.incomeMonthly);
    }, 0);
    return () => clearTimeout(timeout);
  }, [lines, step, suggestion]);

  const toggleConsent = async () => {
    if (agreed && consentStatus === 'granted') {
      setAgreedOverride(false);
      return;
    }
    setConsentBusy(true);
    setSignInError(null);
    try {
      await grant(['privacy_terms'], 'in_app_gate');
      setAgreedOverride(true);
    } catch (error) {
      setAgreedOverride(false);
      setSignInError(userFacingError(error, "Couldn't save your agreement. Try again."));
    } finally {
      setConsentBusy(false);
    }
  };

  const signIn = async (provider: 'apple' | 'google') => {
    if (!agreed || consentStatus !== 'granted') return;
    setSigningIn(true);
    setSignInError(null);
    try {
      if (provider === 'apple') await authService.signInWithApple();
      else await authService.signInWithGoogle();
      setSignedIn(true);
      await syncConsentToServer();
      setStep(BANK_CONNECT_STEP);
    } catch (error) {
      setSignInError(userFacingError(error, "Sign-in didn't go through."));
    } finally {
      setSigningIn(false);
    }
  };

  const importBankFile = async () => {
    setImporting(true);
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
      addTransactions(preview.transactions);
      setReading(true);
      setBankNote(
        `${preview.total} transactions imported` +
          (preview.duplicates > 0 ? ` · ${preview.duplicates} duplicates skipped` : '')
      );
    } catch (error) {
      if (importFailureNeedsRebuild(error)) {
        setImportError('File selection is unavailable here. Try importing from the web or start with your monthly pay.');
      } else {
        setImportError("Couldn't read that file. Is it a CSV or Excel export from your bank?");
      }
    } finally {
      setImporting(false);
    }
  };

  const startEdit = (id: string) => {
    const line = lines?.find((item) => item.id === id);
    if (!line) return;
    setEditingId(id);
    setEditCategory(line.name);
    setAddingCategory(false);
    setNewCategory('');
    setEditAmount(String(line.amount));
  };

  const cancelEdit = () => {
    setEditingId(null);
    setAddingCategory(false);
    setNewCategory('');
  };

  const draftLines = lines ?? [];
  const categoryNames = draftCategoryNames(draftLines);
  const newCategoryError = addingCategory ? newCategoryProblem(newCategory, draftLines) : null;
  const chosenCategory = addingCategory ? newCategory.trim() : editCategory;

  const saveEdit = () => {
    if (!editingId || newCategoryError || !chosenCategory) return;
    setLines((current) =>
      current ? moveDraftLine(current, editingId, chosenCategory, parseAmount(editAmount)) : current
    );
    cancelEdit();
    setChangingLine(false);
  };

  const planned = plannedSetAsides(upcoming ? [...plannedExpenses, upcoming] : plannedExpenses);
  const setAsides = mergeSetAsides(yearlyFromStreams(recurringStreams), yearlyFromCharges(realTransactions), planned);
  const showBank = bankMethod || realTransactions.length > 0;
  const enabledSetAsides = setAsides.filter((item) => !setAsideOff.includes(item.id));
  const setAsideMonthly = monthlySetAsideTotal(setAsides, new Set(setAsideOff));
  const previewPlan = manualReady ? manualDraft(pay, mainBill, billName) : null;
  const previewDaily = previewPlan ? draftSafeToSpend(previewPlan.lines, [], new Date(), setAsideMonthly).perDay : 0;
  const planLinesForDraft = omitYearlyBillLines(draftLines, enabledSetAsides);
  // Same pay limit as Today, so the approved plan opens on the number shown here.
  const safe = draftSafeToSpend(planLinesForDraft, realTransactions, new Date(), setAsideMonthly, {
    monthlyIncome: incomeMonthly,
    billsToGo: billsForMonth(planLinesForDraft, realTransactions).filter((bill) => !bill.paid)
      .reduce((sum, bill) => sum + bill.amount, 0),
  });
  const bills = presentBills(planLinesForDraft);
  const flexible = flexibleMonthly(planLinesForDraft);
  const tight = draftIsTight(safe.perDay);
  const consentReady = agreed && consentStatus === 'granted';

  const approveDraft = async () => {
    if (!lines || saving) return;
    setSaving(true);
    setSaveError(null);
    const kept = omitYearlyBillLines(
      lines,
      setAsides.filter((item) => !setAsideOff.includes(item.id))
    );
    const approved: PlanLine[] = kept.map((line) => ({
      id: line.id,
      section: line.section,
      name: line.name.trim() || 'Untitled',
      type: line.type,
      amount: line.amount,
      method: 'avg6',
      match: [[line.section, line.name.trim() || 'Untitled']],
    }));

    try {
      const user = await authService.getCurrentUser();
      if (user) {
        const preferences: SetupPreferences = {
          userId: user.id,
          budgetStyle: 'guided-flexible',
          selectedCategoryTemplateIds: [...new Set(approved.map((line) => line.section.toLowerCase().replaceAll(' ', '-')))],
          selectedGoalKinds: [] as GoalKind[],
          guidanceTone: 'balanced',
          lifeStage: lifeProfile.lifeStage,
          bankSyncIntent: usedManual ? 'later' : 'now',
          completedAt: new Date().toISOString(),
        };
        await financeDataService.saveSetupPreferences(preferences);
      }
    } catch (error) {
      setSaveError(userFacingError(error, "Couldn't save your preferences yet. The budget is still on this device."));
    }

    if (upcoming) setPlannedExpenses(current => current.some(row => row.id === upcoming.id) ? current : [...current, upcoming]);
    setPlanLines(approved);
    if (incomeMonthly > 0) {
      setLifeProfile(current => ({
        ...current,
        manualStart: usedManual ? todayLocal() : undefined,
        monthlyTakeHome: usedManual ? Math.round(incomeMonthly) : current.monthlyTakeHome ?? Math.round(incomeMonthly),
      }));
    }
    const suggestionLines = suggestion.lines.map((line) => ({
      id: `${line.section}::${line.name}`,
      amount: line.amount,
    }));
    const remembered = rememberAutoPlan(
      approved.map((line) => ({ id: line.id, amount: line.amount })),
      suggestionLines,
      null
    );
    try {
      await AsyncStorage.setItem(SETUP_COMPLETE_KEY, new Date().toISOString());
      await AsyncStorage.setItem(BUDGET_STYLE_KEY, 'guided-flexible');
      await AsyncStorage.setItem(AUTO_PLAN_KEY, JSON.stringify(remembered));
      await AsyncStorage.setItem(SET_ASIDE_OFF_KEY, JSON.stringify(setAsideOff));
      await AsyncStorage.removeItem(WIZARD_STATE_KEY);
    } catch {
      // The plan is already in the store. A missed flag just shows setup again next launch.
    }
    setSaving(false);
    router.navigate('/');
  };

  if (!hydrated || consentStatus === 'loading') {
    return <ThemedView style={styles.fill} />;
  }

  return (
    <ThemedView style={styles.fill}>
      <ScrollView key={step}
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        <SafeAreaView style={styles.safe}>
          <View style={styles.top}>
            <ThemedText type="smallBold" themeColor="textSecondary">
              {step + 1} of {WIZARD_STEPS.length} · {WIZARD_STEPS[step]?.label}
            </ThemedText>
            <StepDots total={WIZARD_STEPS.length} active={step} />
          </View>

          {step !== BANK_CONNECT_STEP && <View style={styles.mascot}>
            <PennyBadge mode="wizard" animated size={step === SIGN_IN_STEP ? 104 : 72} />
          </View>}

          {step === SIGN_IN_STEP ? (
            <View style={styles.stack}>
              <ThemedText type="title" style={styles.center}>
                Penny Pilot
              </ThemedText>
              <ThemedText style={styles.center} themeColor="textSecondary">
                See what fits today, plan for bills and check a purchase before you buy. Bank linking is optional.
              </ThemedText>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: preview }}
                style={{ paddingVertical: 8 }} onPress={() => setPreview(value => !value)}>
                <ThemedText type="smallBold" themeColor="primary" style={styles.center}>
                  {preview ? 'Close example' : 'Preview a day with Penny  ▾'}
                </ThemedText>
              </Pressable>
              {preview && <Card>
                <ThemedText type="eyebrow">Example · 10 days left</ThemedText>
                <ThemedText type="title">$32 a day</ThemedText>
                <ThemedText type="small">You have $380 left after bills. Reserving $60 for car insurance leaves $320 for the next 10 days.</ThemedText>
                <ThemedText type="smallBold">What if dinner costs $40?</ThemedText>
                <ThemedText type="small">That leaves $280, or $28 a day including today.</ThemedText>
              </Card>}
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: agreed }}
                disabled={consentBusy}
                onPress={() => void toggleConsent()}
                style={[styles.agreeRow, { borderColor: theme.border }]}>
                <View
                  style={[
                    styles.checkbox,
                    { borderColor: theme.borderStrong },
                    agreed && { backgroundColor: theme.primary, borderColor: theme.primary },
                  ]}>
                  {agreed ? (
                    <ThemedText type="smallBold" style={{ color: theme.onPrimary }}>
                      ✓
                    </ThemedText>
                  ) : null}
                </View>
                <ThemedText type="small" style={styles.agreeLabel}>
                  {consentCopy.agreeLabel}
                </ThemedText>
              </Pressable>
              <ExternalLink href={PRIVACY_POLICY_URL}>
                <ThemedText type="small" themeColor="textSecondary" style={styles.link}>
                  Privacy policy
                </ThemedText>
              </ExternalLink>
              {signInError ? (
                <ThemedText type="small" style={{ color: theme.danger, textAlign: 'center' }}>
                  {signInError}
                </ThemedText>
              ) : null}
              {signedIn ? (
                <PillButton
                  tone="primary"
                  disabled={!consentReady || consentBusy}
                  onPress={() => setStep(BANK_CONNECT_STEP)}>
                  Continue
                </PillButton>
              ) : (
                <>
                  <PillButton
                    tone="primary"
                    disabled={!consentReady || signingIn || consentBusy}
                    onPress={() => void signIn('apple')}>
                    {signingIn ? 'Signing in…' : 'Continue with Apple'}
                  </PillButton>
                  <PillButton
                    disabled={!consentReady || signingIn || consentBusy}
                    onPress={() => void signIn('google')}>
                    Continue with Google
                  </PillButton>
                </>
              )}
            </View>
          ) : null}

          {step === BANK_CONNECT_STEP ? (
            <View style={styles.stack}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
                <PennyBadge mode="wizard" animated={false} size={54} />
                <ThemedText type="section" style={{ flexShrink: 1 }}>Start your budget</ThemedText>
              </View>
              {realTransactions.length === 0 && <>
                <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
                  Choose how to start. You can link a bank later.
                </ThemedText>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {[false, true].map(bank => (
                    <Pressable key={String(bank)} accessibilityRole="button" accessibilityState={{ selected: showBank === bank }}
                      onPress={() => setBankMethod(bank)}
                      style={{ flex: 1, minHeight: 48, justifyContent: 'center', borderRadius: Radius.card,
                        borderWidth: 1, borderColor: theme.primary, backgroundColor: showBank === bank ? theme.primary : theme.background }}>
                      <ThemedText type="smallBold" style={[styles.center, { color: showBank === bank ? theme.onPrimary : theme.primary }]}>
                        {bank ? 'Bank or file' : 'Enter by hand'}
                      </ThemedText>
                    </Pressable>
                  ))}
                </View>
              </>}
              {showBank && <>
              <BankLinkButton
                label="Connect a bank"
                onStart={() => setReading(true)}
                onConnected={() => {
                  setReading(true);
                  setBankNote('Reading your accounts');
                }}
                onStatusChange={(message) => setBankNote(message)}
              />
              <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
                Your login goes to Plaid. Penny gets your accounts and transactions.
              </ThemedText>
              {reading || bankSync.status === 'syncing' ? (
                <Card>
                  <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
                    Reading your accounts
                  </ThemedText>
                </Card>
              ) : null}
              {bankNote && bankSync.status !== 'syncing' && !reading ? (
                <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
                  {bankNote}
                </ThemedText>
              ) : null}
              <Pressable disabled={importing} onPress={() => void importBankFile()}>
                <ThemedText type="small" themeColor="textSecondary" style={styles.link}>
                  {importing ? 'Reading the file…' : 'Upload a bank file instead'}
                </ThemedText>
              </Pressable>
              {importError ? (
                <ThemedText type="small" style={{ color: theme.danger, textAlign: 'center' }}>
                  {importError}
                </ThemedText>
              ) : null}
              </>}
              {realTransactions.length > 0 ? (
                <PillButton tone="primary" onPress={openDraftFromData}>
                  See the budget
                </PillButton>
              ) : !showBank ? (
                <Card>
                  {variablePay && <ThemedText type="small" themeColor="textSecondary">
                    Use pay you can count on this month, including pay already received.
                  </ThemedText>}
                  <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: variablePay }}
                    onPress={() => setVariablePay(value => !value)}>
                    <ThemedText type="smallBold" themeColor="primary">{variablePay ? '✓ ' : '○ '}My pay varies</ThemedText>
                  </Pressable>
                  <ThemedText type="smallBold">Monthly take-home pay</ThemedText>
                  <TextInput
                    accessibilityLabel="Monthly pay"
                    value={payText}
                    onChangeText={setPayText}
                    keyboardType="numeric"
                    placeholder={variablePay ? 'Conservative pay estimate' : 'Monthly take-home pay'}
                    placeholderTextColor={theme.textSecondary}
                    style={[styles.input, { color: theme.text, borderColor: theme.border }]}
                  />
                  <ThemedText type="smallBold">Largest monthly bill (optional)</ThemedText>
                  <TextInput
                    accessibilityLabel="Rent or main bill"
                    value={billText}
                    onChangeText={setBillText}
                    keyboardType="numeric"
                    placeholder="Rent or main bill (optional)"
                    placeholderTextColor={theme.textSecondary}
                    style={[styles.input, { color: theme.text, borderColor: theme.border }]}
                  />
                  {mainBill > 0 && <ThemedText type="smallBold">Bill name</ThemedText>}
                  {mainBill > 0 && <TextInput
                    accessibilityLabel="Name of the main bill"
                    value={billName}
                    onChangeText={setBillName}
                    placeholder="Rent"
                    placeholderTextColor={theme.textSecondary}
                    style={[styles.input, { color: theme.text, borderColor: theme.border }]}
                  />}
                  {payText.trim() && (!Number.isFinite(pay) || pay < 1) ? (
                    <ThemedText type="small" themeColor="danger">Enter monthly pay of at least $1.</ThemedText>
                  ) : !Number.isFinite(mainBill) ? (
                    <ThemedText type="small" themeColor="danger">Check the bill amount or leave it blank.</ThemedText>
                  ) : previewPlan ? <View accessibilityLiveRegion="polite" style={{ gap: 4 }}>
                    <ThemedText type="section">{formatMoney(Math.max(0, Math.floor(previewDaily * 100 + 1e-8) / 100), 2)} a day</ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {previewDaily <= 0 ? 'No room left after bills and set-asides. Review your numbers.'
                        : 'Estimate before other bills and savings. Monthly amounts round to whole dollars.'}
                    </ThemedText>
                  </View> : null}
                  <PillButton tone="primary" disabled={!bankReady} onPress={openDraftFromManual}>
                    Review my budget
                  </PillButton>
                </Card>
              ) : null}
            </View>
          ) : null}

          {step === DRAFT_STEP ? (
            <View style={styles.stack}>
              <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
                Daily budget estimate
              </ThemedText>
              <ThemedText type="title" style={[styles.hero, { color: tight ? theme.danger : theme.text }]}>
                {formatMoney(Math.max(0, Math.floor(safe.perDay * 100 + 1e-8) / 100), 2)}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
                {tight
                  ? 'There’s no flexible money left in this plan. Check your pay and bills below.'
                  : `Based on the expenses listed below. ${safe.daysLeft} ${safe.daysLeft === 1 ? 'day' : 'days'} left.`}
              </ThemedText>
              <Card>
                <ThemedText type="smallBold">{incomeMonthly ? 'Monthly pay estimate · ' + formatMoney(incomeMonthly) : 'Income not identified yet'}</ThemedText>
              </Card>
              <Card>
                <ThemedText type="smallBold">Fixed bills in your plan</ThemedText>
                {bills.length === 0 ? (
                  <ThemedText type="small" themeColor="textSecondary">
                    No repeating bills yet.
                  </ThemedText>
                ) : (
                  bills.map((bill) => (
                    <View key={bill.ids.join('|') || bill.name} style={styles.billRow}>
                      <ThemedText type="small">{bill.name}</ThemedText>
                      <ThemedText type="smallBold">{formatMoney(bill.amount)}</ThemedText>
                    </View>
                  ))
                )}
              </Card>
              <Card>
                <ThemedText type="small">
                  {formatMoney(flexible)} for flexible spending this month. Lower this amount to leave room for savings and any missing bills.
                </ThemedText>
              </Card>
              <Card>
                <ThemedText type="smallBold">Any bigger expenses coming up?</ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  {upcoming ? upcoming.name + ' · due ' + upcoming.date + ' · ' +
                    formatMoney(planned.find(item => item.id === upcoming.id)?.monthlyAmount ?? 0, 2) + ' reserved this month.'
                    : 'Optional. Try car insurance, a trip or school fees. Skip costs already included in your bills or yearly charges.'}
                </ThemedText>
                <PillButton onPress={() => setExpenseDraft(upcoming
                  ? { ...upcoming, amount: String(upcoming.amount), saved: String(upcoming.saved ?? 0) }
                  : { name: '', amount: '', date: daysFrom(new Date(), 90) })}>
                  {upcoming ? 'Edit upcoming cost' : 'Add upcoming cost'}
                </PillButton>
                {upcoming && <PillButton onPress={() => setUpcoming(null)}>Remove from draft</PillButton>}
              </Card>
              {setAsides.filter(item => item.kind === 'yearly').map((item) => {
                const on = !setAsideOff.includes(item.id);
                return (
                  <Pressable
                    key={item.id}
                    onPress={() =>
                      setSetAsideOff((current) =>
                        current.includes(item.id) ? current.filter((id) => id !== item.id) : [...current, item.id]
                      )
                    }>
                    <Card>
                      <ThemedText type="small">
                        {item.name} looks yearly. Set aside {formatMoney(item.monthlyAmount)} a month? {on ? 'On' : 'Off'}
                      </ThemedText>
                    </Card>
                  </Pressable>
                );
              })}
              {changingLine && !editingId ? (
                <Card>
                  <ThemedText type="smallBold">Which line?</ThemedText>
                  {draftLines.map((line) => (
                    <Pressable
                      key={line.id}
                      accessibilityRole="button"
                      onPress={() => startEdit(line.id)}
                      style={[styles.choiceRow, { borderColor: theme.border }]}>
                      <ThemedText type="small">{line.name}</ThemedText>
                      <ThemedText type="smallBold">{formatMoney(line.amount)}</ThemedText>
                    </Pressable>
                  ))}
                </Card>
              ) : null}
              {editingId ? (
                <Card>
                  <ThemedText type="smallBold">Change a line</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    Monthly amount
                  </ThemedText>
                  <TextInput
                    accessibilityLabel="Monthly amount"
                    value={editAmount}
                    onChangeText={setEditAmount}
                    keyboardType="numeric"
                    style={[styles.input, { color: theme.text, borderColor: theme.border }]}
                  />
                  <ThemedText type="small" themeColor="textSecondary">
                    Category
                  </ThemedText>
                  {categoryNames.map((name) => {
                    const selected = !addingCategory && name === editCategory;
                    return (
                      <Pressable
                        key={name}
                        accessibilityRole="radio"
                        accessibilityState={{ selected }}
                        onPress={() => {
                          setAddingCategory(false);
                          setEditCategory(name);
                        }}
                        style={[styles.choiceRow, { borderColor: theme.border }]}>
                        <ThemedText type={selected ? 'smallBold' : 'small'}>{name}</ThemedText>
                        <ThemedText type="smallBold" style={{ color: theme.primary }}>
                          {selected ? '✓' : ''}
                        </ThemedText>
                      </Pressable>
                    );
                  })}
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityState={{ selected: addingCategory }}
                    onPress={() => setAddingCategory(true)}
                    style={[styles.choiceRow, { borderColor: theme.border }]}>
                    <ThemedText type={addingCategory ? 'smallBold' : 'small'}>+ New category</ThemedText>
                    <ThemedText type="smallBold" style={{ color: theme.primary }}>
                      {addingCategory ? '✓' : ''}
                    </ThemedText>
                  </Pressable>
                  {addingCategory ? (
                    <TextInput
                      accessibilityLabel="New category name"
                      value={newCategory}
                      onChangeText={setNewCategory}
                      autoFocus
                      autoCapitalize="words"
                      placeholder="New category name"
                      placeholderTextColor={theme.textSecondary}
                      style={[styles.input, { color: theme.text, borderColor: theme.border }]}
                    />
                  ) : null}
                  {newCategoryError && newCategory.trim() ? (
                    <ThemedText type="small" style={{ color: theme.danger }}>
                      {newCategoryError}
                    </ThemedText>
                  ) : null}
                  <PillButton tone="primary" disabled={Boolean(newCategoryError) || !chosenCategory} onPress={saveEdit}>
                    Save line
                  </PillButton>
                  <Pressable onPress={cancelEdit}>
                    <ThemedText type="small" themeColor="textSecondary" style={styles.link}>
                      Cancel
                    </ThemedText>
                  </Pressable>
                </Card>
              ) : null}
              {saveError ? (
                <ThemedText type="small" style={{ color: theme.danger, textAlign: 'center' }}>
                  {saveError}
                </ThemedText>
              ) : null}
              <PillButton tone="primary" disabled={saving || draftLines.length === 0 || editingId != null} onPress={() => void approveDraft()}>
                {saving ? 'Saving…' : 'Use this budget'}
              </PillButton>
              <Pressable
                onPress={() => {
                  setEditingId(null);
                  setChangingLine((current) => !current);
                }}>
                <ThemedText type="small" themeColor="textSecondary" style={styles.link}>
                  Change a line
                </ThemedText>
              </Pressable>
              {step > SIGN_IN_STEP ? (
                <Pressable onPress={() => setStep(BANK_CONNECT_STEP)}>
                  <ThemedText type="small" themeColor="textSecondary" style={styles.link}>
                    Back
                  </ThemedText>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </SafeAreaView>
      </ScrollView>
      {expenseDraft && <PlannedExpenseModal draft={expenseDraft} onChange={setExpenseDraft}
        onClose={() => setExpenseDraft(null)} onSave={expense => { setUpcoming(expense); setExpenseDraft(null); }} />}
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  scroll: {
    flexGrow: 1,
    paddingBottom: BottomTabInset,
  },
  safe: {
    flex: 1,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.four,
    gap: Spacing.four,
  },
  top: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  stack: {
    gap: Spacing.three,
  },
  center: {
    textAlign: 'center',
  },
  hero: {
    fontSize: 48,
    lineHeight: 52,
    textAlign: 'center',
  },
  agreeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderWidth: 1,
    borderRadius: Radius.control,
    padding: Spacing.three,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 4,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  agreeLabel: {
    flex: 1,
  },
  link: {
    textAlign: 'center',
    textDecorationLine: 'underline',
  },
  input: {
    borderWidth: 1,
    borderRadius: Radius.control,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    fontSize: 16,
  },
  billRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  choiceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.two,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: Spacing.two,
  },
  mascot: {
    alignItems: 'center',
  },
});
