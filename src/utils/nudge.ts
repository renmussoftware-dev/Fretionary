/**
 * The day-2 nudge: one local notification, about 24 hours after a new
 * install's first launch, naming that day's pick. It is there to bring a new
 * user back for a second sitting, and it is sent once per install, ever.
 *
 * It is dropped if the user comes back on their own first, if they turn
 * practice reminders off, or if notifications aren't allowed. The daily
 * practice reminder steps aside on the nudge's day (see reminder.ts), so
 * nobody gets two notifications that day.
 *
 * Also here: recording when a notification (nudge or reminder) is tapped.
 */
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getDailyPick } from './dailyPick';
import { getReminderPermission, STREAK_REMINDER_ID } from './notifications';
import { track } from './track';

export const NUDGE_ID = 'fretionary-day2-nudge';

const FIRST_RUN_KEY = 'fretionary_first_run_v1';
const NUDGE_KEY = 'fretionary_day2_nudge_v1';
const LAST_OPENED_KEY = 'fretionary_last_notification_opened_v1';

const HOUR_MS = 60 * 60 * 1000;
const NUDGE_DELAY_MS = 24 * HOUR_MS;
// Don't schedule a nudge that would land less than this far ahead.
const MIN_LEAD_MS = 4 * HOUR_MS;
// Opening the app this long after the nudge was set up counts as coming back.
const RETURN_AFTER_MS = 3 * HOUR_MS;

interface NudgeRecord {
  state: 'scheduled' | 'done';
  createdAt: number;
  fireAt: number;
}

async function readNudge(): Promise<NudgeRecord | null> {
  try {
    const raw = await AsyncStorage.getItem(NUDGE_KEY);
    return raw ? (JSON.parse(raw) as NudgeRecord) : null;
  } catch {
    return null;
  }
}

async function writeNudge(rec: NudgeRecord): Promise<void> {
  await AsyncStorage.setItem(NUDGE_KEY, JSON.stringify(rec)).catch(() => {});
}

/**
 * Stamp the first launch of a new install. Called when onboarding is about
 * to be shown, so people who had the app before this shipped are never
 * treated as new.
 */
export async function markFirstRun(): Promise<void> {
  try {
    if (await AsyncStorage.getItem(FIRST_RUN_KEY)) return;
    await AsyncStorage.setItem(FIRST_RUN_KEY, String(Date.now()));
  } catch {}
}

/**
 * Schedule the nudge if this is a new install still inside its first day,
 * notifications are allowed, and no nudge has been set up before. Safe to
 * call repeatedly.
 */
export async function maybeScheduleNudge(remindersOn: boolean): Promise<void> {
  try {
    if (!remindersOn) return;
    if (await readNudge()) return;
    const firstRun = Number(await AsyncStorage.getItem(FIRST_RUN_KEY));
    if (!firstRun) return;
    const now = Date.now();
    const fireAt = firstRun + NUDGE_DELAY_MS;
    if (fireAt - now < MIN_LEAD_MS) return;
    if ((await getReminderPermission()) !== 'granted') return;

    const when = new Date(fireAt);
    const pick = getDailyPick(when);
    await Notifications.scheduleNotificationAsync({
      identifier: NUDGE_ID,
      content: {
        title: `Today's ${pick.type}: ${pick.fullName}`,
        body: `See ${pick.fullName} on the neck and pick up where you left off.`,
      },
      // Same cast as the practice reminder; see notifications.ts.
      trigger: { date: when } as unknown as Notifications.NotificationTriggerInput,
    });
    await writeNudge({ state: 'scheduled', createdAt: now, fireAt });
    track('nudge_scheduled', { hours_ahead: Math.round((fireAt - now) / HOUR_MS) });
  } catch (e) {
    if (__DEV__) console.warn('[nudge] schedule error', e);
  }
}

async function cancelNudge(rec: NudgeRecord, reason: string): Promise<void> {
  await Notifications.cancelScheduledNotificationAsync(NUDGE_ID).catch(() => {});
  await writeNudge({ ...rec, state: 'done' });
  track('nudge_cancelled', { reason });
}

/**
 * Bring the nudge up to date. Called on launch and whenever the app comes
 * to the foreground: a nudge whose time has passed is finished, and one
 * still pending is dropped if the user has come back by themselves or has
 * turned reminders off.
 */
export async function settleNudge(remindersOn: boolean): Promise<void> {
  try {
    const rec = await readNudge();
    if (!rec || rec.state !== 'scheduled') return;
    const now = Date.now();
    if (now >= rec.fireAt) { await writeNudge({ ...rec, state: 'done' }); return; }
    if (!remindersOn) { await cancelNudge(rec, 'reminders_off'); return; }
    if (now - rec.createdAt >= RETURN_AFTER_MS) await cancelNudge(rec, 'returned');
  } catch {}
}

/** When the nudge will fire, if one is still pending. */
export async function pendingNudgeDate(): Promise<Date | null> {
  const rec = await readNudge();
  return rec && rec.state === 'scheduled' && rec.fireAt > Date.now() ? new Date(rec.fireAt) : null;
}

/**
 * Record taps on our notifications: nudge_opened or reminder_opened. Covers
 * both a tap that launches the app and one while it is running. Returns an
 * unsubscribe function.
 */
export function watchNotificationOpens(): () => void {
  let lastKey: string | null = null;

  async function handle(response: Notifications.NotificationResponse) {
    try {
      const id = response.notification.request.identifier;
      if (id !== NUDGE_ID && id !== STREAK_REMINDER_ID) return;
      // The launch response can be handed back again on a later launch, so
      // remember the last one counted.
      const key = `${id}:${response.notification.date}`;
      if (key === lastKey) return;
      lastKey = key;
      if ((await AsyncStorage.getItem(LAST_OPENED_KEY)) === key) return;
      await AsyncStorage.setItem(LAST_OPENED_KEY, key);
      track(id === NUDGE_ID ? 'nudge_opened' : 'reminder_opened');
    } catch {}
  }

  try {
    Notifications.getLastNotificationResponseAsync()
      .then(r => { if (r) handle(r); })
      .catch(() => {});
    const sub = Notifications.addNotificationResponseReceivedListener(r => { handle(r); });
    return () => sub.remove();
  } catch {
    return () => {};
  }
}
