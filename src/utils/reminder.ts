import { useStore, liveStreak, practicedToday } from '../store/useStore';
import { scheduleStreakReminder } from './notifications';
import { pendingNudgeDate } from './nudge';

/**
 * Re-schedule the daily practice reminder from whatever the store says now.
 * Safe to call any time; the scheduler cancels the pending one first.
 */
export async function syncReminder(): Promise<void> {
  // The reminder skips the day a day-2 nudge is going out.
  const avoidDay = await pendingNudgeDate().catch(() => null);
  const s = useStore.getState();
  return scheduleStreakReminder({
    avoidDay,
    enabled: s.reminderEnabled,
    hour: s.reminderHour,
    streak: liveStreak(s),
    practicedToday: practicedToday(s),
  });
}
