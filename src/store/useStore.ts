import { useMemo } from 'react';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as StoreReview from 'expo-store-review';
import type { FretMap } from '../utils/diagramSvg';
import { track, setTrackContext, setUsageDataEnabled } from '../utils/track';
import type { PositionSystem } from '../utils/theory';
import { getTuning, tuningNoteClasses } from '../constants/tunings';
import type { CagedLayer, CagedTonality } from '../constants/music';

const DAY_MS = 24 * 60 * 60 * 1000;
const REVIEW_MIN_ACTIONS = 3;
const REVIEW_MIN_DAYS_INSTALLED = 2;
const REVIEW_MIN_DAYS_SINCE_LAST = 60;

/**
 * Threshold for the proactive paywall. When a non-Pro user has favorited
 * this many items (a genuine engagement signal), present the paywall once.
 * Reuses positiveActionCount — the same engagement counter that throttles the
 * App Store review prompt — because it correlates with users who've already
 * gotten value from the app and are likely to convert.
 */
export const PAYWALL_PROMPT_MIN_ACTIONS = 3;

// ── Streak helpers ──────────────────────────────────────────────────────────
// Date keys are local-time YYYY-MM-DD strings so day boundaries match the
// user's wall clock (a New Yorker and a Tokyoite both get credit at their
// own midnight, not UTC's). Compare strings == strings — no timezone math
// once you're in the YYYY-MM-DD format.

function dateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function todayKey(): string {
  return dateKey(new Date());
}

function daysAgoKey(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return dateKey(d);
}

function yesterdayKey(): string {
  return daysAgoKey(1);
}

// The streak as it stands right now. currentStreak is only rewritten when
// the user practices, so after a missed day the stored number is stale: the
// streak is alive only if the last practice was today or yesterday.
export function liveStreak(s: { currentStreak: number; lastActivityDate: string | null }): number {
  return s.lastActivityDate === todayKey() || s.lastActivityDate === yesterdayKey()
    ? s.currentStreak
    : 0;
}

export function practicedToday(s: { lastActivityDate: string | null }): boolean {
  return s.lastActivityDate === todayKey();
}

export interface PracticeDay { key: string; label: string; active: boolean; isToday: boolean }

const WEEKDAY_INITIALS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

// The last `count` days, oldest first, for the week strip on Progress. A day
// is active if it is in the practice log, or falls inside the run of days
// the current streak covers (which is all that's known about days before
// the log existed).
export function recentPracticeDays(
  s: { activityDates: string[]; currentStreak: number; lastActivityDate: string | null },
  count = 7,
): PracticeDay[] {
  const active = new Set(s.activityDates);
  if (s.lastActivityDate) {
    const [y, m, d] = s.lastActivityDate.split('-').map(Number);
    for (let i = 0; i < s.currentStreak && i < 60; i++) {
      active.add(dateKey(new Date(y, m - 1, d - i)));
    }
  }
  const days: PracticeDay[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const date = new Date();
    date.setDate(date.getDate() - i);
    const key = dateKey(date);
    days.push({ key, label: WEEKDAY_INITIALS[date.getDay()], active: active.has(key), isToday: i === 0 });
  }
  return days;
}

const ACTIVITY_LOG_MAX = 60;

export type AppMode = 'scales' | 'chords' | 'caged' | 'custom';
export type LabelMode = 'name' | 'degree' | 'interval' | 'none';
// What the Progressions tab prints on its neck and chord shapes.
export type ChordLabelMode = Extract<LabelMode, 'name' | 'interval'>;
export type ScalePlaybackSpeed = 'slow' | 'normal' | 'fast';
export interface TriadHighlight {
  notes: number[];                 // [root, third, fifth] pitch classes
  roleLabels: boolean;             // label + color tones as R / 3 / 5
  stringSet: number | null;        // top string of a 3-string set (0 = high e); null = whole neck
  inversion: 0 | 1 | 2 | null;     // only with stringSet; null = all inversions
}

export type LabelSize = 'sm' | 'md' | 'lg';
// A tab onboarding asks the app to open on instead of the Fretboard.
export type LandingTab = 'chords' | 'practice' | null;
export type FretRange = 'all' | 'open' | 'low' | 'mid' | 'high' | 'extended';

// Inclusive start/end frets for each FretRange preset. Centralized here so
// Fretboard.tsx and the UI picker stay in sync. Beyond raw range, anything
// outside [start, end] is hidden entirely (frets, notes, inlays) and the
// remaining range fills the available width so the user can actually focus.
//
// Default is 15 frets ('all') — the standard "acoustic-to-electric" neck
// that fits phone screens without crowding. The extended 2-octave 24-fret
// range is available as its own preset for users who play modern electrics
// (Ibanez, PRS, etc.) or who want to see the full upper-fret neighborhood.
export const FRET_RANGES: Record<FretRange, { start: number; end: number; label: string }> = {
  all:      { start: 0,  end: 15, label: 'All' },
  open:     { start: 0,  end: 5,  label: '0–5' },
  low:      { start: 0,  end: 7,  label: '0–7' },
  mid:      { start: 5,  end: 12, label: '5–12' },
  high:     { start: 12, end: 15, label: '12+' },
  extended: { start: 0,  end: 24, label: '24' },
};

// Per-step delay (ms) for scale playback. Slow is for students who want
// to track each highlighted note; fast is for fluent practice. Normal
// matches the original hardcoded value, so existing users hear no change.
export const SCALE_SPEED_MS: Record<ScalePlaybackSpeed, number> = {
  slow:   500,
  normal: 280,
  fast:   150,
};

export interface CustomChord { root: number; chordType: string }

// 'custom' is a progression the user built in the Custom tab and saved under
// a name. It lives in favorites so the Saved sheet lists it beside hearted
// chords and scales; root is its first chord's, for the shared shape.
export type SavedItem =
  | { kind: 'scale';       root: number; scaleKey: string;     addedAt: number }
  | { kind: 'chord';       root: number; chordKey: string;     addedAt: number }
  | { kind: 'progression'; root: number; progName: string;     addedAt: number }
  | { kind: 'custom';      root: number; id: string; name: string; chords: CustomChord[]; addedAt: number };

// Distributive Omit so the discriminated union survives the omission of `addedAt`.
type DistributiveOmit<T, K extends keyof any> = T extends any ? Omit<T, K> : never;
export type SavedItemInput = DistributiveOmit<SavedItem, 'addedAt'>;

const RECENTS_MAX = 20;

// Per-exercise practice record. Exercises are self-reported (the app can't
// hear the guitar), so the number that tracks progress is the fastest tempo
// the user has marked as clean, not a score.
export interface ExerciseStat {
  completions: number;
  totalSec: number;
  bestBpm: number | null;   // fastest tempo marked "felt clean"
  nextBpm: number;          // tempo the player opens at next time
}

// Per-drill record, keyed "mode:difficulty". Best is the most correct
// answers, ties broken by the faster time (timed rounds can end early, so
// a raw percentage would rank 1/1 above 15/20).
export interface DrillStat {
  plays: number;
  bestCorrect: number;
  bestTotal: number;
  bestMs: number;
  recent: number[];   // accuracy % of the last few rounds, oldest first
}

const DRILL_RECENT_MAX = 10;

export function drillKey(mode: string, difficulty: string): string {
  return `${mode}:${difficulty}`;
}

// How far the player nudges the tempo up after a clean run.
export const CLEAN_BPM_STEP = 4;

// Highest fret a tapped Identify position can live on (the 24-fret range).
const CUSTOM_MAX_FRET = 24;

// Pitch class (0-11) of a "string:fret" Identify cell under the given tuning.
export function cellPitch(key: string, noteClasses: number[]): number {
  const [s, f] = key.split(':').map(Number);
  return (noteClasses[s] + f) % 12;
}

// Every pitch class selected in Identify mode — pill picks plus the pitches
// of individually tapped positions — sorted and de-duplicated. This is what
// the chord/interval identifier and the info panel read.
export function identifyPitchClasses(
  customNotes: number[], customCells: string[], noteClasses: number[],
): number[] {
  const set = new Set(customNotes);
  for (const k of customCells) set.add(cellPitch(k, noteClasses));
  return Array.from(set).sort((a, b) => a - b);
}

// Hook form of identifyPitchClasses, bound to the active tuning.
export function useIdentifyNotes(): number[] {
  const customNotes = useStore(s => s.customNotes);
  const customCells = useStore(s => s.customCells);
  const tuningId = useStore(s => s.tuningId);
  return useMemo(
    () => identifyPitchClasses(customNotes, customCells, tuningNoteClasses(getTuning(tuningId))),
    [customNotes, customCells, tuningId],
  );
}

function itemKey(it: SavedItemInput): string {
  switch (it.kind) {
    case 'scale':       return `s:${it.root}:${it.scaleKey}`;
    case 'chord':       return `c:${it.root}:${it.chordKey}`;
    case 'progression': return `p:${it.root}:${it.progName}`;
    case 'custom':      return `u:${it.id}`;
  }
}

interface AppState {
  root: number;
  scaleKey: string;
  chordKey: string;
  mode: AppMode;
  labelMode: LabelMode;
  // Progressions tab labels. Separate from labelMode, whose 'degree' and
  // 'none' options don't apply there. Persisted.
  progLabelMode: ChordLabelMode;
  activePosition: number | null;
  // Scale positions as standard boxes or 3 notes per string. Persisted.
  positionSystem: PositionSystem;
  setPositionSystem: (system: PositionSystem) => void;
  activeCaged: string | null;
  // CAGED tab: major or minor shapes, and which notes ride on them.
  cagedTonality: CagedTonality;
  cagedLayer: CagedLayer;
  showAllFrets: boolean;
  isPro: boolean;
  tuningId: string;
  // Identify mode has two kinds of selection. customNotes are pitch classes
  // picked from the note pills — every instance lights up across the neck.
  // customCells are individual "string:fret" positions tapped on the
  // fretboard — only that one spot lights up, so the user can fill in the
  // neck themselves (note memorization) or build a specific voicing.
  // Identification runs on the union of both.
  customNotes: number[];
  customCells: string[];

  favorites: SavedItem[];
  recents: SavedItem[];

  // Review-prompt state — persisted, used to throttle the system rating dialog
  // so we only ask after the user has been actively engaged for a while.
  installedAt: number;          // ms epoch; 0 until first lazy init
  positiveActionCount: number;
  lastPromptedAt: number | null;
  recordPositiveAction: () => void;

  // Proactive paywall state — persisted, single-shot per install. Set when
  // the proactive paywall has been presented so we never present it twice.
  // The trigger lives in app/_layout.tsx; this just persists the flag.
  paywallPromptShownAt: number | null;
  markPaywallPromptShown: () => void;

  // Streak state — counts consecutive days of practice. lastActivityDate
  // is a local-time YYYY-MM-DD string so we compare days, not timestamps
  // (a 7am session followed by an 11pm one on the same day is still one day).
  // Driven by recordActivity(), which the practice recorders below call:
  // playing a scale, chord or progression, or finishing a drill or exercise.
  // Opening the app is not practice. Read the streak through liveStreak().
  lastActivityDate: string | null;
  currentStreak: number;
  longestStreak: number;
  // Days practiced, as YYYY-MM-DD keys, newest last, capped.
  activityDates: string[];
  recordActivity: () => void;

  // Tap-to-answer drill records.
  drillStats: Record<string, DrillStat>;
  recordDrillResult: (key: string, result: { correct: number; total: number; elapsedMs: number }) => void;

  // Daily practice reminder (a local notification). Persisted.
  reminderEnabled: boolean;
  reminderHour: number;   // 0-23, local time
  setReminderEnabled: (on: boolean) => void;
  setReminderHour: (hour: number) => void;

  // Practice progress — arrays of scale/chord/progression keys the user has
  // actively engaged with (played the audio for, not just viewed). Powers
  // the Progress screen in Tools. Idempotent recorders — adding an item
  // that's already in the list is a no-op, so it's safe to call from every
  // playback trigger without dedupe logic at the call site.
  scalesExplored: string[];
  chordsLearned: string[];
  progressionsPlayed: string[];
  recordScaleExplored: (scaleKey: string) => void;
  recordChordLearned: (chordKey: string) => void;
  recordProgressionPlayed: (name: string) => void;

  // Practice → Exercises. exerciseStats is keyed by exercise id.
  // exerciseSession tracks which of today's guided-session exercises are
  // done; `date` is a local YYYY-MM-DD key and a stale date means nothing
  // is done yet today.
  exerciseStats: Record<string, ExerciseStat>;
  exerciseSession: { date: string; done: string[] };
  recordExerciseDone: (
    id: string,
    result: { bpm: number; seconds: number; clean: boolean; inSession: boolean },
  ) => void;

  // Transient pitch class (0-11) of the currently-playing note during scale
  // playback. The Fretboard reads this to render an extra glow + larger dot
  // on every matching position. null when nothing is playing. Not persisted —
  // resets to null on app launch.
  playbackHighlight: number | null;
  setPlaybackHighlight: (pitchClass: number | null) => void;

  // Transient: the scale triad the Fretboard should pulse (Scales mode
  // "Triads" control). null when off. Not persisted.
  triadHighlight: TriadHighlight | null;
  setTriadHighlight: (triad: TriadHighlight | null) => void;

  // User-selected playback speed for the scale Play button. Persisted —
  // sticks across launches the way the user's tuning/labels do.
  scalePlaybackSpeed: ScalePlaybackSpeed;
  setScalePlaybackSpeed: (speed: ScalePlaybackSpeed) => void;

  // Note-label readability + neck range. Both persisted. The 'sm' preset
  // matches the old baseline so existing users don't see a surprise jump
  // in label size unless they opt in; 'md' is the new default for fresh
  // installs (slightly bigger + brighter scale-tone text).
  labelSize: LabelSize;
  setLabelSize: (size: LabelSize) => void;
  fretRange: FretRange;
  setFretRange: (range: FretRange) => void;

  // Transient: set by the Saved sheet so a tab screen can apply its local
  // selection on next render. The screen clears it after consuming.
  pendingNav: SavedItem | null;
  setPendingNav: (item: SavedItem | null) => void;

  // Transient: set by onboarding, consumed once by the tab layout, which
  // navigates there and clears it.
  landingTab: LandingTab;
  setLandingTab: (tab: LandingTab) => void;

  // Persisted: true once the user has tapped a note on the neck, which
  // retires the "tap any note to hear it" hint for good.
  tapHintSeen: boolean;
  // Left-handed player: every neck diagram is mirrored (nut on the right,
  // chord boxes with the low E on the right). Persisted.
  leftHanded: boolean;
  setLeftHanded: (on: boolean) => void;
  // Whether anonymous usage events are sent (utils/track.ts). Persisted.
  shareUsageData: boolean;
  setShareUsageData: (on: boolean) => void;
  markTapHintSeen: () => void;

  setRoot: (r: number) => void;
  setScaleKey: (k: string) => void;
  setChordKey: (k: string) => void;
  setMode: (m: AppMode) => void;
  setLabelMode: (l: LabelMode) => void;
  setProgLabelMode: (l: ChordLabelMode) => void;
  setActivePosition: (p: number | null) => void;
  setActiveCaged: (c: string | null) => void;
  setCagedTonality: (t: CagedTonality) => void;
  setCagedLayer: (l: CagedLayer) => void;
  setShowAllFrets: (v: boolean) => void;
  setIsPro: (v: boolean) => void;
  setTuningId: (id: string) => void;
  toggleCustomNote: (n: number) => void;
  toggleCustomCell: (string: number, fret: number, noteClasses: number[]) => void;
  clearCustomNotes: () => void;
  setCustomNotes: (notes: number[]) => void;

  toggleFavorite: (item: SavedItemInput) => void;
  // Upsert a saved custom progression by id — re-saving after an edit
  // replaces it (and moves it to the top) instead of adding a copy.
  saveCustomProgression: (item: Extract<SavedItemInput, { kind: 'custom' }>) => void;
  isFavorite: (item: SavedItemInput) => boolean;
  addRecent: (item: SavedItemInput) => void;
  clearRecents: () => void;

  // Custom fretboard maps (the Maps builder in Tools). Persisted. saveMap
  // upserts by id so "save again" updates in place instead of duplicating.
  savedMaps: FretMap[];
  saveMap: (map: FretMap) => void;
  deleteMap: (id: string) => void;
}

export const useStore = create<AppState>()(
  persist(
    (set, get) => ({
      root: 0,
      scaleKey: 'Major',
      chordKey: 'Major',
      mode: 'scales',
      labelMode: 'name',
      progLabelMode: 'name',
      activePosition: null,
      positionSystem: 'standard',
      activeCaged: null,
      cagedTonality: 'major',
      cagedLayer: 'scale',
      showAllFrets: false,
      isPro: false,
      tuningId: 'standard',
      customNotes: [],
      customCells: [],

      favorites: [],
      recents: [],
      installedAt: 0,
      positiveActionCount: 0,
      lastPromptedAt: null,
      paywallPromptShownAt: null,
      lastActivityDate: null,
      currentStreak: 0,
      longestStreak: 0,
      activityDates: [],
      drillStats: {},
      reminderEnabled: true,
      reminderHour: 18,
      scalesExplored: [],
      chordsLearned: [],
      progressionsPlayed: [],
      exerciseStats: {},
      exerciseSession: { date: '', done: [] },
      playbackHighlight: null,
      triadHighlight: null,
      scalePlaybackSpeed: 'normal',
      labelSize: 'md',
      fretRange: 'all',
      pendingNav: null,
      landingTab: null,
      tapHintSeen: false,
      leftHanded: false,
      setLeftHanded: (leftHanded) => {
        if (leftHanded !== get().leftHanded) track('left_handed_changed', { left_handed: leftHanded });
        set({ leftHanded });
      },
      shareUsageData: true,
      setShareUsageData: (shareUsageData) => set({ shareUsageData }),

      setPendingNav: (pendingNav) => set({ pendingNav }),
      setLandingTab: (landingTab) => set({ landingTab }),
      markTapHintSeen: () => { if (!get().tapHintSeen) set({ tapHintSeen: true }); },

      markPaywallPromptShown: () => set({ paywallPromptShownAt: Date.now() }),

      setPlaybackHighlight: (playbackHighlight) => set({ playbackHighlight }),
      setTriadHighlight: (triadHighlight) => set({ triadHighlight }),

      setScalePlaybackSpeed: (scalePlaybackSpeed) => set({ scalePlaybackSpeed }),
      setLabelSize: (labelSize) => set({ labelSize }),
      setFretRange: (fretRange) => set({ fretRange }),

      recordActivity: () => {
        const today = todayKey();
        const state = get();
        if (state.lastActivityDate === today) return; // already counted today
        // Carry the streak forward if yesterday was active; otherwise reset to 1.
        const newStreak = state.lastActivityDate === yesterdayKey()
          ? state.currentStreak + 1
          : 1;
        const newLongest = Math.max(state.longestStreak, newStreak);
        set({
          lastActivityDate: today,
          currentStreak: newStreak,
          longestStreak: newLongest,
          activityDates: [...state.activityDates.filter(d => d !== today), today].slice(-ACTIVITY_LOG_MAX),
        });
        track('practice_day_recorded', { streak: newStreak, longest_streak: newLongest });
      },

      recordDrillResult: (key, { correct, total, elapsedMs }) => {
        const prev = get().drillStats[key];
        const better = !prev
          || correct > prev.bestCorrect
          || (correct === prev.bestCorrect && elapsedMs < prev.bestMs);
        const accuracy = total > 0 ? Math.round((correct / total) * 100) : 0;
        const stat: DrillStat = {
          plays: (prev?.plays ?? 0) + 1,
          bestCorrect: better ? correct : prev.bestCorrect,
          bestTotal: better ? total : prev.bestTotal,
          bestMs: better ? elapsedMs : prev.bestMs,
          recent: [...(prev?.recent ?? []), accuracy].slice(-DRILL_RECENT_MAX),
        };
        set({ drillStats: { ...get().drillStats, [key]: stat } });
        track('drill_finished', { drill: key, correct, total, accuracy, seconds: Math.round(elapsedMs / 1000), new_best: better && !!prev });
        get().recordActivity();
      },

      setReminderEnabled: (reminderEnabled) => {
        track('reminder_changed', { enabled: reminderEnabled, hour: get().reminderHour });
        set({ reminderEnabled });
      },
      setReminderHour: (reminderHour) => {
        track('reminder_changed', { enabled: get().reminderEnabled, hour: reminderHour });
        set({ reminderHour });
      },

      // Idempotent — arrays act as Sets, adding a duplicate is a no-op so
      // callers can safely fire on every play without dedupe.
      recordScaleExplored: (scaleKey) => {
        track('scale_played', { scale: scaleKey, tuning: get().tuningId });
        get().recordActivity();
        const list = get().scalesExplored;
        if (list.includes(scaleKey)) return;
        set({ scalesExplored: [...list, scaleKey] });
      },
      recordChordLearned: (chordKey) => {
        track('chord_played', { chord: chordKey });
        get().recordActivity();
        const list = get().chordsLearned;
        if (list.includes(chordKey)) return;
        set({ chordsLearned: [...list, chordKey] });
      },
      recordProgressionPlayed: (name) => {
        track('progression_played', { progression: name });
        get().recordActivity();
        const list = get().progressionsPlayed;
        if (list.includes(name)) return;
        set({ progressionsPlayed: [...list, name] });
      },

      recordExerciseDone: (id, { bpm, seconds, clean, inSession }) => {
        track('exercise_finished', { exercise: id, bpm, seconds: Math.round(seconds), clean, in_session: inSession });
        const state = get();
        const prev = state.exerciseStats[id];
        const stat: ExerciseStat = {
          completions: (prev?.completions ?? 0) + 1,
          totalSec: (prev?.totalSec ?? 0) + seconds,
          bestBpm: clean ? Math.max(prev?.bestBpm ?? 0, bpm) : prev?.bestBpm ?? null,
          nextBpm: clean ? bpm + CLEAN_BPM_STEP : bpm,
        };
        const today = todayKey();
        const doneToday = state.exerciseSession.date === today ? state.exerciseSession.done : [];
        set({
          exerciseStats: { ...state.exerciseStats, [id]: stat },
          exerciseSession: inSession && !doneToday.includes(id)
            ? { date: today, done: [...doneToday, id] }
            : { date: today, done: doneToday },
        });
        get().recordActivity();
      },

      recordPositiveAction: () => {
        const now = Date.now();
        const state = get();
        const installedAt = state.installedAt || now;
        if (state.installedAt === 0) set({ installedAt: now });
        const nextCount = state.positiveActionCount + 1;
        set({ positiveActionCount: nextCount });

        // Throttle: enough actions, enough time installed, enough time since last
        const enoughActions = nextCount >= REVIEW_MIN_ACTIONS;
        const enoughInstalled = (now - installedAt) >= REVIEW_MIN_DAYS_INSTALLED * DAY_MS;
        const enoughSinceLast =
          state.lastPromptedAt === null ||
          (now - state.lastPromptedAt) >= REVIEW_MIN_DAYS_SINCE_LAST * DAY_MS;
        if (!enoughActions || !enoughInstalled || !enoughSinceLast) return;

        // iOS still throttles globally to 3 prompts/year — this is best-effort.
        StoreReview.isAvailableAsync()
          .then(available => {
            if (!available) return;
            return StoreReview.requestReview();
          })
          .catch(() => {})
          .finally(() => {
            set({ lastPromptedAt: now });
          });
      },

      setRoot: (root) => set({ root }),
      // "Viewed" = picked to look at, whether or not it is ever played.
      setScaleKey: (scaleKey) => {
        if (scaleKey !== get().scaleKey) track('scale_viewed', { scale: scaleKey });
        set({ scaleKey, activePosition: null });
      },
      setChordKey: (chordKey) => {
        if (chordKey !== get().chordKey) track('chord_viewed', { chord: chordKey, screen: 'fretboard' });
        set({ chordKey });
      },
      setMode: (mode) => {
        if (mode !== get().mode) track('mode_changed', { mode });
        set({ mode, activePosition: null, activeCaged: null });
      },
      setLabelMode: (labelMode) => set({ labelMode }),
      setProgLabelMode: (progLabelMode) => set({ progLabelMode }),
      setActivePosition: (activePosition) => set({ activePosition }),
      // Position numbers mean different shapes in each system, so start over.
      setPositionSystem: (positionSystem) => set({ positionSystem, activePosition: null }),
      setActiveCaged: (activeCaged) => set({ activeCaged }),
      setCagedTonality: (cagedTonality) => set({ cagedTonality }),
      setCagedLayer: (cagedLayer) => set({ cagedLayer }),
      setShowAllFrets: (showAllFrets) => set({ showAllFrets }),
      setIsPro: (isPro) => {
        setTrackContext({ is_pro: isPro });
        set({ isPro });
      },
      setTuningId: (tuningId) => set({ tuningId }),

      // Pill tap. Removing a note clears it entirely — both the neck-wide
      // pill selection and any individually tapped positions of that pitch —
      // so the pill's "off" state always matches what's on the neck.
      toggleCustomNote: (n) => {
        const { customNotes, customCells, tuningId } = get();
        const noteClasses = tuningNoteClasses(getTuning(tuningId));
        const present = customNotes.includes(n)
          || customCells.some(k => cellPitch(k, noteClasses) === n);
        if (present) {
          set({
            customNotes: customNotes.filter(x => x !== n),
            customCells: customCells.filter(k => cellPitch(k, noteClasses) !== n),
          });
        } else {
          set({ customNotes: [...customNotes, n].sort((a, b) => a - b) });
        }
      },
      // Fretboard tap — toggles just this position. If the dot is showing
      // because its pitch was picked neck-wide via a pill, expand that pill
      // into individual positions minus this one, so tapping still removes
      // exactly the dot the user touched.
      toggleCustomCell: (string, fret, noteClasses) => {
        const { customNotes, customCells } = get();
        const key = `${string}:${fret}`;
        const pc = (noteClasses[string] + fret) % 12;
        if (customNotes.includes(pc)) {
          const expanded: string[] = [];
          for (let s = 0; s < noteClasses.length; s++) {
            for (let f = 0; f <= CUSTOM_MAX_FRET; f++) {
              if ((noteClasses[s] + f) % 12 === pc && !(s === string && f === fret)) {
                expanded.push(`${s}:${f}`);
              }
            }
          }
          set({
            customNotes: customNotes.filter(x => x !== pc),
            customCells: Array.from(new Set([...customCells, ...expanded])),
          });
          return;
        }
        set({
          customCells: customCells.includes(key)
            ? customCells.filter(k => k !== key)
            : [...customCells, key],
        });
      },
      clearCustomNotes: () => set({ customNotes: [], customCells: [] }),
      setCustomNotes: (customNotes) => set({ customNotes }),

      toggleFavorite: (item) => {
        const k = itemKey(item);
        const current = get().favorites;
        const exists = current.some(f => itemKey(f) === k);
        if (exists) {
          set({ favorites: current.filter(f => itemKey(f) !== k) });
        } else {
          set({ favorites: [{ ...item, addedAt: Date.now() } as SavedItem, ...current] });
          track('favorite_added', { kind: item.kind });
          // Adding a favorite is a positive action. Un-hearting isn't.
          get().recordPositiveAction();
        }
      },

      saveCustomProgression: (item) => {
        const k = itemKey(item);
        const rest = get().favorites.filter(f => itemKey(f) !== k);
        set({ favorites: [{ ...item, addedAt: Date.now() }, ...rest] });
        get().recordPositiveAction();
      },

      isFavorite: (item) => {
        const k = itemKey(item);
        return get().favorites.some(f => itemKey(f) === k);
      },

      addRecent: (item) => {
        const k = itemKey(item);
        const filtered = get().recents.filter(r => itemKey(r) !== k);
        const next = [{ ...item, addedAt: Date.now() } as SavedItem, ...filtered].slice(0, RECENTS_MAX);
        set({ recents: next });
      },

      clearRecents: () => set({ recents: [] }),

      savedMaps: [],
      saveMap: (map) => {
        const rest = get().savedMaps.filter(m => m.id !== map.id);
        set({ savedMaps: [map, ...rest] });
        track('map_saved', { dots: map.dots.length, orientation: map.orientation ?? 'horizontal' });
        // Saving a map is engagement of the same kind as favoriting.
        get().recordPositiveAction();
      },
      deleteMap: (id) => set({ savedMaps: get().savedMaps.filter(m => m.id !== id) }),
    }),
    {
      name: 'fretionary-store',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({
        progLabelMode: s.progLabelMode,
        tuningId: s.tuningId,
        favorites: s.favorites,
        recents: s.recents,
        customNotes: s.customNotes,
        customCells: s.customCells,
        installedAt: s.installedAt,
        positiveActionCount: s.positiveActionCount,
        lastPromptedAt: s.lastPromptedAt,
        paywallPromptShownAt: s.paywallPromptShownAt,
        lastActivityDate: s.lastActivityDate,
        currentStreak: s.currentStreak,
        longestStreak: s.longestStreak,
        activityDates: s.activityDates,
        drillStats: s.drillStats,
        reminderEnabled: s.reminderEnabled,
        reminderHour: s.reminderHour,
        scalePlaybackSpeed: s.scalePlaybackSpeed,
        labelSize: s.labelSize,
        fretRange: s.fretRange,
        positionSystem: s.positionSystem,
        cagedTonality: s.cagedTonality,
        cagedLayer: s.cagedLayer,
        scalesExplored: s.scalesExplored,
        chordsLearned: s.chordsLearned,
        progressionsPlayed: s.progressionsPlayed,
        exerciseStats: s.exerciseStats,
        exerciseSession: s.exerciseSession,
        savedMaps: s.savedMaps,
        tapHintSeen: s.tapHintSeen,
        leftHanded: s.leftHanded,
        shareUsageData: s.shareUsageData,
      }),
    },
  ),
);

// Tell the tracker whether it may send, once the saved choice has loaded and
// again whenever it changes. Until the first call it only queues.
function applyUsageChoice() {
  setUsageDataEnabled(useStore.getState().shareUsageData);
}
useStore.persist.onFinishHydration(applyUsageChoice);
if (useStore.persist.hasHydrated()) applyUsageChoice();
useStore.subscribe((s, prev) => {
  if (s.shareUsageData !== prev.shareUsageData && useStore.persist.hasHydrated()) applyUsageChoice();
});
