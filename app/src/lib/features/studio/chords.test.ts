import { describe, expect, it } from "vitest";
import { detectChords, diatonic, placeChords, type Chord, type ChordSegment } from "./chords";
import type { MediaSong } from "$lib/platform";
import { RATE, synthSong, type Bar } from "./fixtures/synth";

const song = synthSong;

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

  it("pone cada cambio de acorde sobre la palabra que suena", () => {
    const song = {
      sections: [
        { id: "intro", kind: "intro", label: "", slides: [] },
        { id: "v", kind: "verse", label: "", slides: [{ id: "v1", lines: ["Sublime gracia del Señor", "que a un infeliz salvó"] }] },
        { id: "c", kind: "chorus", label: "", slides: [{ id: "c1", lines: ["Gloria a Dios"] }] },
      ],
      order: [
        { id: "e0", section: "intro", timing: { startMs: 0, slides: [] } },
        // Estrofa marcada por palabra.
        { id: "e1", section: "v", timing: { startMs: 8000, slides: [{ slide: "v1", startMs: 9000, lines: [
          { startMs: 9000, words: [9000, 10000, 11000, 11500] },
          { startMs: 13000, words: [13000, 13500, 14000, 14500] },
        ] }] } },
        // Coro sincronizado solo por diapositiva: la línea se reparte por letras.
        { id: "e2", section: "c", timing: { startMs: 17000, slides: [{ slide: "c1", startMs: 17000 }] } },
        // La segunda vez del coro no cuenta: la primera ya dice dónde va cada acorde.
        { id: "e3", section: "c", timing: { startMs: 30000, slides: [{ slide: "c1", startMs: 30000 }] } },
      ],
    } as unknown as MediaSong;
    const seg = (startMs: number, endMs: number, root: number, minor = false): ChordSegment => ({ startMs, endMs, chord: { root, minor } });
    const segments = [
      seg(0, 4000, 7), seg(4000, 9900, 2), // intro: G D (el D sigue al empezar la estrofa)
      seg(9900, 11400, 7), seg(11400, 12900, 4, true), seg(12900, 13300, 0), // «gracia» G, «Señor» Em, C cortito (de paso)
      seg(13300, 17000, 2), // D justo antes de «a» (13,5 s): va en «a», no en «que» (13 s)
      seg(17000, 26000, 0), seg(26000, 40000, 7), // coro: C desde el principio, G en «Dios» (letra 9 de 13: 26 s)
    ];
    const placed = placeChords(song, segments, 40000);
    expect(placed.get("intro")).toEqual([{ before: 0, marks: [{ word: 0, chord: "G" }, { word: 1, chord: "D" }] }]);
    expect(placed.get("v")).toEqual([
      { before: 0, marks: [{ word: 0, chord: "D" }] },
      { line: 0, marks: [{ word: 1, chord: "G" }, { word: 3, chord: "Em" }] },
      { line: 1, marks: [{ word: 1, chord: "D" }] },
    ]);
    // Coro de 17 a 30 s repartido por letras: «Gloria» a los 17 s, «a» a los 24 s, «Dios» a los 26 s.
    expect(placed.get("c")).toEqual([{ line: 0, marks: [{ word: 0, chord: "C" }, { word: 2, chord: "G" }] }]);
  });

  it("no escribe el mismo acorde dos veces seguidas", () => {
    const song = {
      sections: [{ id: "c", kind: "chorus", label: "", slides: [{ id: "c1", lines: ["Gloria a Dios"] }] }],
      order: [{ id: "e", section: "c", timing: { startMs: 0, slides: [{ slide: "c1", startMs: 0, lines: [{ startMs: 0, words: [0, 4000, 8000] }] }] } }],
    } as unknown as MediaSong;
    const seg = (startMs: number, endMs: number, root: number): ChordSegment => ({ startMs, endMs, chord: { root, minor: false } });
    // G, D (cae en «Dios» y lo reemplaza G, que también cae ahí): no queda «[G]Gloria a [G]Dios».
    const placed = placeChords(song, [seg(0, 7900, 7), seg(7900, 8100, 2), seg(8100, 12000, 7)], 12000);
    expect(placed.get("c")).toEqual([{ line: 0, marks: [{ word: 0, chord: "G" }] }]);
  });
});
