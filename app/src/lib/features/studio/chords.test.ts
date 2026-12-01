import { describe, expect, it } from "vitest";
import { detectChords, diatonic, type Chord, type ChordSegment } from "./chords";
import { ANALYSIS_RATE } from "./key";

const RATE = ANALYSIS_RATE;

/** Generador pseudoaleatorio con semilla: las pruebas dan siempre lo mismo. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

function tone(out: Float32Array, start: number, length: number, midi: number, gain: number, harmonics: number, decay: number, vibrato = 0) {
  const f = hz(midi);
  for (let i = 0; i < length && start + i < out.length; i++) {
    const t = i / RATE;
    const env = Math.exp(-t * decay) * Math.min(1, t * 200);
    const wobble = vibrato ? 1 + vibrato * Math.sin(2 * Math.PI * 5.5 * t) : 1;
    let v = 0;
    for (let h = 1; h <= harmonics; h++) v += Math.sin(2 * Math.PI * f * h * wobble * t) / h;
    out[start + i] += gain * env * v;
  }
}

interface Bar {
  chord: Chord;
  beats: number;
}

/**
 * Una canción de alabanza sintética: piano que toca el acorde en cada tiempo (con inversiones), bajo en la raíz
 * que camina hacia el siguiente acorde, una melodía fuerte (como una voz) con notas de paso y vibrato, y batería.
 */
function song(bars: Bar[], key: { tonic: number; minor: boolean }, seed: number, opts: { voice?: boolean; drums?: boolean } = {}) {
  const rnd = random(seed);
  const beat = 0.75; // 80 por minuto
  const total = bars.reduce((n, b) => n + b.beats, 0);
  const out = new Float32Array(Math.ceil(total * beat * RATE) + RATE);
  const scale = key.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  let at = 0;
  bars.forEach((bar, b) => {
    const third = bar.chord.minor ? 3 : 4;
    const tones = [0, third, 7].map((i) => (bar.chord.root + i) % 12);
    const next = bars[b + 1]?.chord.root ?? bar.chord.root;
    for (let k = 0; k < bar.beats; k++) {
      const start = Math.round((at + k) * beat * RATE);
      const len = Math.round(beat * RATE);
      // Piano: el acorde alrededor de Do4, en la inversión que toque.
      const inversion = Math.floor(rnd() * 3);
      tones.forEach((pc, i) => {
        const midi = 60 + ((pc - 0 + 12) % 12) + (i < inversion ? 12 : 0) - (pc > 7 ? 12 : 0);
        tone(out, start, len, midi, 0.18, 5, 2.2);
      });
      // Bajo: raíz en los tiempos 1 y 3; en el último, una nota de paso hacia el acorde siguiente.
      const lastBeat = k === bar.beats - 1 && bar.beats > 2;
      const bassPc = lastBeat ? (next + (rnd() < 0.5 ? -1 : 2) + 12) % 12 : bar.chord.root;
      if (k % 2 === 0 || lastBeat) tone(out, start, len * (lastBeat ? 1 : 2), 36 + bassPc, 0.35, 4, 1.2);
      // Melodía: más fuerte que el piano, una nota por tiempo; la mitad de las veces no es del acorde.
      if (opts.voice !== false) {
        const passing = rnd() < 0.5;
        const pc = passing ? (key.tonic + scale[Math.floor(rnd() * 7)]) % 12 : tones[Math.floor(rnd() * 3)];
        tone(out, start, len, 67 + ((pc - 7 + 12) % 12), 0.4, 3, 0.6, 0.006);
      }
      // Batería: bombo en 1 y 3, caja (ruido) en 2 y 4.
      if (opts.drums !== false) {
        if (k % 2 === 0) tone(out, start, Math.round(0.25 * RATE), 28, 0.6, 1, 14);
        else for (let i = 0; i < 0.15 * RATE; i++) out[start + i] += 0.25 * (rnd() * 2 - 1) * Math.exp(-i / (0.04 * RATE));
      }
    }
    at += bar.beats;
  });
  return { samples: out, beat };
}

/** Parte del tiempo (en pasos de 50 ms) en que el acorde detectado es el de verdad, sin contar 0,3 s tras cada cambio. */
function accuracy(found: ChordSegment[], bars: Bar[], beat: number): number {
  let right = 0;
  let counted = 0;
  let at = 0;
  for (const bar of bars) {
    const start = at * beat * 1000;
    const end = (at + bar.beats) * beat * 1000;
    for (let ms = start + 300; ms < end; ms += 50) {
      const seg = found.find((s) => s.startMs <= ms && ms < s.endMs);
      counted++;
      if (seg?.chord && seg.chord.root === bar.chord.root && seg.chord.minor === bar.chord.minor) right++;
    }
    at += bar.beats;
  }
  return right / counted;
}

const C = (root: number, minor = false): Chord => ({ root, minor });
const bars = (chords: Chord[], beats = 4) => chords.map((chord) => ({ chord, beats }));

describe("acordes de la pista", () => {
  it("los acordes de la tonalidad", () => {
    expect(diatonic({ tonic: 7, minor: false })).toEqual([C(7), C(9, true), C(11, true), C(0), C(2), C(4, true)]);
  });

  const cases: { name: string; key: { tonic: number; minor: boolean }; prog: Bar[] }[] = [
    // Sol mayor: G D Em C, dos vueltas.
    { name: "G D Em C", key: { tonic: 7, minor: false }, prog: bars([C(7), C(2), C(4, true), C(0), C(7), C(2), C(4, true), C(0)]) },
    // Re mayor con cambios cada 2 tiempos: D A Bm G | D G A D.
    { name: "D A Bm G (2 tiempos)", key: { tonic: 2, minor: false }, prog: bars([C(2), C(9), C(11, true), C(7), C(2), C(7), C(9), C(2)], 2) },
    // La menor: Am F C G.
    { name: "Am F C G", key: { tonic: 9, minor: true }, prog: bars([C(9, true), C(5), C(0), C(7), C(9, true), C(5), C(0), C(7)]) },
    // Mi♭ mayor, con ii y iii: E♭ Cm A♭ B♭ Gm Fm B♭ E♭.
    { name: "E♭ Cm A♭ B♭ Gm Fm B♭ E♭", key: { tonic: 3, minor: false }, prog: bars([C(3), C(0, true), C(8), C(10), C(7, true), C(5, true), C(10), C(3)]) },
  ];

  for (const { name, key, prog } of cases) {
    it(`acierta casi siempre: ${name}`, () => {
      for (const seed of [1, 2, 3]) {
        const { samples, beat } = song(prog, key, seed);
        const found = detectChords(samples, RATE, key);
        expect(accuracy(found, prog, beat), `semilla ${seed}`).toBeGreaterThan(0.85);
      }
    });
  }

  it("sin saber la tonalidad también acierta", () => {
    const { key, prog } = cases[0];
    const { samples, beat } = song(prog, key, 7);
    expect(accuracy(detectChords(samples, RATE), prog, beat)).toBeGreaterThan(0.8);
  });

  it("no cambia de acorde con cada nota de paso: unos pocos tramos por compás", () => {
    const { key, prog } = cases[0];
    const { samples } = song(prog, key, 4);
    const found = detectChords(samples, RATE, key).filter((s) => s.chord);
    expect(found.length).toBeLessThanOrEqual(prog.length + 2);
  });

  it("el silencio no tiene acorde", () => {
    const found = detectChords(new Float32Array(RATE * 3), RATE);
    expect(found).toEqual([{ startMs: 0, endMs: 3000, chord: null }]);
  });
});
