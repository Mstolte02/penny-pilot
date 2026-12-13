import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { Card, ToggleChip } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { lifetimeCopy } from '@/constants/penny-voice';
import { Radius, Spacing } from '@/constants/theme';
import {
  DEFAULT_INFLATION_RATE_PCT,
  DEFAULT_SAVINGS_APY_PCT,
  type LifeProfile,
} from '@/domain/lifetime-utility';
import { LIFE_STAGE_ORDER, lifeStagePlan } from '@/domain/obligations';
import { useTheme } from '@/hooks/use-theme';

type Palette = {
  text: string;
  textSecondary: string;
  border: string;
  inputBackground: string;
  accent: string;
};

type NumberKind = 'money' | 'percent' | 'age';

function NumberField({
  label,
  value,
  onChange,
  placeholder,
  palette,
  kind,
  fallback,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  placeholder: string;
  palette: Palette;
  kind: NumberKind;
  fallback?: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? (value == null ? '' : String(value));

  const commit = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      onChange(fallback ?? null);
      return;
    }
    const parsed = Number(trimmed.replace(/[^0-9.]/g, ''));
    if (!Number.isFinite(parsed)) return;
    const nonNegative = Math.max(0, parsed);
    const next =
      kind === 'percent' ? Math.min(100, nonNegative) : kind === 'age' ? Math.round(Math.min(120, nonNegative)) : nonNegative;
    onChange(next);
  };

  return (
    <View style={styles.field}>
      <ThemedText type="smallBold" style={{ color: palette.text }}>
        {label}
      </ThemedText>
      <TextInput
        accessibilityLabel={label}
        value={text}
        onChangeText={(raw) => {
          setDraft(raw);
          const trimmed = raw.trim();
          if (!trimmed) {
            onChange(fallback ?? null);
            return;
          }
          const parsed = Number(trimmed.replace(/[^0-9.]/g, ''));
          if (Number.isFinite(parsed)) onChange(Math.max(0, parsed));
        }}
        onFocus={() => setDraft(text)}
        onBlur={() => {
          commit(text);
          setDraft(null);
        }}
        keyboardType="decimal-pad"
        placeholder={placeholder}
        placeholderTextColor={palette.textSecondary}
        style={[
          styles.input,
          { color: palette.text, borderColor: palette.border, backgroundColor: palette.inputBackground },
        ]}
      />
    </View>
  );
}

export function FlightPathCard({
  profile,
  onChange,
  palette,
  bare = false,
}: {
  profile: LifeProfile;
  onChange: (patch: Partial<LifeProfile>) => void;
  palette?: Palette;
  /** Skip the paper card when the parent is already one, such as the setup spell. */
  bare?: boolean;
}) {
  const theme = useTheme();
  const colors: Palette = palette ?? {
    text: theme.text,
    textSecondary: theme.textSecondary,
    border: theme.border,
    inputBackground: theme.background,
    accent: theme.accent,
  };

  const body = (
    <View style={styles.body}>
      <View style={styles.copy}>
        <ThemedText type="smallBold" style={{ color: colors.text }}>
          {lifetimeCopy.flightPathTitle}
        </ThemedText>
        <ThemedText type="small" style={{ color: colors.textSecondary }}>
          {lifetimeCopy.flightPathBody}
        </ThemedText>
      </View>
      <View style={styles.stageBlock}>
        <ThemedText type="smallBold" style={{ color: colors.text }}>
          Life stage
        </ThemedText>
        <ThemedText type="small" style={{ color: colors.textSecondary }}>
          {lifeStagePlan(profile.lifeStage).tone} Target runway is {lifeStagePlan(profile.lifeStage).runwayMonths}{' '}
          months of fixed bills. High-APR balances stay a priority at every stage.
        </ThemedText>
        <View style={styles.stages}>
          {LIFE_STAGE_ORDER.map((stage) => {
            const plan = lifeStagePlan(stage);
            return (
              <ToggleChip
                key={stage}
                label={`${plan.label} · ${plan.runwayMonths} mo`}
                selected={profile.lifeStage === stage}
                onPress={() => onChange({ lifeStage: stage })}
              />
            );
          })}
        </View>
      </View>
      <View style={styles.grid}>
        <NumberField
          label="Age"
          value={profile.age}
          onChange={(age) => onChange({ age })}
          placeholder="34"
          palette={colors}
          kind="age"
        />
        <NumberField
          label="Monthly take-home"
          value={profile.monthlyTakeHome}
          onChange={(monthlyTakeHome) => onChange({ monthlyTakeHome })}
          placeholder="5200"
          palette={colors}
          kind="money"
        />
        <NumberField
          label="Annual income"
          value={profile.currentAnnualIncome}
          onChange={(currentAnnualIncome) => onChange({ currentAnnualIncome })}
          placeholder="78000"
          palette={colors}
          kind="money"
        />
        <NumberField
          label="Expected income in 10 years"
          value={profile.expectedAnnualIncome10Yr}
          onChange={(expectedAnnualIncome10Yr) => onChange({ expectedAnnualIncome10Yr })}
          placeholder="110000"
          palette={colors}
          kind="money"
        />
        <NumberField
          label="Retirement contribution %"
          value={profile.retirementContributionPct}
          onChange={(retirementContributionPct) => onChange({ retirementContributionPct })}
          placeholder="10"
          palette={colors}
          kind="percent"
        />
        <NumberField
          label="Employer match %"
          value={profile.employerMatchPct}
          onChange={(employerMatchPct) => onChange({ employerMatchPct })}
          placeholder="4"
          palette={colors}
          kind="percent"
        />
        <NumberField
          label="Inflation %"
          value={profile.inflationRatePct}
          onChange={(inflationRatePct) => onChange({ inflationRatePct: inflationRatePct ?? DEFAULT_INFLATION_RATE_PCT })}
          placeholder="3"
          palette={colors}
          kind="percent"
          fallback={DEFAULT_INFLATION_RATE_PCT}
        />
        <NumberField
          label="Savings APY %"
          value={profile.savingsApyPct}
          onChange={(savingsApyPct) => onChange({ savingsApyPct: savingsApyPct ?? DEFAULT_SAVINGS_APY_PCT })}
          placeholder="4.5"
          palette={colors}
          kind="percent"
          fallback={DEFAULT_SAVINGS_APY_PCT}
        />
      </View>
      <ThemedText type="small" style={{ color: colors.accent }}>
        Take-home is used when you set it. Otherwise Penny uses annual income ÷ 12, then your deposits.
        Employer match is extra and is not taken out of take-home.
      </ThemedText>
    </View>
  );

  if (bare) return body;
  return <Card style={styles.card}>{body}</Card>;
}

const styles = StyleSheet.create({
  card: {
    gap: Spacing.three,
  },
  body: {
    gap: Spacing.three,
  },
  copy: {
    gap: Spacing.one,
  },
  stageBlock: {
    gap: Spacing.two,
  },
  stages: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  field: {
    width: '48%',
    flexGrow: 1,
    gap: Spacing.one,
  },
  input: {
    borderWidth: 1,
    borderRadius: Radius.control,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.two,
    fontSize: 16,
    fontVariant: ['tabular-nums'],
  },
});
