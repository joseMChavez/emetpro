import { describe, expect, it } from "vitest";
import { beatInBar, beatIndexAfter, bpmOf, detectBeat, doubleTime, halfTime, shiftDownbeat, withPerBar } from "./tempo";
import { RATE, synthSong, type Bar } from "./fixtures/synth";
import type { Chord } from "./chords";
import type { SongBeat } from "$lib/platform";

const C = (root: number, minor = false): Chord => ({ root, minor });
const bars = (chords: Chord[], beats = 4): Bar[] => chords.map((chord) => ({ chord, beats }));
const G = { tonic: 7, minor: false };
const GDEmC = bars([C(7), C(2), C(4, true), C(0), C(7), C(2), C(4, true), C(0), C(7), C(2), C(4, true), C(0)]);

/** Tiempos de verdad con uno detectado a menos de 70 ms, y detectados de más (sin uno de verdad cerca). */
function match(found: number[], truth: number[]) {
  const near = (a: number[], t: number) => a.some((x) => Math.abs(x - t) <= 70);
  return {
    hit: truth.filter((t) => near(found, t)).length / truth.length,
    extra: found.filter((t) => !near(truth, t)).length / found.length,
  };
}

/** ¿Cae el «1» detectado en un «1» de verdad? */
function downbeatRight(beat: SongBeat, downbeats: number[]) {
  const ones = beat.beats.filter((_, i) => beatInBar(beat, i) === 1);
  return ones.filter((t) => downbeats.some((d) => Math.abs(d - t) <= 70)).length / ones.length;
}

describe("pulso de la pista", () => {
  for (const bpm of [72, 80, 104, 128]) {
    it(`encuentra cada tiempo y el «1» a ${bpm} por minuto`, () => {
      for (const seed of [1, 2]) {
        const { samples, beats, downbeats } = synthSong(GDEmC, G, seed, { bpm });
        const beat = detectBeat(samples, RATE);
        expect(beat, `semilla ${seed}`).not.toBeNull();
        const { hit, extra } = match(beat!.beats, beats);
        expect(hit, `semilla ${seed}`).toBeGreaterThan(0.9);
        expect(extra, `semilla ${seed}`).toBeLessThan(0.1);
        expect(Math.abs(bpmOf(beat!)! - bpm) / bpm, `semilla ${seed}`).toBeLessThan(0.02);
        expect(beat!.perBar).toBe(4);
        expect(downbeatRight(beat!, downbeats), `semilla ${seed}`).toBeGreaterThan(0.9);
      }
    });
  }

  it("compás de 3", () => {
    const waltz = bars([C(7), C(0), C(2), C(7), C(4, true), C(0), C(2), C(7), C(7), C(0), C(2), C(7)], 3);
    const { samples, beats, downbeats } = synthSong(waltz, G, 3, { bpm: 96 });
    const beat = detectBeat(samples, RATE)!;
    expect(match(beat.beats, beats).hit).toBeGreaterThan(0.9);
    expect(beat.perBar).toBe(3);
    expect(downbeatRight(beat, downbeats)).toBeGreaterThan(0.9);
  });

  it("una banda sin clic que se acelera", () => {
    const { samples, beats } = synthSong([...GDEmC, ...GDEmC], G, 5, { bpm: 76, drift: 0.06 });
    const { hit, extra } = match(detectBeat(samples, RATE)!.beats, beats);
    expect(hit).toBeGreaterThan(0.9);
    expect(extra).toBeLessThan(0.1);
  });

  it("no pone tiempos en el silencio del principio", () => {
    const { samples, beats } = synthSong(GDEmC, G, 6, { bpm: 90, leadIn: 3 });
    const beat = detectBeat(samples, RATE)!;
    expect(beat.beats[0]).toBeGreaterThan(2900);
    expect(match(beat.beats, beats).hit).toBeGreaterThan(0.9);
  });

  it("sin batería, con piano, bajo y voz", () => {
    const { samples, beats } = synthSong(GDEmC, G, 7, { bpm: 84, drums: false });
    expect(match(detectBeat(samples, RATE)!.beats, beats).hit).toBeGreaterThan(0.8);
  });

  it("el silencio no tiene pulso", () => {
    expect(detectBeat(new Float32Array(RATE * 10), RATE)).toBeNull();
  });

  it("corregir: mitad, doble, otro compás, el «1» en otro tiempo", () => {
    const beat: SongBeat = { beats: [0, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000], perBar: 4, first: 1 };
    expect(bpmOf(beat)).toBe(120);
    expect(halfTime(beat)).toEqual({ beats: [500, 1500, 2500, 3500], perBar: 4, first: 0 });
    expect(doubleTime(beat).beats.slice(0, 4)).toEqual([0, 250, 500, 750]);
    expect(doubleTime(beat).first).toBe(2);
    expect(withPerBar(beat, 3).first).toBe(1);
    expect(shiftDownbeat(beat, -2).first).toBe(3);
    expect([0, 1, 2, 3, 4, 5].map((i) => beatInBar(beat, i))).toEqual([4, 1, 2, 3, 4, 1]);
    expect(beatIndexAfter(beat, 1200)).toBe(3);
    expect(beatIndexAfter(beat, 1500)).toBe(3);
    expect(beatIndexAfter(beat, 9000)).toBe(9);
  });
});
