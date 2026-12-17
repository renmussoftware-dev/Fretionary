import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, useWindowDimensions } from 'react-native';
import Svg, { Circle, Line, Text as SvgText, G, Rect } from 'react-native-svg';
import { COLORS, RADIUS, SPACE, makeStyles } from '../constants/theme';
import { useStore, type ChordLabelMode } from '../store/useStore';
import { NOTES, CHORDS, OPEN_STRINGS, intervalColor, COLORS as MUSIC_COLORS } from '../constants/music';
import {
  getChordVoicings, spellNoteAt, symbolToDegreeIdx, chordRootLetter,
  type ChordVoicing,
} from '../utils/theory';

interface Props {
  root: number;
  chordKey: string;
  compact?: boolean; // smaller size for use in progression mini boxes
  // Lock the box to a specific voicing template (matched by template label
  // prefix — voicing labels include a fret-position suffix like "(3fr)" so
  // a startsWith check picks them out regardless of root). Hides the
  // navigator entirely. Used by the CAGED detail card to show "this is what
  // the C shape looks like" without letting the user accidentally swipe to
  // a different voicing.
  lockToLabel?: string;
  // 'interval' prints each note's role (R, ♭3, 5) instead of its name, and
  // labels open strings too, since they are part of the shape.
  labels?: ChordLabelMode;
}

// Compact dimensions (progressions mini boxes — always fixed)
const C_PAD_L = 18;
const C_PAD_T = 22;
const C_FRET_H = 18;
const C_STR_GAP = 15;
const C_DOT_R = 6;
const FRETS_SHOWN = 5;
const STRINGS = 6;

export default function ChordBox({ root, chordKey, compact = false, lockToLabel, labels = 'name' }: Props) {
  const styles = useStyles();
  const { width: screenW } = useWindowDimensions();
  const isTablet = screenW >= 768;

  // Scale full-size dimensions based on available width
  const scale = compact ? 1 : isTablet ? Math.min(2.2, (screenW * 0.55) / 160) : 1;
  const PAD_L = Math.round(52 * scale);  // enough room for fret number + dot radius on left
  const PAD_T = Math.round(44 * scale);
  const FRET_H = Math.round(28 * scale);
  const STR_GAP = Math.round(24 * scale);
  const DOT_R = Math.round(10 * scale);
  const PAD_R = Math.round((DOT_R + 8) * scale); // right padding scales with dot size
  const [voicingIdx, setVoicingIdx] = useState(0);
  const voicings = getChordVoicings(root, chordKey);

  if (voicings.length === 0) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>No voicing found</Text>
      </View>
    );
  }

  // Reset to 0 if root/chord changes and idx is out of range
  const safeIdx = Math.min(voicingIdx, voicings.length - 1);
  // If lockToLabel is set, find the voicing whose label starts with that
  // string and display it instead — useful for "show me the C shape" cases
  // where we want a fixed shape regardless of the user's voicing-nav state.
  const lockedIdx = lockToLabel
    ? voicings.findIndex(v => v.label.startsWith(lockToLabel))
    : -1;
  const displayIdx = lockedIdx >= 0 ? lockedIdx : safeIdx;
  const voicing = voicings[displayIdx];

  const pl = compact ? C_PAD_L : PAD_L;
  const pt = compact ? C_PAD_T : PAD_T;
  const fh = compact ? C_FRET_H : FRET_H;
  const sg = compact ? C_STR_GAP : STR_GAP;
  const dr = compact ? C_DOT_R : DOT_R;

  const svgW = pl + (STRINGS - 1) * sg + (compact ? 16 : PAD_R);
  const svgH = pt + FRETS_SHOWN * fh + (compact ? 12 : 16);

  // Left-handed boxes are mirrored: low E on the right.
  const leftHanded = useStore(s => s.leftHanded);
  function sx(s: number) { return pl + (leftHanded ? STRINGS - 1 - s : s) * sg; }
  function fy(f: number) { return pt + f * fh; }

  const ch = CHORDS[chordKey];

  return (
    <View style={compact ? styles.compactWrap : styles.wrap}>
      <Svg width={svgW} height={svgH} viewBox={`0 0 ${svgW} ${svgH}`}>
        {/* Root fret indicator — centered in the fret cell where the root sits */}
        {voicing.baseFret > 1 && (() => {
          const rootRow = voicing.rootFret - voicing.baseFret + 1;
          const markerY = fy(rootRow) - fh / 2;
          const markerX = compact ? pl - 10 : Math.max(12, pl - Math.round(14 * scale));
          return (
            <SvgText
              x={markerX}
              y={markerY + (compact ? 2.5 : Math.round(3.5 * scale))}
              fontSize={compact ? 7 : Math.round(9 * scale)}
              fill={COLORS.textMuted}
              textAnchor="middle"
            >
              {voicing.rootFret}fr
            </SvgText>
          );
        })()}

        {/* Nut or top border */}
        <Line
          x1={sx(0)} y1={fy(0)}
          x2={sx(STRINGS - 1)} y2={fy(0)}
          stroke={voicing.baseFret <= 1 ? COLORS.fb.nut : COLORS.fb.string}
          strokeWidth={voicing.baseFret <= 1 ? (compact ? 4 : 5) : 1.5}
        />

        {/* Fret lines */}
        {Array.from({ length: FRETS_SHOWN }, (_, i) => (
          <Line key={i}
            x1={sx(0)} y1={fy(i + 1)}
            x2={sx(STRINGS - 1)} y2={fy(i + 1)}
            stroke={COLORS.fb.fret} strokeWidth={1}
          />
        ))}

        {/* String lines */}
        {Array.from({ length: STRINGS }, (_, s) => (
          <Line key={s}
            x1={sx(s)} y1={fy(0)}
            x2={sx(s)} y2={fy(FRETS_SHOWN)}
            stroke={COLORS.fb.string}
            strokeWidth={compact ? 0.7 + (5 - s) * 0.12 : 1 + (5 - s) * 0.2}
          />
        ))}

        {/* Dots + open/muted markers — s=0=low E (frets[0]), s=5=high e (frets[5]) */}
        {voicing.frets.map((f, s) => {
          if (f === null) {
            return (
              <SvgText key={s}
                x={sx(s)} y={fy(0) - (compact ? 5 : 7)}
                textAnchor="middle"
                fontSize={compact ? 8 : 10}
                fill={COLORS.textMuted}
              >
                x
              </SvgText>
            );
          }
          const ni = (OPEN_STRINGS[5 - s] + f) % 12;
          const intv = (ni - root + 12) % 12;
          // Color by the note's INTERVAL ROLE in the chord, not by its index
          // in the intervals[] array. The pills above the diagram do this via
          // intervalColor(symbol); the diagram matches so a "4" pill (orange)
          // lines up with an orange dot on the neck, a "5" pill (green) with
          // a green dot, etc.
          const chIv = ch?.intervals.map((i: number) => i % 12) ?? [];
          const ivPos = chIv.indexOf(intv);
          const symbol = ivPos >= 0 ? ch?.intervalNames[ivPos] : undefined;
          const palette =
            ni === root ? MUSIC_COLORS.root :
            symbol ? intervalColor(symbol) :
            COLORS.tone;

          if (f === 0) {
            if (labels === 'interval' && symbol) {
              const r = compact ? 6 : 8;
              const oy = fy(0) - (compact ? 10 : 13);
              return (
                <G key={s}>
                  <Circle cx={sx(s)} cy={oy} r={r} fill="none" stroke={palette.stroke} strokeWidth={1.5} />
                  <SvgText x={sx(s)} y={oy + (compact ? 2 : 3)} textAnchor="middle"
                    fontSize={compact ? 5.5 : 8} fontWeight="600" fill={COLORS.text}>
                    {symbol}
                  </SvgText>
                </G>
              );
            }
            return (
              <Circle key={s}
                cx={sx(s)} cy={fy(0) - (compact ? 6 : 8)}
                r={compact ? 4 : 5}
                fill="none"
                stroke={COLORS.textMuted}
                strokeWidth={1.5}
              />
            );
          }

          const fretRow = f - voicing.baseFret + 1;
          if (fretRow < 1 || fretRow > FRETS_SHOWN) return null;

          const cy = fy(fretRow) - fh / 2;
          const fill = palette.fill;
          const stroke = palette.stroke;
          const textColor = palette.text;
          // Spell by the interval role we already resolved above, so a Cmin
          // diagram reads E♭ rather than D#. Notes with no role (shouldn't
          // happen for an in-chord tone) fall back to sharps.
          const noteName = symbol
            ? spellNoteAt(root, symbolToDegreeIdx(symbol), ni, chordRootLetter(root, chordKey))
            : NOTES[ni];
          const label = labels === 'interval' && symbol ? symbol : noteName;

          return (
            <G key={s}>
              <Circle cx={sx(s)} cy={cy} r={dr} fill={fill} stroke={stroke} strokeWidth={1.5} />
              {!compact && (
                <SvgText x={sx(s)} y={cy + 4} textAnchor="middle" fontSize={8} fontWeight="600" fill={textColor}>
                  {label}
                </SvgText>
              )}
              {compact && (
                <SvgText x={sx(s)} y={cy + 2.5} textAnchor="middle" fontSize={5.5} fontWeight="600" fill={textColor}>
                  {label}
                </SvgText>
              )}
            </G>
          );
        })}

        {/* String name labels at bottom */}
        {!compact && ['E', 'A', 'D', 'G', 'B', 'e'].map((name, s) => (
          <SvgText key={s}
            x={sx(s)} y={svgH - 3}
            textAnchor="middle" fontSize={9} fill={COLORS.textFaint}
          >
            {name}
          </SvgText>
        ))}
      </Svg>

      {/* Voicing navigator — hidden when locked to a specific shape */}
      {!lockToLabel && voicings.length > 1 && (
        <View style={[compact ? styles.compactNav : styles.nav, !compact && { width: svgW }]}>
          <TouchableOpacity
            onPress={() => setVoicingIdx(i => (i - 1 + voicings.length) % voicings.length)}
            style={[styles.navBtn, compact && styles.navBtnCompact]}
            activeOpacity={0.7}
          >
            <Text style={[styles.navArrow, compact && styles.navArrowCompact]}>{'‹'}</Text>
          </TouchableOpacity>

          {compact ? (
            // Compact: just dots
            <View style={styles.compactDots}>
              {voicings.map((_, i) => (
                <TouchableOpacity key={i} onPress={() => setVoicingIdx(i)} activeOpacity={0.7}>
                  <View style={[styles.dot, i === safeIdx && styles.dotActive]} />
                </TouchableOpacity>
              ))}
            </View>
          ) : (
            // Full: label + position badge + dots
            <View style={styles.navCenter}>
              <Text style={styles.voicingLabel} numberOfLines={1}>{voicing.label}</Text>
              <View style={styles.dotRow}>
                {voicings.map((v, i) => (
                  <TouchableOpacity key={i} onPress={() => setVoicingIdx(i)} activeOpacity={0.7}>
                    <View style={[styles.dot, i === safeIdx && styles.dotActive]} />
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}

          <TouchableOpacity
            onPress={() => setVoicingIdx(i => (i + 1) % voicings.length)}
            style={[styles.navBtn, compact && styles.navBtnCompact]}
            activeOpacity={0.7}
          >
            <Text style={[styles.navArrow, compact && styles.navArrowCompact]}>{'›'}</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Neck position pills — full size only, aligned with nav */}
      {!compact && !lockToLabel && voicings.length > 1 && (
        <View style={[styles.pillRowWrap, { width: svgW }]}>
          {voicings.map((v, i) => (
            <TouchableOpacity key={i} onPress={() => setVoicingIdx(i)} activeOpacity={0.7}
              style={[styles.pill, i === safeIdx && styles.pillActive]}>
              <Text style={[styles.pillText, i === safeIdx && styles.pillTextActive]}>
                {v.position}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </View>
  );
}

const useStyles = makeStyles(COLORS => ({
  wrap:           { alignItems: 'center' },
  compactWrap:    { alignItems: 'center' },
  empty:          { padding: SPACE.lg, alignItems: 'center' },
  emptyText:      { fontSize: 11, color: COLORS.textFaint },

  nav:            { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4, justifyContent: 'center' },
  compactNav:     { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3 },
  navBtn:         { width: 28, height: 28, borderRadius: 14, borderWidth: 1, borderColor: COLORS.border, alignItems: 'center', justifyContent: 'center', backgroundColor: COLORS.surfaceHigh },
  navBtnCompact:  { width: 18, height: 18, borderRadius: 9 },
  navArrow:       { fontSize: 18, color: COLORS.text, lineHeight: 22 },
  navArrowCompact:{ fontSize: 13, color: COLORS.textMuted, lineHeight: 17 },

  navCenter:      { alignItems: 'center', gap: 4 },
  voicingLabel:   { fontSize: 11, fontWeight: '500', color: COLORS.textMuted },

  dotRow:         { flexDirection: 'row', gap: 5 },
  compactDots:    { flexDirection: 'row', gap: 3 },
  dot:            { width: 6, height: 6, borderRadius: 3, backgroundColor: COLORS.surfaceHigh, borderWidth: 1, borderColor: COLORS.border },
  dotActive:      { backgroundColor: COLORS.accent, borderColor: COLORS.accent },

  pillRow:        { flexDirection: 'row', gap: 5, paddingHorizontal: 4, marginTop: 6 },
  pillRowWrap:    { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8, paddingHorizontal: 4, justifyContent: 'center' },
  pill:           { height: 30, paddingHorizontal: 14, paddingVertical: 0, borderRadius: 15, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.surfaceHigh, alignItems: 'center', justifyContent: 'center' },
  pillActive:     { backgroundColor: COLORS.accent, borderColor: COLORS.accent },
  pillText:       { fontSize: 11, fontWeight: '500', color: COLORS.textMuted, lineHeight: 14 },
  pillTextActive: { color: '#fff' },
}));
