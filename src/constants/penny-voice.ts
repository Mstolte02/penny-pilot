/**
 * Penny's voice, in one place. Two rules govern every line:
 * 1. Never a shame message — "concerned" is Penny's floor, and turbulence copy
 *    stays factual and kind. The moment a notification makes someone feel bad,
 *    they turn them all off and the retention loop is gone.
 * 2. Penny owns every empty and error state, so personality pays off exactly
 *    where other fintech tools go generic.
 */

export const SETUP_COMPLETE_KEY = 'penny:setupComplete';
export const BUDGET_STYLE_KEY = 'penny:budgetStyle';
export const NOTIFICATION_PREFS_KEY = 'penny:notificationPrefs';
export const WIZARD_STATE_KEY = 'penny:wizardState';

/** Verdicts for the "Can I afford this?" forecast. */
export const affordVerdicts = {
  clear: {
    title: 'Fits the plan',
    penny: 'This fits what is left this month.',
  },
  caution: {
    title: 'Tight',
    penny: 'It can fit, but the rest of the month gets tighter.',
  },
  grounded: {
    title: 'Needs more room',
    penny: 'Check the limits below before making this purchase.',
  },
  spread: {
    title: 'Spread it',
    penny: 'One month is tight. A monthly slice of the set-aside can carry this.',
  },
} as const;

/**
 * Lifetime-utility labels. Warm and factual: the floor and runway come first,
 * and nothing here nudges extra spending while those are still open.
 */
export const lifetimeCopy = {
  flightPathTitle: 'Flight path',
  flightPathBody:
    'A few numbers so Penny can protect a retirement floor and keep the assumptions in the open. You can change these anytime.',
  floorSecured: 'Floor secured',
  floorOpen: 'Floor still open',
  floorUnset: 'Floor not set',
  freeToLive: 'Free to live',
  freeToLiveSecured:
    'Left after bills, the flexible budget, and your retirement floor. Yours for today, for cash on hand, or for goals.',
  freeToLiveUnset:
    'This is income minus the plan. Set a retirement % before treating it as extra spending money.',
  freeToLiveOpen: 'The retirement floor isn’t covered yet, so this isn’t extra spending money.',
  runway: 'Runway',
  runwayNoCash: 'Link a bank to measure runway.',
  runwayNoBills: 'Add fixed bills to measure runway.',
  runwayMeterNote: 'A full meter is 6 months of fixed bills.',
  dueDateUnknown: 'Due date unknown',
  spreadPrompt: 'One month is tight. You can spread a one-time cost across several months.',
  goalPaceNote:
    'Savings pace is split across active goals by each monthly plan, so the same dollars aren’t counted twice.',
  careerCurveNote:
    'The career income curve grows this goal’s savings pace with expected income. A flat income keeps today’s pace.',
  debtInNeeds:
    'Debt payments are a fixed need, not savings. A high APR is marked on the line. The 20% is for goals and investing.',
} as const;

/** Extra-dollar simulator. Floor and runway first; high APR stays a priority; no shame. */
export const extraDollarCopy = {
  floorFirstTitle: 'Floor first',
  floorOpen: (highApr: boolean) =>
    highApr
      ? 'The retirement floor is still open, so this extra dollar funds the floor before extra payoff. The balance is also high-APR, which becomes the priority once the floor is covered. The minimum payment stays on schedule.'
      : 'The retirement floor is still open, so this extra dollar funds the floor before extra payoff or a bigger cash pile. The minimum payment stays on schedule.',
  floorUnset: (highApr: boolean) =>
    highApr
      ? 'Set a retirement contribution before treating this as extra. The balance is high-APR, so it is next once the floor exists. Nothing here is spending money.'
      : 'Set a retirement contribution before choosing extra payoff or extra cash. Penny won’t treat this dollar as spending money until the floor exists.',
  runwayFirstTitle: 'Runway first',
  runwayFirst: (months: number | null, target: number) => {
    const current =
      months == null || !Number.isFinite(months)
        ? 'Runway isn’t measurable yet'
        : `Runway is about ${months < 10 ? Math.round(months * 10) / 10 : Math.round(months)} months`;
    return `${current}, under the ${target}-month cushion for this stage. The extra dollar builds that cushion. The minimum payment stays on schedule, and this isn’t a reason to spend more.`;
  },
  highAprTitle: 'High-APR priority',
  highAprPrepay:
    'This rate is well above cash and a long-run market return. With the floor and runway in place, extra payoff comes before parking more cash. The minimum payment was never optional.',
  prepayTitle: 'Prepay-first',
  prepayFirst:
    'Next to your savings APY, this rate is high enough that extra payoff costs less than holding the cash. The floor and runway are already covered.',
  liquidityTitle: 'Liquidity-first',
  liquidityFirst:
    'This rate is manageable. With the floor and runway covered, keeping the extra dollar liquid beats rushing a low-rate balance to zero. The scheduled payment continues.',
  needAprTitle: 'APR needed',
  needApr: (card: boolean) =>
    card
      ? 'A credit card is a high-APR priority even before the rate is typed in. Add the APR to see the interest math. The floor still comes first if it isn’t covered.'
      : 'Add the APR to compare interest. Penny won’t guess a rate, and won’t suggest spending the extra dollar.',
  unpayableTitle: 'Payment is short of interest',
  unpayable:
    'The minimum payment doesn’t cover interest, so the balance would grow. Lifting the payment above interest comes before a prepay-versus-cash choice.',
} as const;

export const philosophyInsightCopy = {
  floorSecured: 'Retirement floor is secured this month. That contribution is protected.',
  floorOpen: 'The retirement floor is still open. Extra dollars go there before new spending or extra payoff.',
  highApr: (name: string) =>
    `${name} is a high-APR priority. Extra payoff belongs there once the floor and runway are set.`,
  manageable: (name: string) =>
    `${name} is a manageable, low-rate payment. Keeping the schedule is enough. There is no prize for suffering through extra payoff.`,
  shrinkingShare: (name: string, today: string, later: string) =>
    `${name} is ${today} of income today, and about ${later} in 10 years if income follows your career curve.`,
  shrinkingReal: (name: string, real: string) =>
    `${name} stays the same on the statement. In today’s dollars it’s about ${real} in 10 years.`,
} as const;

export const obligationCopy = {
  segmentSubtitle: 'Fixed debt and housing payments, in today’s dollars, as pay and prices change.',
  flatComparison: 'The flat line keeps today’s income. The career curve uses expected income in 10 years.',
  todaysDollarsOn: 'Balances are in today’s dollars, using flight-path inflation.',
  todaysDollarsOff: 'Balances are nominal dollars, the numbers on the statement.',
} as const;

/** Empty and error states — Penny owns all of them. */
export const emptyStates = {
  syncFailed: "Couldn't reach your bank just now. Trying again.",
  noTransactions: 'No charges to review yet. New ones show up here.',
  allReviewed: 'All clear. Every charge is sorted.',
  noSubscriptions: 'No recurring charges spotted yet. Penny will keep looking.',
} as const;

/**
 * Notification copy (wired up when push lands): gold-on-navy, one line, factual
 * and kind. Never a shame notification, ever.
 */
export const notificationTemplates = {
  morningBriefing: () => 'Open Penny to check today’s budget and upcoming bills.',
  billHeadsUp: (name: string, amount: string) => `${name} (${amount}) is due tomorrow.`,
  turbulence: (category: string) =>
    `${category} is ahead of the usual month. A quieter week evens it out.`,
  weeklyReport: () => 'Your monthly check-in is here. See what changed in your report.',
  goalMilestone: (goal: string, pct: number) => `${goal} just passed ${pct}%.`,
} as const;

/** The wizard's script — each setup step is a spell. */
export const wizardScript = {
  signIn: 'Sign in first. The hat can wait.',
  welcome: "Every app has a setup wizard. I'm just the only one who dresses for it.",
  summon: 'Summoning your transactions.',
  sort: 'Now a little sorting magic.',
  reveal: 'Revealing hidden enchantments…',
  flightPlan: 'Last one: charting your flight plan.',
  transform: "Setup's done. No more magic from here, just real numbers.",
  rerun: 'You rang? The hat still fits.',
} as const;
