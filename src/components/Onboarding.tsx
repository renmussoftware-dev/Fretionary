import React, { useRef, useState } from 'react';
import { tapSelect } from '../utils/haptics';
import { track } from '../utils/track';
import { View, Text, TouchableOpacity, Animated } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, Line, Text as SvgText } from 'react-native-svg';
import { SPACE, RADIUS, FONT_FAMILY, makeStyles, setThemeName, useThemeName, type ThemeName } from '../constants/theme';
import { useStore, type AppMode, type LandingTab } from '../store/useStore';

interface Props {
  onDone: () => void;
}

// Same interval palette as the real fretboard: root, 3rd, 5th, 7th, other.
const GOLD  = '#E8D44D';
const RED   = '#D45846';
const GREEN = '#3FA08A';
const BLUE  = '#5C8FCC';
const TONE  = '#5A5A68';

interface Dot { s: number; f: number; color: string; label: string }

// ── Mini fretboard ───────────────────────────────────────────────────────────
// Row 0 is the high e string, like the real neck. `start` is the first fret
// shown: 0 draws the nut with open strings to its left, anything higher draws
// a window further up the neck with its fret numbers underneath.
function MiniFretboard({ dots, start, frets }: { dots: Dot[]; start: number; frets: number }) {
  const L = 34, T = 14, FW = 46, SH = 17, STRS = 6;
  const W = L + frets * FW + 12;
  const H = T + (STRS - 1) * SH + 30;
  const first = start === 0 ? 1 : start;
  // Mirrored for left-handed players, like every other neck in the app.
  const leftHanded = useStore(s => s.leftHanded);
  const mx = (x: number) => (leftHanded ? W - x : x);
  const cellX = (f: number) => mx(f === 0 ? L - 14 : L + (f - first) * FW + FW / 2);
  const sy = (s: number) => T + s * SH;
  return (
    <Svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
      {Array.from({ length: frets + 1 }).map((_, i) => (
        <Line key={i} x1={mx(L + i * FW)} y1={T - 6} x2={mx(L + i * FW)} y2={sy(STRS - 1) + 6}
          stroke="#3A3A46" strokeWidth={i === 0 && start === 0 ? 4 : 1} />
      ))}
      {Array.from({ length: STRS }).map((_, s) => (
        <Line key={s} x1={mx(L)} y1={sy(s)} x2={mx(L + frets * FW)} y2={sy(s)}
          stroke="#4A4A58" strokeWidth={0.8 + s * 0.2} />
      ))}
      {Array.from({ length: frets }).map((_, i) => (
        <SvgText key={i} x={mx(L + i * FW + FW / 2)} y={H - 4} textAnchor="middle"
          fontSize={9} fill="#7a7870" fontFamily={FONT_FAMILY.mono}>{first + i}</SvgText>
      ))}
      {dots.map((d, i) => (
        <React.Fragment key={i}>
          <Circle cx={cellX(d.f)} cy={sy(d.s)} r={7.5} fill={d.color} />
          <SvgText x={cellX(d.f)} y={sy(d.s) + 3} textAnchor="middle"
            fontSize={8} fontWeight="700" fill={d.color === GOLD ? '#1a1400' : '#fff'}>{d.label}</SvgText>
        </React.Fragment>
      ))}
    </Svg>
  );
}

// A minor pentatonic, box 1 (frets 5–8).
const AM_PENT: Dot[] = [
  { s: 0, f: 5, color: GOLD,  label: 'A' }, { s: 0, f: 8, color: RED,   label: 'C' },
  { s: 1, f: 5, color: GREEN, label: 'E' }, { s: 1, f: 8, color: BLUE,  label: 'G' },
  { s: 2, f: 5, color: RED,   label: 'C' }, { s: 2, f: 7, color: TONE,  label: 'D' },
  { s: 3, f: 5, color: BLUE,  label: 'G' }, { s: 3, f: 7, color: GOLD,  label: 'A' },
  { s: 4, f: 5, color: TONE,  label: 'D' }, { s: 4, f: 7, color: GREEN, label: 'E' },
  { s: 5, f: 5, color: GOLD,  label: 'A' }, { s: 5, f: 8, color: RED,   label: 'C' },
];

// C major in open position (open strings to fret 3).
const C_MAJOR: Dot[] = [
  { s: 0, f: 0, color: RED,   label: 'E' }, { s: 0, f: 1, color: TONE,  label: 'F' }, { s: 0, f: 3, color: GREEN, label: 'G' },
  { s: 1, f: 0, color: BLUE,  label: 'B' }, { s: 1, f: 1, color: GOLD,  label: 'C' }, { s: 1, f: 3, color: TONE,  label: 'D' },
  { s: 2, f: 0, color: GREEN, label: 'G' }, { s: 2, f: 2, color: TONE,  label: 'A' },
  { s: 3, f: 0, color: TONE,  label: 'D' }, { s: 3, f: 2, color: RED,   label: 'E' }, { s: 3, f: 3, color: TONE,  label: 'F' },
  { s: 4, f: 0, color: TONE,  label: 'A' }, { s: 4, f: 2, color: BLUE,  label: 'B' }, { s: 4, f: 3, color: GOLD,  label: 'C' },
  { s: 5, f: 0, color: RED,   label: 'E' }, { s: 5, f: 1, color: TONE,  label: 'F' }, { s: 5, f: 3, color: GREEN, label: 'G' },
];

// Open G major: 3-2-0-0-0-3, low E to high e.
const G_CHORD: Dot[] = [
  { s: 0, f: 3, color: GOLD,  label: 'G' },
  { s: 1, f: 0, color: RED,   label: 'B' },
  { s: 2, f: 0, color: GOLD,  label: 'G' },
  { s: 3, f: 0, color: GREEN, label: 'D' },
  { s: 4, f: 2, color: RED,   label: 'B' },
  { s: 5, f: 3, color: GOLD,  label: 'G' },
];

// ── Goals ────────────────────────────────────────────────────────────────────
// The one question onboarding asks. Each answer decides what is on screen
// when the app opens, so the first thing a new user does is the thing they
// came for. Everything set here is free-tier.
type GoalKey = 'neck' | 'solo' | 'chords' | 'practice';

interface Goal {
  key: GoalKey;
  title: string;
  sub: string;
  // Where the app opens.
  root: number;
  mode: AppMode;
  scaleKey?: string;
  landingTab: LandingTab;
  // The "you're set" screen.
  readyTitle: string;
  readyBody: string;
  cta: string;
}

const GOALS: Goal[] = [
  {
    key: 'neck',
    title: 'Learn the notes on the neck',
    sub: 'Know what every fret is called',
    root: 0, mode: 'scales', scaleKey: 'Major', landingTab: null,
    readyTitle: 'C major is on the neck',
    readyBody: 'Every dot is a note in the scale. Tap one to hear it, then find the same note on another string.',
    cta: 'Open the fretboard',
  },
  {
    key: 'solo',
    title: 'Play scales and solos',
    sub: 'Shapes you can improvise with',
    root: 9, mode: 'scales', scaleKey: 'Pentatonic Minor', landingTab: null,
    readyTitle: 'A minor pentatonic is ready',
    readyBody: 'The five-note scale behind most rock and blues solos. Tap a note to hear it, then press Hear scale.',
    cta: 'Open the fretboard',
  },
  {
    key: 'chords',
    title: 'Learn chords',
    sub: 'Fingerings, and what they are made of',
    root: 7, mode: 'chords', landingTab: 'chords',
    readyTitle: 'G major is ready',
    readyBody: 'See the fingering and hear it, then change the root to move the same chord anywhere on the neck.',
    cta: 'Open the chord library',
  },
  {
    key: 'practice',
    title: 'Build a practice routine',
    sub: 'A short guided session every day',
    root: 0, mode: 'scales', scaleKey: 'Major', landingTab: 'practice',
    readyTitle: "Today's session is ready",
    readyBody: 'A few minutes of guided exercises with a click to play along to. Grab your guitar and press Start session.',
    cta: 'Open practice',
  },
];

// One line each for the parts of the app the chosen goal doesn't open on.
const ALSO: { key: GoalKey | 'more'; text: string }[] = [
  { key: 'solo',     text: 'Scales, positions and CAGED on an interactive neck' },
  { key: 'chords',   text: 'A chord library with fingerings and audio' },
  { key: 'practice', text: 'A daily practice session, drills and a metronome' },
  { key: 'more',     text: 'Chord progressions you can play back in any key' },
];

const STEPS = 3;

export default function Onboarding({ onDone }: Props) {
  const styles = useStyles();
  const [step, setStep] = useState(0);
  const [goalKey, setGoalKey] = useState<GoalKey | null>(null);
  const fade = useRef(new Animated.Value(1)).current;

  const setRoot = useStore(s => s.setRoot);
  const setMode = useStore(s => s.setMode);
  const setScaleKey = useStore(s => s.setScaleKey);
  const setChordKey = useStore(s => s.setChordKey);
  const setLandingTab = useStore(s => s.setLandingTab);
  const leftHanded = useStore(s => s.leftHanded);
  const setLeftHanded = useStore(s => s.setLeftHanded);

  const themeName = useThemeName();

  const goal = GOALS.find(g => g.key === goalKey) ?? null;

  function goTo(next: number) {
    Animated.sequence([
      Animated.timing(fade, { toValue: 0, duration: 110, useNativeDriver: true }),
      Animated.timing(fade, { toValue: 1, duration: 200, useNativeDriver: true }),
    ]).start();
    // Swap the content while it is faded out.
    setTimeout(() => setStep(next), 110);
  }

  function finish() {
    track('onboarding_finished', { goal: goal?.key ?? 'none', left_handed: leftHanded, theme: themeName });
    if (goal) {
      setMode(goal.mode);
      setRoot(goal.root);
      if (goal.scaleKey) setScaleKey(goal.scaleKey);
      setChordKey('Major');
      setLandingTab(goal.landingTab);
    }
    onDone();
  }

  function next() {
    if (step === 1 && !goal) return;
    if (step < STEPS - 1) goTo(step + 1);
    else finish();
  }

  const cta = step === 0 ? 'Get started' : step === 1 ? 'Continue' : goal?.cta ?? 'Start playing';
  const ctaDisabled = step === 1 && !goal;

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.topRow}>
        {step > 0 ? (
          <TouchableOpacity onPress={() => goTo(step - 1)} hitSlop={12} accessibilityRole="button">
            <Text style={styles.topLink}>Back</Text>
          </TouchableOpacity>
        ) : <View />}
        {/* Skipping changes nothing: the app opens on its defaults. */}
        {step < STEPS - 1 && (
          <TouchableOpacity onPress={() => { track('onboarding_skipped', { step }); onDone(); }} hitSlop={12} accessibilityRole="button">
            <Text style={styles.topLink}>Skip</Text>
          </TouchableOpacity>
        )}
      </View>

      <Animated.View style={[styles.content, { opacity: fade }]}>
        {step === 0 && (
          <>
            <View style={styles.illustrationBox}>
              <MiniFretboard dots={AM_PENT} start={5} frets={4} />
            </View>
            <View style={styles.textWrap}>
              <Text style={styles.title}>Welcome to{'\n'}Fretionary</Text>
              <Text style={styles.subtitle}>
                Every scale, chord and progression, everywhere on the neck. You can see it, hear it, and practice it.
              </Text>
              {/* Applies straight away, so the choice is made by looking at it. */}
              <Text style={styles.handLabel}>How should it look?</Text>
              <View style={styles.handRow} accessibilityRole="radiogroup">
                {([
                  { name: 'dark',  title: 'Dark' },
                  { name: 'light', title: 'Light' },
                ] as { name: ThemeName; title: string }[]).map(t => {
                  const selected = themeName === t.name;
                  return (
                    <TouchableOpacity
                      key={t.name}
                      onPress={() => { tapSelect(); setThemeName(t.name); }}
                      activeOpacity={0.8}
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                      style={[styles.handOption, styles.themeOption, selected && styles.optionSelected]}
                    >
                      <Text style={styles.handTitle}>{t.title}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </>
        )}

        {step === 1 && (
          <View style={styles.textWrap}>
            <Text style={styles.titleSm}>What do you want to work on first?</Text>
            <Text style={styles.subtitleSm}>We'll open the app right there. Everything else stays one tap away.</Text>
            <View style={styles.options}>
              {GOALS.map(g => {
                const selected = g.key === goalKey;
                return (
                  <TouchableOpacity
                    key={g.key}
                    onPress={() => { tapSelect(); track('onboarding_goal_chosen', { goal: g.key }); setGoalKey(g.key); }}
                    activeOpacity={0.8}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    style={[styles.option, selected && styles.optionSelected]}
                  >
                    <View style={[styles.radio, selected && styles.radioSelected]}>
                      {selected && <View style={styles.radioDot} />}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.optionTitle}>{g.title}</Text>
                      <Text style={styles.optionSub}>{g.sub}</Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
            <Text style={styles.handLabel}>Which hand do you fret with?</Text>
            <View style={styles.handRow} accessibilityRole="radiogroup">
              {([
                { left: false, title: 'Right-handed', sub: 'Fret with your left hand' },
                { left: true,  title: 'Left-handed',  sub: 'Fret with your right hand' },
              ]).map(h => {
                const selected = leftHanded === h.left;
                return (
                  <TouchableOpacity
                    key={h.title}
                    onPress={() => { tapSelect(); setLeftHanded(h.left); }}
                    activeOpacity={0.8}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    style={[styles.handOption, selected && styles.optionSelected]}
                  >
                    <Text style={styles.handTitle}>{h.title}</Text>
                    <Text style={styles.handSub}>{h.sub}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        )}

        {step === 2 && goal && (
          <>
            {goal.key !== 'practice' && (
              <View style={styles.illustrationBox}>
                {goal.key === 'neck' && <MiniFretboard dots={C_MAJOR} start={0} frets={4} />}
                {goal.key === 'solo' && <MiniFretboard dots={AM_PENT} start={5} frets={4} />}
                {goal.key === 'chords' && <MiniFretboard dots={G_CHORD} start={0} frets={4} />}
              </View>
            )}
            <View style={styles.textWrap}>
              <Text style={styles.titleSm}>{goal.readyTitle}</Text>
              <Text style={styles.subtitleSm}>{goal.readyBody}</Text>
              <Text style={styles.alsoLabel}>Also inside</Text>
              {ALSO.filter(a => a.key !== goal.key && !(goal.key === 'neck' && a.key === 'solo')).map(a => (
                <View key={a.key} style={styles.alsoRow}>
                  <View style={styles.alsoDot} />
                  <Text style={styles.alsoText}>{a.text}</Text>
                </View>
              ))}
            </View>
          </>
        )}
      </Animated.View>

      <View style={styles.bottom}>
        <View style={styles.dots}>
          {Array.from({ length: STEPS }).map((_, i) => (
            <View key={i} style={[styles.dot, i === step && styles.dotActive]} />
          ))}
        </View>
        <TouchableOpacity
          style={[styles.btn, ctaDisabled && styles.btnDisabled]}
          onPress={next}
          disabled={ctaDisabled}
          activeOpacity={0.85}
          accessibilityRole="button"
        >
          <Text style={styles.btnText}>{cta}</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const useStyles = makeStyles(COLORS => ({
  safe:             { flex: 1, backgroundColor: COLORS.bg },
  topRow:           { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 24, paddingTop: SPACE.md, height: 44 },
  topLink:          { color: COLORS.textMuted, fontSize: 14 },

  content:          { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28 },

  illustrationBox:  { alignItems: 'center', backgroundColor: COLORS.surface, borderRadius: RADIUS.lg, padding: SPACE.lg, borderWidth: 1, borderColor: COLORS.border, marginBottom: SPACE.xl },

  textWrap:         { alignItems: 'flex-start', width: '100%' },
  title:            { fontSize: 32, fontWeight: '700', color: COLORS.text, lineHeight: 40, marginBottom: SPACE.md },
  subtitle:         { fontSize: 16, color: COLORS.textMuted, lineHeight: 24 },
  titleSm:          { fontSize: 24, fontWeight: '700', color: COLORS.text, lineHeight: 31, marginBottom: SPACE.sm },
  subtitleSm:       { fontSize: 15, color: COLORS.textMuted, lineHeight: 22 },

  options:          { width: '100%', gap: SPACE.sm, marginTop: SPACE.xl },
  option:           { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, paddingVertical: 14, paddingHorizontal: SPACE.lg, borderRadius: RADIUS.lg, borderWidth: 2, borderColor: COLORS.border, backgroundColor: COLORS.surface },
  optionSelected:   { borderColor: COLORS.accent, backgroundColor: COLORS.accentSoft },
  optionTitle:      { fontSize: 16, fontWeight: '600', color: COLORS.text },
  optionSub:        { fontSize: 13, color: COLORS.textMuted, marginTop: 2 },
  radio:            { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: COLORS.borderLight, alignItems: 'center', justifyContent: 'center' },
  radioSelected:    { borderColor: COLORS.accent },
  radioDot:         { width: 10, height: 10, borderRadius: 5, backgroundColor: COLORS.accent },

  handLabel:        { fontSize: 13, fontWeight: '600', color: COLORS.textMuted, marginTop: SPACE.xl, marginBottom: SPACE.sm },
  handRow:          { flexDirection: 'row', gap: SPACE.sm, width: '100%' },
  handOption:       { flex: 1, paddingVertical: 10, paddingHorizontal: SPACE.md, borderRadius: RADIUS.lg, borderWidth: 2, borderColor: COLORS.border, backgroundColor: COLORS.surface },
  themeOption:      { alignItems: 'center', paddingVertical: 12 },
  handTitle:        { fontSize: 14, fontWeight: '600', color: COLORS.text },
  handSub:          { fontSize: 11, color: COLORS.textMuted, marginTop: 2 },

  alsoLabel:        { fontSize: 10, fontWeight: '600', color: COLORS.textFaint, letterSpacing: 1.2, textTransform: 'uppercase', fontFamily: FONT_FAMILY.mono, marginTop: SPACE.xl, marginBottom: SPACE.sm },
  alsoRow:          { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 },
  alsoDot:          { width: 5, height: 5, borderRadius: 3, backgroundColor: COLORS.accent },
  alsoText:         { flex: 1, fontSize: 14, color: COLORS.textMuted, lineHeight: 20 },

  bottom:           { paddingHorizontal: 28, paddingBottom: 28, gap: SPACE.xl },
  dots:             { flexDirection: 'row', gap: 8, alignItems: 'center' },
  dot:              { width: 8, height: 8, borderRadius: 4, backgroundColor: COLORS.border },
  dotActive:        { width: 20, backgroundColor: COLORS.accent },

  btn:              { borderRadius: RADIUS.full, paddingVertical: 16, alignItems: 'center', backgroundColor: COLORS.accent },
  btnDisabled:      { opacity: 0.4 },
  btnText:          { fontSize: 16, fontWeight: '700', color: '#fff' },
}));
