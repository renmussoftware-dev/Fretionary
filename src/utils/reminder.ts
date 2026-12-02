import { useStore, liveStreak, practicedToday } from '../store/useStore';
import { scheduleStreakReminder } from './notifications';

/**
 * Re-schedule the daily practice reminder from whatever the store says now.
 * Safe to call any time; the scheduler cancels the pending one first.
 */
export function syncReminder(): Promise<void> {
  const s = useStore.getState();
  return scheduleStreakReminder({
    enabled: s.reminderEnabled,
    hour: s.reminderHour,
    streak: liveStreak(s),
    practicedToday: practicedToday(s),
  });
}
