import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, ScrollView, View, StyleSheet, useWindowDimensions } from 'react-native';
import Svg, {
  Rect, Circle, Line, Polyline, Text as SvgText, G, Defs, LinearGradient, RadialGradient, Stop,
} from 'react-native-svg';
import {
  NOTES, SCALES, CHORDS,
  CAGED_COLORS, CAGED_ORDER, POSITION_COLORS, COLORS as MUSIC_COLORS,
  intervalColor, scaleDegreeColorBucket, type CagedLetter,
} from '../constants/music';
import { COLORS, FONT_FAMILY, makeStyles } from '../constants/theme';
import {
  getScaleNotes, getChordNotes, getScalePositions,
  getCagedOccurrences, getCagedNotes, cagedScaleKey, isInCagedOccurrence,
  noteLabel, getTriadShapes, triadRoleLabel, type CagedOccurrence,
} from '../utils/theory';
import { useStore, useIdentifyNotes, FRET_RANGES, type LabelSize } from '../store/useStore';
import { getTuning, tuningNoteClasses, STANDARD_TUNING } from '../constants/tunings';

const TOTAL_FRETS = 24;
const STR_COUNT = 6;
// Inlay dot positions — standard 24-fret layout. The 12 and 24 positions
// are doubles (rendered as two dots) since they mark the octave and
// double-octave respectively.
const INLAY_FRETS = [3, 5, 7, 9, 12, 15, 17, 19, 21, 24];

// Per-size font sizes for note labels inside the dots. 'sm' matches the
// long-shipped default that a support email called out as hard to read;
// 'md' (the new default) bumps both sizes by +2pt for everyone, and 'lg'
// adds another +2 for users with vision needs. Dot radius isn't scaled —
// keeping it constant makes the bigger font fill more of the circle,
// which is what actually improves readability.
const LABEL_FONT_SHORT: Record<LabelSize, number> = { sm: 9,  md: 11, lg: 13 };
const LABEL_FONT_LONG:  Record<LabelSize, number> = { sm: 7,  md: 9,  lg: 11 };

// Visual treatment for in-position vs out-of-position notes.
// Per the Obsidian redesign: in-position notes pop, out-of-position notes
// shrink to 86% scale and drop to 32% opacity (vs the prior equal-weight 18%).
const IN_RANGE_OPACITY = 1;
const OUT_OF_RANGE_OPACITY = 0.32;
const OUT_OF_RANGE_SCALE = 0.86;

// Triad highlight: scale notes outside the active triad fade back so the
// three chord tones read as a shape inside the scale.
const TRIAD_DIM_OPACITY = 0.22;
const TRIAD_DIM_SCALE = 0.82;
const TRIAD_PULSE_MS = 1000;

// Tap-to-hear: the ring that expands from a tapped note.
const TAP_PULSE_MS = 420;

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

// Outline colors for triad shapes on a string set, by inversion
// (root position / 1st / 2nd). Exported so the controls can show a legend.
export const INVERSION_COLORS = [POSITION_COLORS[0].fill, POSITION_COLORS[1].fill, POSITION_COLORS[3].fill];

interface Props {
  // Called with the MIDI pitch of a tapped note so the screen can sound it.
  // The audio engine lives on the screen, not here: every useAudioEngine
  // instance loads its own copy of the sample set.
  onNotePress?: (midi: number) => void;
}

export default function Fretboard({ onNotePress }: Props) {
  const styles = useStyles();
  const { width: screenW, height: screenH } = useWindowDimensions();
  // Shortest edge — a phone turned landscape must not classify as a tablet.
  const isTablet = Math.min(screenW, screenH) >= 768;
  const isLandscape = screenW > screenH;

  const { root, scaleKey, chordKey, mode, labelMode, activePosition, activeCaged, cagedTonality, cagedLayer, tuningId, customNotes, customCells, labelSize, fretRange } = useStore();
  const identifyNotes = useIdentifyNotes();
  const playbackHighlight = useStore(s => s.playbackHighlight);
  const triadHighlight = useStore(s => s.triadHighlight);
  // Triads only make sense against a scale.
  const triad = mode === 'scales' ? triadHighlight : null;
  const triadNotes = triad?.notes ?? null;
  const triadKey = triad
    ? `${triad.notes.join(',')}|${triad.stringSet}|${triad.inversion}`
    : '';

  // One shared 0→1 loop drives every triad ring so they pulse in unison.
  // Restarts from 0 whenever the triad changes so each new chord "lands"
  // with a fresh pulse.
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!triadKey) return;
    pulse.setValue(0);
    const loop = Animated.loop(
      Animated.timing(pulse, {
        toValue: 1, duration: TRIAD_PULSE_MS,
        easing: Easing.out(Easing.quad), useNativeDriver: false,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [triadKey, pulse]);
  // Tap-to-hear feedback: one ring expands from the tapped cell. A fresh tap
  // restarts it, on the same cell or another.
  const [tapCell, setTapCell] = useState<string | null>(null);
  const tapPulse = useRef(new Animated.Value(0)).current;
  function pulseCell(key: string) {
    setTapCell(key);
    tapPulse.stopAnimation();
    tapPulse.setValue(0);
    Animated.timing(tapPulse, {
      toValue: 1, duration: TAP_PULSE_MS,
      easing: Easing.out(Easing.quad), useNativeDriver: false,
    }).start(({ finished }) => { if (finished) setTapCell(null); });
  }

  // Only used in Custom mode — every fret position becomes a tap target
  // that toggles just that one position on/off (not every instance of the
  // pitch), so the user can fill in the neck themselves.
  const toggleCustomCell = useStore(s => s.toggleCustomCell);
  // Custom mode is Pro; non-Pro users see the Fretboard in read-only shape
  // (no tap-to-edit, no ghost dots) so the interactive tap-to-add doesn't
  // leak the feature outside the paywall. The Identify preview panel in
  // the controls area handles the upsell.
  const isPro = useStore(s => s.isPro);

  // Fret-range window. When the user picks a narrower range than 'all', we
  // hide everything outside [winStart, winEnd] AND grow FRET_W so the
  // remaining range fills the available width — the point of "focus on
  // first 5 frets" is to actually see them larger, not just clip the rest.
  const range = FRET_RANGES[fretRange];
  const winStart = range.start;
  const winEnd = range.end;
  const showNut = winStart === 0;
  const cellCount = showNut ? winEnd : winEnd - winStart + 1;

  // Scale fretboard dimensions based on screen width
  const LEFT_PAD = isTablet ? 36 : 30;
  const TOP_PAD = isTablet ? 32 : 28;
  const NUT_W = 8;
  const STR_H = isTablet ? 44 : 36;
  const DOT_R = isTablet ? 17 : 14;

  // FRET_W: for the full neck on a portrait phone, keep the original fixed
  // 56px (lets the existing horizontal scroll work). For narrower ranges, on
  // tablet, or in landscape — where seeing the whole neck at once is the
  // point of rotating — fit the range to the available width instead.
  const isFullRangePhone = fretRange === 'all' && !isTablet && !isLandscape;
  const availableW = screenW - (isTablet ? 100 : 60);
  const FRET_W = isFullRangePhone
    ? 56
    : Math.floor((availableW - (showNut ? NUT_W : 0)) / cellCount);

  const SVG_W = LEFT_PAD + (showNut ? NUT_W : 0) + cellCount * FRET_W + 18;

  // Left-handed: the neck is drawn mirrored, nut on the right. Every x goes
  // through mx() rather than flipping the SVG, so the labels stay readable.
  const leftHanded = useStore(s => s.leftHanded);
  const mx = (x: number) => (leftHanded ? SVG_W - x : x);
  // When the neck is wider than the screen, a mirrored one has to open
  // scrolled to its right-hand end, where the nut is.
  const scrollRef = useRef<ScrollView>(null);
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      if (leftHanded) scrollRef.current?.scrollToEnd({ animated: false });
      else scrollRef.current?.scrollTo({ x: 0, animated: false });
    });
    return () => cancelAnimationFrame(id);
  }, [leftHanded, SVG_W]);
  const SVG_H = TOP_PAD + (STR_COUNT - 1) * STR_H + 40;

  function fretX(f: number) {
    // Open string (fret 0) sits at the nut. Only meaningful when the window
    // includes the open position.
    if (showNut && f === 0) return mx(LEFT_PAD + NUT_W / 2);
    // Offset within the rendered cell grid. cellIdx 0 = leftmost fretted
    // cell. For windowed ranges (winStart > 0) the leftmost cell holds the
    // winStart fret itself.
    const cellIdx = f - (showNut ? 1 : winStart);
    return mx(LEFT_PAD + (showNut ? NUT_W : 0) + cellIdx * FRET_W + FRET_W / 2);
  }
  // X-coordinate of the metal fret line at the END (high-fret side) of the
  // cell holding fret f. Used for drawing fret bars and the bounding box of
  // position/CAGED highlight rectangles.
  function fretLineX(f: number) {
    const offsetFromLeftmostCell = f - (showNut ? 1 : winStart) + 1;
    return mx(LEFT_PAD + (showNut ? NUT_W : 0) + offsetFromLeftmostCell * FRET_W);
  }
  // X-coordinate of the nut-side edge of the cell holding fret f; the open
  // "cell" starts at the outer edge of the nut.
  function cellStartX(f: number) {
    if (f === 0 && showNut) return mx(LEFT_PAD);
    return fretX(f) + (leftHanded ? FRET_W / 2 : -FRET_W / 2);
  }
  function strY(s: number) { return TOP_PAD + s * STR_H; }

  // CAGED is defined by standard-tuning open shapes — force standard for that mode.
  const activeTuning = mode === 'caged' ? STANDARD_TUNING : getTuning(tuningId);
  const noteClasses = useMemo(() => tuningNoteClasses(activeTuning), [activeTuning]);
  const stringNames = activeTuning.stringNames;

  // Sounding pitch of a cell. Rows run high→low, tuning.midi runs low→high.
  function cellMidi(s: number, f: number) {
    return activeTuning.midi[STR_COUNT - 1 - s] + f;
  }

  // Every lit note sounds when tapped, in every mode. In Identify (Pro) the
  // tap also toggles the position, and only sounds when it adds the note —
  // taking a note away shouldn't play it.
  function handleCellPress(s: number, f: number, ni: number, editable: boolean) {
    const adding = !editable || !isCustomSelected(s, f, ni);
    if (editable) toggleCustomCell(s, f, noteClasses);
    if (!adding) return;
    pulseCell(`${s}:${f}`);
    onNotePress?.(cellMidi(s, f));
  }

  const activeNotes = useMemo(() => {
    if (mode === 'chords') return getChordNotes(root, chordKey);
    if (mode === 'custom') return identifyNotes;
    return getScaleNotes(root, scaleKey);
  }, [root, scaleKey, chordKey, mode, identifyNotes]);

  // Custom mode: a position is lit only if its pitch was picked neck-wide
  // from the pills, or that exact string/fret was tapped.
  const customCellSet = useMemo(() => new Set(customCells), [customCells]);
  function isCustomSelected(s: number, f: number, ni: number) {
    return customNotes.includes(ni) || customCellSet.has(`${s}:${f}`);
  }

  const positionSystem = useStore(s => s.positionSystem);
  const positions = useMemo(() =>
    mode === 'scales' ? getScalePositions(root, scaleKey, noteClasses, positionSystem) : [],
    [root, scaleKey, mode, noteClasses, positionSystem],
  );

  // String-set mode: only the closed triad shapes on those three strings
  // count as "in the triad". Keyed by "s:f" → inversion for the dot loop.
  const triadShapes = useMemo(() => {
    if (!triad || triad.stringSet === null) return null;
    const all = getTriadShapes(triad.notes, triad.stringSet, noteClasses, TOTAL_FRETS);
    return triad.inversion === null ? all : all.filter(sh => sh.inversion === triad.inversion);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [triadKey, noteClasses]);
  const triadShapeCells = useMemo(() => {
    const m = new Map<string, number>();
    triadShapes?.forEach(sh => sh.cells.forEach(c => m.set(`${c.s}:${c.f}`, sh.inversion)));
    return m;
  }, [triadShapes]);

  // Each shape at every octave it appears, keyed by letter. The selected
  // shape reads its own list; "All" colors a dot by the first shape it sits in.
  const cagedOccurrences = useMemo(() => {
    const m = new Map<CagedLetter, CagedOccurrence[]>();
    if (mode !== 'caged') return m;
    for (const shape of CAGED_ORDER) {
      m.set(shape, getCagedOccurrences(root, shape, cagedTonality, cagedLayer));
    }
    return m;
  }, [root, mode, cagedTonality, cagedLayer]);
  const activeOccurrences = activeCaged
    ? cagedOccurrences.get(activeCaged as CagedLetter) ?? []
    : [];

  const cagedNotes = useMemo(() =>
    mode === 'caged' ? getCagedNotes(root, cagedTonality, cagedLayer) : [],
    [root, mode, cagedTonality, cagedLayer],
  );
  const labelScaleKey = mode === 'caged' ? cagedScaleKey(cagedTonality, cagedLayer) : scaleKey;

  function cagedShapeAt(string: number, fret: number): CagedLetter | null {
    for (const shape of CAGED_ORDER) {
      if (cagedOccurrences.get(shape)?.some(o => isInCagedOccurrence(o, string, fret))) return shape;
    }
    return null;
  }

  function isInRange(string: number, fret: number): boolean {
    if (mode === 'scales' && activePosition !== null) {
      const pos = positions[activePosition];
      if (!pos) return false;
      // Pentatonic boxes and 3NPS list their exact cells; other scales are a fret window.
      if (pos.cells) return pos.cells.has(`${string}:${fret}`);
      return fret >= pos.start && fret <= pos.end;
    }
    if (mode === 'caged' && activeCaged) {
      return activeOccurrences.some(o => isInCagedOccurrence(o, string, fret));
    }
    // Chord layer with every shape: notes outside all five grips fade back.
    if (mode === 'caged' && cagedLayer === 'chord') {
      return cagedShapeAt(string, fret) !== null;
    }
    return true;
  }

  function getNoteColor(noteIdx: number, string: number, fret: number) {
    const notes = mode === 'caged' ? cagedNotes : activeNotes;
    if (!notes.includes(noteIdx)) return null;
    const inRange = isInRange(string, fret);
    const opacity = inRange ? IN_RANGE_OPACITY : OUT_OF_RANGE_OPACITY;
    const scale = inRange ? 1 : OUT_OF_RANGE_SCALE;

    if (noteIdx === root) return { ...MUSIC_COLORS.root, opacity, scale, isRoot: true };

    if (mode === 'chords') {
      // Color by the note's INTERVAL ROLE in the chord (matches the symbol-
      // based pills shown beneath the chord in the chord library), not by
      // its index in the intervals[] array. Previously a Sus4's 4th and a
      // Power 5's 5th both got the "third" color because they were at
      // intervals[1] — visually mismatching the pills.
      const ch = CHORDS[chordKey];
      const intv = (noteIdx - root + 12) % 12;
      const ci = ch.intervals.map(i => i % 12);
      const pos = ci.indexOf(intv);
      const symbol = pos >= 0 ? ch.intervalNames[pos] : undefined;
      if (symbol && symbol !== 'R') return { ...intervalColor(symbol), opacity, scale, isRoot: false };
    }

    if (mode === 'scales') {
      // Color by the degree's INTERVAL ROLE (via scaleDegreeColorBucket),
      // not by its position in the scale's degree list. The position-based
      // rule worked for heptatonic scales (Major's degree[2] is always a
      // 3rd, degree[4] is always a 5th) but mis-painted non-heptatonic
      // scales: Pentatonic Minor's ♭3 sat at position 1 and went uncolored,
      // its 4 sat at position 2 and was painted RED as if it were a third.
      // Now: ♭3 → third red, 4 → scaleTone gray, 5 → fifth green, ♭7 →
      // ext blue, with 2/4/6 staying gray so the 1-3-5-7 arpeggio still
      // reads through the scale.
      const sc = SCALES[scaleKey];
      const intv = (noteIdx - root + 12) % 12;
      if (sc) {
        let cum = 0;
        const semitones = [0];
        for (const s of sc.steps) { cum += s; semitones.push(cum % 12); }
        const pos = semitones.indexOf(intv);
        if (pos >= 0) {
          const bucket = scaleDegreeColorBucket(sc.degrees[pos]);
          if (bucket === 'third') return { ...MUSIC_COLORS.third,     opacity, scale, isRoot: false };
          if (bucket === 'fifth') return { ...MUSIC_COLORS.fifth,     opacity, scale, isRoot: false };
          if (bucket === 'ext')   return { ...MUSIC_COLORS.extension, opacity, scale, isRoot: false };
          // 'tone' (2/4/6) intentionally falls through to scaleTone gray.
        }
      }
    }

    if (mode === 'custom') {
      // Color by interval relative to root — no scale context
      const intv = (noteIdx - root + 12) % 12;
      if (intv === 3 || intv === 4)   return { ...MUSIC_COLORS.third,     opacity, scale, isRoot: false }; // 3rd
      if (intv === 7)                 return { ...MUSIC_COLORS.fifth,     opacity, scale, isRoot: false }; // 5th
      if (intv === 10 || intv === 11) return { ...MUSIC_COLORS.extension, opacity, scale, isRoot: false }; // 7th
    }

    if (mode === 'caged' && activeCaged) {
      const col = CAGED_COLORS[activeCaged];
      return { fill: col.fill, stroke: col.stroke, text: '#fff', opacity, scale, isRoot: false };
    }

    if (mode === 'caged' && !activeCaged) {
      const shape = cagedShapeAt(string, fret);
      if (shape) {
        const col = CAGED_COLORS[shape];
        return { fill: col.fill, stroke: col.stroke, text: '#fff', opacity, scale, isRoot: false };
      }
    }

    return { ...COLORS.tone, opacity, scale, isRoot: false };
  }

  const inlayColor   = COLORS.fb.inlay;
  const fretColor    = COLORS.fb.fret;
  const fretColorHL  = COLORS.fb.fretStrong;
  const stringColor  = COLORS.fb.string;
  const nutColor     = COLORS.fb.nut;
  const ringColor    = COLORS.fb.ring;

  return (
    <ScrollView ref={scrollRef} horizontal showsHorizontalScrollIndicator={false}
      onContentSizeChange={() => { if (leftHanded) scrollRef.current?.scrollToEnd({ animated: false }); }}
      style={styles.scroll} contentContainerStyle={styles.scrollContent}>
      <Svg width={SVG_W} height={SVG_H} viewBox={`0 0 ${SVG_W} ${SVG_H}`}>
        <Defs>
          {/* Position highlight: vertical gradient (no harsh outline) */}
          <LinearGradient id="posHL" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={COLORS.accent} stopOpacity="0.20" />
            <Stop offset="100%" stopColor={COLORS.accent} stopOpacity="0.08" />
          </LinearGradient>
          {/* Soft radial glow under the active root note */}
          <RadialGradient id="rootGlow" cx="50%" cy="50%" r="50%">
            <Stop offset="0%" stopColor={MUSIC_COLORS.root.fill} stopOpacity="0.45" />
            <Stop offset="100%" stopColor={MUSIC_COLORS.root.fill} stopOpacity="0" />
          </RadialGradient>
          {/* White-ish glow used to mark the currently-playing note during
              scale playback. Different hue from rootGlow so it reads as
              "now playing" rather than "this is the root." */}
          <RadialGradient id="playGlow" cx="50%" cy="50%" r="50%">
            <Stop offset="0%" stopColor={ringColor} stopOpacity="0.7" />
            <Stop offset="100%" stopColor={ringColor} stopOpacity="0" />
          </RadialGradient>
        </Defs>

        {/* Inlay dots — skipped when outside the visible window */}
        {INLAY_FRETS.filter(f => f >= winStart && f <= winEnd).map(f => {
          const x = fretX(f);
          // Octave frets (12 and 24) get double dots — the standard
          // guitar-neck convention marks the two octaves that way.
          if (f === 12 || f === 24) return (
            <G key={f}>
              <Circle cx={x} cy={strY(1.5)} r={3.5} fill={inlayColor} />
              <Circle cx={x} cy={strY(3.5)} r={3.5} fill={inlayColor} />
            </G>
          );
          return <Circle key={f} cx={x} cy={strY(2.5)} r={3.5} fill={inlayColor} />;
        })}

        {/* Position highlight — clamped to the visible window. If the
            position lies entirely outside the window, the rect collapses
            and renders nothing visible. */}
        {mode === 'scales' && activePosition !== null && positions[activePosition] && (() => {
          const pos = positions[activePosition];
          // 3NPS: one band per string, so diagonal patterns read as a
          // staircase instead of a window spanning most of the neck.
          if (pos.stepped && pos.cells) {
            const spans = new Map<number, [number, number]>();
            pos.cells.forEach(key => {
              const [s, f] = key.split(':').map(Number);
              const sp = spans.get(s);
              spans.set(s, sp ? [Math.min(sp[0], f), Math.max(sp[1], f)] : [f, f]);
            });
            return (
              <G>
                {[...spans].map(([s, [lo, hi]]) => {
                  const a = Math.max(lo, winStart);
                  const b = Math.min(hi, winEnd);
                  if (a > b) return null;
                  const x1 = cellStartX(a);
                  const x2 = fretLineX(b);
                  return (
                    <Rect key={s} x={Math.min(x1, x2)} y={strY(s) - STR_H / 2} width={Math.abs(x2 - x1)} height={STR_H}
                      rx={8} fill="url(#posHL)" />
                  );
                })}
              </G>
            );
          }
          const clampedStart = Math.max(pos.start, winStart);
          const clampedEnd = Math.min(pos.end, winEnd);
          if (clampedStart > clampedEnd) return null;
          const x1 = cellStartX(clampedStart);
          const x2 = fretLineX(clampedEnd);
          return (
            <Rect x={Math.min(x1, x2)} y={strY(0) - 14} width={Math.abs(x2 - x1)} height={(STR_COUNT - 1) * STR_H + 28}
              rx={10} fill="url(#posHL)" />
          );
        })()}

        {/* CAGED highlight. On the Chord layer a soft bar marks the index
            finger's barre. (A dashed line used to mark the root fret here;
            players read it as the barre and fretted one fret too high.) */}
        {mode === 'caged' && activeCaged && activeOccurrences.map(occ => {
          const col = CAGED_COLORS[activeCaged];
          const clampedStart = Math.max(occ.start, winStart);
          const clampedEnd = Math.min(occ.end, winEnd);
          if (clampedStart > clampedEnd) return null;
          const x1 = cellStartX(clampedStart);
          const x2 = fretLineX(clampedEnd);
          const barre = occ.barre && occ.barre.fret >= winStart && occ.barre.fret <= winEnd ? occ.barre : null;
          return (
            <G key={occ.caretFret}>
              <Rect x={Math.min(x1, x2)} y={strY(0) - 14} width={Math.abs(x2 - x1)} height={(STR_COUNT - 1) * STR_H + 28}
                rx={10} fill={col.light} />
              {barre && (
                <Rect
                  x={fretX(barre.fret) - DOT_R * 0.55}
                  y={strY(barre.fromString) - DOT_R}
                  width={DOT_R * 1.1}
                  height={strY(barre.toStr) - strY(barre.fromString) + DOT_R * 2}
                  rx={DOT_R * 0.55}
                  fill={col.fill} fillOpacity={0.45}
                />
              )}
            </G>
          );
        })}

        {/* Frets — only render lines for frets in the visible window. For
            showNut ranges that's frets 1..winEnd. For mid-neck ranges
            (winStart > 0) the leftmost fret line is at the window's left
            edge (winStart) plus everything after. */}
        {Array.from({ length: cellCount }, (_, i) => (showNut ? i + 1 : winStart + i)).map(f => (
          <Line key={f}
            x1={fretLineX(f)} y1={strY(0) - 10}
            x2={fretLineX(f)} y2={strY(5) + 10}
            stroke={(f === 12 || f === 24) ? fretColorHL : fretColor} strokeWidth={1}
          />
        ))}

        {/* Strings — hairline with thickness gradient. Width follows the
            window: from the leftmost cell edge to the rightmost. */}
        {Array.from({ length: STR_COUNT }, (_, s) => (
          <G key={s}>
            <Line
              x1={mx(LEFT_PAD)} y1={strY(s)}
              x2={mx(LEFT_PAD + (showNut ? NUT_W : 0) + cellCount * FRET_W)} y2={strY(s)}
              stroke={stringColor} strokeWidth={0.7 + (s / STR_COUNT) * 1.4}
            />
            <SvgText
              x={mx(LEFT_PAD - 10)} y={strY(s) + 4}
              textAnchor="middle" fontSize={11} fill={COLORS.fb.label}
              fontFamily={FONT_FAMILY.mono} fontWeight="600"
            >
              {stringNames[s]}
            </SvgText>
          </G>
        ))}

        {/* Nut — only when the open position is part of the window. */}
        {showNut && (
          <Rect
            x={leftHanded ? mx(LEFT_PAD) - NUT_W : LEFT_PAD} y={strY(0) - 12}
            width={NUT_W} height={(STR_COUNT - 1) * STR_H + 24}
            rx={2} fill={nutColor} opacity={0.85}
          />
        )}

        {/* Fret numbers — only render the ones inside the window. For
            mid-neck windows we also show the leftmost fret number so the
            user knows where on the neck they are looking. */}
        {Array.from(new Set([
          ...[1,3,5,7,9,12,15,17,19,21,24].filter(f => f >= winStart && f <= winEnd),
          // Always include the window's leftmost fret as an orientation
          // marker when we're not showing the nut.
          ...(!showNut ? [winStart] : []),
        ])).sort((a, b) => a - b).map(f => (
          <SvgText key={f}
            x={fretX(f)}
            y={SVG_H - 6}
            textAnchor="middle" fontSize={11} fill={COLORS.fb.label}
            fontFamily={FONT_FAMILY.mono} fontWeight="600"
          >
            {f}
          </SvgText>
        ))}

        {/* Triad shape outlines — a soft band joining each shape's three
            notes, colored by inversion. Drawn under the dots. Shapes that
            fall partly outside the fret window are skipped. */}
        {triadShapes?.map((sh, i) => {
          if (sh.cells.some(c => c.f < winStart || c.f > winEnd)) return null;
          const pts = sh.cells.map(c => `${fretX(c.f)},${strY(c.s)}`).join(' ');
          return (
            <Polyline key={i} points={pts} fill="none"
              stroke={INVERSION_COLORS[sh.inversion]} strokeOpacity={0.35}
              strokeWidth={DOT_R * 2 + 6} strokeLinecap="round" strokeLinejoin="round" />
          );
        })}

        {/* Note dots — skip frets outside the visible window so we don't
            paint hidden notes into negative or oversized canvas regions.
            In Custom mode, every position renders (as a tap target with a
            subtle ghost dot when unselected) so the user can pick notes
            directly on the fretboard instead of hunting the pill row. */}
        {Array.from({ length: STR_COUNT }, (_, s) =>
          Array.from({ length: TOTAL_FRETS + 1 }, (_, f) => {
            if (f < winStart || f > winEnd) return null;
            const ni = (noteClasses[s] + f) % 12;
            const baseCol = mode === 'custom' && !isCustomSelected(s, f, ni)
              ? null
              : getNoteColor(ni, s, f);
            // Triad highlight: chord tones get a pulsing ring (the triad's
            // own root also gets a solid one), everything else fades back.
            // On a string set only the shape notes count.
            const inTriad = !!baseCol && !!triadNotes && (
              triadShapes ? triadShapeCells.has(`${s}:${f}`) : triadNotes.includes(ni)
            );
            const isTriadRoot = inTriad && ni === triadNotes![0];
            const triadDim = !!baseCol && !!triadNotes && !inTriad;
            // R / 3 / 5 view recolors chord tones by their role in the triad
            // (same palette as Chords mode) instead of their scale degree.
            const roleIdx = inTriad && triad!.roleLabels ? triadNotes!.indexOf(ni) : -1;
            const roleCol = roleIdx === 0 ? MUSIC_COLORS.root : roleIdx === 1 ? MUSIC_COLORS.third : roleIdx === 2 ? MUSIC_COLORS.fifth : null;
            const col = baseCol && roleCol ? { ...baseCol, ...roleCol, isRoot: roleIdx === 0 } : baseCol;
            // Custom mode is Pro. Non-Pro users still see the mode but the
            // fretboard falls back to non-interactive (no ghost dots, no
            // onPress) — the controls area shows a preview + upsell.
            const isCustom = mode === 'custom' && isPro;
            // Skip empty positions in non-Custom modes — the read-only
            // fretboard should stay uncluttered. In Custom mode we render
            // a ghost dot at empty positions to advertise tappability.
            if (!col && !isCustom) return null;
            const x = fretX(f);
            const y = strY(s);
            const label = !col ? ''
              : roleCol ? triadRoleLabel(triadNotes!, ni)
              : noteLabel(ni, root, labelMode, labelScaleKey, chordKey, mode);
            // User-controlled font size — the support-email request was that
            // labels were hard to read. Defaults to 'md' (11pt/9pt), one tier
            // above the old 'sm' baseline (9pt/7pt).
            const fs = label.length > 2 ? LABEL_FONT_LONG[labelSize] : LABEL_FONT_SHORT[labelSize];
            // When this note's pitch class matches the currently-playing
            // scale note, scale the dot up and overlay a bright white ring +
            // outer glow so all instances of that pitch on the neck "light up"
            // simultaneously. Lets the user see where the note they're hearing
            // lives across the entire fretboard.
            const isPlaying = col && playbackHighlight !== null && ni === playbackHighlight;
            const r = col
              ? DOT_R * col.scale * (isPlaying ? 1.35 : 1) * (triadDim ? TRIAD_DIM_SCALE : 1)
              : DOT_R;
            const groupOpacity = (col?.opacity ?? 1) * (triadDim ? TRIAD_DIM_OPACITY : 1);

            const inner = (
              <>
                {/* Oversized transparent hit target — makes the ~28px note
                    dots comfortable to tap on. Renders behind the visible dot
                    so touches on either land on the same handler. Custom mode
                    gets a wider one since its empty positions are targets too;
                    elsewhere it stops at half the string spacing so
                    neighbouring strings don't overlap. */}
                <Circle cx={x} cy={y} r={isCustom ? DOT_R * 1.5 : Math.min(STR_H, FRET_W) / 2} fill="transparent" />
                {/* Ghost dot on empty Custom positions — subtle visual
                    affordance that the position is tappable. Small enough
                    not to compete with the colored dots for selected notes. */}
                {isCustom && !col && (
                  <Circle
                    cx={x} cy={y} r={DOT_R * 0.4}
                    fill={COLORS.fb.ghostFill}
                    stroke={COLORS.fb.ghostStroke}
                    strokeWidth={0.8}
                  />
                )}
                {col && (
                  <>
                    {col.isRoot && col.opacity === 1 && (
                      <Circle cx={x} cy={y} r={DOT_R + 6} fill="url(#rootGlow)" />
                    )}
                    {isPlaying && (
                      <Circle cx={x} cy={y} r={DOT_R + 10} fill="url(#playGlow)" />
                    )}
                    {inTriad && (
                      <AnimatedCircle
                        cx={x} cy={y}
                        r={pulse.interpolate({ inputRange: [0, 1], outputRange: [r, r + 9] })}
                        fill="none"
                        stroke={isTriadRoot ? ringColor : col.fill}
                        strokeWidth={2}
                        strokeOpacity={pulse.interpolate({ inputRange: [0, 1], outputRange: [0.9, 0] })}
                      />
                    )}
                    <Circle
                      cx={x} cy={y} r={r}
                      fill={col.fill}
                      stroke={isPlaying || isTriadRoot ? ringColor : col.stroke}
                      strokeWidth={isPlaying ? 2.5 : isTriadRoot ? 2 : 1}
                    />
                    {tapCell === `${s}:${f}` && (
                      <AnimatedCircle
                        cx={x} cy={y}
                        r={tapPulse.interpolate({ inputRange: [0, 1], outputRange: [r, r + 11] })}
                        fill="none"
                        stroke={ringColor}
                        strokeWidth={2.5}
                        strokeOpacity={tapPulse.interpolate({ inputRange: [0, 1], outputRange: [0.95, 0] })}
                      />
                    )}
                    {label ? (
                      <SvgText
                        x={x} y={y + fs / 2 + 1}
                        textAnchor="middle" fontSize={fs} fontWeight="600"
                        fill={col.text}
                        fontFamily={FONT_FAMILY.mono}
                      >
                        {label}
                      </SvgText>
                    ) : null}
                  </>
                )}
              </>
            );

            return (
              <G key={`${s}-${f}`} opacity={groupOpacity} onPress={() => handleCellPress(s, f, ni, isCustom)}>
                {inner}
              </G>
            );
          })
        )}
      </Svg>
    </ScrollView>
  );
}

const useStyles = makeStyles(COLORS => ({
  scroll: { flexGrow: 0 },
  scrollContent: { paddingBottom: 4 },
}));
