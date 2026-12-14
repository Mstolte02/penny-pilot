import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { DebtLineFields } from '@/components/debt-line-fields';
import { DueDayField } from '@/components/due-day-field';
import { Medal } from '@/components/flight-deck';
import { FadeInUp } from '@/components/penny-motion';
import { Card, ProgressBar } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { iconForCategory } from '@/constants/category-icons';
import { chartPalette, colorForCategory, Radius, Spacing } from '@/constants/theme';
import type { BudgetStyle } from '@/domain/finance';
import { formatMoney } from '@/domain/mobile-finance';
import { budgetBucket } from '@/domain/obligations';
import { useTheme } from '@/hooks/use-theme';
import type { PlanLine } from '@/services/finance-store';

export function RuleRow({ label, actual, target }: { label: string; actual: number; target: number }) {
  const theme = useTheme();
  const over = actual > target;

  return (
    <View style={styles.ruleRow}>
      <ThemedText type="small" style={styles.ruleLabel} numberOfLines={1}>
        {label}
      </ThemedText>
      <View style={styles.ruleBar}>
        <ProgressBar
          value={target > 0 ? actual / target : 0}
          color={over ? theme.warning : theme.success}
        />
      </View>
      <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
        {formatMoney(actual)} / {formatMoney(target)}
      </ThemedText>
    </View>
  );
}

export function StyledBudgetLayout({
  styleValue,
  sections,
  monthlyIncome,
  savingsApyPct,
  onUpdateLine,
}: {
  styleValue: BudgetStyle;
  sections: { title: string; lines: PlanLine[]; capacity: number }[];
  monthlyIncome: number;
  savingsApyPct: number;
  onUpdateLine: (id: string, patch: Partial<PlanLine>) => void;
}) {
  const theme = useTheme();
  const [openRows, setOpenRows] = useState<Record<string, boolean>>({});
  const toggleRow = (label: string) => setOpenRows((current) => ({ ...current, [label]: !current[label] }));
  const needs = sections.filter((section) => budgetBucket(section.title) === 'needs');
  const wants = sections.filter((section) => budgetBucket(section.title) === 'wants');
  const savings = sections.filter((section) => budgetBucket(section.title) === 'savings');

  if (styleValue === 'fifty-thirty-twenty') {
    const rows = [
      {
        label: 'Needs',
        pct: '50%',
        icon: 'home' as const,
        color: chartPalette.steelBlue,
        target: monthlyIncome * 0.5,
        sections: needs,
        blurb: 'Housing, transport, groceries, and debt payments: the keep-the-lights-on money.',
      },
      {
        label: 'Wants',
        pct: '30%',
        icon: 'sparkles' as const,
        color: '#C98A3B',
        target: monthlyIncome * 0.3,
        sections: wants,
        blurb: 'Dining out, subscriptions, and other fun.',
      },
      {
        label: 'Savings',
        pct: '20%',
        icon: 'trending-up' as const,
        color: '#5FA98B',
        target: monthlyIncome * 0.2,
        sections: savings,
        blurb: 'Future-you money: goals and investing. Debt payments stay with needs.',
      },
    ];
    return (
      <View style={styles.styleLayout}>
        {rows.map((row, rowIndex) => {
          const planned = row.sections.reduce((sum, section) => sum + section.capacity, 0);
          const target = row.target || planned;
          const over = target > 0 && planned > target;
          return (
            <FadeInUp key={row.label} delay={rowIndex * 70}>
              <Card style={styles.ruleCard}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: !!openRows[row.label] }}
                  onPress={() => toggleRow(row.label)}
                  style={styles.styleLayoutHead}>
                  <Medal icon={row.icon} color={row.color} size={40} />
                  <View style={styles.styleLayoutCopy}>
                    <View style={styles.ruleTitleRow}>
                      <ThemedText type="section" numberOfLines={1} style={styles.styleLayoutTitle}>
                        {row.label}
                      </ThemedText>
                      <View style={[styles.rulePctBadge, { backgroundColor: `${row.color}2E` }]}>
                        <ThemedText type="smallBold" style={{ color: row.color, fontSize: 11.5 }}>
                          {row.pct}
                        </ThemedText>
                      </View>
                    </View>
                    <ThemedText type="small" themeColor="textSecondary" numberOfLines={2}>
                      {row.blurb}
                    </ThemedText>
                  </View>
                  <Ionicons
                    name={openRows[row.label] ? 'chevron-up' : 'chevron-down'}
                    size={20}
                    color={theme.textSecondary}
                  />
                </Pressable>
                <View style={styles.ruleAmountRow}>
                  <ThemedText type="money" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
                    {formatMoney(planned)}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                    of {formatMoney(target)} target ·{' '}
                    {over
                      ? `${formatMoney(planned - target)} over`
                      : `${formatMoney(target - planned)} of headroom`}
                  </ThemedText>
                </View>
                <ProgressBar value={target > 0 ? planned / target : 0} color={over ? theme.warning : row.color} />
                {openRows[row.label] ? (
                <View style={styles.styleLineList}>
                  {row.sections.flatMap((section) =>
                    section.lines.map((line) => (
                      <StyleLineAmountRow
                        key={line.id}
                        line={line}
                        sectionLabel={section.title}
                        savingsApyPct={savingsApyPct}
                        onUpdateLine={onUpdateLine}
                      />
                    ))
                  )}
                </View>
                ) : null}
              </Card>
            </FadeInUp>
          );
        })}
      </View>
    );
  }

  if (styleValue === 'zero-based') {
    const assigned = sections.reduce((sum, section) => sum + section.capacity, 0);
    const toAssign = monthlyIncome - assigned;
    const balanced = Math.abs(toAssign) < 1;
    const assignColor = balanced ? theme.success : toAssign < 0 ? theme.danger : theme.warning;
    return (
      <FadeInUp>
        <Card style={styles.zeroCard}>
          <View style={[styles.zeroAssign, { backgroundColor: `${assignColor}1F`, borderColor: assignColor }]}>
            <View style={styles.destinationCopy}>
              <ThemedText type="smallBold" style={{ color: assignColor }}>
                {balanced ? 'Every dollar assigned ✓' : toAssign < 0 ? 'Over-assigned' : 'To be assigned'}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {balanced
                  ? 'Income minus what you assign comes out to zero.'
                  : toAssign < 0
                    ? 'Trim the amounts below until this reads zero.'
                    : 'Give these dollars a job below until this reads zero.'}
              </ThemedText>
            </View>
            <ThemedText type="money" style={{ color: assignColor, fontSize: 22 }}>
              {formatMoney(Math.abs(toAssign))}
            </ThemedText>
          </View>
          {sections.flatMap((section) => section.lines).slice(0, 12).map((line, lineIndex) => {
            return (
              <View
                key={line.id}
                style={[
                  styles.zeroRow,
                  lineIndex % 2 === 1 && { backgroundColor: theme.backgroundSelected },
                ]}>
                <View
                  style={[
                    styles.zeroRowDot,
                    { backgroundColor: colorForCategory(line.section, lineIndex) },
                  ]}
                />
                <View style={styles.destinationCopy}>
                  <ThemedText type="smallBold" numberOfLines={1}>{line.name}</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                    {line.section}
                  </ThemedText>
                  <DebtLineFields
                    line={line}
                    savingsApyPct={savingsApyPct}
                    onChange={(patch) => onUpdateLine(line.id, patch)}
                  />
                </View>
                <BudgetAmountInput
                  value={line.amount}
                  onChange={(amount) => onUpdateLine(line.id, { amount })}
                />
              </View>
            );
          })}
        </Card>
      </FadeInUp>
    );
  }

  return (
    <View style={styles.envelopeGrid}>
      {sections.flatMap((section) => section.lines.map((line) => ({ section, line }))).slice(0, 10).map(({ section, line }, envelopeIndex) => {
        const envelopeColor = colorForCategory(section.title, envelopeIndex);
        return (
          <FadeInUp
            key={line.id}
            delay={Math.min(envelopeIndex * 40, 240)}
            style={styles.envelopeSlot}>
            <Card style={styles.envelopeCard}>
              <View style={[styles.envelopeFlap, { backgroundColor: envelopeColor }]} />
              <View style={styles.envelopeHead}>
                <Ionicons name={iconForCategory(section.title)} size={15} color={envelopeColor} />
                <ThemedText type="smallBold" numberOfLines={1} style={styles.envelopeName}>
                  {line.name}
                </ThemedText>
              </View>
              <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                {section.title}
              </ThemedText>
              <BudgetAmountInput
                value={line.amount}
                onChange={(amount) => onUpdateLine(line.id, { amount })}
                large
              />
              <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
                in this envelope monthly
              </ThemedText>
              <DebtLineFields
                line={line}
                savingsApyPct={savingsApyPct}
                onChange={(patch) => onUpdateLine(line.id, patch)}
              />
            </Card>
          </FadeInUp>
        );
      })}
    </View>
  );
}

function StyleLineAmountRow({
  line,
  sectionLabel,
  savingsApyPct,
  onUpdateLine,
}: {
  line: PlanLine;
  sectionLabel: string;
  savingsApyPct: number;
  onUpdateLine: (id: string, patch: Partial<PlanLine>) => void;
}) {
  const theme = useTheme();

  return (
    <View style={[styles.styleLineRow, { borderTopColor: theme.border }]}>
      <View style={styles.destinationCopy}>
        <ThemedText type="smallBold" numberOfLines={1}>
          {line.name}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
          {sectionLabel}
        </ThemedText>
        {line.type === 'fixed' ? (
          <DueDayField
            name={line.name}
            value={line.dueDay}
            onChange={(dueDay) => onUpdateLine(line.id, { dueDay })}
          />
        ) : null}
        <DebtLineFields
          line={line}
          savingsApyPct={savingsApyPct}
          onChange={(patch) => onUpdateLine(line.id, patch)}
        />
      </View>
      <BudgetAmountInput
        value={line.amount}
        onChange={(amount) => onUpdateLine(line.id, { amount })}
      />
    </View>
  );
}

function BudgetAmountInput({
  value,
  onChange,
  large = false,
}: {
  value: number;
  onChange: (amount: number) => void;
  large?: boolean;
}) {
  const theme = useTheme();

  return (
    <TextInput
      value={String(Math.round(value))}
      keyboardType="numeric"
      onChangeText={(text) => onChange(Number(text.replace(/[^0-9.]/g, '')) || 0)}
      style={[
        styles.amountInput,
        large && styles.envelopeAmountInput,
        {
          borderColor: theme.border,
          color: theme.text,
          backgroundColor: theme.backgroundElement,
        },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  amountInput: {
    width: 84,
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
    textAlign: 'right',
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  destinationCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  envelopeAmountInput: {
    width: '100%',
    fontSize: 24,
    paddingVertical: Spacing.two,
  },
  envelopeCard: {
    width: '100%',
    minHeight: 150,
    gap: Spacing.one,
    overflow: 'hidden',
    paddingTop: Spacing.three + 4,
  },
  envelopeFlap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 5,
  },
  envelopeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  envelopeHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  envelopeName: {
    flex: 1,
    minWidth: 0,
  },
  envelopeSlot: {
    width: '48%',
  },
  ruleAmountRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: Spacing.two,
  },
  ruleBar: {
    flex: 1,
    minWidth: 0,
  },
  ruleCard: {
    gap: Spacing.two,
  },
  ruleLabel: {
    width: 56,
  },
  rulePctBadge: {
    borderRadius: 3,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  ruleTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  styleLayout: {
    gap: Spacing.three,
  },
  styleLayoutCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  styleLayoutHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  styleLayoutTitle: {
    flexShrink: 1,
    minWidth: 0,
  },
  styleLineList: {
    gap: Spacing.one,
  },
  styleLineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderTopWidth: 1,
    paddingTop: Spacing.two,
  },
  zeroAssign: {
    borderRadius: Radius.control,
    borderWidth: 1.5,
    padding: Spacing.three,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  zeroCard: {
    gap: Spacing.two,
  },
  zeroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: 4,
    paddingVertical: Spacing.one,
    paddingHorizontal: Spacing.two,
  },
  zeroRowDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
});
