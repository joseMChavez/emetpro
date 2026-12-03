// Acordes dentro de la letra, en el editor (D-036). La letra de las diapositivas no lleva acordes (la pantalla del
// templo nunca los muestra): van aparte en cada sección, anclados a una palabra. En el editor se escriben en
// ChordPro, «[G]Sublime [D]gracia», y también se entiende el formato de los cifrados de internet, con los acordes en
// la línea de encima. Puro, para probarlo con vitest.
import type { ChordLine, ChordMark, MusicalKey, SongSection } from "$lib/platform/types";

const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
const SOLFEGE: [RegExp, string][] = [
  [/^do/i, "C"],
  [/^re/i, "D"],
  [/^mi/i, "E"],
  [/^fa/i, "F"],
  [/^sol/i, "G"],
  [/^la/i, "A"],
  [/^si/i, "B"],
];
/** Lo que puede seguir a la raíz: m, maj7, sus4, dim, aug, add9, 7, 6/9, m7♭5… */
const SUFFIX = /^(?:maj|min|mi|m|M|sus|dim|aug|add|ø|°|\+|-|[0-9]|[#♯b♭]|\(|\))*$/;
/** Más largo que esto no es un acorde: es texto entre corchetes («[x2]» se guarda tal cual, pero no se transporta). */
export const MAX_CHORD = 16;

export interface ParsedChord {
  /** Do = 0. */
  root: number;
  /** Cómo se escribió la raíz, en letra: «F♯», «B♭». */
  rootName: string;
  /** «m7», «sus4», «» … */
  suffix: string;
  bass: { pc: number; name: string } | null;
}

function parseNote(text: string): { pc: number; name: string; rest: string } | null {
  let letter: string | undefined;
  let rest = text;
  const m = /^([A-G])/.exec(text);
  if (m) {
    letter = m[1];
    rest = text.slice(1);
  } else {
    // Do-re-mi, con mayúscula: «La» en minúscula es letra de la canción, no un acorde.
    if (!/^[DRMFSL]/.test(text)) return null;
    const found = SOLFEGE.find(([re]) => re.test(text));
    if (!found) return null;
    letter = found[1];
    rest = text.replace(found[0], "");
  }
  let pc = LETTER_PC[LETTERS.indexOf(letter)];
  let name = letter;
  const acc = /^(##|bb|♯♯|♭♭|#|♯|b|♭)/.exec(rest);
  if (acc) {
    const sharp = acc[1].includes("#") || acc[1].includes("♯");
    const n = acc[1].length === 2 ? 2 : 1;
    pc = (pc + (sharp ? n : -n) + 24) % 12;
    name += (sharp ? "♯" : "♭").repeat(n);
    rest = rest.slice(acc[1].length);
  }
  return { pc, name, rest };
}

/** Un acorde escrito («G», «Em7», «D/F#», «Solm», «Si♭»), o null si no lo es. */
export function parseChord(token: string): ParsedChord | null {
  const text = token.trim();
  if (!text || text.length > MAX_CHORD) return null;
  const [main, bass, ...extra] = text.split("/");
  if (extra.length) return null;
  const root = parseNote(main);
  if (!root || !SUFFIX.test(root.rest)) return null;
  // «Mi» y «La» sueltos son palabras, pero como acorde también valen: lo decide quien llama (isChordLine).
  let bassNote: ParsedChord["bass"] = null;
  if (bass !== undefined) {
    const b = parseNote(bass);
    if (!b || b.rest) return null;
    bassNote = { pc: b.pc, name: b.name };
  }
  const suffix = root.rest.replace(/#/g, "♯").replace(/b(?=\d)/g, "♭").replace(/^min|^mi(?!n)/, "m");
  return { root: root.pc, rootName: root.name, suffix, bass: bassNote };
}

/** El acorde en cifrado americano, como se guarda: «F♯m7», «D/F♯». Lo que no es un acorde se deja como se escribió. */
export function normalizeChord(token: string): string {
  const p = parseChord(token);
  if (!p) return token.trim().slice(0, MAX_CHORD);
  return p.rootName + p.suffix + (p.bass ? `/${p.bass.name}` : "");
}

// ---- Palabras de una línea (como las marcas de D-023: cada tramo sin espacios) ----

function words(line: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  const re = /\S+/g;
  for (let m = re.exec(line); m; m = re.exec(line)) out.push({ start: m.index, end: m.index + m[0].length });
  return out;
}

/** La palabra en esa columna: la que la contiene o la siguiente; tras la última, words.length. */
function wordAt(line: string, column: number): number {
  const ws = words(line);
  const i = ws.findIndex((w) => column < w.end);
  return i < 0 ? ws.length : i;
}

/** Una línea solo de acordes sin corchetes («G   D/F#   Em»): así vienen los cifrados de internet. */
export function isChordLine(line: string): boolean {
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  // Una sola palabra de do-re-mi («La», «Sol») puede ser letra: solo cuenta si hay más acordes o lleva algo más.
  const solfegeOnly = tokens.length === 1 && /^[DRMFSL][a-z]{1,2}$/.test(tokens[0]);
  return !solfegeOnly && tokens.every((t) => parseChord(t) !== null);
}

/** Acordes entre corchetes de una línea, con su columna en la línea sin corchetes. */
function bracketed(line: string): { text: string; chords: { column: number; chord: string }[] } {
  const chords: { column: number; chord: string }[] = [];
  let text = "";
  const re = /\[([^\]\n]{1,40})\]/g;
  let last = 0;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    text += line.slice(last, m.index);
    chords.push({ column: text.length, chord: normalizeChord(m[1]) });
    last = m.index + m[0].length;
  }
  text += line.slice(last);
  return { text, chords };
}

/**
 * El texto de una sección escrito con acordes: la letra limpia (con las líneas en blanco que separan diapositivas,
 * para withText) y los acordes, anclados a la línea de letra (contando solo las que tienen texto) y a la palabra.
 */
export function parseChordText(text: string): { plain: string; chords: ChordLine[] } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const plain: string[] = [];
  const chords: ChordLine[] = [];
  let lyric = 0;
  const lyricLine = (line: string, marks: ChordMark[]) => {
    plain.push(line);
    if (marks.length) chords.push({ line: lyric, marks });
    lyric++;
  };
  const chordOnly = (marks: ChordMark[]) => {
    if (marks.length) chords.push({ before: lyric, marks });
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (raw.trim() === "") {
      plain.push("");
      continue;
    }
    if (raw.includes("[")) {
      const { text: lyricText, chords: found } = bracketed(raw);
      if (lyricText.trim() === "") chordOnly(found.map((c, w) => ({ word: w, chord: c.chord })));
      else {
        const lead = lyricText.length - lyricText.trimStart().length;
        const clean = lyricText.trim();
        lyricLine(clean, found.map((c) => ({ word: wordAt(clean, Math.max(0, c.column - lead)), chord: c.chord })));
      }
      continue;
    }
    if (isChordLine(raw)) {
      const next = lines[i + 1];
      const tokens = [...raw.matchAll(/\S+/g)].map((m) => ({ column: m.index ?? 0, chord: normalizeChord(m[0]) }));
      // Acordes encima de la letra: cada uno cae en la palabra de su columna.
      if (next !== undefined && next.trim() !== "" && !next.includes("[") && !isChordLine(next)) {
        const lead = next.length - next.trimStart().length;
        const clean = next.trim();
        lyricLine(clean, tokens.map((c) => ({ word: wordAt(clean, Math.max(0, c.column - lead)), chord: c.chord })));
        i++;
        continue;
      }
      // Solo, sin letra debajo: con un único acorde («A», «C») es más fácil que sea letra; con varios, una intro.
      if (tokens.length > 1) {
        chordOnly(tokens.map((c, w) => ({ word: w, chord: c.chord })));
        continue;
      }
    }
    lyricLine(raw.trim(), []);
  }
  return { plain: plain.join("\n"), chords: chords.map(dedupe) };
}

/** Un solo acorde por palabra (el último que se escribió). */
function dedupe(line: ChordLine): ChordLine {
  const byWord = new Map<number, string>();
  for (const m of line.marks) byWord.set(m.word, m.chord);
  return { ...line, marks: [...byWord].sort((a, b) => a[0] - b[0]).map(([word, chord]) => ({ word, chord })) };
}

/** Una línea de letra con sus acordes en ChordPro. */
function withBrackets(line: string, marks: ChordMark[]): string {
  const ws = line.split(/\s+/).filter(Boolean);
  const at = new Map(marks.map((m) => [m.word, m.chord]));
  const parts = ws.map((w, i) => (at.has(i) ? `[${at.get(i)}]${w}` : w));
  const tail = marks.filter((m) => m.word >= ws.length).map((m) => `[${m.chord}]`);
  return [...parts, ...tail].join(" ");
}

/** El texto de la sección en ChordPro, para el editor: lo contrario de parseChordText. */
export function chordText(section: SongSection): string {
  const chords = section.chords ?? [];
  const blocks: string[] = [];
  let lyric = 0;
  const only = (before: number) =>
    chords.filter((c) => c.before === before).map((c) => c.marks.map((m) => `[${m.chord}]`).join(" "));
  for (const slide of section.slides) {
    const out: string[] = [];
    for (const line of slide.lines) {
      out.push(...only(lyric));
      out.push(withBrackets(line, chords.find((c) => c.line === lyric)?.marks ?? []));
      lyric++;
    }
    blocks.push(out.join("\n"));
  }
  const end = only(lyric);
  if (end.length) blocks.push(end.join("\n"));
  return blocks.join("\n\n");
}

/** Hay algún acorde en la canción. */
export function hasChords(sections: SongSection[]): boolean {
  return sections.some((s) => (s.chords ?? []).some((c) => c.marks.length > 0));
}

// ---- Cómo lo ve cada músico ----

/** Cifrado americano, do-re-mi o números (grados de la tonalidad: «1 4 5 6m»). */
export type ChordNotation = "letters" | "solfege" | "numbers";

const SHARPS = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const FLATS = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];
const SOLFEGE_OF: Record<string, string> = { C: "Do", D: "Re", E: "Mi", F: "Fa", G: "Sol", A: "La", B: "Si" };
const DEGREES = ["1", "♭2", "2", "♭3", "3", "4", "♯4", "5", "♭6", "6", "♭7", "7"];
/** Tonalidades que se escriben con bemoles. */
const FLAT_MAJOR = new Set([5, 10, 3, 8, 1]);
const FLAT_MINOR = new Set([2, 7, 0, 5, 10, 3]);

function spell(pc: number, flats: boolean, notation: ChordNotation): string {
  const letter = (flats ? FLATS : SHARPS)[((pc % 12) + 12) % 12];
  return notation === "solfege" ? SOLFEGE_OF[letter[0]] + letter.slice(1) : letter;
}

/**
 * Un acorde como lo ve un músico: subido o bajado con el tono de la canción y en su notación. Sin tonalidad, los
 * números no se pueden calcular y se muestra en letra. Lo que no es un acorde («x2») se deja como está.
 */
export function displayChord(chord: string, opts: { transpose: number; notation: ChordNotation; key: MusicalKey | null }): string {
  const p = parseChord(chord);
  if (!p) return chord;
  const { transpose, key } = opts;
  if (opts.notation === "numbers" && key) {
    const degree = (pc: number) => DEGREES[(((pc - key.tonic) % 12) + 12) % 12];
    return degree(p.root) + p.suffix + (p.bass ? `/${degree(p.bass.pc)}` : "");
  }
  const notation = opts.notation === "numbers" ? "letters" : opts.notation;
  const target = key ? (((key.tonic + transpose) % 12) + 12) % 12 : null;
  // Con tonalidad, la grafía de la tonalidad en que suena; sin ella, la que se escribió.
  const flats = key && target !== null ? (key.minor ? FLAT_MINOR : FLAT_MAJOR).has(target) : p.rootName.includes("♭");
  const root = spell(p.root + transpose, flats, notation);
  return root + p.suffix + (p.bass ? `/${spell(p.bass.pc + transpose, flats, notation)}` : "");
}
