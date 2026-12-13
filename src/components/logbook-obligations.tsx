import { StyleSheet, View } from 'react-native';

import { LineChart } from '@/components/mini-charts';
import { Card } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { obligationCopy } from '@/constants/penny-voice';
import { chartPalette, Spacing } from '@/constants/theme';
import { formatMoney } from '@/domain/mobile-finance';
import {
  buildObligationViews,
  debtCostLabel,
  type ObligationView,
} from '@/domain/obligations';
import type { LifeProfile } from '@/domain/lifetime-utility';
import { currentAnnualIncomeBasis } from '@/domain/lifetime-utility';
import { useTheme } from '@/hooks/use-theme';

function shareLabel(share: number | null): string {
  if (share == null || !Number.isFinite(share)) return 'Income not set';
  return `${Math.round(share * 1000) / 10}% of income`;
}

function ObligationCard({ view }: { view: ObligationView }) {
  const theme = useTheme();
  const today = view.series[0];
  const later = view.series[view.series.length - 1];
  const tagColor =
    view.costTag === 'high-apr' ? theme.warning : view.costTag === 'manageable' ? theme.success : theme.textSecondary;
  const differs =
    today &&
    later &&
    today.shareOfCareerIncome != null &&
    later.shareOfCareerIncome != null &&
    Math.abs(today.shareOfCareerIncome - later.shareOfFlatIncome!) > 0.0005;

  return (
    <Card style={styles.card}>
      <ThemedText type="smallBold">{view.name}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {view.section} · {formatMoney(view.monthly)}/mo on the statement
        {view.kind === 'debt' && view.aprPct != null ? ` · ${view.aprPct}% APR` : ''}
      </ThemedText>
      {view.kind === 'debt' ? (
        <ThemedText type="smallBold" style={{ color: tagColor }}>
          {debtCostLabel(view.costTag)}
        </ThemedText>
      ) : (
        <ThemedText type="small" themeColor="textSecondary">
          Housing, fixed
        </ThemedText>
      )}
      {today && later ? (
        <>
          <ThemedText type="small">
            Today’s dollars: {formatMoney(today.realMonthly)} now, about {formatMoney(later.realMonthly)} in{' '}
            {later.year} years.
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Career curve: {shareLabel(today.shareOfCareerIncome)} now, {shareLabel(later.shareOfCareerIncome)} in{' '}
            {later.year} years.
            {differs ? ` Flat income would still be ${shareLabel(later.shareOfFlatIncome)}.` : ''}
          </ThemedText>
          <LineChart
            height={120}
            formatValue={(value) => formatMoney(value)}
            series={[
              {
                points: view.series.map((point) => ({ label: `Yr ${point.year}`, value: point.realMonthly })),
                color: chartPalette.steelBlue,
                area: true,
              },
            ]}
            legend={[{ label: 'Payment in today’s dollars', color: chartPalette.steelBlue }]}
          />
        </>
      ) : null}
    </Card>
  );
}

export function LogbookObligations({
  lines,
  profile,
}: {
  lines: {
    id: string;
    name: string;
    section: string;
    type: string;
    amount: number;
    apr?: number | null;
    balance?: number | null;
  }[];
  profile: LifeProfile;
}) {
  const views = buildObligationViews({
    lines,
    inflationRatePct: profile.inflationRatePct,
    currentAnnualIncome: currentAnnualIncomeBasis(profile),
    expectedAnnualIncome10Yr: profile.expectedAnnualIncome10Yr,
    savingsApyPct: profile.savingsApyPct,
  });

  if (views.length === 0) {
    return (
      <Card style={styles.card}>
        <ThemedText type="smallBold">No fixed debt or housing payments yet</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Add a fixed rent, mortgage, or debt line on the Plan tab. Penny will show how inflation and your career
          income curve change its weight over 10 years.
        </ThemedText>
      </Card>
    );
  }

  return (
    <View style={styles.stack}>
      <ThemedText type="small" themeColor="textSecondary">
        {obligationCopy.segmentSubtitle} Inflation is {profile.inflationRatePct}%. {obligationCopy.flatComparison}
      </ThemedText>
      {views.map((view) => (
        <ObligationCard key={view.id} view={view} />
      ))}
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
});
