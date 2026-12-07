import { Stack, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { AppState, StyleSheet, View } from 'react-native';
import { useEffect, useState } from 'react';
import { ensureAudioSession } from '../src/utils/audioSession';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  useFonts,
  JetBrainsMono_400Regular,
  JetBrainsMono_500Medium,
  JetBrainsMono_600SemiBold,
  JetBrainsMono_700Bold,
} from '@expo-google-fonts/jetbrains-mono';
import { Ionicons } from '@expo/vector-icons';
import Onboarding from '../src/components/Onboarding';
import { initAnalytics, maybePromptATT, logTutorialComplete } from '../src/utils/analytics';
import { track } from '../src/utils/track';
import { useStore, PAYWALL_PROMPT_MIN_ACTIONS } from '../src/store/useStore';
import { maybeRequestPushPermission } from '../src/utils/notifications';
import { syncReminder } from '../src/utils/reminder';
import { markFirstRun, maybeScheduleNudge, settleNudge, watchNotificationOpens } from '../src/utils/nudge';
import { COLORS, loadTheme, useThemeName } from '../src/constants/theme';

const ONBOARDING_KEY = 'fretionary_onboarded_v1';
const PROACTIVE_PAYWALL_DELAY_MS = 800;
// Let the moment that earned the notification ask land before asking.
const PUSH_ASK_DELAY_MS = 1500;

export default function RootLayout() {
  const [showOnboarding, setShowOnboarding] = useState<boolean | null>(null);
  // Saved light/dark choice — loaded before the first screen renders so a
  // light-theme user never gets a dark flash on launch.
  const [themeReady, setThemeReady] = useState(false);
  const themeName = useThemeName();

  // Reactive store reads — when isPro flips after RevenueCat loads, the
  // proactive-paywall effect re-evaluates and bails. positiveActionCount
  // and paywallPromptShownAt drive the show-once trigger.
  const isPro = useStore(s => s.isPro);
  const positiveActionCount = useStore(s => s.positiveActionCount);
  const paywallPromptShownAt = useStore(s => s.paywallPromptShownAt);
  const markPaywallPromptShown = useStore(s => s.markPaywallPromptShown);

  // Everything the practice reminder depends on. Any change re-schedules it.
  const currentStreak = useStore(s => s.currentStreak);
  const lastActivityDate = useStore(s => s.lastActivityDate);
  const reminderEnabled = useStore(s => s.reminderEnabled);
  const reminderHour = useStore(s => s.reminderHour);

  // The user has got something out of the app: finished a drill or an
  // exercise, or played a few different chords and scales. That is the
  // moment to ask about notifications.
  const hadGoodMoment = useStore(s =>
    Object.keys(s.drillStats).length > 0
    || Object.keys(s.exerciseStats).length > 0
    || s.chordsLearned.length + s.scalesExplored.length >= 3);

  const [fontsLoaded] = useFonts({
    // Map all four weights to a single family alias matching FONT_FAMILY.mono
    // in theme.ts. RN picks the right weight via the `fontWeight` style.
    JetBrainsMono: JetBrainsMono_400Regular,
    JetBrainsMono_500Medium,
    JetBrainsMono_600SemiBold,
    JetBrainsMono_700Bold,
    // Icon glyphs, loaded up front so locks and play buttons never render
    // blank on a first paint.
    ...Ionicons.font,
  });

  useEffect(() => {
    // The manifest allows rotation (orientation "default") purely so the
    // Fretboard tab can opt into landscape — every other screen is designed
    // portrait-only, so re-lock portrait here at the root. The Fretboard
    // screen unlocks on focus and re-locks on blur.
    //
    // Lazy require + try/catch: expo-screen-orientation is a native module
    // that only exists in builds made after it was added; a top-level import
    // would crash older binaries running newer JS.
    try {
      const SO: typeof import('expo-screen-orientation') = require('expo-screen-orientation');
      SO.lockAsync(SO.OrientationLock.PORTRAIT_UP).catch(() => {});
    } catch {}

    // Set audio mode at app root so it's active before any tab loads
    ensureAudioSession();

    // Initialize Meta SDK (syncs advertiser-tracking with current ATT status —
    // does NOT prompt). Safe to call before ATT decision; we re-sync after.
    initAnalytics();

    loadTheme().then(() => setThemeReady(true));

    // Check if onboarding has been completed
    AsyncStorage.getItem(ONBOARDING_KEY).then(val => {
      setShowOnboarding(val === null);
      if (val === null) { track('onboarding_started'); markFirstRun(); }
    }).catch(() => setShowOnboarding(false));
  }, []);

  // For existing users who already completed onboarding before the SDK
  // shipped, prompt ATT on first launch of the new app version. New users
  // hit this same code path via finishOnboarding(). maybePromptATT is
  // single-flight + idempotent so calling it from both places is safe.
  useEffect(() => {
    if (showOnboarding === false) {
      maybePromptATT();
    }
  }, [showOnboarding]);

  // Notification ask — after the user's first good moment, not on a cold
  // launch. Single-shot via an AsyncStorage flag inside the util, so this
  // effect can fire freely. It used to wait for 3 favorites, the same signal
  // as the proactive paywall, which few people reach on day one and which
  // put the two prompts on top of each other.
  useEffect(() => {
    if (showOnboarding !== false) return;
    if (!hadGoodMoment) return;
    const t = setTimeout(() => {
      maybeRequestPushPermission('first_practice').then(async granted => {
        if (!granted) return;
        // Schedule straight away if the user just said yes.
        await maybeScheduleNudge(useStore.getState().reminderEnabled);
        syncReminder();
      });
    }, PUSH_ASK_DELAY_MS);
    return () => clearTimeout(t);
  }, [showOnboarding, hadGoodMoment]);

  // Day-2 nudge upkeep, on launch and each time the app comes forward: drop
  // a pending nudge if the user is back on their own, and set one up for a
  // new install that already allows notifications. Then re-sync the
  // reminder, which steps aside on the nudge's day.
  useEffect(() => {
    if (showOnboarding !== false) return;
    async function upkeep() {
      const on = useStore.getState().reminderEnabled;
      await settleNudge(on);
      await maybeScheduleNudge(on);
      syncReminder();
    }
    upkeep();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') upkeep(); });
    return () => sub.remove();
  }, [showOnboarding, reminderEnabled]);

  // nudge_opened / reminder_opened.
  useEffect(() => watchNotificationOpens(), []);

  // Practice reminder — re-scheduled whenever the streak, today's practice
  // or the reminder settings change, so the pending notification is always
  // current: today at the chosen hour if the user hasn't practiced yet,
  // otherwise tomorrow. The streak counts practice, not app opens (see
  // recordActivity in the store), so nothing is recorded here on launch.
  // Does nothing when reminders are off or permission isn't granted.
  useEffect(() => {
    if (showOnboarding !== false) return;
    syncReminder();
  }, [showOnboarding, currentStreak, lastActivityDate, reminderEnabled, reminderHour]);

  // Proactive paywall — surface the offer once after the user has shown real
  // engagement (favorited PAYWALL_PROMPT_MIN_ACTIONS items), instead of
  // waiting for them to bump into a Pro-gated feature. Free-tier users who
  // never trip a Pro gate otherwise never see the paywall at all, which was
  // a major leak in the install→purchase funnel. Single-shot, persisted via
  // paywallPromptShownAt.
  //
  // Effect re-runs when isPro / positiveActionCount / paywallPromptShownAt
  // change. Cleanup clearTimeout debounces multiple state changes within
  // the delay window so we never present the paywall twice. If RevenueCat
  // resolves isPro=true mid-delay, the cleanup cancels the pending show.
  useEffect(() => {
    if (showOnboarding !== false) return;
    if (isPro) return;
    if (paywallPromptShownAt !== null) return;
    if (positiveActionCount < PAYWALL_PROMPT_MIN_ACTIONS) return;

    const t = setTimeout(() => {
      markPaywallPromptShown();
      router.push('/paywall');
    }, PROACTIVE_PAYWALL_DELAY_MS);
    return () => clearTimeout(t);
  }, [showOnboarding, isPro, positiveActionCount, paywallPromptShownAt, markPaywallPromptShown]);

  async function finishOnboarding() {
    // Prompt ATT now — user has just seen the value, this is the natural
    // moment per Apple's guidance. Then log the tutorial-completion funnel
    // event before transitioning to the main app.
    await maybePromptATT();
    logTutorialComplete();
    await AsyncStorage.setItem(ONBOARDING_KEY, 'done').catch(() => {});
    setShowOnboarding(false);
  }

  // Wait until we know whether to show onboarding AND fonts + theme have loaded
  if (showOnboarding === null || !fontsLoaded || !themeReady) return null;

  return (
    <GestureHandlerRootView style={[styles.root, { backgroundColor: COLORS.bg }]}>
      <StatusBar style={themeName === 'light' ? 'dark' : 'light'} />
      {showOnboarding ? (
        <Onboarding onDone={finishOnboarding} />
      ) : (
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: COLORS.bg } }}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen
            name="paywall"
            options={{
              presentation: 'modal',
              animation: 'slide_from_bottom',
            }}
          />
        </Stack>
      )}
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
