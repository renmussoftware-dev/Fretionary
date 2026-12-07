/**
 * Product analytics: what people do in the app, sent to PostHog.
 *
 * Separate from analytics.ts on purpose. That file is ad attribution (the
 * Meta SDK and the ATT prompt); this one is usage, tied to an anonymous
 * install ID and never used for cross-app tracking.
 *
 * Rules the rest of the app can rely on:
 *  - track() is fire-and-forget and safe to call anywhere, including from
 *    the store. It never throws.
 *  - Nothing is sent until the store has loaded and said whether the user
 *    shares usage data (setUsageDataEnabled). Calls made before that wait in
 *    a short queue; if the answer is no they are dropped.
 *  - With no project key in app.json (extra.posthogKey), or in a dev build,
 *    nothing is sent at all.
 *
 * This file must not import the store: the store imports it.
 */
import Constants from 'expo-constants';

type PostHogClient = import('posthog-react-native').default;

export type TrackProps = Record<string, string | number | boolean | null>;

const extra = (Constants.expoConfig?.extra ?? {}) as { posthogKey?: string; posthogHost?: string };
const KEY = extra.posthogKey ?? '';
const HOST = extra.posthogHost || 'https://us.i.posthog.com';

const QUEUE_MAX = 50;

// null until the store has hydrated and reported the user's choice.
let enabled: boolean | null = null;
let queue: Array<(c: PostHogClient) => void> = [];
let client: PostHogClient | null | undefined;
let context: TrackProps = {};

function getClient(): PostHogClient | null {
  if (client === undefined) {
    client = null;
    if (KEY && !__DEV__) {
      try {
        // Lazy require, like the app's other optional modules, so a problem
        // loading the SDK can never take the app down with it.
        const PostHog = require('posthog-react-native').default as typeof import('posthog-react-native').default;
        client = new PostHog(KEY, {
          host: HOST,
          // "Application Installed / Updated / Opened", for retention.
          captureAppLifecycleEvents: true,
          // Events only: no feature flags, surveys or session replay.
          preloadFeatureFlags: false,
          disableSurveys: true,
        });
      } catch {
        client = null;
      }
    }
  }
  return client;
}

function run(fn: (c: PostHogClient) => void) {
  if (enabled === false) return;
  if (enabled === null) {
    if (queue.length < QUEUE_MAX) queue.push(fn);
    return;
  }
  const c = getClient();
  if (!c) return;
  try { fn(c); } catch {}
}

/**
 * The user's "share anonymous usage data" choice. Called by the store once
 * it has loaded, and again whenever the setting changes.
 */
export function setUsageDataEnabled(on: boolean) {
  const was = enabled;
  enabled = on;
  if (!on) {
    queue = [];
    // Only an already-running client needs telling; don't start one to stop it.
    if (client) { try { client.optOut().catch(() => {}); } catch {} }
    return;
  }
  const c = getClient();
  if (!c) { queue = []; return; }
  if (was === false) { try { c.optIn().catch(() => {}); } catch {} }
  const waiting = queue;
  queue = [];
  for (const fn of waiting) { try { fn(c); } catch {} }
}

/** Record that something happened. Event names are snake_case, past tense. */
export function track(event: string, props?: TrackProps) {
  if (__DEV__) console.log('[track]', event, props ?? '');
  // Read the context when the event happens, not when it is finally sent.
  const merged = { ...context, ...props };
  run(c => c.capture(event, merged));
}

const sentThisSession = new Set<string>();

/** Like track(), but at most once per app launch. For high-frequency actions. */
export function trackOncePerSession(event: string, props?: TrackProps) {
  if (sentThisSession.has(event)) return;
  sentThisSession.add(event);
  track(event, props);
}

/** A tab or screen came into view. */
export function trackScreen(name: string) {
  if (__DEV__) console.log('[track] screen', name);
  const merged = { ...context };
  run(c => { c.screen(name, merged).catch(() => {}); });
}

/**
 * Tie this install's events to its RevenueCat app user ID, so usage can be
 * joined to revenue. The ID is RevenueCat's anonymous one; no personal data.
 */
export function identifyUser(id: string) {
  run(c => c.identify(id));
}

/**
 * Properties attached to every later event, e.g. { is_pro: true }. Merged in
 * here rather than left to the SDK's register(), which did not put them on
 * events in the first release build.
 */
export function setTrackContext(props: TrackProps) {
  context = { ...context, ...props };
}
