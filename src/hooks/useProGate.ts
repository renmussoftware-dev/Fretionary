import { router } from 'expo-router';
import { useStore } from '../store/useStore';
import { useRevenueCat } from './useRevenueCat';
import { track } from '../utils/track';

// What the user was reaching for when the paywall went up: the action to run
// once they're Pro, and a short name for it the paywall can show ("Dorian",
// "The Open G tuning"). Module-level because the paywall is a separate route.
// The paywall screen takes it on mount, so it never outlives one visit.
export interface PendingProAction {
  action: () => void;
  what?: string;
}

let pending: PendingProAction | null = null;

export function takePendingProAction(): PendingProAction | null {
  const p = pending;
  pending = null;
  return p;
}

export function useProGate() {
  const isPro = useStore(s => s.isPro);       // global — updates instantly on purchase
  const { isLoading } = useRevenueCat();

  // Runs `action` now if the user is Pro. Otherwise opens the paywall, and
  // the action runs after a successful purchase or restore, so the user lands
  // on the thing they tapped. `what` names it for the paywall's subheadline.
  // `source` says where the lock was met when it isn't the feature's own
  // screen (e.g. 'daily_pick'), so analytics can tell those apart.
  function requirePro(action: () => void, what?: string, source: string = 'in_place') {
    if (isPro) {
      action();
    } else {
      pending = { action, what };
      track('pro_gate_hit', { feature: what ?? 'unnamed', source });
      router.push('/paywall');
    }
  }

  return { isPro, isLoading, requirePro };
}
