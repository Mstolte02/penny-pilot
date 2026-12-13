import { nextDayBefore, planReminders, REMINDER_DEFAULTS } from '@/domain/reminders';

describe('reminders that send', () => {
  const now = new Date(2026, 5, 10, 12, 0, 0);

  test('the daily number and a day-before bill are on by default, and pace stays off', () => {
    const plans = planReminders({
      prefs: REMINDER_DEFAULTS,
      safeLabel: '$42',
      monthLeftLabel: '$200',
      bills: [
        { name: 'Rent', amountLabel: '$1,500', dueDay: 1, remind: true },
        { name: 'Phone', amountLabel: '$45', dueDay: 18, remind: false },
      ],
      paceCategory: 'Dining',
      goalNote: 'Emergency fund just passed 50%.',
      now,
    });
    expect(plans.map((plan) => plan.id)).toEqual(['daily-safe', 'bill-Rent']);
    expect(plans[0]?.schedule).toEqual({ type: 'daily', hour: 8, minute: 0 });
    expect(plans[0]?.body).toBe('Safe to spend today: $42.');
    const bill = plans[1];
    expect(bill?.body).toContain('Rent');
    expect(bill?.schedule.type).toBe('date');
  });

  test('the day before the 1st is the last day of the previous month', () => {
    const before = nextDayBefore(1, now);
    expect(before.getMonth()).toBe(5);
    expect(before.getDate()).toBe(30);
    expect(before.getHours()).toBe(9);
  });

  test('a bill due later this month is reminded the day before', () => {
    const before = nextDayBefore(18, now);
    expect(before.getMonth()).toBe(5);
    expect(before.getDate()).toBe(17);
  });

  test('the month note and a pace note appear only when those switches are on', () => {
    const plans = planReminders({
      prefs: { ...REMINDER_DEFAULTS, weeklyReport: true, turbulence: true, morningBriefing: false, billHeadsUp: false },
      safeLabel: '$0',
      monthLeftLabel: '$10',
      bills: [],
      paceCategory: 'Dining',
      goalNote: null,
      now,
    });
    expect(plans.map((plan) => plan.id)).toEqual(['month-note', 'pace-note']);
    expect(plans[0]?.path).toBe('/budget');
    expect(plans[0]?.schedule).toEqual({ type: 'monthly', day: 1, hour: 9, minute: 0 });
    expect(plans[1]?.body).toContain('Dining');
  });
});
