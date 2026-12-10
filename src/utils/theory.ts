import {
  NOTES, OPEN_STRINGS, SCALES, CHORDS, CAGED_SHAPES, CAGED_ORDER,
  type CagedLetter, type CagedLayer, type CagedTonality,
} from '../constants/music';

export function getScaleNotes(root: number, scaleKey: string): number[] {
  const sc = SCALES[scaleKey];
  if (!sc) return [root];
  const notes = [root];
  let cur = root;
  for (let i = 0; i < sc.steps.length - 1; i++) {
    cur = (cur + sc.steps[i]) % 12;
    notes.push(cur);
  }
  return notes;
}

export function getChordNotes(root: number, chordKey: string): number[] {
  const ch = CHORDS[chordKey];
  if (!ch) return [root];
  return ch.intervals.map(iv => (root + iv) % 12);
}

// Width of a position, as an inclusive fret offset — 4 gives a 5-fret window,
// which is one hand span without shifting.
const POSITION_SPAN = 4;

// Box 1 is the E shape (root on low E); the rest follow up the neck.
const POSITION_ORDER: readonly CagedLetter[] = ['E', 'D', 'C', 'A', 'G'];

/**
 * The five scale positions, aligned to the five CAGED shapes for this root.
 *
 * Each CAGED band locates a chord shape on the neck; the position widens it
 * to a 5-fret hand span, which is the stretch of scale you actually play
 * around that shape. Anchoring to CAGED means the Positions pills and the
 * CAGED tab describe the same neck instead of two unrelated griddings, and
 * it lands on the shapes players already know.
 *
 * Numbering follows the standard pentatonic box convention: position 1 is
 * the E-shape window (root on the low E under the index finger — fret 5 for
 * A minor, fret 8 for C minor), then 2–5 climb the neck in CAGED order
 * E → D → C → A → G. Position 5 sits an octave down, directly behind
 * position 1, whenever that fits above the nut. The old ascending-fret
 * numbering gave the same box a different number in every key (C minor's
 * 5–8 box came out "Pos 3" instead of Box 5).
 *
 * This replaced a sliding-window search whose two filters could never fail
 * (`maxF - startFret <= 4` was tautological because f never exceeded
 * startFret+4, and any 6-string x 5-fret window clears `count >= 4`). Every
 * start fret therefore qualified, the merge thinned them to every third
 * fret, and the result was the constant 0-4/3-7/6-10/9-13/12-16 for all 12
 * roots and every scale — the boxes never moved when you changed key.
 *
 * Pentatonic and blues scales don't use these windows — see
 * getPentatonicBoxes — and every other scale gets exact cells around the
 * shape's scale window — see getCagedScalePositions. The windows are CAGED
 * geometry in standard tuning (which is what the CAGED tab pins), so in an
 * alternate tuning they stay put as hand positions while the notes inside
 * them follow the tuning.
 *
 * With `system` set to '3nps' every scale uses getThreeNpsPositions instead.
 */
export function getScalePositions(
  root: number,
  scaleKey?: string,
  noteClasses: readonly number[] = OPEN_STRINGS,
  system: PositionSystem = 'standard',
): ScalePosition[] {
  if (system === '3nps' && scaleKey) return getThreeNpsPositions(root, scaleKey, noteClasses);
  const boxes = scaleKey ? getPentatonicBoxes(root, scaleKey, noteClasses) : null;
  if (boxes) return boxes;
  if (scaleKey) return getCagedScalePositions(root, scaleKey, noteClasses);

  // No scale: bare hand-span windows on the chord grips (marketing visuals).
  const starts: number[] = [];
  for (const shape of POSITION_ORDER) {
    let start = getCagedCaretFret(root, shape) + CAGED_SHAPES[shape].fretSpan[0];
    // Each box sits above the previous one, within an octave of it.
    const prev = starts[starts.length - 1];
    if (prev !== undefined) {
      while (start < prev) start += 12;
      while (start - 12 >= prev) start -= 12;
    }
    starts.push(start);
  }
  // Box 5 is usually taught behind box 1 rather than up past box 4.
  if (starts[4] - 12 >= 0) starts[4] -= 12;

  return starts.map(start => ({ start, end: Math.min(start + POSITION_SPAN, 24) }));
}

/**
 * The five CAGED positions of a non-pentatonic scale, as exact cells.
 *
 * Each position is the scale window the CAGED tab uses for that shape (major
 * or minor twin, picked by the scale's 3rd), not the chord grip padded to a
 * hand span: C major position 1 is the E shape's 7–10, where the old
 * grip-based window lit 8–12 — it dropped the fret-7 notes and picked up the
 * fret-12 ones that belong to the next shape.
 *
 * A fret rectangle still isn't quite a position. Some shapes need one note a
 * fret outside the window to keep the scale unbroken (C major's A shape at
 * 2–5 has no F between the E and G on top; it's the pinky stretch to fret 6
 * on the B string), and modes move notes around inside the major/minor
 * window. So after collecting the window's notes, any scale pitch missing
 * from the run is added at its nearest fret outside the window, preferring
 * the stretch up. Pitches follow the actual tuning.
 */
function getCagedScalePositions(
  root: number,
  scaleKey: string,
  noteClasses: readonly number[],
): ScalePosition[] {
  const notes = getScaleNotes(root, scaleKey);
  const tonality: CagedTonality =
    notes.includes((root + 3) % 12) && !notes.includes((root + 4) % 12) ? 'minor' : 'major';
  const openPitch = getOpenPitches(noteClasses);
  const low = noteClasses.length - 1;
  const inScale = (pitch: number) => notes.includes(((noteClasses[low] + pitch) % 12 + 12) % 12);

  const starts: number[] = [];
  for (const shape of POSITION_ORDER) {
    let start = getCagedCaretFret(root, shape) + CAGED_SHAPES[shape].scaleWindow[tonality][0];
    // Each position sits above the previous one, within an octave of it.
    const prev = starts[starts.length - 1];
    if (prev !== undefined) {
      while (start < prev) start += 12;
      while (start - 12 >= prev) start -= 12;
    }
    starts.push(start);
  }
  // Position 5 is usually taught behind position 1 rather than up past 4.
  if (starts[4] - 12 >= 0) starts[4] -= 12;

  return starts.map((start, i) => {
    const [wLo, wHi] = CAGED_SHAPES[POSITION_ORDER[i]].scaleWindow[tonality];
    const lo = Math.max(0, start);
    const hi = Math.min(start + (wHi - wLo), 24);

    const cells: { s: number; f: number }[] = [];
    const covered = new Set<number>();
    for (let s = 0; s <= low; s++) {
      for (let f = lo; f <= hi; f++) {
        if (inScale(openPitch[s] + f)) {
          cells.push({ s, f });
          covered.add(openPitch[s] + f);
        }
      }
    }
    if (cells.length === 0) return { start: lo, end: hi, cells: new Set<string>() };

    const minP = Math.min(...covered);
    const maxP = Math.max(...covered);
    for (let p = minP + 1; p < maxP; p++) {
      if (!inScale(p) || covered.has(p)) continue;
      let best: { s: number; f: number; d: number } | null = null;
      for (let s = 0; s <= low; s++) {
        const f = p - openPitch[s];
        if (f < 0 || f > 24) continue;
        const d = f > hi ? f - hi : lo - f;
        if (!best || d < best.d || (d === best.d && f > hi && best.f < lo)) best = { s, f, d };
      }
      if (best) cells.push({ s: best.s, f: best.f });
    }

    const frets = cells.map(c => c.f);
    return {
      start: Math.min(...frets),
      end: Math.max(...frets),
      cells: new Set(cells.map(c => `${c.s}:${c.f}`)),
    };
  });
}

// Each string's open pitch in semitones above the lowest string.
function getOpenPitches(noteClasses: readonly number[]): number[] {
  const low = noteClasses.length - 1;
  const openPitch: number[] = [];
  openPitch[low] = 0;
  for (let s = low - 1; s >= 0; s--) {
    openPitch[s] = openPitch[s + 1] + (((noteClasses[s] - noteClasses[s + 1]) % 12 + 12) % 12 || 12);
  }
  return openPitch;
}

// 'standard' = CAGED windows (pentatonic/blues: two-per-string boxes);
// '3nps' = three notes on every string.
export type PositionSystem = 'standard' | '3nps';

export interface ScalePosition {
  start: number;
  end: number;
  // Exact "s:f" cells in the box. When present, only these are in the
  // position; without it, every fret from start to end is.
  cells?: ReadonlySet<string>;
  // Highlight each string's own span instead of one fret window — 3NPS
  // patterns step up the neck string by string.
  stepped?: boolean;
}

// The 5-note shape each box-based scale is built on. Blues is minor
// pentatonic plus the ♭5, which rides along inside each box.
const PENTATONIC_BASE: Record<string, string> = {
  'Pentatonic Major': 'Pentatonic Major',
  'Pentatonic Minor': 'Pentatonic Minor',
  'Blues': 'Pentatonic Minor',
};

/**
 * The five pentatonic boxes, built note by note: two notes per string.
 *
 * A fixed fret window can't describe a box. The shape reaches one fret
 * further on the B and high e strings, and a 5-fret rectangle also picks up
 * a third note on some strings that belongs to the next box (G minor box 1
 * at 3–7 lit the D at fret 7 on the G string). So each box starts on a scale
 * note on the lowest string and walks up the scale in pitch order, putting
 * two notes on each string. This follows the actual tuning.
 *
 * Box 1 starts on the root, box 2 on the next scale note, and so on up the
 * neck. Box 5 drops an octave to sit behind box 1 when it fits above the
 * nut. Any box that would cross the nut moves up an octave. Returns null for
 * scales that aren't box-based.
 */
function getPentatonicBoxes(
  root: number,
  scaleKey: string,
  noteClasses: readonly number[],
): ScalePosition[] | null {
  const baseKey = PENTATONIC_BASE[scaleKey];
  if (!baseKey) return null;
  const shape = getScaleNotes(root, baseKey);
  const extras = getScaleNotes(root, scaleKey).filter(n => !shape.includes(n));
  const low = noteClasses.length - 1;
  const walk = (startFret: number) => walkScale(shape, startFret, 2, noteClasses);

  const starts: number[] = [];
  for (let k = 0; k < shape.length; k++) {
    let start = ((shape[k] - noteClasses[low]) % 12 + 12) % 12;
    const prev = starts[starts.length - 1];
    if (prev !== undefined) while (start <= prev) start += 12;
    if (!fits(walk(start))) start += 12;
    starts.push(start);
  }
  // Box 5 is usually taught behind box 1 rather than up past box 4.
  if (fits(walk(starts[4] - 12))) starts[4] -= 12;

  return starts.map(start => {
    const cells = walk(start);
    const frets = cells.map(c => c.f);
    const lo = Math.min(...frets);
    const hi = Math.max(...frets);
    const keys = new Set(cells.map(c => `${c.s}:${c.f}`));
    // Blue notes join the box anywhere inside its fret span.
    for (let s = 0; s <= low; s++) {
      for (let f = lo; f <= hi; f++) {
        if (extras.includes((noteClasses[s] + f) % 12)) keys.add(`${s}:${f}`);
      }
    }
    return { start: lo, end: hi, cells: keys };
  });
}

/**
 * Cells for a shape that starts at `startFret` on the lowest string and walks
 * up `notes` in pitch order, `perString` notes on each string. Follows the
 * actual tuning, so frets can come out negative or past 24 — check `fits`.
 */
function walkScale(
  notes: readonly number[],
  startFret: number,
  perString: number,
  noteClasses: readonly number[],
) {
  const low = noteClasses.length - 1;
  const openPitch = getOpenPitches(noteClasses);

  const cells: { s: number; f: number }[] = [];
  let pitch = startFret;
  for (let s = low; s >= 0; s--) {
    for (let i = 0; i < perString; i++) {
      if (cells.length > 0) {
        do pitch++; while (!notes.includes(((noteClasses[low] + pitch) % 12 + 12) % 12));
      }
      cells.push({ s, f: pitch - openPitch[s] });
    }
  }
  return cells;
}

const fits = (cells: readonly { f: number }[]) => cells.every(c => c.f >= 0 && c.f <= 24);

/**
 * Three-notes-per-string patterns: one per scale degree, each starting on
 * that degree on the lowest string. Pattern 1 starts on the root, and the
 * rest climb the neck in scale order — the usual 3NPS numbering, so a 7-note
 * scale gets 7 patterns and a pentatonic 5.
 *
 * With 7+ notes each pattern holds a hand position. With fewer (pentatonic,
 * blues, whole tone) three notes outrun each string's fourth, so the pattern
 * climbs 2–3 frets per string — the diagonal shapes players use for long
 * runs (A minor pentatonic pattern 1 spans frets 5–22). Those can't always
 * fit on the neck, so each pattern goes in the octave that keeps the most
 * notes, and notes past the nut or fret 24 are dropped.
 */
function getThreeNpsPositions(
  root: number,
  scaleKey: string,
  noteClasses: readonly number[],
): ScalePosition[] {
  const notes = getScaleNotes(root, scaleKey);
  const low = noteClasses.length - 1;
  const walk = (startFret: number) => walkScale(notes, startFret, 3, noteClasses);
  const onNeck = (c: { f: number }) => c.f >= 0 && c.f <= 24;

  let prev = -Infinity;
  return notes.map(n => {
    const base = ((n - noteClasses[low]) % 12 + 12) % 12;
    // Most notes on the neck wins; on a tie, the lowest start that still
    // climbs past the previous pattern, else the lowest start.
    let best: { start: number; cells: { s: number; f: number }[] } | null = null;
    for (let k = -2; k <= 2; k++) {
      const start = base + 12 * k;
      const cells = walk(start).filter(onNeck);
      if (cells.length === 0) continue;
      const better = !best
        || cells.length > best.cells.length
        || (cells.length === best.cells.length && best.start < prev && start >= prev);
      if (better) best = { start, cells };
    }
    const cells = best!.cells;
    prev = best!.start;
    const frets = cells.map(c => c.f);
    return {
      start: Math.min(...frets),
      end: Math.max(...frets),
      cells: new Set(cells.map(c => `${c.s}:${c.f}`)),
      stepped: true,
    };
  });
}

export function getCagedCaretFret(root: number, shape: CagedLetter): number {
  const shapeInfo = CAGED_SHAPES[shape];
  for (let f = 0; f <= 12; f++) {
    const stringNote = (OPEN_STRINGS[shapeInfo.rootString] + f) % 12;
    if (stringNote === root) {
      // Shapes that reach below their caret can't be played at the lowest
      // root — the fingering would cross the nut. The A shape is anchored on
      // the G string and extends 2 frets down, so for root G (open G string,
      // caret 0) it wants frets -2..0; the real voicing is the octave up at
      // 10..12. Same for the C shape on low roots and the G shape at E/F/F#.
      return f + shapeInfo.fretSpan[0] < 0 ? f + 12 : f;
    }
  }
  return 0;
}

// The chord grip's own span at its lowest position. The CAGED tab highlights
// the wider scale window (getCagedOccurrences); marketing visuals tile grips.
export function getCagedFretRange(root: number, shape: CagedLetter) {
  const cf = getCagedCaretFret(root, shape);
  const [lo, hi] = CAGED_SHAPES[shape].fretSpan;
  return { start: Math.max(0, cf + lo), end: cf + hi, caretFret: cf };
}

// Highest fret a CAGED occurrence may reach — the extended 24-fret neck.
const CAGED_MAX_FRET = 24;

// The scale the CAGED tab spells and labels against. Arpeggio and Chord use
// the parent scale so the triad's notes keep their key spelling.
export function cagedScaleKey(tonality: CagedTonality, layer: CagedLayer): string {
  if (layer === 'pentatonic') return tonality === 'minor' ? 'Pentatonic Minor' : 'Pentatonic Major';
  return tonality === 'minor' ? 'Natural Minor' : 'Major';
}

// Pitch classes the CAGED tab shows for this root, tonality and layer.
export function getCagedNotes(root: number, tonality: CagedTonality, layer: CagedLayer): number[] {
  if (layer === 'arpeggio' || layer === 'chord') {
    return getChordNotes(root, tonality === 'minor' ? 'Minor' : 'Major');
  }
  return getScaleNotes(root, cagedScaleKey(tonality, layer));
}

export interface CagedOccurrence {
  caretFret: number;
  start: number;
  end: number;
  // Chord layer only: the grip's exact "s:f" cells.
  cells?: ReadonlySet<string>;
  // Chord layer only: where the index finger barres, when the grip has two or
  // more notes on its lowest fret (strings 0=high e). Absent when that fret is
  // the nut, or the grip needs no barre (D shape).
  barre?: { fret: number; fromString: number; toStr: number };
}

/**
 * Every place a CAGED shape sits on the neck for this root, low to high.
 *
 * The CAGED loop repeats at the 12th fret, so a shape at frets 0–3 is back
 * at 12–15 (G major's G shape, C major's C shape). Showing only the lowest
 * one left the top of the neck looking shapeless.
 *
 * The highlighted span is the shape's scale window, not its chord grip: the
 * scale notes a player uses around a grip reach one fret further back than
 * the grip itself (G major E shape is frets 2–5, the grip only 3–5). The
 * Chord layer is the exception, it marks the grip's own notes.
 */
export function getCagedOccurrences(
  root: number,
  shape: CagedLetter,
  tonality: CagedTonality,
  layer: CagedLayer,
): CagedOccurrence[] {
  const def = CAGED_SHAPES[shape];
  const grip = def.grip[tonality];
  const gripOffsets = grip.map(([, off]) => off);
  const [lo, hi] = layer === 'chord'
    ? [Math.min(...gripOffsets), Math.max(...gripOffsets)]
    : def.scaleWindow[tonality];
  const out: CagedOccurrence[] = [];
  const barreStrings = grip.filter(([, off]) => off === lo).map(([s]) => s);
  for (let caret = getCagedCaretFret(root, shape); caret + hi <= CAGED_MAX_FRET; caret += 12) {
    const barre = layer === 'chord' && barreStrings.length >= 2 && caret + lo > 0
      ? { fret: caret + lo, fromString: Math.min(...barreStrings), toStr: Math.max(...barreStrings) }
      : undefined;
    out.push({
      barre,
      caretFret: caret,
      start: Math.max(0, caret + lo),
      end: caret + hi,
      cells: layer === 'chord'
        ? new Set(grip.map(([s, off]) => `${s}:${caret + off}`))
        : undefined,
    });
  }
  return out;
}

export function isInCagedOccurrence(occ: CagedOccurrence, string: number, fret: number): boolean {
  if (occ.cells) return occ.cells.has(`${string}:${fret}`);
  return fret >= occ.start && fret <= occ.end;
}

// ── Enharmonic spelling ─────────────────────────────────────────────────────
// The NOTES constant is sharps-only, which is fine for pitch-class math but
// wrong for displaying scales/chords: in C Dorian the ♭7 is B♭, never A♯,
// because a diatonic scale should use each letter A–G exactly once. This
// section spells notes based on their SCALE OR CHORD DEGREE — a proper
// music-theory display.

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
const LETTER_PITCH: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NATURAL_LETTER: Record<number, string> = { 0:'C', 2:'D', 4:'E', 5:'F', 7:'G', 9:'A', 11:'B' };

// Fallback root letter when there's no scale/chord context to choose with.
// Mirrors the app's sharps-only NOTES display: a black key takes the letter
// one step BELOW its pitch class (C# → C, F# → F).
function rootLetterOf(rootPitch: number): string {
  return NATURAL_LETTER[rootPitch] ?? NATURAL_LETTER[(rootPitch - 1 + 12) % 12];
}

// Spell a note based on its degree within the current scale/chord. degreeIdx
// is 0-based (0 = root, 1 = 2nd/9th, 2 = 3rd, 3 = 4th/11th, 4 = 5th, 5 =
// 6th/13th, 6 = 7th) and wraps at 7 for chord extensions. The target letter
// is degreeIdx letters up from the root letter; the accidental is chosen so
// the letter's pitch aligns with notePitch.
//
// rootLetter lets the caller override which letter the root itself uses —
// that's how a flat key gets spelled (root 3 as 'E' → E♭ Dorian rather than
// 'D' → D# Dorian). Omit it to fall back to the sharp-biased default.
export function spellNoteAt(
  rootPitch: number,
  degreeIdx: number,
  notePitch: number,
  rootLetter?: string,
): string {
  const rl = rootLetter ?? rootLetterOf(rootPitch);
  const rootLetterIdx = LETTERS.indexOf(rl as typeof LETTERS[number]);
  const targetLetter = LETTERS[(rootLetterIdx + degreeIdx) % 7];
  const naturalPitch = LETTER_PITCH[targetLetter];
  // Signed distance from the letter's natural pitch to the target pitch,
  // normalized to -6..+5 so we pick the shortest sharp/flat direction.
  let diff = (notePitch - naturalPitch + 12) % 12;
  if (diff > 6) diff -= 12;
  if (diff === 0)  return targetLetter;
  if (diff === 1)  return targetLetter + '#';
  if (diff === -1) return targetLetter + '♭';
  if (diff === 2)  return targetLetter + '##';
  if (diff === -2) return targetLetter + '♭♭';
  return NOTES[notePitch]; // extreme case: our degree logic is off
}

// Parse a scale or chord degree symbol (R / 1 / ♭3 / ♯4 / 9 / ♭♭7 / etc.)
// into its 0-6 letter offset from the root. 9 → 1 (same letter class as 2),
// 11 → 3, 13 → 5. Accidentals don't move the letter, only the pitch.
export function symbolToDegreeIdx(symbol: string): number {
  if (symbol === 'R' || symbol === '1') return 0;
  const num = parseInt(symbol.replace(/[^0-9]/g, ''), 10);
  if (isNaN(num) || num === 0) return 0;
  return (num - 1) % 7;
}

// ── Root spelling ───────────────────────────────────────────────────────────
// A root is stored as a bare pitch class, and the display default is the
// sharp name. That's wrong for flat keys: root 3 spelled 'D' gives
// D# Dorian → D# E# F# G# A# B# C#, when a player would write
// E♭ Dorian → E♭ F G♭ A♭ B♭ C D♭.
//
// Rather than add a "preferred name" to the store (which would need
// migration and a choice at every call site that sets a root), we derive it:
// spell the whole scale/chord BOTH ways and keep whichever needs fewer
// accidentals. That's the same criterion a musician uses, and it
// automatically adapts to the scale — F# Lydian needs 7 sharps so it comes
// out G♭ Lydian, while F# Major (6 sharps vs 6 flats) stays F#.

// How many accidentals it costs to call `notePitch` by `letter`. 1 for a
// single sharp/flat, 2 for a double. Anything beyond that is unspellable and
// gets a large penalty so the other candidate always wins.
function accidentalCost(letter: string, notePitch: number): number {
  let diff = (notePitch - LETTER_PITCH[letter] + 12) % 12;
  if (diff > 6) diff -= 12;
  const n = Math.abs(diff);
  return n <= 2 ? n : 99;
}

// Some pitch classes tie: D# minor and E♭ minor are both real keys, 6 sharps
// against 6 flats, and the count can't separate them. Both are defensible
// theory, so the tiebreak is usage — which one a player would actually write.
// E♭/A♭/B♭ dominate their sharp twins in practice; C#/F# dominate theirs.
// This ONLY applies on an exact tie; any real difference in accidental count
// decides on its own (that's why F# Lydian still comes out G♭ Lydian).
const TIE_PREFERS_FLAT: Record<number, boolean> = {
  1:  false, // C# over D♭
  3:  true,  // E♭ over D#
  6:  false, // F# over G♭
  8:  true,  // A♭ over G#
  10: true,  // B♭ over A#
};

// The letters a pitch class can legitimately be named by. Naturals have
// exactly one; a black key has two — the letter below it with a sharp, or
// the letter above it with a flat. Preferred spelling comes first, so a
// strict < in bestRootLetter keeps it on a tie.
function rootLetterCandidates(rootPitch: number): string[] {
  const natural = NATURAL_LETTER[rootPitch];
  if (natural) return [natural];
  const sharpLetter = NATURAL_LETTER[(rootPitch - 1 + 12) % 12];
  const sharpIdx = LETTERS.indexOf(sharpLetter as typeof LETTERS[number]);
  const flatLetter = LETTERS[(sharpIdx + 1) % 7];
  return TIE_PREFERS_FLAT[rootPitch]
    ? [flatLetter, sharpLetter]
    : [sharpLetter, flatLetter];
}

// Pick the root letter that spells this whole (degree, pitch) set with the
// fewest accidentals.
function bestRootLetter(
  rootPitch: number,
  pairs: { degreeIdx: number; pitch: number }[],
): string {
  const candidates = rootLetterCandidates(rootPitch);
  if (candidates.length === 1) return candidates[0];
  let best = candidates[0];
  let bestCost = Infinity;
  for (const cand of candidates) {
    const ri = LETTERS.indexOf(cand as typeof LETTERS[number]);
    let cost = 0;
    for (const p of pairs) {
      cost += accidentalCost(LETTERS[(ri + p.degreeIdx) % 7], p.pitch);
    }
    // Strict < keeps the first (sharp) candidate on a tie.
    if (cost < bestCost) { bestCost = cost; best = cand; }
  }
  return best;
}

// noteLabel runs once per fretboard dot (up to ~150 on a 24-fret neck), and
// each call would otherwise re-spell the entire scale twice to pick a letter.
// The answer only depends on root + scale/chord, so cache it.
const rootLetterCache = new Map<string, string>();

export function scaleRootLetter(root: number, scaleKey: string): string {
  const cacheKey = `s${root}|${scaleKey}`;
  const hit = rootLetterCache.get(cacheKey);
  if (hit !== undefined) return hit;
  const sc = SCALES[scaleKey];
  const notes = getScaleNotes(root, scaleKey);
  // Non-7-note scales (pentatonic, blues, whole tone, diminished) skip or
  // double up letters, so the degree symbols — not the array index — say
  // which letter each note takes.
  const letter = sc
    ? bestRootLetter(root, notes.map((pitch, i) => ({
        degreeIdx: symbolToDegreeIdx(sc.degrees[i] ?? String(i + 1)),
        pitch,
      })))
    : rootLetterOf(root);
  rootLetterCache.set(cacheKey, letter);
  return letter;
}

export function chordRootLetter(root: number, chordKey: string): string {
  const cacheKey = `c${root}|${chordKey}`;
  const hit = rootLetterCache.get(cacheKey);
  if (hit !== undefined) return hit;
  const ch = CHORDS[chordKey];
  const letter = ch
    ? bestRootLetter(root, ch.intervals.map((iv, i) => ({
        degreeIdx: symbolToDegreeIdx(ch.intervalNames[i]),
        pitch: (root + iv) % 12,
      })))
    : rootLetterOf(root);
  rootLetterCache.set(cacheKey, letter);
  return letter;
}

// Which letter offset each note of a scale takes. Pulled out because both
// noteLabel and InfoPanel need it and getting it from the array index is
// only correct for 7-note scales.
export function scaleDegreeIdxAt(scaleKey: string, i: number): number {
  const sc = SCALES[scaleKey];
  return symbolToDegreeIdx(sc?.degrees[i] ?? String(i + 1));
}

// Display name of a root in the context it's being used in — "E♭" rather
// than "D#" for a flat key. These are what titles and headers should render.
export function scaleRootName(root: number, scaleKey: string): string {
  return spellNoteAt(root, 0, root, scaleRootLetter(root, scaleKey));
}

export function chordRootName(root: number, chordKey: string): string {
  return spellNoteAt(root, 0, root, chordRootLetter(root, chordKey));
}

// Lead-sheet suffix per chord type — "Minor 7" → "m7". Anything not listed
// falls back to the full chord-type name.
const CHORD_SUFFIX: Record<string, string> = {
  'Major': '', 'Minor': 'm', 'Diminished': 'dim', 'Augmented': 'aug',
  'Sus2': 'sus2', 'Sus4': 'sus4', 'Dom 7sus4': '7sus4', '7sus2': '7sus2',
  'Maj7sus2': 'maj7sus2', 'Maj7sus4': 'maj7sus4', '9sus4': '9sus4',
  'Power (5)': '5', 'Major 6': '6', 'Minor 6': 'm6',
  'Dominant 7': '7', 'Major 7': 'maj7', 'Minor 7': 'm7', 'Minor Maj7': 'm(maj7)',
  'Dim 7': 'dim7', 'Half-Dim 7': 'm7♭5', 'Aug 7': '7♯5', 'Maj7♯5': 'maj7♯5',
  'Dominant 9': '9', 'Major 9': 'maj9', 'Minor 9': 'm9', 'Add9': 'add9',
  'Dominant 11': '11', 'Major 11': 'maj11', 'Minor 11': 'm11',
  'Dominant 13': '13', 'Major 13': 'maj13', 'Minor 13': 'm13',
  'Minor Add9': 'm(add9)', 'Add11': 'add11', '6/9': '6/9', 'Minor 6/9': 'm6/9',
  'Dom 7♭5': '7♭5', 'Dom 7♭9': '7♭9', 'Dom 7♯9': '7♯9', 'Dom 7♯11': '7♯11',
  'Maj7♯11': 'maj7♯11', 'Maj9♯11': 'maj9♯11',
};

// Compact chord symbol — "Am", "G7", "Cmaj7" — for at-a-glance chord lists.
// rootName overrides the chord's standalone spelling (e.g. a key-aware G♭).
export function chordSymbol(root: number, chordKey: string, rootName?: string): string {
  const suffix = CHORD_SUFFIX[chordKey];
  return (rootName ?? chordRootName(root, chordKey)) + (suffix ?? ` ${chordKey}`);
}

// Which letter of the key a chord root takes, by semitone offset from the
// tonic. Chromatic roots read as flats (♭II, ♭III, ♭VI, ♭VII) except the
// tritone, which progressions use as ♯IV.
const OFFSET_DEGREE_IDX = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];
const AWKWARD_ROOTS = new Set(['C♭', 'F♭', 'E#', 'B#']);

// Root name of a progression chord, spelled in its key: the IV of D♭ is G♭,
// not the F# that chordRootName gives the chord on its own. keyScale picks
// the key signature — C# minor and D♭ major share a tonic pitch but not a
// spelling. Roots the key would spell awkwardly (F♭, double accidentals) fall
// back to the standalone name.
export function progressionChordRootName(
  keyRoot: number,
  offset: number,
  chordKey: string,
  keyScale: 'Major' | 'Natural Minor',
): string {
  const chordRoot = (keyRoot + offset) % 12;
  const name = spellNoteAt(
    keyRoot, OFFSET_DEGREE_IDX[offset % 12], chordRoot, scaleRootLetter(keyRoot, keyScale),
  );
  return name.length > 2 || AWKWARD_ROOTS.has(name) ? chordRootName(chordRoot, chordKey) : name;
}

// Name a chord sitting on a degree of a key. Spelling a chord in isolation
// isn't always enough inside a progression: chordRootName(6, 'Major') is
// F# on its own, but the IV of D♭ major is G♭. degreeIdx is the chord's
// 0-based position in the key's scale (I = 0, ii = 1, ... vii = 6).
export function diatonicChordRootName(
  keyRoot: number,
  degreeIdx: number,
  chordRoot: number,
): string {
  return spellNoteAt(keyRoot, degreeIdx, chordRoot, scaleRootLetter(keyRoot, 'Major'));
}

export function noteLabel(
  noteIdx: number,
  root: number,
  labelMode: string,
  scaleKey: string,
  chordKey: string,
  mode: string,
): string {
  if (labelMode === 'none') return '';
  if (labelMode === 'name') {
    // Context-aware spelling: pick the letter+accidental that makes each
    // scale degree use a unique letter (C Dorian → B♭, not A♯). Falls back
    // to sharps-only NOTES when there's no scale/chord context to key off.
    if (mode === 'scales' || mode === 'caged') {
      // In CAGED mode the caller passes cagedScaleKey, not the Scales tab's.
      const key = scaleKey;
      const sc = SCALES[key];
      if (sc) {
        const scNotes = getScaleNotes(root, key);
        const pos = scNotes.indexOf(noteIdx);
        // scaleDegreeIdxAt reads the scale's degree symbols rather than the
        // array position — pentatonic and blues skip letters, so position
        // isn't the degree (Pentatonic Minor's 2nd note is the ♭3, not the 2nd).
        if (pos >= 0) {
          return spellNoteAt(root, scaleDegreeIdxAt(key, pos), noteIdx, scaleRootLetter(root, key));
        }
      }
      return NOTES[noteIdx];
    }
    if (mode === 'chords') {
      const ch = CHORDS[chordKey];
      if (ch) {
        const intv = (noteIdx - root + 12) % 12;
        const pos = ch.intervals.map(i => i % 12).indexOf(intv);
        if (pos >= 0) {
          return spellNoteAt(
            root, symbolToDegreeIdx(ch.intervalNames[pos]), noteIdx,
            chordRootLetter(root, chordKey),
          );
        }
      }
      return NOTES[noteIdx];
    }
    // custom / identify mode — no scale-or-chord context, fall back to sharps
    return NOTES[noteIdx];
  }
  const intv = (noteIdx - root + 12) % 12;
  if (labelMode === 'interval') {
    const names = ['R','♭2','2','♭3','3','4','♭5','5','♭6','6','♭7','7'];
    return names[intv];
  }
  if (labelMode === 'degree') {
    if (mode === 'chords') {
      const ch = CHORDS[chordKey];
      const pos = ch?.intervals.map(i => i % 12).indexOf(intv) ?? -1;
      return pos >= 0 ? ch.intervalNames[pos] : NOTES[noteIdx];
    }
    if (mode === 'custom') {
      // No scale/chord context — fall through to interval names
      const names = ['R','♭2','2','♭3','3','4','♭5','5','♭6','6','♭7','7'];
      return names[intv];
    }
    const sc = SCALES[scaleKey];
    const scNotes = getScaleNotes(root, scaleKey);
    const pos = scNotes.indexOf(noteIdx);
    return pos >= 0 && sc ? sc.degrees[pos] : NOTES[noteIdx];
  }
  return NOTES[noteIdx];
}

import { VOICING_TEMPLATES, OPEN_VOICINGS } from '../constants/voicings';

export interface ChordVoicing {
  frets: (number | null)[];
  baseFret: number;
  rootFret: number;
  label: string;
  position: string;
}

// Highest fret a voicing may reach, and how many frets a chord diagram draws.
const VOICING_MAX_FRET = 15;
const DIAGRAM_FRETS = 5;

// Turn absolute frets into a ChordVoicing, or null when the shape can't be
// played or drawn: a string below the nut, a fret past VOICING_MAX_FRET, or a
// spread wider than the chord diagram (which is pinned to the nut whenever a
// string rings open).
function buildVoicing(
  frets: (number | null)[], rootFret: number, label: string, position: string,
): ChordVoicing | null {
  if (frets.some(f => f !== null && f < 0)) return null;
  const pressed = frets.filter(f => f !== null && f > 0) as number[];
  const hasOpenString = frets.some(f => f === 0);
  // If any string rings open, we have to show the nut — pinning baseFret to
  // 1 keeps fret 2 (and the open-string markers) where they belong.
  // Otherwise, slide the diagram down to start at the lowest pressed fret.
  const baseFret = hasOpenString
    ? 1
    : pressed.length > 0
      ? Math.min(...pressed)
      : Math.max(rootFret, 1);
  if (pressed.length > 0) {
    const top = Math.max(...pressed);
    if (top > VOICING_MAX_FRET) return null;
    if (top - baseFret + 1 > DIAGRAM_FRETS) return null;
  }
  return { frets, baseFret, rootFret, label, position };
}

export function getChordVoicings(root: number, chordKey: string): ChordVoicing[] {
  const results: ChordVoicing[] = [];
  const seen = new Set<string>();
  const add = (v: ChordVoicing | null): boolean => {
    if (!v) return false;
    const id = v.frets.join(',');
    if (!seen.has(id)) {
      seen.add(id);
      results.push(v);
    }
    return true;
  };

  // Open-position chords that only exist at this root.
  for (const frets of OPEN_VOICINGS[chordKey]?.[NOTES[root]] ?? []) {
    const rootFret = frets.find(f => f !== null) ?? 0;
    add(buildVoicing(frets, rootFret, 'Open', 'open'));
  }

  for (const tmpl of VOICING_TEMPLATES[chordKey] ?? []) {
    // Lowest fret on the template's root string that carries the root.
    const rootStringOpen = OPEN_STRINGS[5 - tmpl.rootString];
    const lowest = (root - rootStringOpen + 12) % 12;
    // Offsets can be negative (strings tuned above the root string may need
    // frets below rootFret), so a shape can fall off the nut for low roots —
    // an A-string shape reaching back 3 frets has nowhere to go at A. Play it
    // an octave up instead of dropping the chord.
    for (const rootFret of [lowest, lowest + 12]) {
      const frets = tmpl.frets.map(f => (f === null ? null : rootFret + f));
      const label = rootFret === 0 ? tmpl.label : `${tmpl.label} (${rootFret}fr)`;
      if (add(buildVoicing(frets, rootFret, label, tmpl.position))) break;
    }
  }

  // Open shapes first, then up the neck, so the first voicing — the one shown
  // and played by default — is the easiest to reach. Array.sort is stable, so
  // shapes at the same fret keep their template order.
  const reach = (v: ChordVoicing) => (v.frets.some(f => f === 0) ? 0 : v.baseFret);
  return results.sort((a, b) => reach(a) - reach(b));
}

// ── Custom-tab note identifier ──────────────────────────────────────────────
// Given a set of selected pitch classes and the user's chosen root, return
// what those notes are *called*: a chord name, an interval, a single note, or
// "no exact match." Lets a beginner reverse-engineer what they've stumbled
// into on the fretboard.

// Friendly long-form interval names, indexed by semitone distance (0-11).
// Used for the 2-note "interval" identification path — beginners read
// "Perfect 5th" faster than the symbolic "5".
export const FRIENDLY_INTERVALS = [
  'Root',         // 0
  'Minor 2nd',    // 1
  'Major 2nd',    // 2
  'Minor 3rd',    // 3
  'Major 3rd',    // 4
  'Perfect 4th',  // 5
  'Tritone',      // 6
  'Perfect 5th',  // 7
  'Minor 6th',    // 8
  'Major 6th',    // 9
  'Minor 7th',    // 10
  'Major 7th',    // 11
];

export type Identification =
  | { kind: 'none' }
  | { kind: 'note';     idx: number }
  | { kind: 'interval'; rootIdx: number; otherIdx: number; semitones: number; name: string }
  // omitted5 / omittedRoot = true when the match required dropping that
  // note from the chord's full interval set to fit the user's selection.
  // Common on guitar: drop-5 for extended chords (grip space), drop-root
  // for jazz "rootless" voicings (bass player has the root), both for
  // upper-structure voicings. The UI surfaces these as small "no 5" /
  // "no root" tags so the chord name reads honestly against what's shown.
  | {
      kind: 'chord';
      rootIdx: number;
      chordKey: string;
      noteRoles: { note: number; symbol: string }[];
      omitted5?: boolean;
      omittedRoot?: boolean;
    }
  | { kind: 'noMatch';  notes: number[] };

// The interval symbols in CHORDS that represent the 5th and the root —
// used by the omit-tolerant matcher below to filter both the CANDIDATE
// target set (before compare) and the DISPLAYED noteRoles (after match).
// Root symbols: 'R' or '1'. Fifth symbols: '5', '♭5', '♯5'.
const ROOT_SYMBOLS = new Set(['R', '1']);
const FIFTH_SYMBOLS = new Set(['5', '♭5', '♯5']);

/**
 * Try to match noteSet against every chord in CHORDS, optionally dropping
 * the root and/or 5th from each chord's target pitch-class set before
 * comparing. Extracted as a helper so the three fallback passes (no-5,
 * no-root, no-root+no-5) stay short and readable.
 *
 * Filters:
 *   - The chord must have enough intervals to leave a ≥3-note shape after
 *     the omissions (a triad after dropping is still identifiable; a dyad
 *     isn't meaningful as "chord X with some notes missing").
 *   - The chord must actually CONTAIN the pitches we're planning to omit,
 *     otherwise it doesn't really match with "root/5th removed" — it's
 *     just a chord that never had them (e.g. Sus2 doesn't have a 3rd, but
 *     that's the chord's identity, not a partial voicing of something else).
 */
function findChordMatches(
  candidateRoots: number[],
  noteSet: Set<number>,
  omit: { root?: boolean; fifth?: boolean } = {},
): { rootIdx: number; chordKey: string; size: number }[] {
  const omitPitches: number[] = [];
  if (omit.root)  omitPitches.push(0);
  if (omit.fifth) omitPitches.push(7);
  const minIntervals = 3 + omitPitches.length;

  const found: { rootIdx: number; chordKey: string; size: number }[] = [];
  for (const candidateRoot of candidateRoots) {
    for (const [chordKey, def] of Object.entries(CHORDS)) {
      if (def.intervals.length < minIntervals) continue;
      // Chord must contain every pitch we plan to omit.
      let containsAll = true;
      for (const p of omitPitches) {
        if (!def.intervals.some(i => (i % 12) === p)) { containsAll = false; break; }
      }
      if (!containsAll) continue;

      const target = new Set(
        def.intervals
          .filter(i => !omitPitches.includes(i % 12))
          .map(i => (candidateRoot + i) % 12),
      );
      if (target.size !== noteSet.size) continue;
      let match = true;
      for (const n of noteSet) if (!target.has(n)) { match = false; break; }
      if (match) found.push({ rootIdx: candidateRoot, chordKey, size: def.intervals.length });
    }
  }
  return found;
}

export function identifyCustomSelection(
  notes: number[],
  preferredRoot: number,
): Identification {
  if (notes.length === 0) return { kind: 'none' };
  if (notes.length === 1) return { kind: 'note', idx: notes[0] };

  if (notes.length === 2) {
    // Use preferred root if it's one of the two; otherwise the lower pitch class.
    const rootIdx = notes.includes(preferredRoot) ? preferredRoot : Math.min(...notes);
    const otherIdx = notes.find(n => n !== rootIdx)!;
    const semitones = (otherIdx - rootIdx + 12) % 12;
    return {
      kind: 'interval', rootIdx, otherIdx, semitones,
      name: FRIENDLY_INTERVALS[semitones],
    };
  }

  // 3+ notes: search the chord dictionary in tiers, most specific first.
  // Each tier only runs if the previous one found nothing, so exact matches
  // always win over any partial-voicing interpretation.
  //
  //   Tier 1: exact set match at any selected note as root
  //   Tier 2: exact match with the 5th dropped (guitar-shell voicings)
  //   Tier 3: exact match with the root dropped, ONLY at preferredRoot when
  //           the user's root isn't in the selection (jazz rootless voicings —
  //           user says "root is C", plays E-G-B-D → C Major 9 rootless)
  //   Tier 4: exact match with both root AND 5th dropped, same restriction
  //           (upper-structure voicings, e.g., E-G-D over an implied C root)
  const noteSet = new Set(notes.map(n => n % 12));
  let omitted5 = false;
  let omittedRoot = false;

  let matches = findChordMatches(notes, noteSet);
  if (matches.length === 0) {
    matches = findChordMatches(notes, noteSet, { fifth: true });
    if (matches.length > 0) omitted5 = true;
  }
  // Root-drop passes: only when preferredRoot is NOT in the user's notes.
  // If it IS in their notes, an earlier pass would already have caught any
  // valid rooted interpretation.
  if (matches.length === 0 && !notes.includes(preferredRoot)) {
    matches = findChordMatches([preferredRoot], noteSet, { root: true });
    if (matches.length > 0) omittedRoot = true;
  }
  if (matches.length === 0 && !notes.includes(preferredRoot)) {
    matches = findChordMatches([preferredRoot], noteSet, { root: true, fifth: true });
    if (matches.length > 0) { omittedRoot = true; omitted5 = true; }
  }

  if (matches.length === 0) return { kind: 'noMatch', notes };

  // Prefer the user's selected root if it produced a match; otherwise prefer
  // the simpler chord definition (fewer intervals → less ambiguous reading).
  matches.sort((a, b) => {
    if (a.rootIdx === preferredRoot && b.rootIdx !== preferredRoot) return -1;
    if (b.rootIdx === preferredRoot && a.rootIdx !== preferredRoot) return 1;
    return a.size - b.size;
  });

  const best = matches[0];
  const def = CHORDS[best.chordKey];
  // Filter the displayed roles to match what the user actually selected —
  // drop the omitted 5/root symbols so "C (R) · E (3) · B (7) · D (9)"
  // reads honestly against the notes on screen for a Cmaj9-no-5 match.
  const noteRoles = def.intervals
    .map((iv, i) => ({ note: (best.rootIdx + iv) % 12, symbol: def.intervalNames[i] }))
    .filter(r =>
      !(omitted5   && FIFTH_SYMBOLS.has(r.symbol)) &&
      !(omittedRoot && ROOT_SYMBOLS.has(r.symbol)),
    );
  return {
    kind: 'chord',
    rootIdx: best.rootIdx,
    chordKey: best.chordKey,
    noteRoles,
    ...(omitted5    ? { omitted5:    true } : {}),
    ...(omittedRoot ? { omittedRoot: true } : {}),
  };
}

// ── Triads inside a scale ───────────────────────────────────────────────────
// Every major/minor triad whose three notes all live in the scale. Built by
// checking each scale tone as a chord root rather than stacking thirds, so
// it works for any scale: C Major → C, F, G and Dm, Em, Am (the textbook
// diatonic set), A Pentatonic Minor → Am and C, Whole Tone → nothing.
export type TriadQuality = 'major' | 'minor';

export interface ScaleTriad {
  root: number;          // pitch class of the chord root
  notes: number[];       // [root, third, fifth] as pitch classes
  quality: TriadQuality;
  name: string;          // "Dm", "B♭" — spelled in the scale's key
  roman: string;         // "ii", "♭VII" — degree of the chord root in the scale
  spelled: string[];     // chord tones spelled in key, e.g. ['D', 'F', 'A']
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

export function getScaleTriads(root: number, scaleKey: string): ScaleTriad[] {
  const sc = SCALES[scaleKey];
  if (!sc) return [];
  const notes = getScaleNotes(root, scaleKey);
  const rootLetter = scaleRootLetter(root, scaleKey);
  const letterIdx = (i: number) => scaleDegreeIdxAt(scaleKey, i);
  // In a 7-note scale each letter appears once, so a real triad stacks
  // letter-wise thirds: in A harmonic minor F–G♯–C matches Fm's pitches but
  // G♯ is an augmented 2nd above F, not a third, so it isn't Fm. Scales with
  // more or fewer notes (pentatonic, blues, diminished) skip or double
  // letters and are judged by pitch alone.
  const heptatonic = notes.length === 7;
  const out: ScaleTriad[] = [];
  notes.forEach((chordRoot, i) => {
    const symbol = sc.degrees[i] ?? String(i + 1);
    const accidental = symbol.replace(/[0-9]/g, '');
    const numeral = ROMAN[symbolToDegreeIdx(symbol)];
    for (const quality of ['major', 'minor'] as const) {
      const third = (chordRoot + (quality === 'major' ? 4 : 3)) % 12;
      const fifth = (chordRoot + 7) % 12;
      const ti = notes.indexOf(third);
      const fi = notes.indexOf(fifth);
      if (ti < 0 || fi < 0) continue;
      if (heptatonic && (
        letterIdx(ti) !== (letterIdx(i) + 2) % 7 ||
        letterIdx(fi) !== (letterIdx(i) + 4) % 7
      )) continue;
      const rootName = spellNoteAt(root, letterIdx(i), chordRoot, rootLetter);
      // Spell the 3rd and 5th up from the chord's own root letter — always
      // a clean third/fifth, even where the scale's spelling is enharmonic.
      const spell = (pc: number, deg: number) => spellNoteAt(chordRoot, deg, pc, rootName[0]);
      out.push({
        root: chordRoot,
        notes: [chordRoot, third, fifth],
        quality,
        name: rootName + (quality === 'minor' ? 'm' : ''),
        roman: accidental + (quality === 'minor' ? numeral.toLowerCase() : numeral),
        spelled: [rootName, spell(third, 2), spell(fifth, 4)],
      });
    }
  });
  return out;
}

// ── Triad shapes on a string set ────────────────────────────────────────────
// Every closed triad voicing on three adjacent strings: one chord tone per
// string, each tone used once, within a playable stretch. The bass note
// (lowest-pitched string) names the inversion — R = root position, 3rd =
// 1st inversion, 5th = 2nd inversion.
export type TriadInversion = 0 | 1 | 2;

export interface TriadShape {
  cells: { s: number; f: number }[];  // high string first
  inversion: TriadInversion;
}

const TRIAD_MAX_SPAN = 4;

// topString: 0 = high e, so 0 → strings 1-2-3, 3 → strings 4-5-6.
export function getTriadShapes(
  triadNotes: number[],
  topString: number,
  noteClasses: number[],
  maxFret = 24,
): TriadShape[] {
  const strings = [topString, topString + 1, topString + 2];
  const fretsFor = (s: number) => {
    const out: { f: number; tone: number }[] = [];
    for (let f = 0; f <= maxFret; f++) {
      const tone = triadNotes.indexOf((noteClasses[s] + f) % 12);
      if (tone >= 0) out.push({ f, tone });
    }
    return out;
  };
  const [top, mid, low] = strings.map(fretsFor);
  const shapes: TriadShape[] = [];
  for (const b of low) {
    for (const m of mid) {
      if (m.tone === b.tone || Math.abs(m.f - b.f) > TRIAD_MAX_SPAN) continue;
      for (const t of top) {
        if (t.tone === b.tone || t.tone === m.tone) continue;
        const frets = [b.f, m.f, t.f];
        if (Math.max(...frets) - Math.min(...frets) > TRIAD_MAX_SPAN) continue;
        shapes.push({
          cells: [{ s: strings[0], f: t.f }, { s: strings[1], f: m.f }, { s: strings[2], f: b.f }],
          inversion: b.tone as TriadInversion,
        });
      }
    }
  }
  return shapes;
}

// Chord-role label for a triad tone: R, 3 / ♭3, or 5.
export function triadRoleLabel(triadNotes: number[], pc: number): string {
  const i = triadNotes.indexOf(pc);
  if (i === 0) return 'R';
  if (i === 1) return (triadNotes[1] - triadNotes[0] + 12) % 12 === 3 ? '♭3' : '3';
  if (i === 2) return '5';
  return '';
}
