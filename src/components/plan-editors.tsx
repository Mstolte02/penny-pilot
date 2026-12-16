import { useState } from 'react';
import { StyleSheet, Modal, KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View } from 'react-native';

import { PennyBadge, PillButton, SpeechBubble, ToggleChip } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { formatMoney, todayLocal } from '@/domain/mobile-finance';
import { validDay } from '@/domain/daily-plan';
import { fundingMonths, plannedSetAsides } from '@/domain/set-aside';
import { useTheme } from '@/hooks/use-theme';
import type { ForecastMethod, GoalMode, PlanLine, PlannedExpensePlan } from '@/services/finance-store';

// Plain names for the forecast methods. The math (3/6/9/12-month averages and an
// exponentially weighted average) stays behind the scenes.
const METHOD_OPTIONS: { label: string; value: ForecastMethod; description: string }[] = [
  {
    label: 'Short term',
    value: 'avg3',
    description: 'Based on your last few months. Picks up changes quickly.',
  },
  {
    label: 'Medium term',
    value: 'avg6',
    description: 'Based on about the last half year. A good fit for most lines.',
  },
  {
    label: 'Long term',
    value: 'avg9',
    description: 'Based on most of the past year. One odd month barely moves it.',
  },
  {
    label: 'Annual',
    value: 'avg12',
    description: 'Based on a full year, so seasonal costs like holidays even out.',
  },
  {
    label: 'Momentum',
    value: 'ewma',
    description: 'Follows where your spending is heading. Recent months count most.',
  },
];

export function methodLabel(method: ForecastMethod) {
  return METHOD_OPTIONS.find((option) => option.value === method)?.label ?? 'Medium term';
}


export type GoalEditorDraft = {
  id?: string;
  name: string;
  target: string;
  current: string;
  monthlyTarget: string;
  targetDate: string;
  mode: GoalMode;
};

function parseDollars(text: string) {
  const value = text.trim().replace(/^\$/, '');
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{0,2})?$/.test(value)) return NaN;
  const amount = Number(value.replace(/,/g, ''));
  return Number.isSafeInteger(Math.round(amount * 100)) ? amount : NaN;
}

export type PlannedExpenseDraft = {
  saved?: string;
  id?: string;
  name: string;
  date: string;
  amount: string;
};

export function MoveConfirmModal({
  amount,
  from,
  to,
  onClose,
  onConfirm,
}: {
  amount: number | null;
  from: string | null;
  to: string | null;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const theme = useTheme();

  return (
    <Modal visible={amount !== null} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <View
          style={[
            styles.methodSheet,
            { backgroundColor: theme.backgroundElement, borderColor: theme.borderStrong },
          ]}>
          <View style={styles.confirmHead}>
            <PennyBadge expression="thinking" size={58} animated={false} />
            <View style={styles.destinationCopy}>
              <ThemedText type="section">Move {formatMoney(amount ?? 0)}?</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {from} → {to}
              </ThemedText>
            </View>
          </View>
          <SpeechBubble expression="thinking">
            Your call. I just want to double-check before I move it.
          </SpeechBubble>
          <View style={styles.addActions}>
            <PillButton tone="primary" onPress={onConfirm}>
              Confirm move
            </PillButton>
            <PillButton onPress={onClose}>Cancel</PillButton>
          </View>
        </View>
      </View>
    </Modal>
  );
}

export function GoalEditorModal({
  draft,
  onChange,
  onClose,
  onSave,
}: {
  draft: GoalEditorDraft | null;
  onChange: (draft: GoalEditorDraft | null) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  const theme = useTheme();
  const target = parseDollars(draft?.target ?? '');
  const current = parseDollars(draft?.current.trim() || '0');
  const monthly = parseDollars(draft?.monthlyTarget.trim() || '0');
  const validGoal = target > 0 && Number.isFinite(current) && Number.isFinite(monthly);
  const validMonth = !draft?.targetDate && draft?.mode !== 'deadline' || validDay(draft?.targetDate + '-01');
  const update = (patch: Partial<GoalEditorDraft>) => {
    if (!draft) return;
    onChange({ ...draft, ...patch });
  };

  return (
    <Modal visible={draft !== null} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.modalKeyboard}>
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.methodSheet,
              { backgroundColor: theme.backgroundElement, borderColor: theme.borderStrong },
            ]}>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.modalScrollBody}>
              <ThemedText type="section">{draft?.id ? 'Edit goal' : 'Add goal'}</ThemedText>
              <BudgetEditorField label="Name" value={draft?.name ?? ''} onChangeText={(value) => update({ name: value })} />
              <BudgetEditorField
                label="Current saved"
                value={draft?.current ?? ''}
                onChangeText={(value) => update({ current: value })}
                keyboardType="numeric"
              />
              <BudgetEditorField
                label="Goal amount"
                value={draft?.target ?? ''}
                onChangeText={(value) => update({ target: value })}
                keyboardType="numeric"
              />
              <BudgetEditorField
                label="Monthly plan"
                value={draft?.monthlyTarget ?? ''}
                onChangeText={(value) => update({ monthlyTarget: value })}
                keyboardType="numeric"
              />
              <BudgetEditorField
                label="Need-by month"
                value={draft?.targetDate ?? ''}
                onChangeText={(value) => update({ targetDate: value })}
                placeholder="YYYY-MM"
              />
              <View style={styles.chips}>
                <ToggleChip
                  label="Track arrival"
                  selected={draft?.mode === 'track'}
                  onPress={() => update({ mode: 'track' })}
                />
                <ToggleChip
                  label="Need by date"
                  selected={draft?.mode === 'deadline'}
                  onPress={() => update({ mode: 'deadline' })}
                />
              </View>
              {(!validGoal || !validMonth) && <ThemedText type="small" themeColor="textSecondary">
                {!validMonth ? 'Use YYYY-MM for the target month.' : 'Enter a positive goal amount. Saved and monthly amounts can be zero.'}
              </ThemedText>}
              <View style={styles.addActions}>
                <PillButton tone="primary" disabled={!validGoal || !validMonth} onPress={onSave}>Save goal</PillButton>
                <PillButton onPress={onClose}>Cancel</PillButton>
              </View>
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function PlannedExpenseModal({
  draft,
  onChange,
  onClose,
  onSave,
}: {
  draft: PlannedExpenseDraft | null;
  onChange: (draft: PlannedExpenseDraft | null) => void;
  onClose: () => void;
  onSave: (expense: PlannedExpensePlan) => void;
}) {
  const theme = useTheme();
  const date = draft?.date ?? '';
  const amount = parseDollars(draft?.amount ?? '');
  const saved = parseDollars(draft?.saved?.trim() || '0');
  const today = todayLocal();
  const dateValid = validDay(date) && date >= today;
  const plan = { id: draft?.id ?? 'preview', name: draft?.name.trim() ?? '', date, amount, saved };
  const estimate = dateValid && amount > 0 && saved <= amount
    ? plannedSetAsides([plan])[0] : null;
  const months = fundingMonths(date, today.slice(0, 7));
  const update = (patch: Partial<PlannedExpenseDraft>) => {
    if (!draft) return;
    onChange({ ...draft, ...patch });
  };

  return (
    <Modal visible={draft !== null} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.modalKeyboard}>
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.methodSheet,
              { backgroundColor: theme.backgroundElement, borderColor: theme.borderStrong },
            ]}>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.modalScrollBody}>
              <ThemedText type="section">{draft?.id ? 'Edit planned expense' : 'Add planned expense'}</ThemedText>
              <BudgetEditorField label="Name" value={draft?.name ?? ''} onChangeText={(value) => update({ name: value })} />
              <BudgetEditorField
                label="Date"
                value={draft?.date ?? ''}
                onChangeText={(value) => update({ date: value })}
                placeholder="YYYY-MM-DD"
              />
              <BudgetEditorField
                label="Amount"
                value={draft?.amount ?? ''}
                onChangeText={(value) => update({ amount: value })}
                keyboardType="numeric"
              />
              <BudgetEditorField label="Already saved" value={draft?.saved ?? ''}
                placeholder="0" keyboardType="numeric" onChangeText={saved => update({ saved })} />
              <ThemedText type="small" themeColor="textSecondary">
                {!dateValid ? 'Choose today or a future date using YYYY-MM-DD.'
                  : !(amount > 0) ? 'Enter a positive amount.'
                  : !estimate ? 'Enter savings between zero and the total amount.'
                  : saved === amount ? 'Fully funded. No further set-aside needed.'
                  : formatMoney(amount - saved, 2) + ' left to save. Plan for ' + formatMoney(estimate.monthlyAmount, 2)
                    + (months === 1 ? ' this month.' : ' a month for ' + months + ' months, starting now.')}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                Update savings each month. Penny recalculates from what you report. No money moves.
              </ThemedText>
              <View style={styles.addActions}>
                <PillButton tone="primary" disabled={!estimate || !plan.name} onPress={() => {
                  if (estimate && plan.name) onSave({ ...plan, id: draft?.id ?? 'planned-' + Date.now() });
                }}>Save expense</PillButton>
                <PillButton onPress={onClose}>Cancel</PillButton>
              </View>
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function BudgetEditorField({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  keyboardType?: 'default' | 'numeric';
}) {
  const theme = useTheme();

  return (
    <View style={styles.editorField}>
      <ThemedText type="smallBold">{label}</ThemedText>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.textSecondary}
        keyboardType={keyboardType}
        style={[
          styles.editorInput,
          { borderColor: theme.border, color: theme.text, backgroundColor: theme.background },
        ]}
      />
    </View>
  );
}

/**
 * The flexible-amount explainer: plain-language choice between n-month averages
 * and EWMA. This stays visible for budget category tuning; savings projections
 * choose their model behind the scenes.
 */
export function MethodModal({
  line,
  onClose,
  onPick,
  preview,
}: {
  line: PlanLine | null;
  onClose: () => void;
  onPick: (method: ForecastMethod) => void;
  preview: (method: ForecastMethod) => number;
}) {
  const theme = useTheme();
  // The modal is keyed by line id, so initial state resets per line.
  const [selected, setSelected] = useState<ForecastMethod>(line?.method ?? 'avg6');

  return (
    <Modal visible={line !== null} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <View
          style={[
            styles.methodSheet,
            { backgroundColor: theme.backgroundElement, borderColor: theme.borderStrong },
          ]}>
          <ThemedText type="section">How should Penny set “{line?.name}”?</ThemedText>

          <View style={styles.methodList}>
            {METHOD_OPTIONS.map((option) => {
              const on = selected === option.value;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  onPress={() => setSelected(option.value)}
                  style={[
                    styles.methodExplainer,
                    {
                      backgroundColor: on ? theme.backgroundElement : theme.backgroundSelected,
                      borderColor: on ? theme.navy : theme.borderStrong,
                    },
                  ]}>
                  <ThemedText type="smallBold" style={on ? { color: theme.navy } : null}>
                    {on ? '● ' : '○ '}
                    {option.label}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {option.description}
                  </ThemedText>
                </Pressable>
              );
            })}
          </View>

          <ThemedText type="small" themeColor="textSecondary">
            {methodLabel(selected)} would budget {formatMoney(preview(selected))}/mo here.
          </ThemedText>

          <View style={styles.addActions}>
            <PillButton tone="primary" onPress={() => onPick(selected)}>
              Use {methodLabel(selected)}
            </PillButton>
            <PillButton onPress={onClose}>Cancel</PillButton>
          </View>
        </View>
      </View>
    </Modal>
  );
}

export function DestinationStat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.destinationStat}>
      <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
        {label}
      </ThemedText>
      <ThemedText type="money" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
        {value}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  addActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  confirmHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  destinationCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  destinationStat: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  editorField: {
    gap: Spacing.one,
  },
  editorInput: {
    borderWidth: 1,
    borderRadius: Radius.control,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    fontSize: 15,
  },
  methodExplainer: {
    borderRadius: Radius.control,
    borderWidth: 1,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 2,
    gap: 2,
  },
  methodList: {
    gap: Spacing.two,
  },
  methodSheet: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '88%',
    borderWidth: 1,
    borderRadius: Radius.card,
    padding: Spacing.four,
    gap: Spacing.three,
  },
  modalKeyboard: {
    flex: 1,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(30, 24, 18, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.three,
  },
  modalScrollBody: {
    gap: Spacing.three,
  },
});
