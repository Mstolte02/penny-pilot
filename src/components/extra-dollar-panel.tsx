import { useMemo, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { FadeInUp } from '@/components/penny-motion';
import { Card, PennyBadge, PillButton, ToggleChip } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { formatMoney } from '@/domain/mobile-finance';
import {
  compareExtraDollar,
  debtCostLabel,
  isDebtLine,
  normalizePlanLineDebt,
  type ExtraDollarComparison,
  type PayoffSnapshot,
} from '@/domain/obligations';
import type { LifeStage } from '@/domain/finance';
import { useTheme } from '@/hooks/use-theme';

type DebtChoice = {
  id: string;
  name: string;
  balance: number | null;
  apr: number | null;
  payment: number;
};

function monthLabel(month: number | null): string {
  if (month == null) return 'No payoff in this term';
  if (month <= 0) return 'Already paid';
  const years = Math.floor(month / 12);
  const remainder = month % 12;
  if (years <= 0) return `${month} mo`;
  if (remainder === 0) return `${years} yr`;
  return `${years} yr ${remainder} mo`;
}

function PathColumn({ title, path }: { title: string; path: PayoffSnapshot }) {
  return (
    <View style={styles.path}>
      <ThemedText type="smallBold">{title}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        Payoff {monthLabel(path.payoffMonth)}
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        Interest {formatMoney(path.totalInterest)}
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        Cash at year 2 {formatMoney(path.cashAtYear2)}
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        Net at term {formatMoney(path.netAtTerm)}
      </ThemedText>
    </View>
  );
}

export function ExtraDollarPanel({
  lines,
  savingsApyPct,
  floorConfigured,
  floorSecured,
  runwayMonths,
  lifeStage,
}: {
  lines: { id: string; name: string; section: string; amount: number; balance?: number | null; apr?: number | null }[];
  savingsApyPct: number;
  floorConfigured: boolean;
  floorSecured: boolean;
  runwayMonths: number | null;
  lifeStage: LifeStage;
}) {
  const theme = useTheme();
  const debts = useMemo<DebtChoice[]>(
    () =>
      lines.filter(isDebtLine).map((line) => {
        const debt = normalizePlanLineDebt(line);
        return {
          id: line.id,
          name: line.name,
          balance: debt.balance,
          apr: debt.apr,
          payment: line.amount,
        };
      }),
    [lines]
  );
  const [extraText, setExtraText] = useState('');
  const [selectedId, setSelectedId] = useState<string>('custom');
  const [balanceText, setBalanceText] = useState('');
  const [aprText, setAprText] = useState('');
  const [paymentText, setPaymentText] = useState('');
  const [termText, setTermText] = useState('');
  const [result, setResult] = useState<ExtraDollarComparison | null>(null);

  const selected = debts.find((debt) => debt.id === selectedId) ?? null;
  const usingCustom = selected == null;

  const chooseDebt = (id: string) => {
    setSelectedId(id);
    setResult(null);
    const debt = debts.find((item) => item.id === id);
    if (!debt) return;
    setBalanceText(debt.balance == null ? '' : String(debt.balance));
    setAprText(debt.apr == null ? '' : String(debt.apr));
    setPaymentText(debt.payment ? String(Math.round(debt.payment)) : '');
    setTermText('');
  };

  const run = () => {
    const extra = Number(extraText.replace(/[^0-9.]/g, '')) || 0;
    if (extra <= 0) return;
    const balance = Number((usingCustom ? balanceText : balanceText).replace(/[^0-9.]/g, '')) || 0;
    const aprRaw = aprText.trim();
    const apr = aprRaw ? Number(aprRaw.replace(/[^0-9.]/g, '')) : null;
    const payment = Number(paymentText.replace(/[^0-9.]/g, '')) || selected?.payment || 0;
    const termRaw = termText.trim();
    const term = termRaw ? Number(termRaw.replace(/[^0-9.]/g, '')) : null;
    setResult(
      compareExtraDollar({
        name: selected?.name ?? 'Custom balance',
        balance,
        aprPct: apr != null && Number.isFinite(apr) ? apr : null,
        monthlyPayment: payment,
        termMonths: term != null && Number.isFinite(term) && term > 0 ? term : null,
        extraMonthly: extra,
        savingsApyPct,
        floorConfigured,
        floorSecured,
        runwayMonths,
        lifeStage,
      })
    );
  };

  const tagColor =
    result?.costTag === 'high-apr' ? theme.warning : result?.costTag === 'manageable' ? theme.success : theme.textSecondary;
  const expression =
    result?.verdict === 'liquidity-first' || result?.verdict === 'floor-first'
      ? 'thinking'
      : result?.verdict === 'high-apr-prepay' || result?.verdict === 'prepay-first'
        ? 'onTrack'
        : 'default';

  return (
    <View style={styles.stack}>
      <FadeInUp>
        <Card style={styles.card}>
          <ThemedText type="small" themeColor="textSecondary">
            Extra dollar each month
          </ThemedText>
          <View style={styles.amountRow}>
            <ThemedText type="hero" style={{ color: theme.primary, fontSize: 34, lineHeight: 40 }}>
              $
            </ThemedText>
            <TextInput
              accessibilityLabel="Extra monthly amount"
              value={extraText}
              onChangeText={(value) => {
                setExtraText(value);
                setResult(null);
              }}
              keyboardType="numeric"
              placeholder="0"
              placeholderTextColor={theme.textSecondary}
              style={[styles.amountInput, { color: theme.text }]}
            />
          </View>
          <ThemedText type="smallBold">Which balance?</ThemedText>
          <View style={styles.chips}>
            {debts.map((debt) => (
              <ToggleChip
                key={debt.id}
                label={debt.name}
                selected={selectedId === debt.id}
                onPress={() => chooseDebt(debt.id)}
              />
            ))}
            <ToggleChip
              label="Custom"
              selected={usingCustom}
              onPress={() => {
                setSelectedId('custom');
                setResult(null);
              }}
            />
          </View>
          <View style={styles.fields}>
            <Field
              label="Balance"
              accessibilityLabel="Debt balance"
              value={balanceText}
              onChange={(value) => {
                setBalanceText(value);
                setResult(null);
              }}
            />
            <Field
              label="APR %"
              accessibilityLabel="Debt APR"
              value={aprText}
              onChange={(value) => {
                setAprText(value);
                setResult(null);
              }}
            />
            <Field
              label="Minimum payment"
              accessibilityLabel="Minimum monthly payment"
              value={paymentText}
              onChange={(value) => {
                setPaymentText(value);
                setResult(null);
              }}
            />
            <Field
              label="Term in months"
              accessibilityLabel="Remaining term in months"
              value={termText}
              placeholder="Optional"
              onChange={(value) => {
                setTermText(value);
                setResult(null);
              }}
            />
          </View>
          <ThemedText type="small" themeColor="textSecondary">
            Leave the term blank and Penny derives it from the balance, APR, and minimum payment.
            Savings grow at your flight-path APY of {savingsApyPct}%.
          </ThemedText>
          <PillButton tone="primary" disabled={(Number(extraText.replace(/[^0-9.]/g, '')) || 0) <= 0} onPress={run}>
            Compare the extra dollar
          </PillButton>
        </Card>
      </FadeInUp>

      {result ? (
        <FadeInUp distance={18}>
          <Card style={styles.card}>
            <View style={styles.verdictHead}>
              <View style={styles.verdictCopy}>
                <ThemedText type="section">{result.headline}</ThemedText>
                <ThemedText type="smallBold" style={{ color: tagColor }}>
                  {debtCostLabel(result.costTag)}
                </ThemedText>
              </View>
              <PennyBadge expression={expression} animated={false} size={56} />
            </View>
            <ThemedText type="small">{result.detail}</ThemedText>
            {result.termSource !== 'missing-apr' ? (
              <View style={styles.paths}>
                <PathColumn title="Prepay-first" path={result.prepay} />
                <PathColumn title="Liquidity-first" path={result.liquidity} />
              </View>
            ) : null}
            <ThemedText type="small" themeColor="textSecondary">
              {result.assumptions}
            </ThemedText>
          </Card>
        </FadeInUp>
      ) : null}
    </View>
  );
}

function Field({
  label,
  accessibilityLabel,
  value,
  onChange,
  placeholder = '0',
}: {
  label: string;
  accessibilityLabel: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const theme = useTheme();
  return (
    <View style={styles.field}>
      <ThemedText type="small" themeColor="textSecondary">
        {label}
      </ThemedText>
      <TextInput
        accessibilityLabel={accessibilityLabel}
        value={value}
        onChangeText={onChange}
        keyboardType="decimal-pad"
        placeholder={placeholder}
        placeholderTextColor={theme.textSecondary}
        style={[
          styles.fieldInput,
          { color: theme.text, borderColor: theme.border, backgroundColor: theme.background },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: Spacing.three,
  },
  card: {
    gap: Spacing.two,
  },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
  },
  amountInput: {
    flex: 1,
    fontSize: 34,
    fontWeight: '700',
    paddingVertical: 0,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  fields: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  field: {
    width: '47%',
    flexGrow: 1,
    gap: Spacing.one,
  },
  fieldInput: {
    borderWidth: 1,
    borderRadius: Radius.control,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.two,
    fontSize: 16,
    fontVariant: ['tabular-nums'],
  },
  verdictHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  verdictCopy: {
    flex: 1,
    gap: Spacing.one,
  },
  paths: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  path: {
    flex: 1,
    gap: 2,
  },
});
