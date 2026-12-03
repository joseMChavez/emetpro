import { describe, expect, it } from "vitest";
import { chordAt, chordsFor, sectionChart } from "./chordchart";
import { displayChord } from "./chordpro";
import type { MediaSong } from "$lib/platform";

describe("acordes como los ve cada músico", () => {
  const G = { tonic: 7, minor: false };
  const F = { tonic: 5, minor: false };
  it("en letra, do-re-mi o números", () => {
    expect(displayChord("Em7", { transpose: 0, notation: "letters", key: G })).toBe("Em7");
    expect(displayChord("D/F♯", { transpose: 0, notation: "solfege", key: G })).toBe("Re/Fa♯");
    expect(displayChord("Em", { transpose: 0, notation: "solfege", key: G })).toBe("Mim");
    expect(["G", "C", "D", "Em", "D/F♯"].map((c) => displayChord(c, { transpose: 0, notation: "numbers", key: G }))).toEqual(["1", "4", "5", "6m", "5/7"]);
  });
  it("con el tono de la canción, en la grafía de la tonalidad en que suena", () => {
    // Sol subido dos semitonos: La (sostenidos).
    expect(["G", "D/F♯", "Em"].map((c) => displayChord(c, { transpose: 2, notation: "letters", key: G }))).toEqual(["A", "E/G♯", "F♯m"]);
    // Sol bajado dos: Fa (bemoles).
    expect(["G", "C", "D"].map((c) => displayChord(c, { transpose: -2, notation: "letters", key: G }))).toEqual(["F", "B♭", "C"]);
    expect(displayChord("C", { transpose: -2, notation: "solfege", key: G })).toBe("Si♭");
    // Los números no cambian con el tono.
    expect(displayChord("C", { transpose: 3, notation: "numbers", key: G })).toBe("4");
    expect(displayChord("B♭", { transpose: 0, notation: "letters", key: F })).toBe("B♭");
  });
  it("sin tonalidad: números en letra, y la grafía que se escribió", () => {
    expect(displayChord("B♭", { transpose: 0, notation: "numbers", key: null })).toBe("B♭");
    expect(displayChord("B♭", { transpose: 2, notation: "letters", key: null })).toBe("C");
    expect(displayChord("x2", { transpose: 2, notation: "letters", key: null })).toBe("x2");
  });
});

describe("cifrado y línea de tiempo para el teléfono", () => {
  const song = {
    mode: "track",
    sections: [
      { id: "i", kind: "intro", label: "", slides: [], chords: [{ before: 0, marks: [{ word: 0, chord: "G" }, { word: 1, chord: "D" }] }] },
      {
        id: "v", kind: "verse", label: "",
        slides: [{ id: "v1", lines: ["Sublime gracia del Señor", "que a un infeliz salvó"] }],
        chords: [{ line: 0, marks: [{ word: 0, chord: "G" }, { word: 3, chord: "Em" }] }, { line: 1, marks: [{ word: 3, chord: "C" }] }],
      },
      { id: "c", kind: "chorus", label: "", slides: [{ id: "c1", lines: ["Gloria"] }] },
    ],
    order: [
      { id: "e0", section: "i", timing: { startMs: 0, slides: [] } },
      { id: "e1", section: "v", timing: { startMs: 8000, slides: [{ slide: "v1", startMs: 8000, lines: [
        { startMs: 8000, words: [8000, 9000, 10000, 11000] }, { startMs: 13000, words: [13000, 13500, 14000, 14500] },
      ] }] } },
      // Una segunda vez de la estrofa, con sus propios tiempos.
      { id: "e2", section: "v", timing: { startMs: 20000, slides: [{ slide: "v1", startMs: 20000, lines: [
        { startMs: 20000, words: [20000, 21000, 22000, 23000] }, { startMs: 25000, words: [25000, 25500, 26000, 26500] },
      ] }] } },
    ],
  } as unknown as MediaSong;

  it("el cifrado de una sección: las líneas de acordes delante de su letra", () => {
    expect(sectionChart(song.sections[1])).toEqual([
      { text: "Sublime gracia del Señor", marks: [{ word: 0, chord: "G" }, { word: 3, chord: "Em" }] },
      { text: "que a un infeliz salvó", marks: [{ word: 3, chord: "C" }] },
    ]);
  });

  it("cada acorde, cuándo suena; las secciones sin acordes no se publican", () => {
    const chords = chordsFor(song, 30000)!;
    expect(Object.keys(chords.sections)).toEqual(["i", "v"]);
    expect(chords.timeline).toEqual([
      [0, "i", 0, 0], [4000, "i", 0, 1], // la intro, repartida en sus 8 s
      [8000, "v", 0, 0], [11000, "v", 0, 1], [14500, "v", 1, 0],
      [20000, "v", 0, 0], [23000, "v", 0, 1], [26500, "v", 1, 0],
    ]);
    expect(chordAt(chords.timeline, 12000)).toEqual({ now: 3, next: 4 });
    expect(chordAt(chords.timeline, -1)).toEqual({ now: -1, next: 0 });
    expect(chordAt(chords.timeline, 99000)).toEqual({ now: 7, next: -1 });
  });

  it("en directo (sin pista): el cifrado, sin línea de tiempo", () => {
    expect(chordsFor({ ...song, mode: "live" }, null)?.timeline).toEqual([]);
    expect(chordsFor({ ...song, sections: [song.sections[2]] }, 30000)).toBeNull();
  });
});
