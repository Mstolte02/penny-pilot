import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { useQuickEntry } from '@/components/quick-entry';
import { FadeInUp } from '@/components/penny-motion';
import {
  Card,
  PANEL_BOTTOM_INSET,
  PennyBadge,
  PillButton,
  Screen,
} from '@/components/penny-ui';
import { ExtraDollarPanel } from '@/components/extra-dollar-panel';
import { SpreadItOptions } from '@/components/spread-it-options';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { affordVerdicts } from '@/constants/penny-voice';
import {
  evaluateAfford,
  goalMonthlyReserve,
  lifetimePlanSummary,
  liquidCash,
  observedMonthlyIncome,
  planObligationTotals,
  readRunway,
  unpaidFixedBills,
  type AffordCheckStatus,
  type SpreadMonths,
} from '@/domain/lifetime-utility';
import { formatMoney } from '@/domain/mobile-finance';
import { lifeStagePlan } from '@/domain/obligations';
import { useTheme } from '@/hooks/use-theme';
import { useFinance } from '@/services/finance-store';
import { useDailyPlan } from '@/services/safe-to-spend';
import { dailyLimit } from '@/domain/daily-plan';

type Verdict = keyof typeof affordVerdicts;

const statusLabel: Record<AffordCheckStatus, string> = {
  ok: 'In good shape',
  tight: 'Tight',
  blocked: 'Needs room',
  unknown: 'Not on file',
};

export default function AffordScreen() {
  const theme = useTheme();
  const params = useLocalSearchParams<{ mode?: string; price?: string }>();
  const mode = params.mode === 'extra' ? 'extra' : 'purchase';
  const { spending: transactions, planLines, goals, lifeProfile, bankAccounts } = useFinance();
  const [amountText, setAmountText] = useState('');
  const [label, setLabel] = useState('');
  const [ranAmount, setRanAmount] = useState<number | null>(null);
  const [spreadMonths, setSpreadMonths] = useState<SpreadMonths | null>(null);

  const entry = useQuickEntry(() => {
    setAmountText('');
    setLabel('');
    setRanAmount(null);
    setSpreadMonths(null);
  });

  useFocusEffect(useCallback(() => {
    const price = params.price;
    if (typeof price !== 'string' || !/^\d{1,3}$/.test(price)) return;
    setAmountText(price);
    setLabel('');
    setRanAmount(null);
    setSpreadMonths(null);
  }, [params.price]));

  const { safe, check, daily, syncLabel, cash: checking, now } = useDailyPlan();
  const amount = /^\d*\.?\d{0,2}$/.test(amountText.trim()) && Number.isFinite(Number(amountText)) ? Number(amountText) : 0;

  const evaluation = useMemo(() => {
    if (ranAmount == null || ranAmount !== amount || amount <= 0) return null;
    const totals = planObligationTotals(planLines);
    const summary = lifetimePlanSummary({
      profile: lifeProfile,
      observedMonthlyIncome: observedMonthlyIncome(transactions),
      fixedObligations: totals.fixedObligations,
      flexibleBudget: totals.flexibleBudget,
    });
    const cash = liquidCash(bankAccounts);
    return evaluateAfford({
      amount,
      flexibleRemaining: safe.remaining,
      daysLeft: safe.daysLeft,
      perDay: daily,
      upcomingBillsTotal: unpaidFixedBills(planLines, transactions, now).total,
      goalMonthlyReserve: goalMonthlyReserve(goals),
      liquidCash: checking == null ? null : cash.amount,
      monthlyFixed: totals.fixedObligations,
      freeToLive: summary.freeToLive,
      floorSecured: summary.floorSecured,
      floorConfigured: summary.floorConfigured,
      minimumRunwayMonths: lifeStagePlan(lifeProfile.lifeStage).runwayMonths,
    });
  }, [amount, bankAccounts, goals, lifeProfile, planLines, ranAmount, safe, transactions, daily, checking, now]);

  const extraContext = useMemo(() => {
    const totals = planObligationTotals(planLines);
    const summary = lifetimePlanSummary({
      profile: lifeProfile,
      observedMonthlyIncome: observedMonthlyIncome(transactions),
      fixedObligations: totals.fixedObligations,
      flexibleBudget: totals.flexibleBudget,
    });
    return {
      summary,
      runwayMonths: readRunway(liquidCash(bankAccounts).amount, totals.fixedObligations).months,
    };
  }, [bankAccounts, lifeProfile, planLines, transactions]);

  const cashShort = check?.left != null ? amount > check.left : checking != null && amount > checking;
  const after = dailyLimit(safe.remaining, safe.daysLeft, check, amount);
  const chosenSpread = evaluation?.spread?.find((option) => option.months === spreadMonths) ?? null;
  const verdict: Verdict | null = evaluation
    ? cashShort ? 'grounded' : chosenSpread?.allowed
      ? 'spread'
      : evaluation.verdict
    : null;

  const runForecast = () => {
    if (amount <= 0) return;
    setSpreadMonths(null);
    setRanAmount(amount);
  };

  const verdictColor =
    verdict === 'clear' || verdict === 'spread'
      ? theme.success
      : verdict === 'caution'
        ? theme.warning
        : theme.danger;
  const verdictMascot =
    verdict === 'clear' || verdict === 'spread' ? 'happy' : verdict === 'caution' ? 'thinking' : 'concerned';

  return (
    <Screen
      eyebrow="Today"
      title={mode === 'extra' ? 'Extra dollar' : 'Check a purchase'}
      subtitle={mode === 'extra' ? 'Where an extra dollar goes' : 'See how your daily budget changes'}
      mascot={<PennyBadge expression="thinking" />}>
      <ScrollView
        style={styles.panel}
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled">
        {mode === 'extra' ? (
          <ExtraDollarPanel
            lines={planLines}
            savingsApyPct={lifeProfile.savingsApyPct}
            floorConfigured={extraContext.summary.floorConfigured}
            floorSecured={extraContext.summary.floorSecured}
            runwayMonths={extraContext.runwayMonths}
            lifeStage={lifeProfile.lifeStage}
          />
        ) : (
          <>
        {entry.receipt}
        <FadeInUp>
          <Card style={styles.inputCard}>
            <ThemedText type="small" themeColor="textSecondary">
              How much is it?
            </ThemedText>
            <View style={styles.amountRow}>
              <ThemedText type="hero" style={{ color: theme.primary, fontSize: 34, lineHeight: 40 }}>
                $
              </ThemedText>
              <TextInput
                accessibilityLabel="Purchase amount"
                value={amountText}
                onChangeText={(value) => {
                  setAmountText(value);
                  setRanAmount(null);
                  setSpreadMonths(null);
                }}
                keyboardType="decimal-pad"
                placeholder="0"
                placeholderTextColor={theme.textSecondary}
                style={[styles.amountInput, { color: theme.text }]}
              />
            </View>
            <TextInput
              accessibilityLabel="What is it"
              value={label}
              onChangeText={setLabel}
              placeholder="What is it? (optional)"
              placeholderTextColor={theme.textSecondary}
              style={[
                styles.labelInput,
                { color: theme.text, borderColor: theme.border, backgroundColor: theme.background },
              ]}
            />
            {amountText && !amount ? <ThemedText type="small" themeColor="danger">
              Enter a positive price with up to two decimal places.
            </ThemedText> : null}
            <PillButton tone="primary" disabled={amount <= 0} onPress={runForecast}>
              Check
            </PillButton>
          </Card>
        </FadeInUp>

        {verdict && evaluation ? (
          <FadeInUp distance={18}>
            <Card style={[styles.verdictCard, { borderColor: verdictColor }]}>
              <View style={styles.verdictHead}>
                <View style={styles.verdictCopy}>
                  <ThemedText type="section" style={{ color: verdictColor }}>
                    {affordVerdicts[verdict].title}
                  </ThemedText>
                  {label ? (
                    <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                      {label} · {formatMoney(amount, 2)}
                    </ThemedText>
                  ) : null}
                </View>
                <PennyBadge expression={verdictMascot} animated={false} size={56} />
              </View>
              <ThemedText type="small">
                {cashShort ? 'This exceeds available checking money' + (check ? ' after bills and set-asides through payday.' : '.')
                  : verdict === 'spread' ? affordVerdicts.spread.penny
                  : verdict === 'grounded' ? evaluation.reason : affordVerdicts[verdict].penny}
              </ThemedText>
              <ThemedText type="smallBold">
                Daily estimate if paid now · {formatMoney(daily, 2)} → {formatMoney(after, 2)}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {syncLabel} · {check?.left != null ? 'Includes your payday check.' : 'Payday coverage unverified.'}
              </ThemedText>
              <View style={styles.checks}>
                {evaluation.checks
                  .filter((item) => item.id === 'bills' || item.id === 'flexible' || item.status === 'tight')
                  .map((check) => (
                  <View key={check.id} style={styles.checkRow}>
                    <ThemedText type="smallBold">
                      {check.label} · {statusLabel[check.status]}
                    </ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {check.detail}
                    </ThemedText>
                  </View>
                ))}
              </View>
              <PillButton onPress={() => entry.open(amount.toFixed(2), label.trim())}>
                Already bought it? Log purchase
              </PillButton>
              <ThemedText type="small" themeColor="textSecondary">
                Review the full price before saving. Skip this if your bank will import the charge.
              </ThemedText>
              {evaluation.spread && !cashShort ? (
                <SpreadItOptions
                  options={evaluation.spread}
                  selected={spreadMonths}
                  onSelect={setSpreadMonths}
                />
              ) : null}

            </Card>
          </FadeInUp>
        ) : (
          <View style={styles.contextRow}>
            <ThemedText type="small" themeColor="textSecondary">
              Flexible budget left this month: {formatMoney(Math.max(0, safe.remaining))} ·{' '}
              {safe.daysLeft} {safe.daysLeft === 1 ? 'day' : 'days'} to go
            </ThemedText>
          </View>
        )}
          </>
        )}
      </ScrollView>
      {entry.modal}
    </Screen>
  );
}

const styles = StyleSheet.create({
  panel: {
    flex: 1,
  },
  body: {
    gap: Spacing.three,
    paddingBottom: PANEL_BOTTOM_INSET,
  },
  modeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  inputCard: {
    gap: Spacing.three,
  },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  amountInput: {
    flex: 1,
    fontSize: 44,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    paddingVertical: Spacing.one,
  },
  labelInput: {
    borderWidth: 1,
    borderRadius: Radius.control,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    fontSize: 15,
  },
  verdictCard: {
    gap: Spacing.three,
    borderWidth: 2,
  },
  verdictHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  verdictCopy: {
    flex: 1,
    minWidth: 0,
    gap: Spacing.half,
  },
  checks: {
    gap: Spacing.two,
  },
  checkRow: {
    gap: Spacing.half,
  },
  contextRow: {
    alignItems: 'center',
  },
});
