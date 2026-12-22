import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { Card, PillButton, ToggleChip } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { dailyLimit, daysFrom, validDay } from '@/domain/daily-plan';
import { formatMoney, todayLocal } from '@/domain/mobile-finance';
import { useTheme } from '@/hooks/use-theme';
import { useFinance } from '@/services/finance-store';
import type { useDailyPlan } from '@/services/safe-to-spend';

function Amount({ label, value }: { label: string; value: number }) {
  return <View style={styles.row}>
    <ThemedText type="small" style={{ flex: 1 }}>{label}</ThemedText>
    <ThemedText type="smallBold">{formatMoney(value, 2)}</ThemedText>
  </View>;
}

export function DailyBreakdown({ plan }: { plan: ReturnType<typeof useDailyPlan> }) {
  const theme = useTheme();
  const { lifeProfile, setLifeProfile, refreshBank, bankSync, bankAccounts } = useFinance();
  const { now, safe, check, cash } = plan;
  const [balance, setBalance] = useState('');
  const [date, setDate] = useState(check?.payday ?? '');
  const valid = validDay(date) && date > todayLocal(now) && date <= daysFrom(now, 62);
  const save = (nextPayday?: string) => {
    setLifeProfile(current => ({ ...current, nextPayday }));
    setDate(nextPayday ?? '');
  };
  return <Card>
    <ThemedText type="section">How today adds up</ThemedText>
    <Amount label="Monthly flexible budget" value={safe.flexBudget} />
    {safe.limitedByIncome && <>
      <Amount label="Monthly pay less fixed bills" value={safe.affordable ?? 0} />
      <ThemedText type="small" themeColor="textSecondary">
        Your plan is bigger than your pay after bills, so Penny uses the lower amount.
      </ThemedText>
    </>}
    <Amount label="Monthly set-asides" value={-safe.setAside} />
    {safe.prorated && <ThemedText type="small" themeColor="textSecondary">
      Partial month · {formatMoney(safe.remaining + safe.flexSpent, 2)} counted for the days covered by your plan.
    </ThemedText>}
    <Amount label="Flexible spending recorded" value={-safe.flexSpent} />
    <Amount label={'Budget over ' + safe.daysLeft + ' days'} value={safe.remaining} />
    <ThemedText type="small" themeColor="textSecondary">
      Fixed bills sit outside this budget. The After bills total uses {formatMoney(plan.landed)} received
      {plan.income > plan.landed ? ' plus ' + formatMoney(plan.income - plan.landed) + ' expected' : ''}, less {formatMoney(plan.spent)} spent and {formatMoney(plan.billsToGo)} unpaid.
    </ThemedText>
    <ThemedText type="section">Next payday</ThemedText>
    {check && <Amount label={'Unpaid bills through ' + check.payday} value={check.due} />}
    {cash != null ? <Amount label="Available in linked checking" value={cash} /> :
      <ThemedText type="small" themeColor="textSecondary">
        Budget only. A cash check needs available USD checking balances synced within 24 hours.
      </ThemedText>}
    {check && cash == null && <>
      <TextInput accessibilityLabel="Try a checking balance" keyboardType="decimal-pad"
        placeholder="Try a checking balance" value={balance} onChangeText={setBalance}
        placeholderTextColor={theme.textSecondary}
        style={[styles.input, { color: theme.text, borderColor: theme.borderStrong }]} />
      {/^\d+(\.\d{0,2})?$/.test(balance) && <ThemedText type="smallBold">
        With that balance, the estimate would be {formatMoney(dailyLimit(safe.remaining, safe.daysLeft,
          { ...check, left: Number(balance) - check.due - safe.setAside }), 2)} a day. This preview is temporary.
      </ThemedText>}
    </>}
    {check?.left != null && <>
      <Amount label="After bills and monthly set-asides" value={check.left} />
      <ThemedText type="small" themeColor="textSecondary">
        The lower daily amount wins. We compare the budget with checking money over {check.days} days.
        Bills with unknown dates are included. Pending activity may change your balance.
      </ThemedText>
    </>}
    {bankAccounts.length > 0 && <PillButton disabled={bankSync.status === 'syncing'}
      onPress={() => void refreshBank({ sync: true })}>Sync bank</PillButton>}
    <View style={styles.row}>
      {[7, 14, 28].map(days => <ToggleChip key={days} label={'In ' + days + ' days'}
        selected={date === daysFrom(now, days)} onPress={() => setDate(daysFrom(now, days))} />)}
    </View>
    <TextInput accessibilityLabel="Next payday" placeholder="YYYY-MM-DD" value={date}
      placeholderTextColor={theme.textSecondary} onChangeText={setDate}
      style={[styles.input, { color: theme.text, borderColor: theme.borderStrong }]} />
    {date && !valid ? <ThemedText type="small" style={{ color: theme.danger }}>
      Enter a date in the next 62 days using YYYY-MM-DD.
    </ThemedText> : null}
    <View style={styles.row}>
      <PillButton tone="primary" disabled={!valid || date === check?.payday} onPress={() => save(date)}>
        {date === check?.payday ? 'Payday saved' : 'Save payday'}
      </PillButton>
      {lifeProfile.nextPayday && <PillButton onPress={() => save()}>Clear payday</PillButton>}
    </View>
  </Card>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: Spacing.two },
  input: { borderWidth: 1, borderRadius: Radius.control, padding: Spacing.three, fontSize: 16 },
});
