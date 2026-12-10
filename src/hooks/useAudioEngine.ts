import { useEffect, useRef, useCallback } from 'react';
import { AppState, Platform } from 'react-native';
import { Audio } from 'expo-av';
import { Sound } from 'expo-av/build/Audio';
import { Asset } from 'expo-asset';
import { ensureAudioSession } from '../utils/audioSession';
import { trackOncePerSession } from '../utils/track';
// Android-only low-latency polyphonic playback via SoundPool. The functions
// no-op on iOS (the module isn't loaded there) so it's safe to call from
// shared code paths — we still gate at the useEffect / playMidi level to
// avoid pointless work. See modules/fretionary-sound-pool/ for the native
// Kotlin implementation and the "why" comment at the top of that file.
import {
  loadSound as soundPoolLoad,
  playSound as soundPoolPlay,
  stopAllSounds as soundPoolStopAll,
} from '../../modules/fretionary-sound-pool/src/FretionarySoundPoolModule';

// ── String open-string MIDI notes (standard tuning) ──────────────────────────
// String 0 = low E = MIDI 40, String 5 = high e = MIDI 64
const OPEN_MIDI: number[] = [40, 45, 50, 55, 59, 64];

// ── Map MIDI note → filename ──────────────────────────────────────────────────
// Files use: C D Db E Eb F Gb G Ab A Bb B + octave
const NOTE_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

function midiToFilename(midi: number): string {
  const noteClass = midi % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[noteClass]}${octave}`;
}

// Preload only the guitar range: E2 (MIDI 40) to E5 (MIDI 64) + a few above
const GUITAR_MIDI_MIN = 40; // E2 — low E open
const GUITAR_MIDI_MAX = 76; // E5 — high e at fret 12

// Build the require map statically — Metro bundler needs static requires
const AUDIO_FILES: Record<string, any> = {
  'A0':  require('../../assets/audio/A0.mp3'),
  'A1':  require('../../assets/audio/A1.mp3'),
  'A2':  require('../../assets/audio/A2.mp3'),
  'A3':  require('../../assets/audio/A3.mp3'),
  'A4':  require('../../assets/audio/A4.mp3'),
  'A5':  require('../../assets/audio/A5.mp3'),
  'A6':  require('../../assets/audio/A6.mp3'),
  'Ab1': require('../../assets/audio/Ab1.mp3'),
  'Ab2': require('../../assets/audio/Ab2.mp3'),
  'Ab3': require('../../assets/audio/Ab3.mp3'),
  'Ab4': require('../../assets/audio/Ab4.mp3'),
  'Ab5': require('../../assets/audio/Ab5.mp3'),
  'Ab6': require('../../assets/audio/Ab6.mp3'),
  'B1':  require('../../assets/audio/B1.mp3'),
  'B2':  require('../../assets/audio/B2.mp3'),
  'B3':  require('../../assets/audio/B3.mp3'),
  'B4':  require('../../assets/audio/B4.mp3'),
  'B5':  require('../../assets/audio/B5.mp3'),
  'B6':  require('../../assets/audio/B6.mp3'),
  'Bb1': require('../../assets/audio/Bb1.mp3'),
  'Bb2': require('../../assets/audio/Bb2.mp3'),
  'Bb3': require('../../assets/audio/Bb3.mp3'),
  'Bb4': require('../../assets/audio/Bb4.mp3'),
  'Bb5': require('../../assets/audio/Bb5.mp3'),
  'Bb6': require('../../assets/audio/Bb6.mp3'),
  'C2':  require('../../assets/audio/C2.mp3'),
  'C3':  require('../../assets/audio/C3.mp3'),
  'C4':  require('../../assets/audio/C4.mp3'),
  'C5':  require('../../assets/audio/C5.mp3'),
  'C6':  require('../../assets/audio/C6.mp3'),
  'D2':  require('../../assets/audio/D2.mp3'),
  'D3':  require('../../assets/audio/D3.mp3'),
  'D4':  require('../../assets/audio/D4.mp3'),
  'D5':  require('../../assets/audio/D5.mp3'),
  'D6':  require('../../assets/audio/D6.mp3'),
  'Db2': require('../../assets/audio/Db2.mp3'),
  'Db3': require('../../assets/audio/Db3.mp3'),
  'Db4': require('../../assets/audio/Db4.mp3'),
  'Db5': require('../../assets/audio/Db5.mp3'),
  'Db6': require('../../assets/audio/Db6.mp3'),
  'E2':  require('../../assets/audio/E2.mp3'),
  'E3':  require('../../assets/audio/E3.mp3'),
  'E4':  require('../../assets/audio/E4.mp3'),
  'E5':  require('../../assets/audio/E5.mp3'),
  'E6':  require('../../assets/audio/E6.mp3'),
  'Eb2': require('../../assets/audio/Eb2.mp3'),
  'Eb3': require('../../assets/audio/Eb3.mp3'),
  'Eb4': require('../../assets/audio/Eb4.mp3'),
  'Eb5': require('../../assets/audio/Eb5.mp3'),
  'Eb6': require('../../assets/audio/Eb6.mp3'),
  'F2':  require('../../assets/audio/F2.mp3'),
  'F3':  require('../../assets/audio/F3.mp3'),
  'F4':  require('../../assets/audio/F4.mp3'),
  'F5':  require('../../assets/audio/F5.mp3'),
  'F6':  require('../../assets/audio/F6.mp3'),
  'G2':  require('../../assets/audio/G2.mp3'),
  'G3':  require('../../assets/audio/G3.mp3'),
  'G4':  require('../../assets/audio/G4.mp3'),
  'G5':  require('../../assets/audio/G5.mp3'),
  'G6':  require('../../assets/audio/G6.mp3'),
  'Gb2': require('../../assets/audio/Gb2.mp3'),
  'Gb3': require('../../assets/audio/Gb3.mp3'),
  'Gb4': require('../../assets/audio/Gb4.mp3'),
  'Gb5': require('../../assets/audio/Gb5.mp3'),
  'Gb6': require('../../assets/audio/Gb6.mp3'),
};

export function fretToMidi(stringIdx: number, fret: number): number {
  return OPEN_MIDI[stringIdx] + fret;
}

// Convert a ChordVoicing frets array to MIDI notes
// frets[0]=low E string, frets[5]=high e string
export function fretstToMidiNotes(frets: (number | null)[]): number[] {
  const notes: number[] = [];
  for (let s = 0; s < 6; s++) {
    const f = frets[s];
    if (f !== null && f >= 0) {
      notes.push(fretToMidi(s, f));
    }
  }
  return notes;
}

// ── Shared engine ────────────────────────────────────────────────────────────
// One sample set for the whole app. The engine used to live inside the hook,
// so each screen that called useAudioEngine (Fretboard, Chords, Progressions)
// loaded its own copy: 3 x 73 AVPlayers on iOS, and the same samples three
// times over into the Android SoundPool. That is a lot to ask of the system
// media server, which every app on the phone shares, and a load that failed
// under that pressure was swallowed and left the note silent. The tabs stay
// mounted for the life of the app, so the engine is never unloaded.

// iOS: expo-av Sound per audio file. Android plays through SoundPool.
let iosSounds: Record<string, Sound> = {};
const iosPending: Record<string, Promise<Sound | null>> = {};
let loadPromise: Promise<void> | null = null;

// iOS session upkeep. The session is re-asserted (see ensureAudioSession)
// on the first note after launch, after every return to the foreground, at
// the start of each Hear-scale / chord run, and after an idle gap — an
// interruption that never backgrounds the app (an alarm, a Siri request)
// still kills the session. Notes that arrive while a re-assert is in flight
// wait for the same one, so a strum stays in order.
const IDLE_REASSERT_MS = 15_000;
let sessionDirty = true;
let sessionPromise: Promise<unknown> | null = null;
let lastPlayAt = 0;
let appStateWatched = false;

// Watchdog. A player can die without any error reaching JS: after the system
// media server restarts, every AVPlayer is dead and expo-av only sets a flag.
// playAsync() still resolves. So the first note of each burst is checked a
// moment later, and if it never started the whole set is rebuilt.
const PROBE_DELAY_MS = 350;
const REBUILD_MIN_GAP_MS = 30_000;
let probeNext = true;
let lastRebuildAt = 0;
const playSeq: Record<string, number> = {};

function reportAudioProblem(kind: string, error?: unknown) {
  if (__DEV__) console.warn('[audio]', kind, error ?? '');
  trackOncePerSession(`audio_${kind}`, {
    platform: Platform.OS,
    message: error instanceof Error ? error.message.slice(0, 120) : null,
  });
}

function loadIosSound(name: string): Promise<Sound | null> {
  const ready = iosSounds[name];
  if (ready) return Promise.resolve(ready);
  if (!AUDIO_FILES[name]) return Promise.resolve(null);
  // A failed load isn't remembered, so the next play of this note tries again.
  return iosPending[name] ??= Audio.Sound.createAsync(
    AUDIO_FILES[name],
    { shouldPlay: false, volume: 1.0, progressUpdateIntervalMillis: 100 },
  )
    .then(({ sound }) => { iosSounds[name] = sound; return sound as Sound | null; })
    .catch(e => { reportAudioProblem('load_failed', e); return null; })
    .finally(() => { delete iosPending[name]; });
}

async function loadAllSounds() {
  if (Platform.OS === 'android') {
    // Android path: load every sample into the native SoundPool. Expo
    // asset() returns a require()-handle that needs to be materialized to
    // a local file path before SoundPool can decode it — that's what
    // downloadAsync does (it's a misleading name: for bundled assets it
    // just copies them into cache, no network involved). We fire all the
    // loads in parallel: downloadAsync calls are independent file copies,
    // and SoundPool's native load() enqueues to its own decode thread
    // and immediately returns a soundId — the wait happens entirely on
    // the OnLoadComplete callback so parallel JS calls aren't blocking
    // each other.
    await Promise.all(
      Object.entries(AUDIO_FILES).map(async ([name, src]) => {
        try {
          const asset = Asset.fromModule(src);
          await asset.downloadAsync();
          if (asset.localUri) {
            await soundPoolLoad(name, asset.localUri);
          }
        } catch {
          // skip missing files silently
        }
      }),
    );
    return;
  }

  // iOS path. AVPlayer handles polyphony cleanly so expo-av stays.
  await ensureAudioSession();

  // Small delay to let audio session fully activate on iPad
  await new Promise(resolve => setTimeout(resolve, 100));

  // Load in small batches to avoid overwhelming iPad audio session
  const names = Object.keys(AUDIO_FILES);
  const BATCH_SIZE = 10;
  for (let i = 0; i < names.length; i += BATCH_SIZE) {
    await Promise.all(names.slice(i, i + BATCH_SIZE).map(loadIosSound));
  }
}

function startEngine() {
  loadPromise ??= loadAllSounds().catch(e => reportAudioProblem('load_failed', e));
  if (Platform.OS === 'ios' && !appStateWatched) {
    appStateWatched = true;
    AppState.addEventListener('change', state => {
      if (state === 'active') sessionDirty = true;
    });
  }
}

// Throw the iOS players away and load fresh ones. Notes played meanwhile
// load their own sample on demand.
function rebuildIosEngine(reason: string) {
  const now = Date.now();
  if (now - lastRebuildAt < REBUILD_MIN_GAP_MS) return;
  lastRebuildAt = now;
  reportAudioProblem('engine_rebuilt', new Error(reason));
  const old = Object.values(iosSounds);
  iosSounds = {};
  sessionDirty = true;
  old.forEach(s => { s.unloadAsync().catch(() => {}); });
  loadPromise = loadAllSounds().catch(e => reportAudioProblem('load_failed', e));
}

function probeIosSound(name: string, sound: Sound, seq: number) {
  setTimeout(async () => {
    // Replayed, replaced or backgrounded since: nothing to learn here.
    if (playSeq[name] !== seq || iosSounds[name] !== sound) return;
    if (AppState.currentState !== 'active') return;
    try {
      const st = await sound.getStatusAsync();
      if (st.isLoaded && (st.isPlaying || st.positionMillis > 0)) return;
    } catch {
      // fall through to the rebuild
    }
    if (playSeq[name] !== seq || AppState.currentState !== 'active') return;
    rebuildIosEngine('silent_player');
  }, PROBE_DELAY_MS);
}

async function playIosSound(name: string, isRetry = false): Promise<void> {
  const now = Date.now();
  if (sessionDirty || now - lastPlayAt > IDLE_REASSERT_MS) {
    sessionDirty = false;
    probeNext = true;
    sessionPromise = ensureAudioSession().finally(() => { sessionPromise = null; });
  }
  lastPlayAt = now;
  if (sessionPromise) await sessionPromise;

  // Not loaded yet (played during startup, or its load failed): load it now.
  const sound = await loadIosSound(name);
  if (!sound) return;

  const seq = (playSeq[name] = (playSeq[name] ?? 0) + 1);
  try {
    await sound.setPositionAsync(0);
    await sound.playAsync();
  } catch (e) {
    // The player or the session is in a bad state. Replace this player,
    // re-assert the session and try once more before giving up.
    if (iosSounds[name] === sound) delete iosSounds[name];
    sound.unloadAsync().catch(() => {});
    if (isRetry) {
      reportAudioProblem('play_failed', e);
      return;
    }
    sessionDirty = true;
    return playIosSound(name, true);
  }
  if (probeNext) {
    probeNext = false;
    probeIosSound(name, sound, seq);
  }
}

export function useAudioEngine() {
  const progressionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    startEngine();
    return () => {
      if (progressionTimerRef.current) clearTimeout(progressionTimerRef.current);
    };
  }, []);

  const playMidi = useCallback(async (midi: number) => {
    const name = midiToFilename(midi);

    if (Platform.OS === 'android') {
      // SoundPool.play is a single synchronous native call — no awaits, no
      // bridge round-trips waiting on state machines. It returns a streamId
      // and starts the sample on the audio thread immediately. Concurrent
      // calls just allocate fresh voices (up to maxStreams=16) so chord
      // strums and scale playback both work without serialization.
      soundPoolPlay(name);
      return;
    }

    await playIosSound(name);
  }, []);

  const playChord = useCallback(async (frets: (number | null)[]) => {
    const notes = fretstToMidiNotes(frets);
    // Re-arm the iOS session check so the first note of this run re-asserts
    // the session even if it went stale while we stayed foregrounded.
    if (Platform.OS === 'ios') sessionDirty = true;
    // Strum effect: slight delay between strings (low to high)
    await Promise.all(
      notes.map((midi, i) =>
        new Promise<void>(resolve => {
          setTimeout(() => { playMidi(midi).then(resolve); }, i * 18);
        })
      )
    );
  }, [playMidi]);

  const stopProgression = useCallback(() => {
    if (progressionTimerRef.current) {
      clearTimeout(progressionTimerRef.current);
      progressionTimerRef.current = null;
    }
    // Android: hard-stop every active SoundPool voice so tapping Stop gives
    // immediate silence. iOS keeps the natural ring-out — feels more musical
    // and matches what's been shipping.
    if (Platform.OS === 'android') {
      soundPoolStopAll();
    }
  }, []);

  // Play a sequence of chord fret arrays at a given BPM
  // onStep(index) called as each chord plays
  const playProgression = useCallback((
    chordFretsList: (number | null)[][],
    bpm: number,
    onStep: (index: number) => void,
    onFinish: () => void,
  ) => {
    stopProgression();
    const msPerBeat = (60 / bpm) * 1000 * 2; // 2 beats per chord
    let idx = 0;

    function step() {
      if (idx >= chordFretsList.length) {
        onFinish();
        return;
      }
      onStep(idx);
      playChord(chordFretsList[idx]);
      idx++;
      progressionTimerRef.current = setTimeout(step, msPerBeat);
    }
    step();
  }, [playChord, stopProgression]);

  // Play a sequence of single MIDI notes — used for scale playback. Shares
  // the same timer + stopProgression() with playProgression, so starting a
  // scale cleanly cancels a running progression and vice versa.
  const playScale = useCallback((
    midiNotes: number[],
    msPerNote: number,
    onStep: (index: number) => void,
    onFinish: () => void,
  ) => {
    stopProgression();
    // Re-arm the iOS session check so the first note of this run re-asserts
    // the session even if it went stale while we stayed foregrounded.
    if (Platform.OS === 'ios') sessionDirty = true;
    let idx = 0;

    function step() {
      if (idx >= midiNotes.length) {
        onFinish();
        return;
      }
      onStep(idx);
      // SoundPool on Android and AVPlayer on iOS both handle the polyphony
      // here natively — no more stopPrevious workaround needed.
      playMidi(midiNotes[idx]);
      idx++;
      progressionTimerRef.current = setTimeout(step, msPerNote);
    }
    step();
  }, [playMidi, stopProgression]);

  return { playMidi, playChord, playProgression, playScale, stopProgression };
}
