import { Platform } from 'react-native';
import { Audio, InterruptionModeIOS, InterruptionModeAndroid } from 'expo-av';

// The one audio-mode config for the whole app. It used to be spelled out
// inline in three places (root layout, audio engine, metronome) with slight
// differences — and none of them set interruptionModeIOS, silently relying
// on the expo-av default. Centralized so every re-assert applies the same
// session category and options.
//
// MixWithOthers, deliberately: Hear Scale over the user's own music should
// layer on top of it, not stop it. DoNotMix would make our session
// "primary" and pause Spotify every time a note plays.
export const AUDIO_MODE = {
  playsInSilentModeIOS: true,
  allowsRecordingIOS: false,
  staysActiveInBackground: false,
  interruptionModeIOS: InterruptionModeIOS.MixWithOthers,
  shouldDuckAndroid: true,
  interruptionModeAndroid: InterruptionModeAndroid.DuckOthers,
  playThroughEarpieceAndroid: false,
} as const;

// react-native-audio-api (the metronome's engine) shares the one
// AVAudioSession with expo-av and manages it on its own. Left at its
// defaults it re-configures the session as Playback with no options every
// time its engine starts: that drops MixWithOthers, so the metronome paused
// the user's music, and from then on any other app starting audio
// interrupted us. Give it the same category and options as AUDIO_MODE so
// the two libraries never pull the session in different directions.
//
// Lazy require + try/catch: the native module only exists in builds made
// after it was added.
let audioManager: any;
function getAudioManager(): any {
  if (audioManager !== undefined) return audioManager;
  audioManager = null;
  if (Platform.OS !== 'ios') return audioManager;
  try {
    audioManager = require('react-native-audio-api').AudioManager ?? null;
    audioManager?.setAudioSessionOptions({
      iosCategory: 'playback',
      iosMode: 'default',
      iosOptions: ['mixWithOthers'],
    });
  } catch (e) {
    audioManager = null;
    if (__DEV__) console.warn('[audio] audio-api session manager unavailable', e);
  }
  return audioManager;
}

/**
 * (Re)assert the audio session. Safe to call often.
 *
 * Audio.setAudioModeAsync alone does not do this. expo-av caches the
 * category it last set and whether it believes the session is active, and
 * skips the native calls when nothing changed on its side. After a real
 * interruption (a call, Siri, an alarm, another app taking audio) iOS has
 * deactivated the session, but expo-av still has it down as active and
 * never calls setActive again for the life of the process — every later
 * playAsync() resolves and plays into a dead session until the app is
 * relaunched.
 *
 * The audio-api session manager watches interruptions and knows when the
 * session went inactive, so its activate call is the one that really
 * reaches AVAudioSession. When it believes the session is already active it
 * returns without touching anything.
 *
 * Returns false when iOS refuses (e.g. during a phone call) so callers can
 * decide whether to retry; never throws.
 */
export async function ensureAudioSession(): Promise<boolean> {
  const manager = getAudioManager();
  let ok = true;
  try {
    await Audio.setAudioModeAsync(AUDIO_MODE);
  } catch (e) {
    ok = false;
    if (__DEV__) console.warn('[audio] setAudioModeAsync failed', e);
  }
  if (manager) {
    try {
      await manager.setAudioSessionActivity(true);
    } catch (e) {
      ok = false;
      if (__DEV__) console.warn('[audio] session activation failed', e);
    }
  }
  return ok;
}
