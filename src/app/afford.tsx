import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { FadeInUp } from '@/components/penny-motion';
import {
  Card,
  PANEL_BOTTOM_INSET,
  PennyBadge,
  PillButton,
  Screen,
  SpeechBubble,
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
import { formatMoney, safeToSpendToday } from '@/domain/mobile-finance';
import {
  mergeSetAsides,
  monthlySetAsideTotal,
  plannedSetAsides,
  yearlyFromCharges,
  yearlyFromStreams,
} from '@/domain/set-aside';
import { lifeStagePlan } from '@/domain/obligations';
import { useTheme } from '@/hooks/use-theme';
import { planFromLines, useFinance } from '@/services/finance-store';

type Verdict = keyof typeof affordVerdicts;

const statusLabel: Record<AffordCheckStatus, string> = {
  ok: 'In good shape',
  tight: 'Tight',
  blocked: 'Needs room',
  unknown: 'Not on file',
};

export default function AffordScreen() {
  const theme = useTheme();
  const params = useLocalSearchParams<{ mode?: string }>();
  const mode = params.mode === 'extra' ? 'extra' : 'purchase';
  const { transactions, planLines, goals, lifeProfile, bankAccounts, plannedExpenses, recurringStreams } = useFinance();
  const [amountText, setAmountText] = useState('');
  const [label, setLabel] = useState('');
  const [ranAmount, setRanAmount] = useState<number | null>(null);
  const [spreadMonths, setSpreadMonths] = useState<SpreadMonths | null>(null);

  const safe = useMemo(() => {
    const now = new Date();
    const monthly = monthlySetAsideTotal(
      mergeSetAsides(
        yearlyFromStreams(recurringStreams),
        yearlyFromCharges(transactions, now),
        plannedSetAsides(plannedExpenses, now)
      )
    );
    return safeToSpendToday(planFromLines(planLines), transactions, now, monthly);
  }, [planLines, plannedExpenses, recurringStreams, transactions]);
  const amount = Number(amountText.replace(/[^0-9.]/g, '')) || 0;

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
      perDay: safe.perDay,
      upcomingBillsTotal: unpaidFixedBills(planLines, transactions).total,
      goalMonthlyReserve: goalMonthlyReserve(goals),
      liquidCash: cash.amount,
      monthlyFixed: totals.fixedObligations,
      freeToLive: summary.freeToLive,
      floorSecured: summary.floorSecured,
      floorConfigured: summary.floorConfigured,
      minimumRunwayMonths: lifeStagePlan(lifeProfile.lifeStage).runwayMonths,
    });
  }, [amount, bankAccounts, goals, lifeProfile, planLines, ranAmount, safe, transactions]);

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

  const chosenSpread = evaluation?.spread?.find((option) => option.months === spreadMonths) ?? null;
  const verdict: Verdict | null = evaluation
    ? chosenSpread?.allowed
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
      subtitle={mode === 'extra' ? 'Where an extra dollar goes' : 'Yes, tight, or not this month'}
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
                keyboardType="numeric"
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
                      {label} · {formatMoney(amount)}
                    </ThemedText>
                  ) : null}
                </View>
                <PennyBadge expression={verdictMascot} animated={false} size={56} />
              </View>
              <ThemedText type="small">{affordVerdicts[verdict].penny}</ThemedText>
              <View style={styles.checks}>
                {evaluation.checks
                  .filter((check) => check.id === 'bills' || check.id === 'flexible')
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
              {evaluation.spread ? (
                <SpreadItOptions
                  options={evaluation.spread}
                  selected={spreadMonths}
                  onSelect={setSpreadMonths}
                />
              ) : null}
              <SpeechBubble expression={verdictMascot}>{affordVerdicts[verdict].penny}</SpeechBubble>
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
