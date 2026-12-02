/**
 * Haptic feedback, in four strengths. Every call is fire-and-forget and
 * safe to make anywhere.
 *
 * Lazy require + try/catch, like the app's other optional native modules:
 * expo-haptics only exists in binaries built after it was added, and a
 * top-level import would crash older binaries running newer JS. On those,
 * and on devices without a haptic engine, these all do nothing.
 */
type HapticsModule = typeof import('expo-haptics');

let mod: HapticsModule | null | undefined;

function haptics(): HapticsModule | null {
  if (mod === undefined) {
    try {
      mod = require('expo-haptics') as HapticsModule;
    } catch {
      mod = null;
    }
  }
  return mod;
}

function run(fn: (h: HapticsModule) => Promise<void>) {
  const h = haptics();
  if (!h) return;
  try {
    fn(h).catch(() => {});
  } catch {}
}

/** Picking an option: pills, tabs, root notes, steppers. */
export function tapSelect() {
  run(h => h.selectionAsync());
}

/** Touching something that responds: a note on the neck, a play button. */
export function tapLight() {
  run(h => h.impactAsync(h.ImpactFeedbackStyle.Light));
}

/** A right answer, a save, a clean run, a purchase. */
export function tapSuccess() {
  run(h => h.notificationAsync(h.NotificationFeedbackType.Success));
}

/** A wrong answer. */
export function tapError() {
  run(h => h.notificationAsync(h.NotificationFeedbackType.Error));
}
