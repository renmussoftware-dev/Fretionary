/**
 * Local notification helpers — no remote push infrastructure (no APNs/FCM
 * server, no remote push entitlements). Just scheduled local notifications
 * that fire on the device.
 *
 * Powers the daily practice reminder: whenever the streak, today's
 * practice or the reminder settings change, we cancel the pending reminder
 * and schedule a new one for the next slot at the user's chosen hour. The
 * user can turn it off or move it on the Progress screen.
 *
 * Permission flow: requestPushPermission() is the manual ask. It returns
 * true if the user granted (or had previously granted). We gate the ask
 * on engagement (called from app/_layout.tsx after the user's first good
 * moment: a finished drill or a few chords played) so it doesn't fire on
 * cold launch.
 */

import { Alert } from 'react-native';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getDailyPick } from './dailyPick';
import { track } from './track';

export const STREAK_REMINDER_ID = 'fretionary-streak-protection';
const PUSH_ASKED_KEY = 'fretionary_push_asked_v1';

// Configure foreground notification display once at module load so a streak
// reminder that lands while the app is foregrounded is still visible.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

async function currentPermissionGranted(): Promise<boolean> {
  try {
    const { status } = await Notifications.getPermissionsAsync();
    return status === 'granted';
  } catch {
    return false;
  }
}

/**
 * Single-shot push-permission ask. Persists a flag in AsyncStorage so we
 * never present the OS dialog twice (iOS only shows it once per install
 * anyway, but the flag also lets us skip our own re-asking logic). Safe
 * to call on every launch — only the first call actually prompts.
 *
 * Returns true if notifications are currently granted (whether they were
 * just granted or were already granted from a prior session).
 */
export function maybeRequestPushPermission(trigger: string): Promise<boolean> {
  // One ask at a time: the caller's effect can fire again while ours is up.
  if (!asking) asking = askOnce(trigger).finally(() => { asking = null; });
  return asking;
}

let asking: Promise<boolean> | null = null;

/**
 * Our own question before the system one. A "not now" here costs nothing:
 * the system prompt, which iOS shows only once, is left unused, so the
 * reminder switch on the Progress screen can still bring it up later.
 */
function softAsk(): Promise<boolean> {
  return new Promise(resolve => {
    Alert.alert(
      'Want a daily scale or chord?',
      'One notification a day with something to practice. You can turn it off any time on the Progress screen.',
      [
        { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Yes, remind me', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

async function askOnce(trigger: string): Promise<boolean> {
  try {
    const asked = await AsyncStorage.getItem(PUSH_ASKED_KEY);
    if (asked) return currentPermissionGranted();

    const { status: existing } = await Notifications.getPermissionsAsync();
    if (existing === 'granted' || existing === 'denied') {
      // Already settled (e.g., from a prior install of the same iOS app) —
      // don't re-prompt. Persist the flag so we never enter this branch again.
      await AsyncStorage.setItem(PUSH_ASKED_KEY, '1');
      return existing === 'granted';
    }

    track('notification_ask_shown', { trigger });
    const wanted = await softAsk();
    await AsyncStorage.setItem(PUSH_ASKED_KEY, '1');
    if (!wanted) {
      track('notification_ask_answered', { trigger, answer: 'not_now' });
      return false;
    }
    const { status } = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowSound: false, allowBadge: false },
    });
    track('notification_ask_answered', { trigger, answer: status === 'granted' ? 'granted' : 'denied' });
    return status === 'granted';
  } catch (e) {
    if (__DEV__) console.warn('[notifications] permission error', e);
    return false;
  }
}

export type ReminderPermission = 'granted' | 'denied' | 'undetermined';

/** Where notification permission stands, without prompting. */
export async function getReminderPermission(): Promise<ReminderPermission> {
  try {
    const { status } = await Notifications.getPermissionsAsync();
    return status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'undetermined';
  } catch {
    return 'undetermined';
  }
}

/**
 * The ask behind the reminder switch on the Progress screen: the user has
 * just turned reminders on, so prompt if the OS will still let us. Once
 * denied, only the system settings can change it.
 */
export async function requestReminderPermission(): Promise<ReminderPermission> {
  try {
    const current = await getReminderPermission();
    if (current !== 'undetermined') return current;
    const { status } = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowSound: false, allowBadge: false },
    });
    await AsyncStorage.setItem(PUSH_ASKED_KEY, '1');
    return status === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'undetermined';
  }
}

export interface ReminderState {
  enabled: boolean;
  hour: number;             // 0-23, local time
  streak: number;           // live streak
  practicedToday: boolean;
  // A day the reminder should skip because another notification (the day-2
  // nudge) is already going out then.
  avoidDay?: Date | null;
}

/**
 * The next reminder slot. If the user hasn't practiced yet today and the
 * reminder hour is still ahead, that's today — the reminder is there to
 * save today's practice. Otherwise it's tomorrow.
 */
function nextReminderDate(hour: number, practicedToday: boolean, avoidDay?: Date | null): Date {
  const d = new Date();
  d.setHours(hour, 0, 0, 0);
  if (practicedToday || d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  if (avoidDay && d.toDateString() === avoidDay.toDateString()) d.setDate(d.getDate() + 1);
  return d;
}

/**
 * Cancel any pending reminder and schedule a fresh one for the next slot.
 * Called whenever the streak, today's practice or the reminder settings
 * change, so the pending notification always reflects the latest state.
 * Does nothing beyond the cancel when reminders are off or permission
 * isn't granted.
 */
export async function scheduleStreakReminder(state: ReminderState): Promise<void> {
  try {
    await Notifications.cancelScheduledNotificationAsync(STREAK_REMINDER_ID).catch(() => {});

    if (!state.enabled) return;
    if (!(await currentPermissionGranted())) return;

    // Name that day's pick in the notification — a specific piece of content
    // gets tapped far more than a generic "open the app" reminder.
    const reminderDate = nextReminderDate(state.hour, state.practicedToday, state.avoidDay);
    const pick = getDailyPick(reminderDate);

    const title = state.streak >= 2
      ? `Keep your ${state.streak}-day streak going`
      : `Today's ${pick.type}: ${pick.fullName}`;
    const body = state.streak >= 2
      ? `Today's ${pick.type} is ${pick.fullName}. A few minutes of practice keeps the streak alive.`
      : `See ${pick.fullName} on the neck and get a few minutes of practice in.`;

    await Notifications.scheduleNotificationAsync({
      identifier: STREAK_REMINDER_ID,
      content: { title, body },
      // Cast through unknown because expo-notifications trigger types have
      // shifted across versions — { date: Date } is accepted in the runtime
      // across SDK 50–54 even when the strictest types disagree.
      trigger: { date: reminderDate } as unknown as Notifications.NotificationTriggerInput,
    });
  } catch (e) {
    if (__DEV__) console.warn('[notifications] schedule error', e);
  }
}

export async function cancelStreakReminder(): Promise<void> {
  try {
    await Notifications.cancelScheduledNotificationAsync(STREAK_REMINDER_ID);
  } catch {
    // ignore
  }
}
