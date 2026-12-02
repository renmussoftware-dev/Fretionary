import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, Linking } from 'react-native';
import { router } from 'expo-router';
import { COLORS, FONT_FAMILY, RADIUS, SPACE, makeStyles } from '../constants/theme';
import {
  useStore, liveStreak, practicedToday, recentPracticeDays, drillKey,
  type SavedItem,
} from '../store/useStore';
import { SCALES, CHORDS, NOTES } from '../constants/music';
import { scaleRootName, chordRootName } from '../utils/theory';
import { PROGRESSIONS } from '../constants/progressions';
import {
  getReminderPermission, requestReminderPermission, type ReminderPermission,
} from '../utils/notifications';
import { syncReminder } from '../utils/reminder';
import { tapSelect } from '../utils/haptics';
import PillSelector from './PillSelector';
import { DIFFICULTY, DRILL_TITLES } from './practice/practiceConfig';
import type { PracticeDifficulty, PracticeMode } from '../constants/subscription';

const DRILL_MODES: PracticeMode[] = ['name', 'find', 'string'];
const DRILL_DIFFICULTIES: PracticeDifficulty[] = ['beginner', 'intermediate', 'advanced'];

const REMINDER_HOURS = [7, 9, 12, 15, 18, 20, 22];
function hourLabel(h: number): string {
  if (h === 12) return '12 pm';
  return h < 12 ? `${h} am` : `${h - 12} pm`;
}
const REMINDER_OPTIONS = REMINDER_HOURS.map(h => ({ label: hourLabel(h), value: String(h) }));
const ON_OFF_OPTIONS = [
  { label: 'On', value: 'on' },
  { label: 'Off', value: 'off' },
];

interface Props {
  // Rendered above the content, inside the screen padding (the Practice
  // tab's Exercises | Drills | Progress switch).
  header?: React.ReactNode;
}

/**
 * Practice → Progress. The habit loop's home: the streak, what's been
 * practiced, drill bests, and the daily reminder.
 *
 * What counts as practice (and so keeps the streak):
 *  - playing a scale with "Hear scale"
 *  - playing a chord in the chord library
 *  - playing a progression
 *  - finishing a drill or an exercise
 * Opening the app doesn't. The numbers going up should feel earned.
 */
export default function Progress({ header }: Props) {
  const styles = useStyles();
  const streak = useStore(liveStreak);
  const doneToday = useStore(practicedToday);
  const longestStreak = useStore(s => s.longestStreak);
  const activityDates = useStore(s => s.activityDates);
  const currentStreak = useStore(s => s.currentStreak);
  const lastActivityDate = useStore(s => s.lastActivityDate);
  const scalesExplored = useStore(s => s.scalesExplored);
  const chordsLearned = useStore(s => s.chordsLearned);
  const progressionsPlayed = useStore(s => s.progressionsPlayed);
  const exerciseStats = useStore(s => s.exerciseStats);
  const drillStats = useStore(s => s.drillStats);
  const recents = useStore(s => s.recents);
  const reminderEnabled = useStore(s => s.reminderEnabled);
  const reminderHour = useStore(s => s.reminderHour);
  const setReminderEnabled = useStore(s => s.setReminderEnabled);
  const setReminderHour = useStore(s => s.setReminderHour);
  const setRoot = useStore(s => s.setRoot);
  const setScaleKey = useStore(s => s.setScaleKey);
  const setMode = useStore(s => s.setMode);
  const setPendingNav = useStore(s => s.setPendingNav);

  const week = useMemo(
    () => recentPracticeDays({ activityDates, currentStreak, lastActivityDate }),
    [activityDates, currentStreak, lastActivityDate],
  );

  const totals = useMemo(() => ({
    scales:       { done: scalesExplored.length,      total: Object.keys(SCALES).length },
    chords:       { done: chordsLearned.length,       total: Object.keys(CHORDS).length },
    progressions: { done: progressionsPlayed.length,  total: PROGRESSIONS.length },
  }), [scalesExplored, chordsLearned, progressionsPlayed]);

  const practiceMinutes = useMemo(
    () => Math.round(Object.values(exerciseStats).reduce((sum, st) => sum + st.totalSec, 0) / 60),
    [exerciseStats],
  );
  const drillRounds = useMemo(
    () => Object.values(drillStats).reduce((sum, st) => sum + st.plays, 0),
    [drillStats],
  );

  // Drill bests, in menu order, only for drills that have been played.
  const drillBests = useMemo(() => {
    const rows: { key: string; title: string; best: string; plays: number }[] = [];
    for (const mode of DRILL_MODES) {
      for (const diff of DRILL_DIFFICULTIES) {
        const st = drillStats[drillKey(mode, diff)];
        if (!st) continue;
        rows.push({
          key: drillKey(mode, diff),
          title: `${DRILL_TITLES[mode]} · ${DIFFICULTY[diff].label}`,
          best: `${st.bestCorrect}/${st.bestTotal} in ${(st.bestMs / 1000).toFixed(1)}s`,
          plays: st.plays,
        });
      }
    }
    return rows;
  }, [drillStats]);

  // Encouraging next-step line. Tries scales → chords → progressions in
  // order so the message stays actionable even after the user finishes one
  // category. Falls through to nothing once everything is done.
  const nextUp = useMemo(() => {
    const scaleLeft = Object.keys(SCALES).filter(k => !scalesExplored.includes(k));
    if (scaleLeft.length > 0) return { label: 'scale', name: scaleLeft[0] };
    const chordLeft = Object.keys(CHORDS).filter(k => !chordsLearned.includes(k));
    if (chordLeft.length > 0) return { label: 'chord', name: chordLeft[0] };
    const progLeft = PROGRESSIONS.map(p => p.name).filter(n => !progressionsPlayed.includes(n));
    if (progLeft.length > 0) return { label: 'progression', name: progLeft[0] };
    return null;
  }, [scalesExplored, chordsLearned, progressionsPlayed]);

  const recentSlice = recents.slice(0, 5);

  // Open a recent item where it lives, with it loaded — the same routing
  // the Saved sheet uses.
  function openRecent(it: SavedItem) {
    tapSelect();
    setRoot(it.root);
    if (it.kind === 'scale') {
      setScaleKey(it.scaleKey);
      setMode('scales');
      router.push('/');
    } else if (it.kind === 'chord') {
      setPendingNav(it);
      router.push('/chords');
    } else {
      setPendingNav(it);
      router.push('/progressions');
    }
  }

  // ── Reminder ──
  const [permission, setPermission] = useState<ReminderPermission | null>(null);
  useEffect(() => {
    getReminderPermission().then(setPermission);
  }, []);

  async function allowNotifications() {
    const result = await requestReminderPermission();
    setPermission(result);
    if (result === 'granted') syncReminder();
  }

  function changeReminderEnabled(on: boolean) {
    setReminderEnabled(on);
    // Turning it on is the moment to ask, if the OS will still let us.
    if (on && permission === 'undetermined') allowNotifications();
  }

  let streakSub = 'Play something today to start a streak';
  if (doneToday) streakSub = streak >= longestStreak && streak > 1 ? 'Practiced today · your longest yet' : 'Practiced today';
  else if (streak > 0) streakSub = 'Practice today to keep it going';

  return (
    <View style={styles.wrap}>
      {header}

      {/* Streak hero */}
      <View style={styles.streakCard}>
        <Text style={styles.streakEyebrow}>PRACTICE STREAK</Text>
        <View style={styles.streakRow}>
          <Text style={styles.streakBig}>{streak}</Text>
          <View style={{ flex: 1, marginLeft: SPACE.md }}>
            <Text style={styles.streakUnit}>{streak === 1 ? 'day' : 'days'}</Text>
            <Text style={styles.streakSub}>{streakSub}</Text>
          </View>
        </View>
        <View style={styles.weekRow}>
          {week.map(d => (
            <View key={d.key} style={styles.weekDay}>
              <View style={[styles.weekDot, d.active && styles.weekDotOn, d.isToday && !d.active && styles.weekDotToday]} />
              <Text style={[styles.weekLabel, d.isToday && styles.weekLabelToday]}>{d.label}</Text>
            </View>
          ))}
        </View>
        <Text style={styles.streakHint}>
          Playing a scale, chord or progression, or finishing a drill or exercise, counts as a day of practice.
        </Text>
      </View>

      {/* Totals */}
      <View style={styles.statRow}>
        <Stat value={String(longestStreak)} label="Longest streak" />
        <Stat value={String(practiceMinutes)} label="Minutes of exercises" />
        <Stat value={String(drillRounds)} label="Drill rounds" />
      </View>

      {/* Drill bests */}
      {drillBests.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>DRILL BESTS</Text>
          {drillBests.map(row => (
            <View key={row.key} style={styles.bestRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.bestTitle} numberOfLines={1}>{row.title}</Text>
                <Text style={styles.bestSub}>{row.plays} {row.plays === 1 ? 'round' : 'rounds'}</Text>
              </View>
              <Text style={styles.bestValue}>{row.best}</Text>
            </View>
          ))}
        </View>
      )}

      {/* Category progress bars */}
      <View style={styles.section}>
        <Text style={styles.sectionLabel}>EXPLORED</Text>
        <ProgressBar
          title="Scales"
          done={totals.scales.done}
          total={totals.scales.total}
          hint="Tap Hear scale on the Fretboard tab to count a scale."
        />
        <ProgressBar
          title="Chords"
          done={totals.chords.done}
          total={totals.chords.total}
          hint="Play any chord in the Chord library to count it."
        />
        <ProgressBar
          title="Progressions"
          done={totals.progressions.done}
          total={totals.progressions.total}
          hint="Play a named progression with the play button on the Progressions tab."
        />
      </View>

      {/* Next-up suggestion */}
      {nextUp && (
        <View style={styles.nextCard}>
          <Text style={styles.nextEyebrow}>UP NEXT</Text>
          <Text style={styles.nextText}>
            Try the <Text style={styles.nextName}>{nextUp.name}</Text> {nextUp.label} next.
          </Text>
        </View>
      )}

      {/* Recently practiced */}
      {recentSlice.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>RECENTLY PRACTICED</Text>
          {recentSlice.map((r, i) => (
            <TouchableOpacity
              key={i}
              activeOpacity={0.7}
              style={styles.recentRow}
              onPress={() => openRecent(r)}
              accessibilityRole="button"
            >
              <Text style={styles.recentKind}>{r.kind === 'scale' ? '♪' : r.kind === 'chord' ? '♫' : '↝'}</Text>
              <Text style={styles.recentText} numberOfLines={1}>
                {r.kind === 'scale' ? scaleRootName(r.root, r.scaleKey) :
                 r.kind === 'chord' ? chordRootName(r.root, r.chordKey) :
                 NOTES[r.root]}{' '}
                {r.kind === 'scale' ? r.scaleKey :
                 r.kind === 'chord' ? r.chordKey :
                 r.kind === 'custom' ? r.name :
                 r.progName}
              </Text>
              <Text style={styles.recentChevron}>›</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {/* Daily reminder */}
      <View style={styles.section}>
        <Text style={styles.sectionLabel}>DAILY REMINDER</Text>
        <View style={styles.reminderCard}>
          <Text style={styles.reminderIntro}>
            One notification a day, only if you haven't practiced yet.
          </Text>
          <View style={styles.reminderPicker}>
            <PillSelector
              options={ON_OFF_OPTIONS}
              value={reminderEnabled ? 'on' : 'off'}
              onChange={v => v && changeReminderEnabled(v === 'on')}
              allowDeselect={false}
            />
          </View>
          {reminderEnabled && (
            <View style={styles.reminderPicker}>
              <PillSelector
                label="Remind me at"
                options={REMINDER_OPTIONS}
                value={String(reminderHour)}
                onChange={v => v && setReminderHour(Number(v))}
                allowDeselect={false}
              />
            </View>
          )}
          {reminderEnabled && permission === 'undetermined' && (
            <TouchableOpacity onPress={allowNotifications} activeOpacity={0.85} style={styles.reminderBtn} accessibilityRole="button">
              <Text style={styles.reminderBtnText}>Allow notifications</Text>
            </TouchableOpacity>
          )}
          {reminderEnabled && permission === 'denied' && (
            <>
              <Text style={styles.reminderWarn}>
                Notifications are turned off for Fretionary, so the reminder can't be delivered.
              </Text>
              <TouchableOpacity onPress={() => Linking.openSettings()} activeOpacity={0.85} style={styles.reminderBtn} accessibilityRole="button">
                <Text style={styles.reminderBtnText}>Open Settings</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>
    </View>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  const styles = useStyles();
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function ProgressBar({ title, done, total, hint }: { title: string; done: number; total: number; hint: string }) {
  const styles = useStyles();
  const pct = total > 0 ? (done / total) * 100 : 0;
  return (
    <View style={styles.barCard}>
      <View style={styles.barTitleRow}>
        <Text style={styles.barTitle}>{title}</Text>
        <Text style={styles.barCount}>{done} / {total}</Text>
      </View>
      <View style={styles.barTrack}>
        <View style={[styles.barFill, { width: `${pct}%` }]} />
      </View>
      <Text style={styles.barHint}>{hint}</Text>
    </View>
  );
}

const useStyles = makeStyles(COLORS => ({
  wrap: { paddingHorizontal: SPACE.lg, paddingTop: SPACE.md, paddingBottom: SPACE.xl },

  // Streak hero
  streakCard: {
    padding: SPACE.lg,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.goldBorder,
    backgroundColor: COLORS.goldSoft,
    marginBottom: SPACE.md,
  },
  streakEyebrow: {
    fontSize: 10, fontWeight: '700',
    color: COLORS.gold, letterSpacing: 1.5,
    fontFamily: FONT_FAMILY.mono,
    marginBottom: 6,
  },
  streakRow: { flexDirection: 'row', alignItems: 'center' },
  streakBig: {
    fontSize: 56, fontWeight: '800',
    color: COLORS.text, letterSpacing: -2,
    fontFamily: FONT_FAMILY.mono,
    lineHeight: 58,
  },
  streakUnit: { fontSize: 15, fontWeight: '600', color: COLORS.text },
  streakSub: { fontSize: 12, color: COLORS.textMuted, marginTop: 2 },
  weekRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: SPACE.lg },
  weekDay: { alignItems: 'center', gap: 6, flex: 1 },
  weekDot: {
    width: 18, height: 18, borderRadius: 9,
    borderWidth: 1.5, borderColor: COLORS.goldBorder,
  },
  weekDotOn: { backgroundColor: COLORS.gold, borderColor: COLORS.gold },
  weekDotToday: { borderColor: COLORS.gold, borderStyle: 'dashed' },
  weekLabel: { fontSize: 10, fontWeight: '600', color: COLORS.textFaint, fontFamily: FONT_FAMILY.mono },
  weekLabelToday: { color: COLORS.text },
  streakHint: { fontSize: 11, color: COLORS.textFaint, lineHeight: 16, marginTop: SPACE.md },

  // Totals
  statRow: { flexDirection: 'row', gap: SPACE.sm, marginBottom: SPACE.sm },
  stat: {
    flex: 1,
    paddingVertical: SPACE.md, paddingHorizontal: SPACE.sm,
    alignItems: 'center',
    borderRadius: RADIUS.md,
    borderWidth: 1, borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  statValue: { fontSize: 22, fontWeight: '800', color: COLORS.text, fontFamily: FONT_FAMILY.mono },
  statLabel: { fontSize: 10, color: COLORS.textMuted, marginTop: 2, textAlign: 'center' },

  section: { marginTop: SPACE.lg },
  sectionLabel: {
    fontSize: 10, fontWeight: '700',
    color: COLORS.textFaint, letterSpacing: 1.2,
    textTransform: 'uppercase',
    marginBottom: SPACE.sm,
  },

  // Drill bests
  bestRow: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 10, paddingHorizontal: SPACE.md,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1, borderColor: COLORS.border,
    marginBottom: 6,
    gap: SPACE.sm,
  },
  bestTitle: { fontSize: 13, fontWeight: '600', color: COLORS.text },
  bestSub: { fontSize: 11, color: COLORS.textFaint, marginTop: 1 },
  bestValue: { fontSize: 13, fontWeight: '700', color: COLORS.accent, fontFamily: FONT_FAMILY.mono },

  // Progress bars
  barCard: {
    padding: SPACE.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
    marginBottom: SPACE.sm,
  },
  barTitleRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginBottom: 8,
  },
  barTitle: { fontSize: 14, fontWeight: '600', color: COLORS.text },
  barCount: {
    fontSize: 13, fontWeight: '700', color: COLORS.accent,
    fontFamily: FONT_FAMILY.mono, letterSpacing: 0.3,
  },
  barTrack: {
    height: 6, borderRadius: 3,
    backgroundColor: COLORS.surfaceHigh,
    overflow: 'hidden',
  },
  barFill: { height: '100%', backgroundColor: COLORS.accent, borderRadius: 3 },
  barHint: {
    fontSize: 11, color: COLORS.textFaint,
    marginTop: 8, lineHeight: 16,
  },

  // Next-up
  nextCard: {
    marginTop: SPACE.sm,
    padding: SPACE.md,
    borderRadius: RADIUS.md,
    borderWidth: 1, borderColor: COLORS.accent,
    backgroundColor: COLORS.accentSoft,
  },
  nextEyebrow: {
    fontSize: 10, fontWeight: '700',
    color: COLORS.accent, letterSpacing: 1.2,
    marginBottom: 4,
  },
  nextText: { fontSize: 13, color: COLORS.text, lineHeight: 19 },
  nextName: { fontWeight: '700', color: COLORS.accent },

  // Recently practiced
  recentRow: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 10, paddingHorizontal: SPACE.md,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1, borderColor: COLORS.border,
    marginBottom: 6,
    gap: SPACE.sm,
  },
  recentKind: { fontSize: 16, color: COLORS.accent, width: 20, textAlign: 'center' },
  recentText: { flex: 1, fontSize: 13, color: COLORS.text },
  recentChevron: { fontSize: 18, color: COLORS.textFaint, lineHeight: 20 },

  // Reminder. The pickers bleed to the card edges: PillSelector carries its
  // own horizontal padding.
  reminderCard: {
    paddingVertical: SPACE.md,
    borderRadius: RADIUS.md,
    borderWidth: 1, borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  reminderIntro: { fontSize: 13, color: COLORS.textMuted, lineHeight: 19, paddingHorizontal: SPACE.lg },
  reminderPicker: { marginTop: SPACE.md },
  reminderWarn: { fontSize: 12, color: COLORS.text, lineHeight: 18, paddingHorizontal: SPACE.lg, marginTop: SPACE.md },
  reminderBtn: {
    alignSelf: 'flex-start',
    marginTop: SPACE.md, marginHorizontal: SPACE.lg,
    paddingHorizontal: 14, paddingVertical: 8,
    borderRadius: RADIUS.full,
    backgroundColor: COLORS.accent,
  },
  reminderBtnText: { fontSize: 13, fontWeight: '700', color: '#fff' },
}));
