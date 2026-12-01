// El pulso de la pista (D-037): dónde cae cada tiempo y cuál es el «1» de cada compás. Lo usa el teléfono del
// músico para el clic, la cuenta 1-2-3-4 y la voz guía. Es una propuesta: quien prepara la corrige (mitad o doble
// de rápido, otro compás, el «1» en otro tiempo).
//
// Cómo, con algoritmo propio:
// 1. Fuerza de ataque: cuánto sube cada frecuencia (en escala logarítmica) de un instante al siguiente.
// 2. Tempo: el retardo en que la fuerza de ataque más se parece a sí misma (autocorrelación), con preferencia por
//    tempos de alabanza (alrededor de 110 por minuto) para no quedarse con la mitad o el doble.
// 3. Tiempos: la cadena de ataques que mejor sigue ese tempo, dejándola acelerar o frenar un poco (programación
//    dinámica, Ellis 2007): vale para pistas con clic y para bandas que tocan sin él.
// 4. Compás y «1»: donde cambian los acordes y suenan bombo y bajo; se elige entre 3 y 4 tiempos.
import type { SongBeat } from "$lib/platform";
import { fft } from "./key";
import { detectChords } from "./chords";

const FRAME = 512;
const HOP = 128;
/** Por debajo, bombo y bajo: marcan el «1» más que el resto. */
const LOW_HZ = 200;
const HIGH_HZ = 4000;
const MIN_BPM = 50;
const MAX_BPM = 220;
/** Tempo preferido y cuánto (en octavas) se aleja la preferencia: la mitad o el doble pesan bastante menos. */
const PRIOR_BPM = 110;
const PRIOR_OCTAVES = 0.9;
/** Cuánto castiga la cadena un tiempo que se aparta del tempo (más = más rígida). */
const TIGHTNESS = 100;
/** Un compás de 3 tiene que destacar claramente más que uno de 4 para elegirlo (casi todo es de 4). */
const WALTZ_MARGIN = 1.25;

export const MAX_BEATS = 4000;

interface Onsets {
  /** Fuerza de ataque por fotograma (todas las frecuencias y solo las graves). */
  all: Float64Array;
  low: Float64Array;
  /** Fotogramas por segundo. */
  fps: number;
}

function onsets(samples: Float32Array, rate: number): Onsets | null {
  const frames = Math.floor((samples.length - FRAME) / HOP) + 1;
  if (frames < 8) return null;
  const window = new Float64Array(FRAME).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME));
  const binHz = rate / FRAME;
  const lowBin = Math.max(2, Math.round(LOW_HZ / binHz));
  const highBin = Math.min(FRAME / 2, Math.round(HIGH_HZ / binHz));
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  let prev = new Float64Array(highBin);
  let cur = new Float64Array(highBin);
  const all = new Float64Array(frames);
  const low = new Float64Array(frames);
  let energy = 0;
  for (let f = 0; f < frames; f++) {
    const at = f * HOP;
    for (let i = 0; i < FRAME; i++) {
      const v = samples[at + i];
      re[i] = v * window[i];
      im[i] = 0;
      energy += v * v;
    }
    fft(re, im);
    let a = 0;
    let l = 0;
    for (let k = 1; k < highBin; k++) {
      cur[k] = Math.log1p(10 * Math.hypot(re[k], im[k]));
      const rise = cur[k] - prev[k];
      if (rise > 0) {
        a += rise;
        if (k < lowBin) l += rise;
      }
    }
    if (f > 0) {
      all[f] = a;
      low[f] = l;
    }
    [prev, cur] = [cur, prev];
  }
  // Silencio (o casi): no hay pulso que buscar.
  if (energy / (frames * FRAME) < 1e-7) return null;
  return { all: normalize(detrend(all, rate / HOP)), low: normalize(detrend(low, rate / HOP)), fps: rate / HOP };
}

/** Quita la media de cada segundo: lo que importa es el golpe, no si esa parte suena fuerte. */
function detrend(x: Float64Array, fps: number): Float64Array {
  const half = Math.round(fps / 2);
  const out = new Float64Array(x.length);
  let sum = 0;
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < x.length; i++) {
    while (hi < x.length && hi <= i + half) sum += x[hi++];
    while (lo < i - half) sum -= x[lo++];
    out[i] = Math.max(0, x[i] - sum / (hi - lo));
  }
  return out;
}

function normalize(x: Float64Array): Float64Array {
  let sq = 0;
  for (const v of x) sq += v * v;
  const rms = Math.sqrt(sq / x.length) || 1;
  return x.map((v) => v / rms);
}

/** El periodo (en fotogramas, con decimales) más probable. */
function period(o: Float64Array, fps: number): number | null {
  const minLag = Math.floor((fps * 60) / MAX_BPM);
  const maxLag = Math.ceil((fps * 60) / MIN_BPM);
  if (o.length < maxLag * 3) return null;
  const ac = new Float64Array(2 * maxLag + 2);
  for (let lag = minLag; lag < ac.length; lag++) {
    let s = 0;
    for (let i = 0; i + lag < o.length; i++) s += o[i] * o[i + lag];
    ac[lag] = s / (o.length - lag);
  }
  // El tempo de verdad también se parece a sí mismo al doble de retardo (Ellis, TPS2).
  const score = (lag: number) => {
    const bpm = (fps * 60) / lag;
    const prior = Math.exp(-0.5 * (Math.log2(bpm / PRIOR_BPM) / PRIOR_OCTAVES) ** 2);
    return prior * (ac[lag] + 0.5 * ac[2 * lag] + 0.25 * (ac[2 * lag - 1] + ac[2 * lag + 1]));
  };
  let best = -1;
  let bestScore = 0;
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    const s = score(lag);
    if (s > bestScore) {
      bestScore = s;
      best = lag;
    }
  }
  if (best < 0) return null;
  // Entre fotogramas: el máximo de la parábola por los tres vecinos.
  const [a, b, c] = [score(best - 1), bestScore, score(best + 1)];
  const den = a - 2 * b + c;
  return best + (den < 0 ? (0.5 * (a - c)) / den : 0);
}

/** La cadena de tiempos (fotogramas) que mejor sigue el periodo pasando por los ataques. */
function track(o: Float64Array, p: number): number[] {
  // Cada ataque, suavizado con una campana del ancho de un dieciseisavo de tiempo.
  const width = Math.max(1, Math.round(p / 16));
  const local = new Float64Array(o.length);
  for (let i = 0; i < o.length; i++) {
    let s = 0;
    for (let d = -2 * width; d <= 2 * width; d++) {
      const j = i + d;
      if (j >= 0 && j < o.length) s += o[j] * Math.exp(-0.5 * (d / width) ** 2);
    }
    local[i] = s;
  }
  const score = new Float64Array(o.length);
  const back = new Int32Array(o.length).fill(-1);
  const from = Math.round(p / 2);
  const to = Math.round(2 * p);
  for (let t = 0; t < o.length; t++) {
    let best = 0;
    for (let d = from; d <= to && t - d >= 0; d++) {
      const s = score[t - d] - TIGHTNESS * Math.log(d / p) ** 2;
      if (back[t] < 0 || s > best) {
        best = s;
        back[t] = t - d;
      }
    }
    // Sin un tiempo anterior que sume, la cadena empieza aquí.
    if (best <= 0) {
      best = 0;
      back[t] = -1;
    }
    score[t] = local[t] + best;
  }
  // El último tiempo: el mejor de los máximos locales cerca del final.
  const peaks: number[] = [];
  for (let t = 1; t + 1 < o.length; t++) if (score[t] >= score[t - 1] && score[t] > score[t + 1]) peaks.push(t);
  if (!peaks.length) return [];
  const median = [...peaks.map((t) => score[t])].sort((a, b) => a - b)[Math.floor(peaks.length / 2)];
  let last = peaks[peaks.length - 1];
  for (let i = peaks.length - 1; i >= 0; i--) {
    if (score[peaks[i]] > median / 2) {
      last = peaks[i];
      break;
    }
  }
  const beats: number[] = [];
  for (let t = last; t >= 0; t = back[t]) beats.push(t);
  beats.reverse();
  // Fuera los tiempos flojos del principio y del final (silencio, un fundido).
  let sq = 0;
  for (const t of beats) sq += local[t] ** 2;
  const floor = 0.5 * Math.sqrt(sq / beats.length);
  let a = 0;
  let b = beats.length;
  while (a < b && local[beats[a]] < floor) a++;
  while (b > a && local[beats[b - 1]] < floor) b--;
  return beats.slice(a, b);
}

/** Puntuación tipificada (media 0, desviación 1). */
function zscore(x: number[]): number[] {
  const mean = x.reduce((s, v) => s + v, 0) / x.length;
  const sd = Math.sqrt(x.reduce((s, v) => s + (v - mean) ** 2, 0) / x.length) || 1;
  return x.map((v) => (v - mean) / sd);
}

/** Tiempos por compás y cuál es el primer «1»: donde más cambia el acorde y, a igualdad, más pegan bombo y bajo. */
function meter(samples: Float32Array, rate: number, beats: number[], o: Onsets, p: number): { perBar: number; first: number } {
  if (beats.length < 8) return { perBar: 4, first: 0 };
  const ms = (frame: number) => ((frame * HOP + FRAME / 2) / rate) * 1000;
  // Los cambios del detector de acordes (que no se deja engañar por la melodía), con su tiempo más cercano.
  const near = (0.4 * p * HOP * 1000) / rate;
  const changes = detectChords(samples, rate)
    .filter((s, i, all) => i > 0 && (s.chord?.root !== all[i - 1].chord?.root || s.chord?.minor !== all[i - 1].chord?.minor))
    .map((s) => s.startMs);
  const change = beats.map((t) => (changes.some((c) => Math.abs(c - ms(t)) <= near) ? 1 : 0));
  const low = zscore(beats.map((t) => Math.max(o.low[t - 1] ?? 0, o.low[t], o.low[t + 1] ?? 0)));
  const strength = beats.map((_, i) => change[i] + 0.2 * low[i]);
  // Para cada compás, el tiempo que más destaca y cuánto (la media de los suyos).
  const phase = (perBar: number) => {
    let top = { first: 0, mean: -Infinity };
    for (let k = 0; k < perBar; k++) {
      let sum = 0;
      let n = 0;
      for (let i = k; i < beats.length; i += perBar, n++) sum += strength[i];
      if (sum / n > top.mean) top = { first: k, mean: sum / n };
    }
    return top;
  };
  const four = phase(4);
  const three = phase(3);
  // Compás de 3 solo si destaca claramente más que el de 4.
  if (three.mean > 0 && three.mean > WALTZ_MARGIN * four.mean) return { perBar: 3, first: three.first };
  return { perBar: 4, first: four.first };
}

/** El pulso de la pista; null si no lo hay (silencio, voz sola sin ritmo, demasiado corta). */
export function detectBeat(samples: Float32Array, rate: number): SongBeat | null {
  const o = onsets(samples, rate);
  if (!o) return null;
  const p = period(o.all, o.fps);
  if (!p) return null;
  const frames = track(o.all, p);
  if (frames.length < 4) return null;
  const { perBar, first } = meter(samples, rate, frames, o, p);
  // Centro de cada fotograma, en ms.
  const beats = frames.map((f) => Math.round(((f * HOP + FRAME / 2) / rate) * 1000)).slice(0, MAX_BEATS);
  return { beats, perBar, first };
}

/** Tiempos por minuto (la mediana de lo que dura cada tiempo); null con menos de dos tiempos. */
export function bpmOf(beat: SongBeat): number | null {
  const d = beat.beats.slice(1).map((t, i) => t - beat.beats[i]).sort((a, b) => a - b);
  return d.length ? 60000 / d[Math.floor(d.length / 2)] : null;
}

/** El mismo pulso a la mitad de rápido (se queda con uno de cada dos, empezando por el «1»). */
export function halfTime(beat: SongBeat): SongBeat {
  const start = beat.first % 2;
  return { beats: beat.beats.filter((_, i) => i % 2 === start), perBar: beat.perBar, first: Math.floor(beat.first / 2) % beat.perBar };
}

/** El mismo pulso al doble de rápido (un tiempo más entre cada dos). */
export function doubleTime(beat: SongBeat): SongBeat {
  const beats: number[] = [];
  beat.beats.forEach((t, i) => {
    beats.push(t);
    const next = beat.beats[i + 1];
    if (next !== undefined) beats.push(Math.round((t + next) / 2));
  });
  return { beats: beats.slice(0, MAX_BEATS), perBar: beat.perBar, first: (beat.first * 2) % beat.perBar };
}

/** Otro número de tiempos por compás; el «1» sigue en el mismo tiempo de la pista si cabe. */
export function withPerBar(beat: SongBeat, perBar: number): SongBeat {
  return { ...beat, perBar, first: beat.first % perBar };
}

/** El «1» un tiempo antes (−1) o después (+1). */
export function shiftDownbeat(beat: SongBeat, by: number): SongBeat {
  return { ...beat, first: (((beat.first + by) % beat.perBar) + beat.perBar) % beat.perBar };
}

/** Qué tiempo del compás es el n.º `i` (1 = el «1»). */
export function beatInBar(beat: SongBeat, i: number): number {
  return ((((i - beat.first) % beat.perBar) + beat.perBar) % beat.perBar) + 1;
}

/** El primer tiempo en o después de `ms` (índice en `beats`; `beats.length` si ya no quedan). */
export function beatIndexAfter(beat: SongBeat, ms: number): number {
  let lo = 0;
  let hi = beat.beats.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (beat.beats[mid] < ms) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
