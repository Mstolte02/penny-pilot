import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useFinance } from '@/services/finance-store';

const TRIED_KEY = 'penny:flightSchoolTried:v1';
const BILL_REMINDERS_KEY = 'penny:billReminders';

type IconName = keyof typeof Ionicons.glyphMap;

type Step = { id: string; label: string; href: Href; done: boolean };

const FEATURES: { icon: IconName; title: string; blurb: string; href: Href }[] = [
  { icon: 'speedometer-outline', title: 'Daily budget', blurb: 'Your plan and payday check', href: '/' },
  { icon: 'calendar-outline', title: 'Bills', blurb: 'Due dates and reminders', href: '/transactions' },
  { icon: 'help-circle-outline', title: 'Can I afford it', blurb: 'Check before you buy', href: '/afford' },
  { icon: 'flag-outline', title: 'Goals', blurb: 'Save toward a date', href: { pathname: '/budget', params: { tool: 'goals' } } },
];

const ANSWERS: [string, string][] = [
  [
    'How does Penny estimate my daily budget?',
    'Penny divides your remaining flexible budget after set-asides by the days left. With a payday and recent checking balances, Penny also estimates what remains after bills through payday and uses the lower daily amount. Tap See the math on Today.',
  ],
  [
    'Why does Penny ask me to sort charges?',
    'Only when it is not sure. Charges your bank is confident about, and merchants you sorted before, are filed for you. You can change any of them later: tap a charge, or a budget category to see what is in it.',
  ],
  [
    'Who sees my bank data?',
    'You, and the services that run the app. To guess categories, Penny sends merchant names and rounded amounts to its AI, never your name, account or dates. Nothing is sold. The privacy policy has the full list.',
  ],
];

/** The learning area of the Hangar: a checklist of things to try, what Penny does, and how it works. */
export function FlightSchool() {
  const theme = useTheme();
  const router = useRouter();
  const { bankAccounts, planLines, goals, resolvedReviewIds, transactions } = useFinance();
  const [tried, setTried] = useState<string[]>([]);
  const [hasReminder, setHasReminder] = useState(false);
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    AsyncStorage.getItem(TRIED_KEY)
      .then((value) => {
        const parsed = value ? (JSON.parse(value) as unknown) : [];
        if (Array.isArray(parsed)) setTried(parsed.filter((id) => typeof id === 'string'));
      })
      .catch(() => {});
    AsyncStorage.getItem(BILL_REMINDERS_KEY)
      .then((value) => {
        const parsed = value ? (JSON.parse(value) as Record<string, boolean>) : {};
        setHasReminder(Object.values(parsed).some(Boolean));
      })
      .catch(() => {});
  }, []);

  const sorted =
    resolvedReviewIds.length > 0 ||
    (transactions.some((row) => row.source === 'bank') && !transactions.some((row) => row.needsReview));
  const steps: Step[] = [
    { id: 'bank', label: 'Connect a bank', href: '/auth', done: bankAccounts.length > 0 },
    { id: 'budget', label: 'Confirm your budget', href: '/budget', done: planLines.length > 0 },
    { id: 'reminders', label: 'Turn on a bill reminder', href: '/transactions', done: hasReminder },
    { id: 'afford', label: 'Check a purchase', href: '/afford', done: tried.includes('afford') },
    { id: 'goal', label: 'Set a goal', href: { pathname: '/budget', params: { tool: 'goals' } }, done: goals.length > 0 },
    { id: 'sort', label: 'Sort your first charges', href: { pathname: '/transactions', params: { review: '1' } }, done: sorted },
  ];
  const doneCount = steps.filter((step) => step.done).length;

  const go = (step: Step) => {
    if (!tried.includes(step.id)) {
      const next = [...tried, step.id];
      setTried(next);
      AsyncStorage.setItem(TRIED_KEY, JSON.stringify(next)).catch(() => {});
    }
    router.push(step.href);
  };

  return (
    <View style={styles.wrap}>
      <View style={[styles.checklist, { backgroundColor: theme.leather, borderColor: theme.stitch }]}>
        <View style={styles.headRow}>
          <ThemedText type="smallBold" style={styles.light}>
            Pre-flight checklist
          </ThemedText>
          <ThemedText type="small" style={{ color: theme.stitch }}>
            {doneCount} of {steps.length}
          </ThemedText>
        </View>
        <View style={styles.track}>
          <View style={[styles.fill, { backgroundColor: theme.stitch, width: `${Math.round((doneCount / steps.length) * 100)}%` }]} />
        </View>
        {steps.map((step) => (
          <Pressable
            key={step.id}
            accessibilityRole="button"
            disabled={step.done}
            onPress={() => go(step)}
            style={styles.step}>
            <Ionicons name={step.done ? 'checkbox' : 'square-outline'} size={18} color={theme.stitch} />
            <ThemedText
              type="small"
              style={[styles.flex, styles.light, step.done && styles.doneText]}>
              {step.label}
            </ThemedText>
            {!step.done ? (
              <ThemedText type="small" style={{ color: theme.stitch }}>
                Show me
              </ThemedText>
            ) : null}
          </Pressable>
        ))}
      </View>

      <ThemedText type="small" style={{ color: theme.leather }}>
        What Penny can do
      </ThemedText>
      <View style={styles.grid}>
        {FEATURES.map((feature) => (
          <Pressable
            key={feature.title}
            accessibilityRole="button"
            onPress={() => router.push(feature.href)}
            style={({ pressed }) => [
              styles.feature,
              { backgroundColor: theme.backgroundElement, borderColor: theme.border },
              pressed && styles.pressed,
            ]}>
            <Ionicons name={feature.icon} size={20} color={theme.primary} />
            <ThemedText type="smallBold">{feature.title}</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {feature.blurb}
            </ThemedText>
          </Pressable>
        ))}
      </View>

      <ThemedText type="small" style={{ color: theme.leather }}>
        How Penny works
      </ThemedText>
      <View style={[styles.answers, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        {ANSWERS.map(([question, answer], index) => (
          <View key={question} style={[styles.answer, index > 0 && { borderTopColor: theme.border, borderTopWidth: 1 }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: open === index }}
              onPress={() => setOpen(open === index ? null : index)}
              style={styles.headRow}>
              <ThemedText type="smallBold" style={styles.flex}>
                {question}
              </ThemedText>
              <Ionicons name={open === index ? 'chevron-up' : 'chevron-down'} size={16} color={theme.textSecondary} />
            </Pressable>
            {open === index ? (
              <ThemedText type="small" themeColor="textSecondary">
                {answer}
              </ThemedText>
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: Spacing.two,
  },
  checklist: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: Radius.card,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  headRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  light: {
    color: '#F3EBDD',
  },
  doneText: {
    textDecorationLine: 'line-through',
    opacity: 0.75,
  },
  track: {
    height: 6,
    borderRadius: 3,
    backgroundColor: '#55301A',
    overflow: 'hidden',
  },
  fill: {
    height: 6,
    borderRadius: 3,
  },
  step: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  flex: {
    flex: 1,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  feature: {
    flexBasis: '47%',
    flexGrow: 1,
    borderWidth: 1,
    borderRadius: Radius.card,
    padding: Spacing.three,
    gap: 2,
  },
  pressed: {
    opacity: 0.75,
  },
  answers: {
    borderWidth: 1,
    borderRadius: Radius.card,
    paddingHorizontal: Spacing.three,
  },
  answer: {
    paddingVertical: Spacing.two,
    gap: Spacing.one,
  },
});
