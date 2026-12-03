// Canciones de alabanza sintéticas para las pruebas del análisis de la pista (acordes, pulso).
import type { Chord } from "../chords";
import { ANALYSIS_RATE } from "../key";

export const RATE = ANALYSIS_RATE;

/** Generador pseudoaleatorio con semilla: las pruebas dan siempre lo mismo. */
export function random(seed: number) {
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

export interface Bar {
  chord: Chord;
  beats: number;
}

export interface SynthOptions {
  voice?: boolean;
  drums?: boolean;
  /** Tiempos por minuto al empezar (80 si no se dice). */
  bpm?: number;
  /** Cuánto cambia el tempo de principio a fin (0,03 = acaba un 3 % más rápido), como una banda sin clic. */
  drift?: number;
  /** Silencio antes del primer tiempo (s). */
  leadIn?: number;
}

/**
 * Una canción de alabanza sintética: piano que toca el acorde en cada tiempo (con inversiones), bajo en la raíz
 * que camina hacia el siguiente acorde, una melodía fuerte (como una voz) con notas de paso y vibrato, y batería.
 * Devuelve también dónde cae de verdad cada tiempo (ms) y cuáles empiezan compás.
 */
export function synthSong(bars: Bar[], key: { tonic: number; minor: boolean }, seed: number, opts: SynthOptions = {}) {
  const rnd = random(seed);
  const beat = 60 / (opts.bpm ?? 80);
  const total = bars.reduce((n, b) => n + b.beats, 0);
  const drift = opts.drift ?? 0;
  // Inicio (s) de cada tiempo; con deriva, cada tiempo dura un poco menos (o más) que el anterior.
  const starts: number[] = [];
  let t = opts.leadIn ?? 0;
  for (let i = 0; i <= total; i++) {
    starts.push(t);
    t += beat / (1 + (drift * i) / total);
  }
  const out = new Float32Array(Math.ceil(t * RATE) + RATE);
  const scale = key.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const downbeats: number[] = [];
  let at = 0;
  bars.forEach((bar, b) => {
    const third = bar.chord.minor ? 3 : 4;
    const tones = [0, third, 7].map((i) => (bar.chord.root + i) % 12);
    const next = bars[b + 1]?.chord.root ?? bar.chord.root;
    downbeats.push(Math.round(starts[at] * 1000));
    for (let k = 0; k < bar.beats; k++) {
      const start = Math.round(starts[at + k] * RATE);
      const len = Math.round((starts[at + k + 1] - starts[at + k]) * RATE);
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
  const beats = starts.slice(0, total).map((s) => Math.round(s * 1000));
  return { samples: out, beat, beats, downbeats };
}
