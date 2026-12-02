import { useState } from 'react';
import { router } from 'expo-router';
import Paywall from '../src/components/Paywall';
import { takePendingProAction } from '../src/hooks/useProGate';

// Long enough for the modal to slide away, so the user sees the thing they
// tapped (the scale changing, the drill opening) happen on the screen below.
const RESUME_DELAY_MS = 350;

export default function PaywallScreen() {
  // Whatever gate opened this paywall. Taken once on mount; null when the
  // paywall was opened directly (banner, proactive prompt).
  const [pending] = useState(takePendingProAction);

  return (
    <Paywall
      context={pending?.what}
      onClose={() => router.back()}
      onSuccess={() => {
        router.back();
        if (pending) setTimeout(pending.action, RESUME_DELAY_MS);
      }}
    />
  );
}
