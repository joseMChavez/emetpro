// Acordes de la pista (D-036), detectados para que el músico los corrija, como la letra.
//
// Cómo: cada ~0,19 s, cuánta energía tiene cada una de las 12 notas (cromagrama, por FFT, como la tonalidad en
// key.ts) y, aparte, qué nota suena en el bajo. Cada tramo se compara con los 24 acordes mayores y menores; el bajo
// en la raíz y los acordes propios de la tonalidad suman un poco. Después, Viterbi: la secuencia de acordes más
// probable, con un coste por cambiar, para que no salte de acorde en cada tramo (un paso o una nota de la melodía
// no son un acorde nuevo). Lo mejor es pasarle la parte «Resto» con el bajo (sin voz ni batería), si la canción
// está separada.
import type { ChordLine, ChordMark, MediaSong, MusicalKey, SongSection, Timing } from "$lib/platform";
import { chordSymbol, fft } from "./key";

const FRAME = 4096;
const HOP = 2048;
/** Las notas de los acordes: de Sol2 a Do7 (por encima, armónicos). */
const TREBLE_LOW_HZ = 95;
const TREBLE_HIGH_HZ = 2100;
/** El bajo: de La1 a La3. */
const BASS_LOW_HZ = 52;
const BASS_HIGH_HZ = 225;
/** Lo que suma el bajo en la raíz y un acorde de la tonalidad (la similitud con la plantilla va de 0 a 1). */
const BASS_WEIGHT = 0.25;
const KEY_WEIGHT = 0.15;
/** Coste de cambiar de acorde entre dos tramos seguidos. */
const SWITCH_COST = 0.9;
/** Sin acorde: por debajo de esta energía media (silencio) o de este parecido con cualquier acorde. */
const SILENCE = 1e-6;
const NO_CHORD_SCORE = 0.45;

/** Ajustes del detector (las pruebas buscan los mejores; la app usa los de serie). */
export interface ChordTuning {
  switchCost: number;
  bassWeight: number;
  keyWeight: number;
  noChord: number;
}
export const DEFAULT_TUNING: ChordTuning = { switchCost: SWITCH_COST, bassWeight: BASS_WEIGHT, keyWeight: KEY_WEIGHT, noChord: NO_CHORD_SCORE };

export interface Chord {
  /** Raíz: Do = 0. */
  root: number;
  minor: boolean;
}

export interface ChordSegment {
  startMs: number;
  endMs: number;
  /** null: sin acorde (silencio o solo percusión). */
  chord: Chord | null;
}

/** Los 24 acordes: índice = raíz × 2 + (menor ? 1 : 0). El 24 es «sin acorde». */
const CHORDS: Chord[] = Array.from({ length: 24 }, (_, i) => ({ root: i >> 1, minor: (i & 1) === 1 }));
const NONE = 24;

function template(chord: Chord): Float64Array {
  const t = new Float64Array(12);
  for (const interval of [0, chord.minor ? 3 : 4, 7]) t[(chord.root + interval) % 12] = 1;
  return t;
}
const TEMPLATES = CHORDS.map(template);

/** Los siete acordes de la tonalidad (mayor: I ii iii IV V vi; menor: i III iv v/V VI VII). */
export function diatonic(key: MusicalKey): Chord[] {
  const t = key.tonic;
  const at = (interval: number, minor: boolean): Chord => ({ root: (t + interval) % 12, minor });
  return key.minor
    ? [at(0, true), at(3, false), at(5, true), at(7, true), at(7, false), at(8, false), at(10, false)]
    : [at(0, false), at(2, true), at(4, true), at(5, false), at(7, false), at(9, true)];
}

function noteBins(lowHz: number, highHz: number, rate: number) {
  const bins: { bin: number; pc: number; weight: number }[] = [];
  for (let k = 1; k < FRAME / 2; k++) {
    const hz = (k * rate) / FRAME;
    if (hz < lowHz || hz > highHz) continue;
    const midi = 12 * Math.log2(hz / 440) + 69;
    const nearest = Math.round(midi);
    const off = Math.abs(midi - nearest);
    if (off > 0.4) continue;
    bins.push({ bin: k, pc: ((nearest % 12) + 12) % 12, weight: 1 - off / 0.4 });
  }
  return bins;
}

function cosine(a: Float64Array, b: Float64Array): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < 12; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** Lo que se parece cada tramo a cada acorde (25 valores por tramo; el último, «sin acorde»). */
function frameScores(samples: Float32Array, rate: number, key: MusicalKey | null, tuning: ChordTuning): Float64Array[] {
  const treble = noteBins(TREBLE_LOW_HZ, TREBLE_HIGH_HZ, rate);
  const bass = noteBins(BASS_LOW_HZ, BASS_HIGH_HZ, rate);
  const inKey = new Set((key ? diatonic(key) : []).map((c) => c.root * 2 + (c.minor ? 1 : 0)));
  const window = new Float64Array(FRAME);
  for (let i = 0; i < FRAME; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1));
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  const notes = new Float64Array(12);
  const low = new Float64Array(12);
  const out: Float64Array[] = [];
  for (let start = 0; start + FRAME <= samples.length; start += HOP) {
    const scores = new Float64Array(25);
    let energy = 0;
    for (let i = 0; i < FRAME; i++) {
      const v = samples[start + i];
      energy += v * v;
      re[i] = v * window[i];
      im[i] = 0;
    }
    if (energy / FRAME < SILENCE) {
      scores[NONE] = 1;
      out.push(scores);
      continue;
    }
    fft(re, im);
    notes.fill(0);
    low.fill(0);
    for (const { bin, pc, weight } of treble) notes[pc] += weight * Math.hypot(re[bin], im[bin]);
    for (const { bin, pc, weight } of bass) low[pc] += weight * Math.hypot(re[bin], im[bin]);
    // Comprimido: que una nota muy fuerte (la melodía) no tape las demás del acorde.
    const max = Math.max(...notes);
    if (max > 0) for (let p = 0; p < 12; p++) notes[p] = Math.log1p((20 * notes[p]) / max);
    let bassTotal = 0;
    for (let p = 0; p < 12; p++) bassTotal += low[p];
    for (let c = 0; c < 24; c++) {
      let s = cosine(notes, TEMPLATES[c]);
      if (bassTotal > 0) s += (tuning.bassWeight * low[CHORDS[c].root]) / bassTotal;
      if (inKey.has(c)) s += tuning.keyWeight;
      scores[c] = s;
    }
    scores[NONE] = tuning.noChord;
    out.push(scores);
  }
  return out;
}

/** La secuencia de estados con más puntos, restando SWITCH_COST en cada cambio. */
function viterbi(scores: Float64Array[], switchCost: number): number[] {
  if (scores.length === 0) return [];
  const states = 25;
  let prev = Float64Array.from(scores[0]);
  const back: Uint8Array[] = [];
  for (let t = 1; t < scores.length; t++) {
    let bestPrev = 0;
    for (let s = 1; s < states; s++) if (prev[s] > prev[bestPrev]) bestPrev = s;
    const cur = new Float64Array(states);
    const from = new Uint8Array(states);
    for (let s = 0; s < states; s++) {
      const stay = prev[s];
      const change = prev[bestPrev] - switchCost;
      if (stay >= change) {
        cur[s] = stay + scores[t][s];
        from[s] = s;
      } else {
        cur[s] = change + scores[t][s];
        from[s] = bestPrev;
      }
    }
    back.push(from);
    prev = cur;
  }
  let s = 0;
  for (let i = 1; i < states; i++) if (prev[i] > prev[s]) s = i;
  const path = new Array<number>(scores.length);
  path[scores.length - 1] = s;
  for (let t = scores.length - 1; t > 0; t--) {
    s = back[t - 1][s];
    path[t - 1] = s;
  }
  return path;
}

/** Los acordes de la pista, en tramos. `key`, si se sabe, ayuda a desempatar a favor de los de la tonalidad. */
export function detectChords(
  samples: Float32Array,
  rate: number,
  key: MusicalKey | null = null,
  tuning: ChordTuning = DEFAULT_TUNING,
): ChordSegment[] {
  const path = viterbi(frameScores(samples, rate, key, tuning), tuning.switchCost);
  const msPerHop = (HOP / rate) * 1000;
  // Cada tramo se centra en su ventana: el primero empieza en 0 y el último acaba con la pista.
  const segments: ChordSegment[] = [];
  for (let t = 0; t < path.length; t++) {
    const state = path[t];
    const last = segments.at(-1);
    const startMs = t === 0 ? 0 : Math.round(t * msPerHop + ((FRAME - HOP) / 2 / rate) * 1000);
    if (last && sameState(last.chord, state)) continue;
    if (last) last.endMs = startMs;
    segments.push({ startMs, endMs: startMs, chord: state === NONE ? null : CHORDS[state] });
  }
  const end = segments.at(-1);
  if (end) end.endMs = Math.round((samples.length / rate) * 1000);
  return segments;
}

function sameState(chord: Chord | null, state: number): boolean {
  if (state === NONE) return chord === null;
  return chord !== null && chord.root === CHORDS[state].root && chord.minor === CHORDS[state].minor;
}

// ---- Sobre la letra ----

/** Un acorde detectado más corto que esto es de paso: no se escribe. */
const MIN_CHORD_MS = 600;
/** Un cambio un poco antes de una palabra se escribe en esa palabra (se suele cambiar justo antes de cantarla). */
const EARLY_MS = 250;
/** Una sección sin letra (una intro) lleva como mucho tantos acordes. */
const MAX_INSTRUMENTAL = 16;

const symbol = (c: Chord) => chordSymbol({ tonic: c.root, minor: c.minor });

/** Los cambios de acorde entre dos momentos (el que suena al empezar, y los siguientes). */
function changes(segments: ChordSegment[], from: number, to: number): { ms: number; chord: string }[] {
  const out: { ms: number; chord: string }[] = [];
  for (const s of segments) {
    if (!s.chord || s.endMs <= from || s.startMs >= to) continue;
    const ms = Math.max(s.startMs, from);
    if (Math.min(s.endMs, to) - ms < MIN_CHORD_MS && s.startMs > from) continue;
    const chord = symbol(s.chord);
    if (out.at(-1)?.chord !== chord) out.push({ ms, chord });
  }
  return out;
}

/** Cuándo empieza cada palabra de una sección en una aparición: la marca de la palabra si se marcó; si no, la línea
 *  repartida por letras (y una línea sin tiempo, repartida por igual dentro de su diapositiva). */
export function sectionWordTimes(section: SongSection, timing: Timing, to: number): { line: number; word: number; ms: number }[] {
  const lineStarts: { line: number; text: string; start: number | null; words: number[] }[] = [];
  let index = 0;
  section.slides.forEach((slide, si) => {
    const cue = timing.slides.find((c) => c.slide === slide.id);
    const nextCue = section.slides.slice(si + 1).map((s) => timing.slides.find((c) => c.slide === s.id)).find(Boolean);
    const slideEnd = nextCue?.startMs ?? to;
    slide.lines.forEach((text, li) => {
      const lc = cue?.lines?.[li];
      const start = lc?.startMs ?? (cue ? cue.startMs + ((slideEnd - cue.startMs) * li) / slide.lines.length : null);
      lineStarts.push({ line: index++, text, start, words: lc?.words ?? [] });
    });
  });
  const out: { line: number; word: number; ms: number }[] = [];
  lineStarts.forEach((l, i) => {
    if (l.start === null) return;
    const end = lineStarts.slice(i + 1).find((n) => n.start !== null)?.start ?? to;
    const ws = [...l.text.matchAll(/\S+/g)];
    ws.forEach((m, w) => {
      const ms = l.words[w] ?? l.start! + ((end - l.start!) * (m.index ?? 0)) / Math.max(1, l.text.length);
      out.push({ line: l.line, word: w, ms });
    });
  });
  return out;
}

/** Sin el mismo acorde dos veces seguidas (al leer): pasa cuando el de en medio cayó en la misma palabra. */
function withoutRepeats(lines: ChordLine[]): ChordLine[] {
  let last: string | null = null;
  return lines
    .map((l) => ({
      ...l,
      marks: l.marks.filter((m) => {
        const repeated = m.chord === last;
        last = m.chord;
        return !repeated;
      }),
    }))
    .filter((l) => l.marks.length > 0);
}

/**
 * Los acordes detectados, puestos sobre la letra: en cada sección, la primera aparición con tiempos propios dice
 * cuándo suena cada palabra (por palabra si se marcó; si no, repartiendo la línea por letras). Cada cambio de acorde
 * va a la palabra que suena en ese momento. Una sección sin letra recibe una línea solo de acordes.
 */
export function placeChords(song: MediaSong, segments: ChordSegment[], durationMs: number): Map<string, ChordLine[]> {
  const out = new Map<string, ChordLine[]>();
  const timed = song.order.filter((e) => e.timing);
  for (const section of song.sections) {
    const entry = timed.find((e) => e.section === section.id);
    if (!entry?.timing) continue;
    const from = entry.timing.startMs;
    const after = timed.slice(timed.indexOf(entry) + 1).find((e) => (e.timing?.startMs ?? -1) > from);
    const to = after?.timing?.startMs ?? durationMs;
    const found = changes(segments, from, to);
    if (found.length === 0) continue;

    if (section.slides.length === 0) {
      out.set(section.id, [{ before: 0, marks: found.slice(0, MAX_INSTRUMENTAL).map((c, i) => ({ word: i, chord: c.chord })) }]);
      continue;
    }

    const wordTimes = sectionWordTimes(section, entry.timing, to);
    if (wordTimes.length === 0) continue;

    const byLine = new Map<number, ChordMark[]>();
    const intro: ChordMark[] = [];
    for (const c of found) {
      // Antes de la primera palabra: una línea solo de acordes delante de la letra.
      if (c.ms < wordTimes[0].ms - EARLY_MS) {
        intro.push({ word: intro.length, chord: c.chord });
        continue;
      }
      const at = [...wordTimes].reverse().find((w) => w.ms <= c.ms + EARLY_MS) ?? wordTimes[0];
      const marks = byLine.get(at.line) ?? [];
      // Dos cambios en la misma palabra: queda el último, el que se oye.
      const same = marks.findIndex((m) => m.word === at.word);
      if (same >= 0) marks[same] = { word: at.word, chord: c.chord };
      else marks.push({ word: at.word, chord: c.chord });
      byLine.set(at.line, marks);
    }
    const lines: ChordLine[] = [];
    if (intro.length) lines.push({ before: 0, marks: intro.slice(0, MAX_INSTRUMENTAL) });
    for (const [line, marks] of [...byLine].sort((a, b) => a[0] - b[0])) lines.push({ line, marks: marks.sort((a, b) => a.word - b.word) });
    out.set(section.id, withoutRepeats(lines));
  }
  return out;
}
