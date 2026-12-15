import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import { NOTIFICATION_PREFS_KEY } from '@/constants/penny-voice';
import { formatMoney } from '@/domain/mobile-finance';
import {
  planReminders,
  REMINDER_DEFAULTS,
  type PlannedReminder,
  type ReminderPrefs,
} from '@/domain/reminders';

type NotificationsModule = typeof import('expo-notifications');

const CHANNEL = 'penny-reminders';

async function notifications(): Promise<NotificationsModule | null> {
  if (Platform.OS === 'web') return null;
  // Loaded only on iOS and Android. Web has no local notification scheduler.
  return import('expo-notifications');
}

function present(Notifications: NotificationsModule) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: false,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

export async function reminderPermissionGranted() {
  const Notifications = await notifications();
  if (!Notifications) return false;
  present(Notifications);
  const current = await Notifications.getPermissionsAsync();
  return current.granted;
}

/** Asks once. Returns whether the system will deliver local notifications. */
export async function requestReminderPermission() {
  const Notifications = await notifications();
  if (!Notifications) return false;
  present(Notifications);
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'Reminders',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const next = await Notifications.requestPermissionsAsync();
  return next.granted;
}

export async function applyReminders(plans: PlannedReminder[]) {
  const Notifications = await notifications();
  if (!Notifications) return;
  present(Notifications);
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'Reminders',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  await Notifications.cancelAllScheduledNotificationsAsync();
  for (const plan of plans) {
    const content = {
      title: plan.title,
      body: plan.body,
      data: { path: plan.path },
    };
    if (plan.schedule.type === 'daily') {
      await Notifications.scheduleNotificationAsync({
        identifier: plan.id,
        content,
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DAILY,
          hour: plan.schedule.hour,
          minute: plan.schedule.minute,
          channelId: CHANNEL,
        },
      });
    } else if (plan.schedule.type === 'monthly') {
      await Notifications.scheduleNotificationAsync({
        identifier: plan.id,
        content,
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.MONTHLY,
          day: plan.schedule.day,
          hour: plan.schedule.hour,
          minute: plan.schedule.minute,
          channelId: CHANNEL,
        },
      });
    } else {
      await Notifications.scheduleNotificationAsync({
        identifier: plan.id,
        content,
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(plan.schedule.at),
          channelId: CHANNEL,
        },
      });
    }
  }
}

const BILL_REMINDERS_KEY = 'penny:billReminders';

// Serialize cancellation and replacement when a bank refresh and preference change overlap.
let queued = Promise.resolve();
export function scheduleCurrentReminders(input: Parameters<typeof reschedule>[0]) {
  queued = queued.then(() => reschedule(input)).catch(error => console.warn('Could not schedule reminders', error));
  return queued;
}

export function clearReminders() {
  queued = queued.then(() => applyReminders([])).catch(() => {});
  return queued;
}

async function reschedule(input: {
  bills: { name: string; amount: number; dueDay: number | null }[];
  paceCategory: string | null;
  goalNote: string | null;
}) {
  const granted = await reminderPermissionGranted();
  if (!granted) return;
  const raw = await AsyncStorage.getItem(NOTIFICATION_PREFS_KEY).catch(() => null);
  const flags = await AsyncStorage.getItem(BILL_REMINDERS_KEY).catch(() => null);
  let prefs: ReminderPrefs = REMINDER_DEFAULTS;
  let reminded: Record<string, boolean> = {};
  try {
    if (raw) prefs = { ...REMINDER_DEFAULTS, ...(JSON.parse(raw) as Partial<ReminderPrefs>) };
    if (flags) reminded = JSON.parse(flags) as Record<string, boolean>;
  } catch {
    prefs = REMINDER_DEFAULTS;
  }
  await applyReminders(
    planReminders({
      prefs,
      bills: input.bills.map((bill) => ({
        name: bill.name,
        amountLabel: formatMoney(bill.amount),
        dueDay: bill.dueDay,
        remind: reminded[bill.name] === true,
      })),
      paceCategory: input.paceCategory,
      goalNote: input.goalNote,
      now: new Date(),
    })
  );
}

export type ReminderPath = PlannedReminder['path'];

export function listenForReminderOpens(onPath: (path: ReminderPath) => void) {
  if (Platform.OS === 'web') return () => {};
  let removed = false;
  let subscription: { remove: () => void } | null = null;
  void import('expo-notifications').then((Notifications) => {
    if (removed) return;
    subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      const path = response.notification.request.content.data?.path;
      if (path === '/' || path === '/budget' || path === '/transactions' || path === '/logbook') onPath(path);
    });
  });
  return () => {
    removed = true;
    subscription?.remove();
  };
}
