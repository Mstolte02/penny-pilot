import AsyncStorage from '@react-native-async-storage/async-storage';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { FlightSchool } from '@/components/flight-school';
import { Card, PANEL_BOTTOM_INSET, PillButton, Screen } from '@/components/penny-ui';
import { ThemedText } from '@/components/themed-text';
import { BUDGET_STYLE_KEY } from '@/constants/penny-voice';
import { Radius, Spacing } from '@/constants/theme';
import type { BudgetStyle } from '@/domain/finance';
import {
  HANGAR_TOOLS,
  HANGAR_TOOLS_KEY,
  hangarTiles,
  hangarXp,
  type HangarToolId,
} from '@/domain/hangar-tools';
import { useTheme } from '@/hooks/use-theme';
import { useFinance, type PlanLine } from '@/services/finance-store';

const STYLES: { id: BudgetStyle; label: string }[] = [
  { id: 'fifty-thirty-twenty', label: '50/30/20' },
  { id: 'zero-based', label: 'Zero-based' },
  { id: 'envelopes', label: 'Envelopes' },
];

type EnabledMap = Partial<Record<HangarToolId, boolean>>;

function parseEnabled(value: string | null): EnabledMap {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as EnabledMap;
  } catch {
    return {};
  }
}

export default function HangarScreen() {
  const theme = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ tool?: string }>();
  const { planLines, setPlanLines, goals, setGoals, lifeProfile, setLifeProfile, bankAccounts } = useFinance();
  const [enabled, setEnabled] = useState<EnabledMap>({});
  const [tool, setTool] = useState<HangarToolId | null>(null);
  const [age, setAge] = useState('');
  const [takeHome, setTakeHome] = useState('');
  const [contribution, setContribution] = useState('');
  const [match, setMatch] = useState('');
  const [goalName, setGoalName] = useState('');
  const [goalAmount, setGoalAmount] = useState('');
  const [goalDate, setGoalDate] = useState('');
  const [style, setStyle] = useState<BudgetStyle>('fifty-thirty-twenty');
  const [savedStyle, setSavedStyle] = useState<string | null>(null);
  const [debtLines, setDebtLines] = useState<{ name: string; balance: string; apr: string }[]>([]);

  useEffect(() => {
    AsyncStorage.getItem(HANGAR_TOOLS_KEY)
      .then((value) => setEnabled(parseEnabled(value)))
      .catch(() => {});
    AsyncStorage.getItem(BUDGET_STYLE_KEY)
      .then((value) => {
        setSavedStyle(value);
        if (value === 'fifty-thirty-twenty' || value === 'zero-based' || value === 'envelopes') setStyle(value);
      })
      .catch(() => {});
  }, []);

  const tiles = useMemo(() => {
    const hasLoan =
      bankAccounts.some((account) => account.kind === 'loan') ||
      planLines.some((line) => (line.balance ?? 0) > 0 || (line.apr ?? 0) > 0 || /loan|debt/i.test(line.section));
    return hangarTiles({
      enabled,
      hasLoan,
      hasGoal: goals.length > 0,
      retirementFilled: lifeProfile.age != null && lifeProfile.retirementContributionPct != null,
      customStyle: savedStyle != null && savedStyle !== 'guided-flexible',
      proUnlocked: false,
    });
  }, [bankAccounts, enabled, goals.length, lifeProfile.age, lifeProfile.retirementContributionPct, planLines, savedStyle]);

  const earned = tiles.filter((tile) => tile.badge).length;

  const remember = (id: HangarToolId) => {
    setEnabled((current) => {
      const next = { ...current, [id]: true };
      AsyncStorage.setItem(HANGAR_TOOLS_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  };

  const openTool = (id: HangarToolId) => {
    if (id === 'shared') return;
    if (id === 'debt') {
      const existing = planLines.filter(
        (line) => (line.balance ?? 0) > 0 || (line.apr ?? 0) > 0 || /loan|debt/i.test(`${line.section} ${line.name}`)
      );
      const fromAccounts = bankAccounts
        .filter((account) => account.kind === 'loan')
        .map((account) => ({
          name: account.name,
          balance: account.currentBalance != null ? String(Math.round(Math.abs(account.currentBalance))) : '',
          apr: '',
        }));
      const seeded =
        existing.length > 0
          ? existing.map((line) => ({
              name: line.name,
              balance: line.balance != null ? String(line.balance) : '',
              apr: line.apr != null ? String(line.apr) : '',
            }))
          : fromAccounts;
      setDebtLines(seeded.length > 0 ? seeded : [{ name: '', balance: '', apr: '' }]);
    }
    if (id === 'retirement') {
      setAge(lifeProfile.age != null ? String(lifeProfile.age) : '');
      setTakeHome(lifeProfile.monthlyTakeHome != null ? String(lifeProfile.monthlyTakeHome) : '');
      setContribution(lifeProfile.retirementContributionPct != null ? String(lifeProfile.retirementContributionPct) : '');
      setMatch(lifeProfile.employerMatchPct != null ? String(lifeProfile.employerMatchPct) : '');
    }
    setTool(id);
  };

  // The flight bag menu links here with ?tool=<id> to open that tool's setup.
  const openedFromLink = useRef<string | null>(null);
  useEffect(() => {
    const requested = HANGAR_TOOLS.find((item) => item.id === params.tool && item.availability === 'available');
    if (!requested || openedFromLink.current === requested.id) return;
    openedFromLink.current = requested.id;
    openTool(requested.id);
    // openTool reads the latest plan; it only needs to run when the link changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.tool]);

  const turnOnRetirement = () => {
    const ageNumber = Number(age);
    const pay = Number(takeHome.replace(/[^0-9.]/g, ''));
    const contrib = Number(contribution);
    const matchPct = Number(match);
    setLifeProfile((current) => ({
      ...current,
      age: Number.isFinite(ageNumber) ? ageNumber : current.age,
      monthlyTakeHome: Number.isFinite(pay) && pay > 0 ? pay : current.monthlyTakeHome,
      retirementContributionPct: Number.isFinite(contrib) ? contrib : current.retirementContributionPct,
      employerMatchPct: Number.isFinite(matchPct) ? matchPct : current.employerMatchPct,
    }));
    remember('retirement');
    setTool(null);
  };

  const turnOnDebt = () => {
    const nextLines: PlanLine[] = debtLines
      .filter((line) => line.name.trim())
      .map((line) => ({
        id: `Debt::${line.name.trim()}`,
        section: 'Debt',
        name: line.name.trim(),
        type: 'fixed' as const,
        amount: 0,
        method: 'avg6' as const,
        balance: Number(line.balance.replace(/[^0-9.]/g, '')) || 0,
        apr: Number(line.apr.replace(/[^0-9.]/g, '')) || null,
        match: [['Debt', line.name.trim()]] as [string, string][],
      }));
    if (nextLines.length > 0) {
      setPlanLines((current) => {
        const byId = new Map(current.map((line) => [line.id, line]));
        const merged = nextLines.map((line) => {
          const previous = byId.get(line.id);
          return previous ? { ...previous, balance: line.balance, apr: line.apr, name: line.name } : line;
        });
        const ids = new Set(merged.map((line) => line.id));
        return [...current.filter((line) => !ids.has(line.id)), ...merged];
      });
    }
    remember('debt');
    setTool(null);
  };

  const turnOnGoal = () => {
    const amount = Number(goalAmount.replace(/[^0-9.]/g, '')) || 0;
    if (!goalName.trim() || amount <= 0) return;
    setGoals((current) => [
      ...current,
      {
        id: `goal-${Date.now()}`,
        name: goalName.trim(),
        target: amount,
        current: 0,
        monthlyTarget: 0,
        mode: 'deadline',
        targetDate: /^\d{4}-\d{2}-\d{2}$/.test(goalDate) ? goalDate : `${new Date().getFullYear() + 1}-01-01`,
      },
    ]);
    remember('goals');
    setTool(null);
    router.push({ pathname: '/budget', params: { tool: 'goals' } });
  };

  const turnOnStyle = () => {
    AsyncStorage.setItem(BUDGET_STYLE_KEY, style).catch(() => {});
    remember('styles');
    setTool(null);
    router.push({ pathname: '/budget', params: { tool: 'styles' } });
  };

  const turnOnSimple = (id: HangarToolId, href: '/logbook' | '/afford') => {
    remember(id);
    setTool(null);
    if (href === '/afford') router.push({ pathname: '/afford', params: { mode: 'extra' } });
    else router.push({ pathname: href, params: { tab: 'networth' } });
  };

  return (
    <Screen eyebrow="Penny Pilot" title="Money tools" subtitle="Learn the app, and add the tools you want." showMenu>
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <FlightSchool />
        <ThemedText type="small" style={{ color: theme.leather }}>
          Tools
        </ThemedText>
        <View style={styles.grid}>
          {tiles.filter(tile => tile.state !== 'later').map((tile) => {
            const dim = tile.state !== 'active';
            return (
              <Pressable
                key={tile.id}
                accessibilityRole="button"
                disabled={tile.state === 'later'}
                onPress={() => openTool(tile.id)}
                style={[
                  styles.tile,
                  {
                    borderColor: tile.state === 'active' ? theme.borderStrong : theme.border,
                    borderStyle: tile.state === 'active' ? 'solid' : 'dashed',
                    opacity: dim ? 0.7 : 1,
                  },
                ]}>
                <View style={styles.tileTop}>
                  <ThemedText type="smallBold" style={{ flex: 1 }}>
                    {tile.name}
                  </ThemedText>
                  {tile.suggested ? (
                    <ThemedText type="small" style={[styles.badge, { borderColor: theme.borderStrong }]}>
                      Suggested
                    </ThemedText>
                  ) : null}
                </View>
                <ThemedText type="small" themeColor="textSecondary">
                  {tile.state === 'active'
                    ? tile.badge
                      ? 'On · badge earned'
                      : 'On'
                    : tile.state === 'later'
                      ? 'Coming later'
                      : '+  Add to Penny'}
                </ThemedText>
              </Pressable>
            );
          })}
        </View>
        <ThemedText type="small" themeColor="textSecondary">
          Badges and XP: {earned} earned · {hangarXp(tiles)} XP
        </ThemedText>
      </ScrollView>

      {tool === 'retirement' ? (
        <Sheet title="Turn on Retirement and income plan" onClose={() => setTool(null)}>
          <Field label="Age" value={age} onChange={setAge} numeric />
          <Field label="Monthly take-home" value={takeHome} onChange={setTakeHome} numeric />
          <Field label="401(k) %" value={contribution} onChange={setContribution} numeric />
          <Field label="Employer match %" value={match} onChange={setMatch} numeric />
          <PillButton tone="primary" onPress={turnOnRetirement}>
            Turn on
          </PillButton>
        </Sheet>
      ) : null}
      {tool === 'debt' ? (
        <Sheet title="Turn on Debt payoff" note="Penny found these loans. Check the numbers." onClose={() => setTool(null)}>
          {debtLines.map((line, index) => (
            <View key={`${line.name}-${index}`} style={styles.stack}>
              <Field
                label="Loan"
                value={line.name}
                onChange={(value) =>
                  setDebtLines((current) => current.map((item, itemIndex) => (itemIndex === index ? { ...item, name: value } : item)))
                }
              />
              <Field
                label="Balance"
                value={line.balance}
                numeric
                onChange={(value) =>
                  setDebtLines((current) => current.map((item, itemIndex) => (itemIndex === index ? { ...item, balance: value } : item)))
                }
              />
              <Field
                label="APR"
                value={line.apr}
                numeric
                onChange={(value) =>
                  setDebtLines((current) => current.map((item, itemIndex) => (itemIndex === index ? { ...item, apr: value } : item)))
                }
              />
            </View>
          ))}
          <PillButton tone="primary" onPress={turnOnDebt}>
            Turn on
          </PillButton>
        </Sheet>
      ) : null}
      {tool === 'goals' ? (
        <Sheet title="Turn on Goals" onClose={() => setTool(null)}>
          <Field label="Goal" value={goalName} onChange={setGoalName} />
          <Field label="Amount" value={goalAmount} onChange={setGoalAmount} numeric />
          <Field label="Date" value={goalDate} onChange={setGoalDate} placeholder="YYYY-MM-DD" />
          <PillButton tone="primary" onPress={turnOnGoal}>
            Turn on
          </PillButton>
        </Sheet>
      ) : null}
      {tool === 'styles' ? (
        <Sheet title="Turn on another budget style" onClose={() => setTool(null)}>
          <View style={styles.row}>
            {STYLES.map((option) => (
              <Pressable key={option.id} onPress={() => setStyle(option.id)}>
                <ThemedText type="smallBold" style={{ textDecorationLine: style === option.id ? 'underline' : 'none' }}>
                  {option.label}
                </ThemedText>
              </Pressable>
            ))}
          </View>
          <PillButton tone="primary" onPress={turnOnStyle}>
            Turn on
          </PillButton>
        </Sheet>
      ) : null}
      {tool === 'net-worth' ? (
        <Sheet title="Turn on Net worth and growth" note="Penny uses the balances already on your accounts." onClose={() => setTool(null)}>
          <PillButton tone="primary" onPress={() => turnOnSimple('net-worth', '/logbook')}>
            Turn on
          </PillButton>
        </Sheet>
      ) : null}
      {tool === 'extra-dollar' ? (
        <Sheet
          title="Turn on the extra-dollar tool"
          note="This compares putting an extra dollar toward a balance with keeping it as cash."
          onClose={() => setTool(null)}>
          <PillButton tone="primary" onPress={() => turnOnSimple('extra-dollar', '/afford')}>
            Turn on
          </PillButton>
        </Sheet>
      ) : null}
    </Screen>
  );
}

function Sheet({
  title,
  note,
  onClose,
  children,
}: {
  title: string;
  note?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={styles.sheetWrap}>
      <Card style={[styles.sheet, { borderColor: theme.borderStrong }]}>
        <ThemedText type="section">{title}</ThemedText>
        {note ? (
          <ThemedText type="small" themeColor="textSecondary">
            {note}
          </ThemedText>
        ) : null}
        {children}
        <Pressable onPress={onClose}>
          <ThemedText type="small" themeColor="textSecondary" style={styles.link}>
            Not now
          </ThemedText>
        </Pressable>
      </Card>
    </View>
  );
}

function Field({
  label,
  value,
  onChange,
  numeric,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  numeric?: boolean;
  placeholder?: string;
}) {
  const theme = useTheme();
  return (
    <View>
      <ThemedText type="small" themeColor="textSecondary">
        {label}
      </ThemedText>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        keyboardType={numeric ? 'numeric' : 'default'}
        placeholder={placeholder}
        placeholderTextColor={theme.textSecondary}
        style={[styles.input, { color: theme.text, borderColor: theme.border }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: Spacing.three,
    paddingBottom: PANEL_BOTTOM_INSET,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  tile: {
    width: '48%',
    minHeight: 92,
    borderWidth: 1,
    borderRadius: Radius.control,
    padding: Spacing.two,
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  tileTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: Spacing.one,
  },
  badge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 6,
    overflow: 'hidden',
  },
  sheetWrap: {
    position: 'absolute',
    left: Spacing.three,
    right: Spacing.three,
    bottom: 120,
  },
  sheet: {
    gap: Spacing.two,
    padding: Spacing.three,
  },
  stack: {
    gap: Spacing.one,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.three,
  },
  input: {
    borderWidth: 1,
    borderRadius: Radius.control,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.two,
    fontSize: 16,
  },
  link: {
    textAlign: 'center',
    textDecorationLine: 'underline',
  },
});
