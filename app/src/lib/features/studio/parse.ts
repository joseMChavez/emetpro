// Media Studio (D-029): arma secciones y orden a partir de una letra pegada entera.
//
// Con encabezados («Coro:», «[Estrofa 2]», «Puente», «Coro x2»): cada encabezado empieza una sección; dentro, una
// línea en blanco o una línea de asteriscos separa diapositivas. Un encabezado que se repite sin texto (o con el
// mismo texto) vuelve a poner esa sección en el orden; «x2» la pone dos veces.
// Sin encabezados: cada bloque separado por una línea en blanco es una sección de una diapositiva; los bloques
// idénticos son la misma sección (el coro), y los demás, estrofas.
// Con acordes (ChordPro o los acordes encima de la letra, D-036), la letra queda limpia y los acordes van a la sección.
// Repetir (D-041): una línea como «Volver a Estrofa 1», «Repetir desde el coro» o «Volver al inicio x2» repite el orden
// desde la última vez que sonó esa sección hasta la marca, como un «da capo» de partitura; la letra puede seguir después.
// Puro, para probarlo con vitest.
import type { ChordLine, OrderEntry, SectionKind, SongSection } from "$lib/platform/types";
import { parseChordText } from "./chordpro";

const KINDS: [SectionKind, RegExp][] = [
  ["title", /^(t[ií]tulo|title|titolo)$/],
  ["preChorus", /^(pre[- ]?coro|pre[- ]?chorus|pre[- ]?ritornello|pre[- ]?estribillo)$/],
  ["chorus", /^(coro|chorus|estribillo|ritornello|refr[aá]n|refrain)$/],
  ["verse", /^(estrofa|verso|verse|strofa|stanza)$/],
  ["bridge", /^(puente|bridge|ponte)$/],
  ["intro", /^(intro|introducci[oó]n|introduzione)$/],
  ["instrumental", /^(instrumental|strumentale|solo)$/],
  ["interlude", /^(interludio|interlude)$/],
  ["tag", /^(tag|coda)$/],
  ["outro", /^(final|outro|finale|ending|cierre)$/],
];

export interface Header {
  kind: SectionKind;
  /** Número escrito («Estrofa 2» → 2); 0 si no tiene. */
  number: number;
  /** Veces que se repite («Coro x2»). */
  times: number;
}

/** Si la línea es un encabezado de sección, cuál. */
export function parseHeader(line: string): Header | null {
  let text = line.trim().toLowerCase();
  const bracketed = /^[[(].*[\])]$/.test(text);
  text = text.replace(/^[[(]\s*|\s*[\])]$/g, "").replace(/:\s*$/, "").trim();
  const match = /^(.+?)\s*(\d+)?\s*(?:[x×]\s*(\d+))?$/.exec(text);
  if (!match) return null;
  const name = match[1].trim();
  const kind = KINDS.find(([, re]) => re.test(name))?.[0];
  if (!kind) return null;
  // «Coro» solo en una línea cuenta; también con corchetes o dos puntos.
  if (!bracketed && line.trim().length > 30) return null;
  return { kind, number: Number(match[2] ?? 0), times: Math.max(1, Math.min(9, Number(match[3] ?? 1))) };
}

/** Una marca de repetición: desde dónde se vuelve y cuántas veces. */
export interface Repeat {
  /** La sección a la que se vuelve, o el principio de la canción. */
  target: "start" | { kind: SectionKind; number: number };
  times: number;
}

// «volver a», «repetir desde», «back to», «repeat from», «torna a», «ripeti da»…, con o sin artículo después.
const REPEAT_PREFIX =
  /^(?:volver|vuelve|regresar|regresa|repetir|repite|back|go back|repeat|torna|tornare|ripeti|ripetere)(?:\s+(?:a|al|a la|desde|desde el|desde la|to|to the|from|from the|da|dal|dalla|dallo|alla|allo))?\s+(.+)$/;
const ARTICLE = /^(?:el|la|lo|il|the|l')\s*/;
const START = /^(?:inicio|principio|comienzo|start|beginning|top|inizio|capo)$/;
const WHOLE = /^(?:da capo|d\.?\s?c\.?|repetir todo|repite todo|repeat all|ripeti tutto|desde el (?:inicio|principio)|from the (?:top|start|beginning)|dall'inizio)$/;

/** Si la línea es una marca de repetición, cuál. Una línea de la letra que no nombra una sección ni el inicio no cuenta. */
export function parseRepeat(line: string): Repeat | null {
  let text = line.trim().toLowerCase();
  if (text.length === 0 || text.length > 40) return null;
  text = text.replace(/^[[(]\s*|\s*[\])]$/g, "").replace(/[:.!]\s*$/, "").trim();
  let times = 1;
  const repeated = /\s*[x×]\s*(\d+)$/.exec(text);
  if (repeated) {
    times = Math.max(1, Math.min(9, Number(repeated[1])));
    text = text.slice(0, repeated.index).trim();
  }
  if (WHOLE.test(text)) return { target: "start", times };
  const match = REPEAT_PREFIX.exec(text);
  if (!match) return null;
  const rest = match[1].replace(ARTICLE, "").trim();
  if (START.test(rest)) return { target: "start", times };
  const header = parseHeader(rest);
  return header ? { target: { kind: header.kind, number: header.number }, times } : null;
}

const SLIDE_BREAK = /^[ \t]*(?:\*[ \t]*){2,}$/;

/** Bloques de líneas separados por líneas en blanco o de asteriscos. */
function blocks(lines: string[]): string[][] {
  const out: string[][] = [];
  let current: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (line === "" || SLIDE_BREAK.test(raw)) {
      if (current.length) out.push(current);
      current = [];
    } else current.push(line);
  }
  if (current.length) out.push(current);
  return out;
}

/** Un bloque sin acordes: la letra limpia y sus acordes. */
function clean(block: string[]): { lines: string[]; chords: ChordLine[] } {
  const { plain, chords } = parseChordText(block.join("\n"));
  return { lines: plain.split("\n").filter((l) => l.trim() !== ""), chords };
}

const key = (slides: string[][]) => slides.map((s) => s.join("\n")).join("\n\n").toLowerCase();

export function parseLyrics(text: string, newId: () => string): { sections: SongSection[]; order: OrderEntry[] } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const sections: SongSection[] = [];
  const order: OrderEntry[] = [];
  const byKey = new Map<string, SongSection>();
  const addSection = (kind: SectionKind, slides: string[][], chords: ChordLine[] = []): SongSection => {
    const section: SongSection = { id: newId(), kind, label: "", slides: slides.map((l) => ({ id: newId(), lines: l })) };
    if (chords.length) section.chords = chords;
    sections.push(section);
    return section;
  };
  const place = (section: SongSection, times = 1) => {
    for (let i = 0; i < times; i++) order.push({ id: newId(), section: section.id });
  };
  /** Por tipo y número escrito: «Coro» repetido más abajo es el mismo coro. */
  const byName = new Map<string, SongSection>();
  /** La sección a la que vuelve una marca: la de ese nombre, o la n-ésima de ese tipo si las estrofas no llevan número. */
  const findTarget = (kind: SectionKind, number: number): SongSection | undefined => {
    const named = byName.get(`${kind}#${number}`);
    if (named) return named;
    const ofKind = sections.filter((s) => s.kind === kind);
    return number > 0 ? ofKind[number - 1] : ofKind[0];
  };
  /** Repite el orden desde la última vez que sonó la sección de la marca hasta aquí. Si no existe, no hace nada. */
  const repeat = (r: Repeat) => {
    let from = 0;
    if (r.target !== "start") {
      const target = findTarget(r.target.kind, r.target.number);
      from = target ? order.map((e) => e.section).lastIndexOf(target.id) : -1;
    }
    if (from < 0) return;
    const again = order.slice(from).map((e) => e.section);
    for (let i = 0; i < r.times; i++) for (const section of again) order.push({ id: newId(), section });
  };

  const hasHeaders = lines.some((l) => parseHeader(l) !== null);
  if (!hasHeaders) {
    // Los bloques en el orden escrito, con las marcas de repetición entre ellos.
    const items: (string[] | Repeat)[] = [];
    let pending: string[] = [];
    for (const line of lines) {
      const r = parseRepeat(line);
      if (!r) {
        pending.push(line);
        continue;
      }
      items.push(...blocks(pending), r);
      pending = [];
    }
    items.push(...blocks(pending));
    const count = new Map<string, number>();
    for (const item of items) {
      if (!Array.isArray(item)) continue;
      const b = clean(item).lines;
      count.set(key([b]), (count.get(key([b])) ?? 0) + 1);
    }
    for (const item of items) {
      if (!Array.isArray(item)) {
        repeat(item);
        continue;
      }
      const { lines: b, chords } = clean(item);
      if (b.length === 0) continue;
      const k = key([b]);
      const section = byKey.get(k) ?? addSection((count.get(k) ?? 0) > 1 ? "chorus" : "verse", [b], chords);
      byKey.set(k, section);
      place(section);
    }
    return { sections, order };
  }

  // Con encabezados: lo que haya antes del primero es una estrofa sin nombre.
  let header: Header | null = null;
  let body: string[] = [];
  const flush = () => {
    // Las líneas de asteriscos separan diapositivas como una línea en blanco.
    const { plain, chords } = parseChordText(body.map((l) => (SLIDE_BREAK.test(l) ? "" : l)).join("\n"));
    const slides = blocks(plain.split("\n"));
    body = [];
    if (!header && slides.length === 0) return;
    const h = header ?? { kind: "verse" as SectionKind, number: 0, times: 1 };
    const name = `${h.kind}#${h.number}`;
    const known = byName.get(name);
    if (known && (slides.length === 0 || key(slides) === key(known.slides.map((s) => s.lines)))) return place(known, h.times);
    // Un encabezado sin texto la primera vez (una intro instrumental) es una sección sin diapositivas.
    const same = byKey.get(`${h.kind}|${key(slides)}`);
    const section = same && slides.length > 0 ? same : addSection(h.kind, slides, chords);
    if (slides.length > 0) byKey.set(`${h.kind}|${key(slides)}`, section);
    if (!known) byName.set(name, section);
    place(section, h.times);
  };
  for (const line of lines) {
    const r = parseRepeat(line);
    if (r) {
      // La sección en curso entra en el orden antes de repetir; lo que siga sin encabezado es una estrofa sin nombre.
      flush();
      header = null;
      repeat(r);
      continue;
    }
    const h = parseHeader(line);
    if (h) {
      flush();
      header = h;
    } else body.push(line);
  }
  flush();
  return { sections, order };
}
