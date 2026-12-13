import { notificationTemplates } from '@/constants/penny-voice';

export const NOTIFICATION_ASKED_KEY = 'penny:notificationAsked';

export type ReminderPrefs = {
  morningBriefing: boolean;
  billHeadsUp: boolean;
  turbulence: boolean;
  weeklyReport: boolean;
  goalMilestones: boolean;
};

export const REMINDER_DEFAULTS: ReminderPrefs = {
  morningBriefing: true,
  billHeadsUp: true,
  turbulence: false,
  weeklyReport: false,
  goalMilestones: false,
};

export type PlannedReminder = {
  id: string;
  title: string;
  body: string;
  path: '/' | '/budget' | '/transactions';
  schedule:
    | { type: 'daily'; hour: number; minute: number }
    | { type: 'monthly'; day: number; hour: number; minute: number }
    | { type: 'date'; at: string };
};

export type BillReminderInput = {
  name: string;
  amountLabel: string;
  dueDay: number | null;
  remind: boolean;
};

/** The next 9:00am on the day before `dueDay`, on or after `now`. */
export function nextDayBefore(dueDay: number, now: Date) {
  const day = Math.min(31, Math.max(1, Math.round(dueDay)));
  for (let offset = 0; offset < 14; offset += 1) {
    const monthDate = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    const days = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0).getDate();
    const due = new Date(monthDate.getFullYear(), monthDate.getMonth(), Math.min(day, days), 9, 0, 0, 0);
    const before = new Date(due);
    before.setDate(before.getDate() - 1);
    before.setHours(9, 0, 0, 0);
    if (before.getTime() > now.getTime()) return before;
  }
  const fallback = new Date(now);
  fallback.setDate(fallback.getDate() + 1);
  fallback.setHours(9, 0, 0, 0);
  return fallback;
}

function stamp(date: Date) {
  return date.toISOString();
}

/**
 * Local reminders Penny can actually schedule.
 * The daily number and the day-before bill note are the two that default on.
 * Pace stays off until that switch is on. The month note opens Month.
 */
export function planReminders(input: {
  prefs: ReminderPrefs;
  safeLabel: string;
  monthLeftLabel: string;
  bills: BillReminderInput[];
  paceCategory: string | null;
  goalNote: string | null;
  now: Date;
}): PlannedReminder[] {
  const plans: PlannedReminder[] = [];
  if (input.prefs.morningBriefing) {
    plans.push({
      id: 'daily-safe',
      title: 'Penny',
      body: notificationTemplates.morningBriefing(input.safeLabel),
      path: '/',
      schedule: { type: 'daily', hour: 8, minute: 0 },
    });
  }
  if (input.prefs.weeklyReport) {
    plans.push({
      id: 'month-note',
      title: 'Penny',
      body: notificationTemplates.weeklyReport(input.monthLeftLabel),
      path: '/budget',
      schedule: { type: 'monthly', day: 1, hour: 9, minute: 0 },
    });
  }
  if (input.prefs.billHeadsUp) {
    for (const bill of input.bills) {
      if (!bill.remind || bill.dueDay == null) continue;
      const when = nextDayBefore(bill.dueDay, input.now);
      plans.push({
        id: `bill-${bill.name}`,
        title: 'Penny',
        body: notificationTemplates.billHeadsUp(bill.name, bill.amountLabel),
        path: '/transactions',
        schedule: { type: 'date', at: stamp(when) },
      });
    }
  }
  if (input.prefs.turbulence && input.paceCategory) {
    const when = new Date(input.now);
    when.setDate(when.getDate() + 1);
    when.setHours(8, 0, 0, 0);
    plans.push({
      id: 'pace-note',
      title: 'Penny',
      body: notificationTemplates.turbulence(input.paceCategory),
      path: '/',
      schedule: { type: 'date', at: stamp(when) },
    });
  }
  if (input.prefs.goalMilestones && input.goalNote) {
    const when = new Date(input.now);
    when.setDate(when.getDate() + 1);
    when.setHours(10, 0, 0, 0);
    plans.push({
      id: 'goal-note',
      title: 'Penny',
      body: input.goalNote,
      path: '/budget',
      schedule: { type: 'date', at: stamp(when) },
    });
  }
  return plans;
}
