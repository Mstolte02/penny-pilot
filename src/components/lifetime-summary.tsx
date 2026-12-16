import { StyleSheet, View } from 'react-native';

import { Card, Pill, ProgressBar } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { lifetimeCopy } from '@/constants/penny-voice';
import { Spacing } from '@/constants/theme';
import {
  formatRunwayMonths,
  lifetimeAssumptionLine,
  runwayMeterFill,
  type LifetimePlanSummary,
  type RunwayReading,
} from '@/domain/lifetime-utility';
import { formatMoney } from '@/domain/mobile-finance';
import { useTheme } from '@/hooks/use-theme';

function floorCopy(summary: LifetimePlanSummary) {
  if (!summary.floorConfigured) return lifetimeCopy.floorUnset;
  return summary.floorSecured ? lifetimeCopy.floorSecured : lifetimeCopy.floorOpen;
}

function floorTone(summary: LifetimePlanSummary): 'good' | 'info' | 'muted' {
  if (!summary.floorConfigured) return 'muted';
  return summary.floorSecured ? 'good' : 'info';
}

function freeToLiveNote(summary: LifetimePlanSummary) {
  if (!summary.floorConfigured) return lifetimeCopy.freeToLiveUnset;
  if (!summary.floorSecured) return lifetimeCopy.freeToLiveOpen;
  return lifetimeCopy.freeToLiveSecured;
}

export function LifetimeSummary({
  summary,
  runway,
  showRunway = true,
}: {
  summary: LifetimePlanSummary;
  runway?: RunwayReading;
  showRunway?: boolean;
}) {
  const theme = useTheme();
  const match =
    summary.floorConfigured && summary.employerMatchMonthly > 0
      ? `Your ${summary.retirementContributionPct}% is ${formatMoney(summary.retirementFloor)}/mo. Employer match adds ${formatMoney(summary.employerMatchMonthly)} and stays out of take-home.`
      : summary.floorConfigured
        ? `${formatMoney(summary.retirementFloor)}/mo from your ${summary.retirementContributionPct}%.`
        : 'Set the percentage of pay you want to save for retirement.';

  const runwayText =
    !runway || runway.reason === 'no-cash'
      ? lifetimeCopy.runwayNoCash
      : runway.reason === 'no-bills'
        ? lifetimeCopy.runwayNoBills
        : `${formatRunwayMonths(runway.months)} of fixed bills`;

  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        <View style={styles.copy}>
          <ThemedText type="smallBold">Retirement savings</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {match}
          </ThemedText>
        </View>
        <Pill label={floorCopy(summary)} tone={floorTone(summary)} />
      </View>

      <View style={styles.metric}>
        <ThemedText type="eyebrow" themeColor="textSecondary">
          {lifetimeCopy.freeToLive}
        </ThemedText>
        <ThemedText type="section" style={{ color: summary.freeToLive < 0 ? theme.warning : theme.text }}>
          {formatMoney(summary.freeToLive)}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {freeToLiveNote(summary)}
        </ThemedText>
      </View>

      {showRunway && runway ? (
        <View style={styles.metric}>
          <ThemedText type="eyebrow" themeColor="textSecondary">
            {lifetimeCopy.runway}
          </ThemedText>
          <ThemedText type="section">{runwayText}</ThemedText>
          {runway.reason === 'ok' ? (
            <ProgressBar value={runwayMeterFill(runway.months)} color={theme.info} />
          ) : null}
          <ThemedText type="small" themeColor="textSecondary">
            {lifetimeCopy.runwayMeterNote}
          </ThemedText>
        </View>
      ) : null}

      <ThemedText type="small" themeColor="textSecondary">
        {lifetimeAssumptionLine(summary)}
      </ThemedText>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: Spacing.three,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  copy: {
    flex: 1,
    minWidth: 0,
    gap: Spacing.half,
  },
  metric: {
    gap: Spacing.one,
  },
});
