import { describe, expect, it } from "vitest";
import { chordText, isChordLine, normalizeChord, parseChord, parseChordText } from "./chordpro";
import { withText } from "./song";
import type { SongSection } from "$lib/platform/types";

let n = 0;
const newId = () => `s${++n}`;

/** Lo que haría el editor: la letra a diapositivas y los acordes a la sección. */
function section(text: string): SongSection {
  const { plain, chords } = parseChordText(text);
  return { ...withText({ id: "x", kind: "verse", label: "", slides: [] }, plain, newId), chords };
}

describe("acordes en la letra", () => {
  it("entiende acordes en letra y en do-re-mi", () => {
    expect(normalizeChord("F#m7")).toBe("F♯m7");
    expect(normalizeChord("Bb")).toBe("B♭");
    expect(normalizeChord("D/F#")).toBe("D/F♯");
    expect(normalizeChord("Solm")).toBe("Gm");
    expect(normalizeChord("Si♭")).toBe("B♭");
    expect(normalizeChord("Remi7")).toBe("Dm7");
    expect(normalizeChord("Csus4")).toBe("Csus4");
    expect(parseChord("Dios")).toBeNull();
    expect(parseChord("Amor")).toBeNull();
    expect(normalizeChord("x2")).toBe("x2");
  });

  it("acordes entre corchetes: la letra queda limpia y cada acorde en su palabra", () => {
    const { plain, chords } = parseChordText("[G]Sublime [D]gracia del [Em]Señor\nque a un infe[C]liz salvó");
    expect(plain).toBe("Sublime gracia del Señor\nque a un infeliz salvó");
    expect(chords).toEqual([
      { line: 0, marks: [{ word: 0, chord: "G" }, { word: 1, chord: "D" }, { word: 3, chord: "Em" }] },
      // En medio de una palabra: va a esa palabra.
      { line: 1, marks: [{ word: 3, chord: "C" }] },
    ]);
  });

  it("cifrado de internet, con los acordes encima de la letra", () => {
    const text = "G          D\nSublime gracia del Señor\n   Em        C\nque a un infeliz salvó";
    const { plain, chords } = parseChordText(text);
    expect(plain).toBe("Sublime gracia del Señor\nque a un infeliz salvó");
    expect(chords).toEqual([
      { line: 0, marks: [{ word: 0, chord: "G" }, { word: 1, chord: "D" }] },
      { line: 1, marks: [{ word: 1, chord: "Em" }, { word: 3, chord: "C" }] },
    ]);
  });

  it("líneas solo de acordes (una intro) y acordes al final de la línea", () => {
    const { plain, chords } = parseChordText("[G] [D] [Em] [C]\nSublime gracia [D]\n\nfin");
    expect(plain).toBe("Sublime gracia\n\nfin");
    expect(chords).toEqual([
      { before: 0, marks: [{ word: 0, chord: "G" }, { word: 1, chord: "D" }, { word: 2, chord: "Em" }, { word: 3, chord: "C" }] },
      { line: 0, marks: [{ word: 2, chord: "D" }] },
    ]);
  });

  it("la letra normal no son acordes", () => {
    expect(isChordLine("La la la")).toBe(false);
    expect(isChordLine("Mi Dios")).toBe(false);
    expect(isChordLine("La")).toBe(false);
    expect(isChordLine("A mi Señor")).toBe(false);
    expect(isChordLine("G  D/F#  Em")).toBe(true);
    expect(isChordLine("Sol  Re  Mim")).toBe(true);
    const { plain, chords } = parseChordText("La la la\nMi Dios");
    expect(plain).toBe("La la la\nMi Dios");
    expect(chords).toEqual([]);
    // Líneas de una letra sueltas son letra; varios acordes juntos, una línea de acordes.
    expect(parseChordText("A\nB\n\nC")).toEqual({ plain: "A\nB\n\nC", chords: [] });
    expect(parseChordText("G D Em C\n\nAmén").chords).toEqual([{ before: 0, marks: [{ word: 0, chord: "G" }, { word: 1, chord: "D" }, { word: 2, chord: "Em" }, { word: 3, chord: "C" }] }]);
  });

  it("ida y vuelta: lo que muestra el editor se vuelve a leer igual, con las diapositivas", () => {
    const text = "[G] [D]\n[G]Sublime [D]gracia\ndel [Em]Señor\n\n[C]que a un infeliz [G]salvó\n\n[D] [G]";
    const s = section(text);
    expect(s.slides.map((x) => x.lines)).toEqual([["Sublime gracia", "del Señor"], ["que a un infeliz salvó"]]);
    expect(chordText(s)).toBe(text);
    expect(section(chordText(s)).chords).toEqual(s.chords);
  });
});
