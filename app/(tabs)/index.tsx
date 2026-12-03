import React from 'react';
import Icon from '../../src/components/Icon';
import { trackOncePerSession } from '../../src/utils/track';
import { tapLight, tapSelect } from '../../src/utils/haptics';
import { View, Text, ScrollView, StyleSheet, TouchableOpacity, useWindowDimensions } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import Fretboard, { INVERSION_COLORS } from '../../src/components/Fretboard';
import TopBar from '../../src/components/TopBar';
import InfoPanel from '../../src/components/InfoPanel';
import PillSelector from '../../src/components/PillSelector';
import DailyPickCard from '../../src/components/DailyPickCard';
import ChordBox from '../../src/components/ChordBox';

// Canonical pitch-class root for each CAGED letter — the note where the
// shape sits in its open position. We render the open-position major chord
// at this root in the CAGED detail card so the user can SEE what the shape
// looks like (the prototype). The Fretboard above already shows where the
// shape lives for the user's actually-selected root; the diagram answers
// "what does this shape itself look like?" which the support email user
// pointed out was missing.
const CAGED_PROTOTYPE_ROOT: Record<string, number> = {
  C: 0, A: 9, G: 7, E: 4, D: 2,
};
import {
  COLORS, SPACE, RADIUS, FONT_FAMILY, makeStyles,
  setThemeName, useThemeName, type ThemeName,
} from '../../src/constants/theme';
import {
  NOTES, NOTE_DISPLAY,
  SCALES, CHORDS, CAGED_ORDER, CAGED_COLORS, CAGED_SHAPES,
  CAGED_SHAPE_TIPS, POSITION_COLORS,
  type CagedLayer, type CagedLetter, type CagedTonality,
} from '../../src/constants/music';
import { useStore, useIdentifyNotes, SCALE_SPEED_MS, ScalePlaybackSpeed } from '../../src/store/useStore';
import {
  getScalePositions, getCagedOccurrences, identifyCustomSelection,
  spellNoteAt, symbolToDegreeIdx, chordRootName, chordRootLetter,
  getScaleTriads, type PositionSystem,
} from '../../src/utils/theory';
import { useProGate } from '../../src/hooks/useProGate';
import { useAudioEngine } from '../../src/hooks/useAudioEngine';
import { isScaleFree, isChordFree } from '../../src/constants/subscription';

const LABEL_OPTIONS = [
  { label: 'Note', value: 'name' },
  { label: 'Degree', value: 'degree' },
  { label: 'Interval', value: 'interval' },
  { label: 'None', value: 'none' },
];

const HAND_OPTIONS = [
  { label: 'Right-handed', value: 'right' },
  { label: 'Left-handed', value: 'left' },
];

const USAGE_OPTIONS = [
  { label: 'Share', value: 'on' },
  { label: "Don't share", value: 'off' },
];

const THEME_OPTIONS = [
  { label: 'Dark', value: 'dark' },
  { label: 'Light', value: 'light' },
];

const LABEL_SIZE_OPTIONS = [
  { label: 'Sm', value: 'sm' },
  { label: 'Md', value: 'md' },
  { label: 'Lg', value: 'lg' },
];

// Pull friendly labels straight from FRET_RANGES so the picker and the
// renderer can't drift. Order matches All → narrow → mid → high → 24-fret
// extended. Default 'All' stays at 15 frets so scale mode doesn't feel
// cluttered on phones; 24 is opt-in for users who need the full range.
// Triads-in-scale control. 'all' lists every major + minor triad in scale
// order (I, ii, iii, IV...), which is the classic harmonized-scale lesson.
type TriadFilter = 'off' | 'major' | 'minor' | 'all';
const TRIAD_OPTIONS = [
  { label: 'Off',   value: 'off'   },
  { label: 'Major', value: 'major' },
  { label: 'Minor', value: 'minor' },
  { label: 'All',   value: 'all'   },
];

const POSITION_SYSTEM_OPTIONS = [
  { label: 'Standard',     value: 'standard' },
  { label: '3 per string', value: '3nps'     },
];

const TRIAD_LABEL_OPTIONS = [
  { label: 'R · 3 · 5', value: 'roles' },
  { label: 'Scale',     value: 'scale' },
];
// 3-string sets, named by string number (1 = high e). Value is the top
// string's index.
const STRING_SET_OPTIONS = [
  { label: 'Whole neck', value: 'neck' },
  { label: '1–3', value: '0' },
  { label: '2–4', value: '1' },
  { label: '3–5', value: '2' },
  { label: '4–6', value: '3' },
];
const INVERSION_OPTIONS = [
  { label: 'All', value: 'all' },
  { label: 'Root', value: '0', dotColor: INVERSION_COLORS[0], color: INVERSION_COLORS[0] },
  { label: '1st inv', value: '1', dotColor: INVERSION_COLORS[1], color: INVERSION_COLORS[1] },
  { label: '2nd inv', value: '2', dotColor: INVERSION_COLORS[2], color: INVERSION_COLORS[2] },
];

const CAGED_TONALITY_OPTIONS = [
  { label: 'Major', value: 'major' },
  { label: 'Minor', value: 'minor' },
];

// What rides on each shape. Same window throughout, smaller note sets as you
// go down the list, ending with just the chord grip.
const CAGED_LAYER_OPTIONS = [
  { label: 'Scale',      value: 'scale'      },
  { label: 'Pentatonic', value: 'pentatonic' },
  { label: 'Arpeggio',   value: 'arpeggio'   },
  { label: 'Chord',      value: 'chord'      },
];

const FRET_RANGE_OPTIONS = [
  { label: 'All',  value: 'all'      },
  { label: '0–5',  value: 'open'     },
  { label: '0–7',  value: 'low'      },
  { label: '5–12', value: 'mid'      },
  { label: '12+',  value: 'high'     },
  { label: '24',   value: 'extended' },
];

export default function FretboardScreen() {
  const styles = useStyles();
  const themeName = useThemeName();
  const { width: screenW, height: screenH } = useWindowDimensions();
  // Shortest edge, not width: a phone turned landscape is 800+ wide and the
  // old `screenW >= 768` check would have flipped it into the tablet layout.
  const isTablet = Math.min(screenW, screenH) >= 768;
  const isLandscape = screenW > screenH;

  // This is the only screen allowed to rotate: unlock while focused, re-lock
  // portrait on blur so the rest of the app never sees landscape. Lazy
  // require + try/catch — the native module only exists in builds made after
  // it was added (see the matching lock in app/_layout.tsx).
  useFocusEffect(
    React.useCallback(() => {
      try {
        const SO: typeof import('expo-screen-orientation') = require('expo-screen-orientation');
        SO.unlockAsync().catch(() => {});
      } catch {}
      return () => {
        try {
          const SO: typeof import('expo-screen-orientation') = require('expo-screen-orientation');
          SO.lockAsync(SO.OrientationLock.PORTRAIT_UP).catch(() => {});
        } catch {}
      };
    }, []),
  );
  const { isPro, requirePro } = useProGate();
  const { playScale, playMidi, stopProgression } = useAudioEngine();
  const [playingScale, setPlayingScale] = React.useState(false);

  // First-run hint under the neck. The first tap on a note retires it.
  const tapHintSeen = useStore(s => s.tapHintSeen);
  const markTapHintSeen = useStore(s => s.markTapHintSeen);
  const handleNotePress = React.useCallback((midi: number) => {
    markTapHintSeen();
    trackOncePerSession('note_tapped');
    tapLight();
    playMidi(midi);
  }, [markTapHintSeen, playMidi]);

  const {
    mode, root, scaleKey, setScaleKey,
    chordKey, setChordKey, labelMode, setLabelMode,
    activePosition, setActivePosition,
    activeCaged, setActiveCaged,
    cagedTonality, setCagedTonality, cagedLayer, setCagedLayer,
    toggleCustomNote, clearCustomNotes,
    labelSize, setLabelSize, fretRange, setFretRange, leftHanded, setLeftHanded, shareUsageData, setShareUsageData,
  } = useStore();
  // Pill picks + individually tapped neck positions, as pitch classes.
  const customNotes = useIdentifyNotes();
  const tapHint = !tapHintSeen && mode !== 'custom' ? (
    <Text style={styles.tapHint}>Tap any note to hear it</Text>
  ) : null;
  const setPlaybackHighlight = useStore(s => s.setPlaybackHighlight);
  const scalePlaybackSpeed = useStore(s => s.scalePlaybackSpeed);
  const setScalePlaybackSpeed = useStore(s => s.setScalePlaybackSpeed);
  const recordScaleExplored = useStore(s => s.recordScaleExplored);

  // True when playback should be locked behind the paywall. Playback is free
  // for the scales the free tier can already select — locking it there too
  // would be punishing the user twice for the same paywall.
  const scalePlaybackLocked = !isPro && !isScaleFree(scaleKey);

  // Build a MIDI sequence for the active scale and play the classic
  // practice-room pattern: two octaves ascending, then back down to the
  // root. Crossing octaves makes the visual highlight pay off — the same
  // pitch class lights up at multiple positions on the neck. Only the
  // Pro-only scales are gated; free scales play freely.
  // Tap-again-to-stop pattern.
  function handlePlayScale() {
    tapLight();
    if (playingScale) {
      stopProgression();
      setPlayingScale(false);
      setPlaybackHighlight(null);
      return;
    }
    const apply = () => {
      const sc = SCALES[scaleKey];
      if (!sc) return;
      // 60 = C4 (middle C). Transpose to the active root so any key starts
      // in the same comfortable octave. Two octaves ascending takes us to
      // root+24 (max B6 for root=B, well within the loaded sample range).
      const startMidi = 60 + root;
      const ascending: number[] = [startMidi];
      let cur = startMidi;
      for (let octave = 0; octave < 2; octave++) {
        for (const step of sc.steps) {
          cur += step;
          ascending.push(cur);
        }
      }
      // Descend back to the start. Drop the top note so it doesn't double-hit
      // at the turnaround — the ascent already played it.
      const descending = ascending.slice(0, -1).reverse();
      const notes = [...ascending, ...descending];
      setPlayingScale(true);
      // Progress tracking: playing the scale is the "practiced" signal.
      recordScaleExplored(scaleKey);
      playScale(
        notes,
        SCALE_SPEED_MS[scalePlaybackSpeed],
        // Per-step: light up every fretboard position whose pitch class
        // matches the note currently sounding. Fretboard reads playbackHighlight
        // from the store and renders a brighter dot + radial glow on match.
        (idx) => setPlaybackHighlight(notes[idx] % 12),
        // Finish: clear the highlight and reset the button state.
        () => {
          setPlaybackHighlight(null);
          setPlayingScale(false);
        },
      );
    };
    if (scalePlaybackLocked) { requirePro(apply, `${scaleKey} playback`); return; }
    apply();
  }

  const positionSystem = useStore(s => s.positionSystem);
  const setPositionSystem = useStore(s => s.setPositionSystem);
  const positions = mode === 'scales' ? getScalePositions(root, scaleKey, undefined, positionSystem) : [];

  // ── Triads in scale ──
  // Off by default. With a filter on, the matching triads show as chips;
  // tapping one pulses it on the Fretboard (and plays it), tapping it again
  // clears it so the whole scale is back.
  const setTriadHighlight = useStore(s => s.setTriadHighlight);
  const [triadFilter, setTriadFilter] = React.useState<TriadFilter>('off');
  const [triadIdx, setTriadIdx] = React.useState<number | null>(null);
  // How the selected triad is shown — kept across triad picks so a student
  // can step I → IV → V on the same string set.
  const [triadRoles, setTriadRoles] = React.useState(true);
  const [triadStringSet, setTriadStringSet] = React.useState<number | null>(null);
  const [triadInversion, setTriadInversion] = React.useState<0 | 1 | 2 | null>(null);
  const shownTriads = React.useMemo(() => {
    if (mode !== 'scales' || triadFilter === 'off') return [];
    return getScaleTriads(root, scaleKey)
      .filter(t => triadFilter === 'all' || t.quality === triadFilter);
  }, [mode, root, scaleKey, triadFilter]);
  const activeTriad = triadIdx !== null ? shownTriads[triadIdx] ?? null : null;

  React.useEffect(() => {
    setTriadIdx(null);
  }, [root, scaleKey, triadFilter]);

  const activeTriadKey = activeTriad ? activeTriad.notes.join(',') : '';
  React.useEffect(() => {
    setTriadHighlight(activeTriad ? {
      notes: activeTriad.notes,
      roleLabels: triadRoles,
      stringSet: triadStringSet,
      inversion: triadStringSet === null ? null : triadInversion,
    } : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTriadKey, triadRoles, triadStringSet, triadInversion]);
  React.useEffect(() => () => setTriadHighlight(null), [setTriadHighlight]);

  // Arpeggiate the triad (R-3-5) then strum it, voiced in the same octave
  // the Hear-scale button uses.
  function playTriad(t: { root: number; quality: 'major' | 'minor' }) {
    const r = 60 + root + ((t.root - root + 12) % 12);
    const tones = [r, r + (t.quality === 'major' ? 4 : 3), r + 7];
    tones.forEach((m, i) => setTimeout(() => playMidi(m), i * 140));
    tones.forEach((m, i) => setTimeout(() => playMidi(m), 520 + i * 18));
  }

  function handleTriadTap(i: number) {
    tapLight();
    if (i === triadIdx) {
      setTriadIdx(null);
      return;
    }
    setTriadIdx(i);
    playTriad(shownTriads[i]);
  }

  const scaleOptions = Object.keys(SCALES).map(k => ({
    label: k, value: k,
  }));

  const chordOptions = Object.keys(CHORDS).map(k => ({
    label: k, value: k,
  }));

  const posOptions = [
    { label: 'All', value: 'all' },
    ...positions.map((p, i) => ({
      label: `Pos ${i + 1}`,
      value: String(i),
      dotColor: POSITION_COLORS[i]?.fill,
      color: POSITION_COLORS[i]?.fill,
    })),
  ];

  const cagedSuffix = cagedTonality === 'minor' ? 'm' : '';
  const cagedOptions = [
    { label: 'All', value: 'all' },
    ...CAGED_ORDER.map(shape => ({
      label: `${shape}${cagedSuffix} shape`,
      value: shape,
      dotColor: CAGED_COLORS[shape]?.fill,
      color: CAGED_COLORS[shape]?.fill,
    })),
  ];

  const controlsContent = (
    <>
        {/* Today's pick lives here and nowhere else. Fretboard/Scales is the
            screen the app opens to, so it's the one place the card is
            guaranteed to be seen — which is the whole point of a daily pick.
            Renders on both scale and chord days. Tapping a chord pick puts
            this tab in Chords mode, which does hide the card; that's
            accepted, the pick has been applied at that point. */}
        {mode === 'scales' && <DailyPickCard />}

        {/* Scale selector */}
        {mode === 'scales' && (
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Scale</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.pillRow}>
              {scaleOptions.map(opt => {
                const locked = !isPro && !isScaleFree(opt.value);
                return (
                  <TouchableOpacity key={opt.value}
                    onPress={() => { tapSelect(); locked ? requirePro(() => setScaleKey(opt.value), opt.label) : setScaleKey(opt.value); }}
                    style={[styles.pill, scaleKey === opt.value && styles.pillActive, locked && styles.pillLocked]}
                    activeOpacity={0.7}>
                    <Text style={[styles.pillText, scaleKey === opt.value && styles.pillTextActive]}>
                      {locked && <><Icon name="lock" size={11} />{' '}</>}{opt.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            {/* Speed selector — paired with the Play button below. Lets
                learners slow the playback enough to track each highlighted
                note across the neck before the next one fires. */}
            <View style={styles.speedRow}>
              <Text style={styles.speedLabel}>Speed</Text>
              {(['slow', 'normal', 'fast'] as ScalePlaybackSpeed[]).map(s => {
                const active = scalePlaybackSpeed === s;
                return (
                  <TouchableOpacity key={s}
                    onPress={() => { tapSelect(); setScalePlaybackSpeed(s); }}
                    style={[styles.speedPill, active && styles.speedPillActive]}
                    activeOpacity={0.7}>
                    <Text style={[styles.speedPillText, active && styles.speedPillTextActive]}>
                      {s === 'slow' ? 'Slow' : s === 'normal' ? 'Normal' : 'Fast'}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            {/* Play scale button — Pro feature. Plays the current scale across
                two octaves ascending then descending, at the chosen speed. */}
            <TouchableOpacity onPress={handlePlayScale} style={styles.playScaleBtn} activeOpacity={0.85}>
              <Text style={styles.playScaleBtnText}>
                {scalePlaybackLocked && <><Icon name="lock" size={13} />{'  '}</>}<Icon name={playingScale ? 'stop' : 'play'} size={13} />{playingScale ? '  Stop' : '  Hear scale'}
              </Text>
            </TouchableOpacity>
          </View>
        )}
        {/* Chord selector */}
        {mode === 'chords' && (
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Chord type</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.pillRow}>
              {chordOptions.map(opt => {
                const locked = !isPro && !isChordFree(opt.value);
                return (
                  <TouchableOpacity key={opt.value}
                    onPress={() => { tapSelect(); locked ? requirePro(() => setChordKey(opt.value), `${opt.label} chords`) : setChordKey(opt.value); }}
                    style={[styles.pill, chordKey === opt.value && styles.pillActive, locked && styles.pillLocked]}
                    activeOpacity={0.7}>
                    <Text style={[styles.pillText, chordKey === opt.value && styles.pillTextActive]}>
                      {locked && <><Icon name="lock" size={11} />{' '}</>}{opt.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        )}
        {/* Custom / Identify mode — Pro feature. Non-Pro users see a preview
            panel (coded mockup + description + CTA) instead of the note
            picker so they can understand what the mode does before deciding
            whether to upgrade. */}
        {mode === 'custom' && !isPro && (
          <View style={styles.section}>
            <View style={styles.identifyPreviewCard}>
              <Text style={styles.identifyPreviewEyebrow}>PREVIEW · PRO</Text>
              <Text style={styles.identifyPreviewTitle}>Identify</Text>
              <Text style={styles.identifyPreviewSub}>
                Pick any notes on the fretboard and see what chord or interval you're playing. A reverse chord dictionary for figuring out what your fingers are doing.
              </Text>

              {/* Coded mock of the identifier card — same visual language as
                  the real one, with a static example (C Major = C E G). */}
              <View style={styles.identifyMockCard}>
                <Text style={styles.identifyLabel}>This is</Text>
                <Text style={styles.identifyName}>C Major</Text>
                <Text style={styles.identifyDetail}>C (R) · E (3) · G (5)</Text>
              </View>

              <View style={styles.identifyMockCard}>
                <Text style={styles.identifyLabel}>This is</Text>
                <Text style={styles.identifyName}>Perfect 5th</Text>
                <Text style={styles.identifyDetail}>C → G</Text>
              </View>

              <TouchableOpacity
                onPress={() => requirePro(() => {}, 'Identify mode')}
                activeOpacity={0.85}
                style={styles.identifyUnlockBtn}
              >
                <Text style={styles.identifyUnlockBtnText}>Unlock Identify with Pro →</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Custom note picker */}
        {mode === 'custom' && isPro && (
          <View style={styles.section}>
            <View style={styles.customHeader}>
              <Text style={styles.sectionLabel}>Notes</Text>
              {customNotes.length > 0 && (
                <TouchableOpacity onPress={clearCustomNotes} activeOpacity={0.7} style={styles.clearBtn}>
                  <Text style={styles.clearBtnText}>Clear</Text>
                </TouchableOpacity>
              )}
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.pillRow}>
              {NOTES.map((note, i) => {
                const selected = customNotes.includes(i);
                const isRoot = i === root;
                return (
                  <TouchableOpacity key={note}
                    onPress={() => toggleCustomNote(i)}
                    style={[
                      styles.pill,
                      selected && (isRoot ? styles.pillRoot : styles.pillActive),
                    ]}
                    activeOpacity={0.7}>
                    <Text style={[
                      styles.pillText,
                      selected && (isRoot ? styles.pillTextRoot : styles.pillTextActive),
                    ]}>
                      {NOTE_DISPLAY[note] || note}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {/* Live identification — names whatever the user has picked.
                2 notes: friendly interval name. 3+ notes: best chord match,
                with each selected note's role (R / 3 / 5 / etc.) underneath.
                Falls back to "No exact chord" so the user knows they're free-
                improvising, not that the panel broke. Hidden for 0-1 notes
                (the pills above already show that state plenty clearly). */}
            {(() => {
              const id = identifyCustomSelection(customNotes, root);
              if (id.kind === 'none' || id.kind === 'note') return null;
              return (
                <View style={styles.identifyCard}>
                  <Text style={styles.identifyLabel}>This is</Text>
                  {id.kind === 'interval' && (
                    <>
                      <Text style={styles.identifyName}>{id.name}</Text>
                      <Text style={styles.identifyDetail}>
                        {NOTES[id.rootIdx]} → {NOTES[id.otherIdx]}
                      </Text>
                    </>
                  )}
                  {id.kind === 'chord' && (() => {
                    // Build a compact tag like "· no root, no 5" that only
                    // appears when the match dropped notes for playability.
                    const tags: string[] = [];
                    if (id.omittedRoot) tags.push('no root');
                    if (id.omitted5)    tags.push('no 5');
                    const badge = tags.length ? `  · ${tags.join(', ')}` : '';
                    return (
                      <>
                        <Text style={styles.identifyName}>
                          {chordRootName(id.rootIdx, id.chordKey)} {id.chordKey}
                          {badge ? <Text style={styles.identifyBadge}>{badge}</Text> : null}
                        </Text>
                        <Text style={styles.identifyDetail}>
                          {id.noteRoles
                            .map(r => `${spellNoteAt(id.rootIdx, symbolToDegreeIdx(r.symbol), r.note, chordRootLetter(id.rootIdx, id.chordKey))} (${r.symbol})`)
                            .join(' · ')}
                        </Text>
                      </>
                    );
                  })()}
                  {id.kind === 'noMatch' && (
                    <>
                      <Text style={styles.identifyName}>No exact chord</Text>
                      <Text style={styles.identifyDetail}>
                        {id.notes.slice().sort((a, b) => a - b).map(n => NOTES[n]).join(' · ')}
                      </Text>
                    </>
                  )}
                </View>
              );
            })()}

            <Text style={styles.customHint}>
              Tap a spot on the fretboard to mark just that position — great for building a voicing or quizzing yourself on the neck. Tap a note pill to light up that note everywhere. Use the root selector above to set your key — the root is colored differently when included.
            </Text>
          </View>
        )}
        {/* Position selector */}
        {mode === 'scales' && positions.length > 0 && (
          <View style={styles.section}>
            <View style={{ marginBottom: SPACE.sm }}>
              <PillSelector label="Position style" options={POSITION_SYSTEM_OPTIONS}
                value={positionSystem}
                onChange={v => {
                  if (!v) return;
                  setPositionSystem(v as PositionSystem);
                  // "All" lights the whole scale either way, so the switch
                  // would look like it did nothing — show the first pattern.
                  if (v === '3nps') setActivePosition(0);
                }}
                allowDeselect={false} />
            </View>
            <PillSelector label="Position" options={posOptions}
              value={activePosition === null ? 'all' : String(activePosition)}
              onChange={v => {
                // 3NPS pattern 1 is a free preview; the rest are Pro.
                const freePreview = positionSystem === '3nps' && v === '0';
                if (v !== null && v !== 'all' && !isPro && !freePreview) { requirePro(() => setActivePosition(Number(v)), 'individual scale positions'); return; }
                setActivePosition(v === null || v === 'all' ? null : Number(v));
              }}
              allowDeselect={false} />
          </View>
        )}
        {/* Triads in scale — shows how the chords of a key live inside its
            scale shape. The Fretboard pulses the active triad's notes and
            fades the rest of the scale back. */}
        {mode === 'scales' && (
          <View style={styles.section}>
            <PillSelector label="Triads in scale" options={TRIAD_OPTIONS}
              value={triadFilter}
              onChange={v => v && setTriadFilter(v as TriadFilter)}
              allowDeselect={false} />
            {triadFilter !== 'off' && (shownTriads.length === 0 ? (
              <Text style={styles.triadHint}>
                {scaleKey} has no {triadFilter === 'all' ? 'major or minor' : triadFilter} triads — every 3-note stack in it is {scaleKey === 'Whole Tone' ? 'augmented' : 'missing a note'}.
              </Text>
            ) : (
              <>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}
                  contentContainerStyle={[styles.pillRow, { marginTop: SPACE.sm }]}>
                  {shownTriads.map((t, i) => {
                    const active = activeTriad === t;
                    return (
                      <TouchableOpacity key={`${t.root}-${t.quality}`}
                        onPress={() => handleTriadTap(i)}
                        style={[styles.triadChip, active && styles.pillActive]}
                        activeOpacity={0.7}>
                        <Text style={[styles.triadRoman, active && styles.triadRomanActive]}>{t.roman}</Text>
                        <Text style={[styles.pillText, active && styles.pillTextActive]}>{t.name}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
                <Text style={styles.triadHint}>
                  {activeTriad ? (
                    <>
                      <Text style={styles.triadHintStrong}>
                        {activeTriad.name} = {activeTriad.spelled.join(' · ')}
                      </Text>
                      {'  '}the {activeTriad.roman} chord. Tap it again to clear.
                    </>
                  ) : 'Tap a chord to see and hear it inside the scale.'}
                </Text>
                {activeTriad && (
                  <>
                    <View style={styles.triadSub}>
                      <PillSelector label="Label triad as" options={TRIAD_LABEL_OPTIONS}
                        value={triadRoles ? 'roles' : 'scale'}
                        onChange={v => v && setTriadRoles(v === 'roles')}
                        allowDeselect={false} />
                    </View>
                    <View style={styles.triadSub}>
                      <PillSelector label="String set · 1 = high e" options={STRING_SET_OPTIONS}
                        value={triadStringSet === null ? 'neck' : String(triadStringSet)}
                        onChange={v => v && setTriadStringSet(v === 'neck' ? null : Number(v))}
                        allowDeselect={false} />
                    </View>
                    {triadStringSet !== null && (
                      <View style={styles.triadSub}>
                        <PillSelector label="Inversion" options={INVERSION_OPTIONS}
                          value={triadInversion === null ? 'all' : String(triadInversion)}
                          onChange={v => v && setTriadInversion(v === 'all' ? null : Number(v) as 0 | 1 | 2)}
                          allowDeselect={false} />
                        <Text style={styles.triadHint}>
                          The lowest string names the inversion: root position has the R on the bottom, 1st inversion the {activeTriad.quality === 'minor' ? '♭3' : '3'}, 2nd inversion the 5.
                        </Text>
                      </View>
                    )}
                  </>
                )}
              </>
            ))}
          </View>
        )}
        {/* CAGED shape selector + detail card */}
        {mode === 'caged' && (
          <View style={styles.section}>
            <View style={styles.triadSub}>
              <PillSelector label="Tonality" options={CAGED_TONALITY_OPTIONS}
                value={cagedTonality}
                onChange={v => v && setCagedTonality(v as CagedTonality)}
                allowDeselect={false} />
            </View>
            <View style={styles.triadSub}>
              <PillSelector label="Show" options={CAGED_LAYER_OPTIONS}
                value={cagedLayer}
                onChange={v => v && setCagedLayer(v as CagedLayer)}
                allowDeselect={false} />
            </View>
            <PillSelector label="CAGED shape" options={cagedOptions}
              value={activeCaged ?? 'all'}
              onChange={v => {
                if (v !== null && v !== 'all' && !isPro) { requirePro(() => setActiveCaged(v), 'individual CAGED shapes'); return; }
                setActiveCaged(v === 'all' ? null : v);
              }}
              allowDeselect={false} />
            {activeCaged && CAGED_SHAPES[activeCaged] && (() => {
              const shape = CAGED_SHAPES[activeCaged];
              const col = CAGED_COLORS[activeCaged];
              const minor = cagedTonality === 'minor';
              // Every octave the shape appears at. The caret is the root on
              // the anchor string; the highlighted span reaches below it for
              // most shapes (the scale sits a fret behind the A/G/E/D grips).
              const occurrences = getCagedOccurrences(root, activeCaged as CagedLetter, cagedTonality, cagedLayer);
              const caret = occurrences[0]?.caretFret ?? 0;
              const rootStringName = ['high E', 'B', 'G', 'D', 'A', 'low E'][shape.rootString];
              const barre = occurrences[0]?.barre;
              const spans = occurrences.map(o => `${o.start}–${o.end}`);
              const spanText = spans.length > 1
                ? `${spans.slice(0, -1).join(', ')} and ${spans[spans.length - 1]}`
                : spans[0] ?? '';
              const tips = CAGED_SHAPE_TIPS[activeCaged as keyof typeof CAGED_SHAPE_TIPS] ?? [];
              const protoRoot = CAGED_PROTOTYPE_ROOT[activeCaged];
              const protoNoteName = protoRoot !== undefined ? NOTES[protoRoot] : null;
              return (
                <View style={styles.cagedDetailCard}>
                  <View style={styles.cagedDetailHeader}>
                    <View style={[styles.cagedShapeBadge, { backgroundColor: col.fill }]}>
                      <Text style={styles.cagedShapeBadgeText}>{activeCaged}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.cagedShapeTitle}>{activeCaged}{cagedSuffix} shape</Text>
                      <Text style={styles.cagedShapeSub}>
                        Root on {rootStringName} string · {caret ? `fret ${caret}` : 'open'} · Frets {spanText}
                      </Text>
                      {barre && (
                        <Text style={styles.cagedShapeSub}>
                          Index finger barres fret {barre.fret}
                        </Text>
                      )}
                    </View>
                  </View>

                  {/* Prototype chord diagram — shows what the CAGED letter's
                      reference shape actually LOOKS like (e.g. C shape =
                      open C major). The fretboard above already shows where
                      this shape sits for the user's selected root; this
                      diagram answers "what does the shape itself look
                      like?" which a support email surfaced as a real gap
                      in the app's CAGED explanation. */}
                  {protoRoot !== undefined && (
                    <View style={styles.cagedProtoWrap}>
                      <Text style={styles.cagedProtoLabel}>
                        Reference shape · {protoNoteName} {minor ? 'minor' : 'major'}
                      </Text>
                      <ChordBox
                        root={protoRoot}
                        chordKey={minor ? 'Minor' : 'Major'}
                        compact
                        lockToLabel={`${activeCaged}${cagedSuffix} shape`}
                      />
                      <Text style={styles.cagedProtoHint}>
                        {`Memorize this fingering. For your selected key the shape covers frets ${spanText}, and it repeats every 12 frets. The colored regions on the fretboard above show where it lives.`}
                      </Text>
                    </View>
                  )}

                  <Text style={styles.cagedShapeDesc}>{shape.description}</Text>
                  <View style={styles.cagedTipsList}>
                    {tips.map((tip, i) => (
                      <View key={i} style={styles.cagedTipRow}>
                        <View style={styles.cagedTipNumber}>
                          <Text style={styles.cagedTipNumberText}>{i + 1}</Text>
                        </View>
                        <Text style={styles.cagedTipText}>{tip}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              );
            })()}
          </View>
        )}
        <View style={styles.section}>
          <PillSelector label="Note labels" options={LABEL_OPTIONS} value={labelMode}
            onChange={v => v && setLabelMode(v as any)} allowDeselect={false} />
        </View>
        {/* Display section — readability controls. These apply across every
            fretboard mode and persist. Appearance is app-wide. */}
        <View style={styles.section}>
          <PillSelector label="Appearance" options={THEME_OPTIONS} value={themeName}
            onChange={v => v && setThemeName(v as ThemeName)} allowDeselect={false} />
        </View>
        <View style={styles.section}>
          <PillSelector label="Playing hand" options={HAND_OPTIONS} value={leftHanded ? 'left' : 'right'}
            onChange={v => v && setLeftHanded(v === 'left')} allowDeselect={false} />
        </View>
        {/* Anonymous usage events only (utils/track.ts): which features get
            used, never anything typed or identifying. */}
        <View style={styles.section}>
          <PillSelector label="Anonymous usage data" options={USAGE_OPTIONS} value={shareUsageData ? 'on' : 'off'}
            onChange={v => v && setShareUsageData(v === 'on')} allowDeselect={false} />
        </View>
        <View style={styles.section}>
          <PillSelector label="Label size" options={LABEL_SIZE_OPTIONS} value={labelSize}
            onChange={v => v && setLabelSize(v as any)} allowDeselect={false} />
        </View>
        <View style={styles.section}>
          <PillSelector label="Fret range" options={FRET_RANGE_OPTIONS} value={fretRange}
            onChange={v => v && setFretRange(v as any)} allowDeselect={false} />
        </View>
        <View style={{ height: SPACE.xxl }} />
    </>
  );

  // Landscape (phone): the whole point of rotating is seeing the neck, so
  // the neck is all there is — no controls, no info panel. Fretboard's
  // sizing fits the full fret window to the long edge. left/right safe-area
  // edges matter here: that's where the notch lives in landscape.
  if (isLandscape && !isTablet) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <View style={styles.landscapeWrap}>
          <Fretboard onNotePress={handleNotePress} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <TopBar />

      {isTablet ? (
        /* ── iPad: fretboard fills top, controls in scrollable row below ── */
        <View style={styles.tabletLayout}>
          <View style={styles.tabletFbWrap}>
            <Fretboard onNotePress={handleNotePress} />
            {tapHint}
          </View>
          <ScrollView style={styles.tabletControls} showsVerticalScrollIndicator={false}>
            {controlsContent}
          </ScrollView>
          <InfoPanel />
        </View>
      ) : (
        /* ── Phone: original vertical stack ── */
        <View style={{ flex: 1 }}>
          <View style={styles.fbWrap}>
            <Fretboard onNotePress={handleNotePress} />
            {tapHint}
          </View>
          <ScrollView style={styles.controls} showsVerticalScrollIndicator={false}>

            {controlsContent}
          </ScrollView>
          <InfoPanel />
        </View>
      )}
    </SafeAreaView>
  );
}

const useStyles = makeStyles(COLORS => ({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  landscapeWrap: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  fbWrap: {
    backgroundColor: COLORS.bgElevated,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    paddingVertical: SPACE.md,
  },
  tapHint: {
    textAlign: 'center',
    fontSize: 12,
    color: COLORS.textMuted,
    marginTop: SPACE.xs,
  },
  controls: { flex: 1 },
  // iPad layout
  tabletLayout:    { flex: 1 },
  tabletFbWrap:    { backgroundColor: COLORS.bgElevated, borderBottomWidth: 1, borderBottomColor: COLORS.border, paddingVertical: SPACE.lg },
  tabletControls:  { flex: 1 },
  section: { marginTop: SPACE.lg },
  sectionLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: COLORS.textFaint,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    marginBottom: SPACE.sm,
    paddingHorizontal: SPACE.lg,
    fontFamily: FONT_FAMILY.mono,
  },
  pillRow: {
    flexDirection: 'row',
    paddingHorizontal: SPACE.lg,
    gap: 6,
    flexWrap: 'nowrap',
  },
  // Surface-fill chip (no hard border, accent ring on active state)
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADIUS.full,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  pillActive: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accent,
  },
  pillRoot: {
    backgroundColor: '#E8D44D',
    borderColor: '#C4A800',
  },
  pillTextRoot: {
    color: '#5C4400',
  },
  pillLocked: {
    opacity: 0.5,
  },
  triadChip: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADIUS.full,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  triadSub: {
    marginTop: SPACE.md,
  },
  triadRoman: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textFaint,
    fontFamily: FONT_FAMILY.mono,
  },
  triadRomanActive: {
    color: COLORS.accent,
  },
  triadHint: {
    fontSize: 12,
    color: COLORS.textMuted,
    paddingHorizontal: SPACE.lg,
    marginTop: SPACE.sm,
    lineHeight: 17,
  },
  triadHintStrong: {
    color: COLORS.text,
    fontWeight: '700',
  },
  playScaleBtn: {
    alignSelf: 'center',
    marginTop: SPACE.sm,
    marginHorizontal: SPACE.lg,
    paddingHorizontal: 28,
    paddingVertical: 11,
    borderRadius: RADIUS.full,
    backgroundColor: COLORS.accent,
  },
  playScaleBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1a1400',
    letterSpacing: 0.2,
  },
  speedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: SPACE.md,
    paddingHorizontal: SPACE.lg,
  },
  speedLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textMuted,
    marginRight: 4,
    letterSpacing: 0.3,
    textTransform: 'uppercase',
  },
  speedPill: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
  },
  speedPillActive: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accent,
  },
  speedPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  speedPillTextActive: {
    color: COLORS.text,
  },
  customHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: SPACE.lg,
  },
  clearBtn: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
  },
  clearBtnText: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  customHint: {
    fontSize: 11,
    color: COLORS.textFaint,
    paddingHorizontal: SPACE.lg,
    marginTop: SPACE.sm,
    lineHeight: 16,
  },
  // Live identification card — sits below the note pills in Custom mode.
  identifyCard: {
    marginTop: SPACE.md,
    marginHorizontal: SPACE.lg,
    padding: SPACE.md,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  identifyLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: COLORS.textMuted,
    letterSpacing: 1,
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  identifyName: {
    fontSize: 20,
    fontWeight: '700',
    color: COLORS.accent,
  },
  // Small inline "· no 5" tag for chord matches that dropped the 5th.
  // Same color but smaller + lighter weight so it reads as a secondary tag.
  identifyBadge: {
    fontSize: 13,
    fontWeight: '500',
    color: COLORS.textMuted,
    letterSpacing: 0.3,
  },
  identifyDetail: {
    marginTop: 4,
    fontSize: 12,
    color: COLORS.textMuted,
    lineHeight: 17,
  },
  // Preview panel shown to non-Pro users when they land on the Identify
  // tab. Coded mockup of the identifier card + short explainer + upsell.
  identifyPreviewCard: {
    marginHorizontal: SPACE.lg,
    padding: SPACE.lg,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.accent,
    backgroundColor: COLORS.accentSoft,
  },
  identifyPreviewEyebrow: {
    fontSize: 10,
    fontWeight: '700',
    color: COLORS.accent,
    letterSpacing: 1.5,
    marginBottom: 4,
  },
  identifyPreviewTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: COLORS.text,
    marginBottom: 6,
  },
  identifyPreviewSub: {
    fontSize: 13,
    color: COLORS.textMuted,
    lineHeight: 19,
    marginBottom: SPACE.md,
  },
  identifyMockCard: {
    padding: SPACE.md,
    marginBottom: SPACE.sm,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  identifyUnlockBtn: {
    marginTop: SPACE.md,
    paddingVertical: 12,
    paddingHorizontal: SPACE.lg,
    borderRadius: RADIUS.full,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
  },
  identifyUnlockBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#fff',
    letterSpacing: 0.2,
  },
  pillText: {
    fontSize: 13,
    fontWeight: '500',
    color: COLORS.textMuted,
    letterSpacing: 0.1,
  },
  pillTextActive: {
    color: COLORS.text,
    fontWeight: '600',
  },
  // CAGED detail card (replaces the legacy cagedInfo block).
  cagedDetailCard: {
    marginTop: SPACE.md,
    marginHorizontal: SPACE.lg,
    padding: SPACE.lg,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  cagedDetailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: SPACE.sm,
  },
  cagedShapeBadge: {
    width: 40, height: 40,
    borderRadius: RADIUS.md,
    alignItems: 'center', justifyContent: 'center',
  },
  cagedShapeBadgeText: {
    fontSize: 16, fontWeight: '700',
    color: '#fff',
    fontFamily: FONT_FAMILY.mono,
  },
  cagedShapeTitle: { fontSize: 16, fontWeight: '700', color: COLORS.text },
  cagedShapeSub:   { fontSize: 12, color: COLORS.textMuted, marginTop: 2 },
  cagedShapeDesc:  { fontSize: 13, color: COLORS.textMuted, lineHeight: 19, marginBottom: SPACE.md },
  // Prototype-shape mini diagram inside the CAGED detail card.
  cagedProtoWrap: {
    alignItems: 'center',
    paddingVertical: SPACE.md,
    marginBottom: SPACE.md,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: COLORS.border,
  },
  cagedProtoLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: COLORS.textMuted,
    letterSpacing: 1,
    textTransform: 'uppercase',
    marginBottom: SPACE.sm,
  },
  cagedProtoHint: {
    fontSize: 11,
    color: COLORS.textFaint,
    lineHeight: 16,
    marginTop: SPACE.sm,
    paddingHorizontal: SPACE.md,
    textAlign: 'center',
  },
  cagedTipsList:   { gap: 10 },
  cagedTipRow:     { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  cagedTipNumber:  {
    width: 18, height: 18, borderRadius: 9,
    backgroundColor: COLORS.accentSoft,
    alignItems: 'center', justifyContent: 'center',
    marginTop: 1,
  },
  cagedTipNumberText: {
    fontSize: 10, fontWeight: '700',
    color: COLORS.accent,
    fontFamily: FONT_FAMILY.mono,
  },
  cagedTipText:    { flex: 1, fontSize: 13, color: COLORS.text, lineHeight: 19 },
}));
