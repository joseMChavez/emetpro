// Media Studio (D-029): la canción desplegada según su orden y el contenido que va a la pantalla.
// Puro: sin Svelte ni plataforma, para probarlo con vitest.
import type { MediaSong, OrderEntry, OutputContent, SectionKind, SongIssue, SongSection, SongSlide } from "$lib/platform/types";
import { slideWords } from "./timeline";
import type { RichSlide } from "$lib/features/richtext/rich";

/** Una diapositiva de la canción en el orden en que se canta. `slide: null` = sección sin diapositivas (instrumental). */
export interface Expanded {
  entry: OrderEntry;
  /** Posición de la aparición en el orden. */
  entryIndex: number;
  section: SongSection;
  slide: SongSlide | null;
  /** Posición de la diapositiva en su sección (0 para una instrumental). */
  slideIndex: number;
}

/** La pista que suena: la sin voz si se elige (`voiceless`) y existe; si no, la original. */
export function trackPath(song: MediaSong, voiceless = song.voiceless ?? false): string | null {
  return (voiceless && song.instrumental?.path) || song.audio?.path || null;
}

export function sectionOf(song: MediaSong, id: string): SongSection | undefined {
  return song.sections.find((s) => s.id === id);
}

export function expand(song: MediaSong): Expanded[] {
  const out: Expanded[] = [];
  song.order.forEach((entry, entryIndex) => {
    const section = sectionOf(song, entry.section);
    if (!section) return;
    if (section.slides.length === 0) out.push({ entry, entryIndex, section, slide: null, slideIndex: 0 });
    section.slides.forEach((slide, slideIndex) => out.push({ entry, entryIndex, section, slide, slideIndex }));
  });
  return out;
}

export function slideText(slide: SongSlide | null): string {
  return slide ? slide.lines.join("\n") : "";
}

/** La canción lista para «Preparado», desde la primera diapositiva. Una instrumental es una diapositiva vacía. */
export function studioContent(song: MediaSong, credit: string): OutputContent {
  const expanded = expand(song);
  // La portada lleva el título y el autor de ahora (aunque se hayan cambiado después de crearla).
  const isTitle = (e: Expanded) => e.section.kind === "title" && e.slide !== null;
  const cover = coverLines(song);
  const slides = expanded.map((e) => (isTitle(e) ? (cover.length ? cover.join("\n") : slideText(e.slide)) : slideText(e.slide)));
  if (slides.length === 0) return { kind: "empty" };
  // El fondo de cada sección, si alguna lo tiene: en pantalla cambia con la sección.
  const backgrounds = expanded.map((e) => e.section.background ?? null);
  const words = slideWords(expanded);
  return {
    kind: "text",
    slides,
    index: 0,
    credit,
    background: song.background,
    studio: song.id,
    ...(backgrounds.some((b) => b !== null) ? { backgrounds } : {}),
    // Cuándo empieza cada palabra (si se marcaron): la salida ilumina la que suena (D-029).
    ...(song.mode === "track" && words.some((w) => w !== null) ? { words } : {}),
    ...(song.animation ? { animation: { ...song.animation } } : {}),
    // Con portada: el título va en grande y centrado, y el autor debajo; las demás, como siempre (con el estilo general).
    ...(expanded.some(isTitle) ? { rich: expanded.map((e, i) => (isTitle(e) ? coverSlide(slides[i]) : bodySlide(slides[i]))) } : {}),
  };
}

/** Lo que dice la portada: el título y, si se sabe, el autor (por los derechos de autor). */
function coverLines(song: MediaSong): string[] {
  const title = song.title.trim();
  const artist = song.artist.trim();
  return title ? (artist ? [title, artist] : [title]) : [];
}

function coverSlide(text: string): RichSlide {
  const [title, ...rest] = text.split("\n");
  const blocks: RichSlide = [{ type: "title", align: "center", runs: [{ text: title }] }];
  if (rest.length) blocks.push({ type: "subtitle", align: "center", runs: [{ text: rest.join(" ") }] });
  return blocks;
}

function bodySlide(text: string): RichSlide {
  return text ? text.split("\n").map((line) => ({ type: "body" as const, runs: [{ text: line }] })) : [];
}

/** Cuánto dura la portada como mínimo con la pista (si no cabe antes de lo primero que suena, no se cronometra). */
export const COVER_MIN_MS = 1000;
/** Lo que la portada le toma a una introducción instrumental que empieza en 0: unos segundos de la melodía. */
export const COVER_MS = 3000;

/** La sección de portada que abre el orden, si la hay. */
export function isCover(song: MediaSong, entry: OrderEntry | undefined): boolean {
  return !!entry && sectionOf(song, entry.section)?.kind === "title";
}

/**
 * Toda canción empieza con su portada: el título y el autor (por los derechos de autor). Una canción sin letra
 * queda solo con ella. Con letra escrita pero sin orden no se inventa nada: el aviso de «sin orden» lo explica.
 * Con la pista, la portada se ve desde el comienzo hasta lo primero que suena; si la canción empieza con una
 * introducción instrumental en 0, la portada se queda con sus primeros segundos.
 */
export function withTitleSlide(song: MediaSong, id: () => string = newId): MediaSong {
  const lines = coverLines(song);
  const sections = song.sections.map((s) => (s.kind === "title" && lines.length ? { ...s, slides: [{ id: s.slides[0]?.id ?? id(), lines }] } : s));
  const lyrics = sections.some((s) => s.kind !== "title" && s.slides.length > 0);
  if (!lines.length || (song.order.length === 0 && lyrics)) return { ...song, sections };
  const existing = sections.find((s) => s.kind === "title");
  const section: SongSection = existing ?? { id: id(), kind: "title", label: "", slides: [{ id: id(), lines }] };
  const withSection = existing ? sections : [section, ...sections];
  const first = song.order[0];
  const order = first && sectionOf({ ...song, sections: withSection }, first.section)?.kind === "title"
    ? song.order
    : [{ id: id(), section: section.id, singers: [] }, ...song.order];
  return { ...song, sections: withSection, order: placeCover(withSection, order) };
}

/** El tiempo de la portada (la primera del orden): desde 0 hasta lo primero que suena. */
function placeCover(sections: SongSection[], order: OrderEntry[]): OrderEntry[] {
  const [cover, ...rest] = order;
  const timed = rest.filter((e) => e.timing);
  if (!timed.length) return [{ ...cover, timing: null }, ...rest];
  const first = Math.min(...timed.map((e) => e.timing!.startMs));
  const coverAt = { ...cover, timing: { startMs: 0, slides: [] } };
  if (first >= COVER_MIN_MS) return [coverAt, ...rest];
  // Empieza con una instrumental (sin letra en pantalla): la portada se queda con sus primeros segundos.
  const opener = timed.find((e) => e.timing!.startMs === first)!;
  const instrumental = sections.find((s) => s.id === opener.section)?.slides.length === 0;
  const after = timed.map((e) => e.timing!.startMs).filter((s) => s > first);
  const next = after.length ? Math.min(...after) : Infinity;
  const shifted = Math.min(COVER_MS, next - COVER_MIN_MS);
  if (!instrumental || shifted < COVER_MIN_MS) return [{ ...cover, timing: null }, ...rest];
  return [coverAt, ...rest.map((e) => (e === opener ? { ...e, timing: { ...e.timing!, startMs: shifted } } : e))];
}

/** Número de cada sección entre las de su tipo (Estrofa 1, Estrofa 2); 0 si es la única de su tipo. */
export function kindNumber(song: MediaSong, section: SongSection): number {
  const same = song.sections.filter((s) => s.kind === section.kind && (!s.label || s.id === section.id));
  return same.length > 1 ? same.findIndex((s) => s.id === section.id) + 1 : 0;
}

// ---- Texto de una sección en el editor: una línea en blanco separa las diapositivas ----

export function sectionText(section: SongSection): string {
  return section.slides.map((s) => s.lines.join("\n")).join("\n\n");
}

/** Lee el texto escrito y conserva el id de cada diapositiva por su posición, así sus tiempos siguen valiendo. */
export function withText(section: SongSection, text: string, newId: () => string): SongSection {
  const blocks = text
    .split(/\n[ \t]*\n/)
    .map((b) => b.split("\n").map((l) => l.trim()).filter((l) => l.length > 0))
    .filter((lines) => lines.length > 0);
  return { ...section, slides: blocks.map((lines, i) => ({ id: section.slides[i]?.id ?? newId(), lines })) };
}

export function newId(): string {
  return crypto.randomUUID().slice(0, 8);
}

export function emptySong(id: string): MediaSong {
  return {
    id,
    title: "",
    artist: "",
    mode: "live",
    audio: null,
    sections: [],
    order: [],
    rights: { composition: "", lyrics: "", recording: "", license: "", notes: "" },
    reference: "",
    background: null,
  };
}

export const SECTION_KINDS: SectionKind[] = ["title", "intro", "verse", "preChorus", "chorus", "bridge", "instrumental", "interlude", "tag", "outro", "custom"];

/**
 * Quita los tiempos que tienen errores (los de una diapositiva, o los de toda una aparición si el error es de ella),
 * para poder guardar sin perder el resto de la sincronización.
 */
export function dropTroubledTimings(song: MediaSong, issues: SongIssue[]): MediaSong {
  const troubled = issues.filter((i) => i.severity === "error" && i.at.entry);
  if (troubled.length === 0) return song;
  const order = song.order.map((entry) => {
    const mine = troubled.filter((i) => i.at.entry === entry.id);
    if (mine.length === 0 || !entry.timing) return entry;
    if (mine.some((i) => !i.at.slide)) return { ...entry, timing: null };
    const bad = new Set(mine.map((i) => i.at.slide));
    const slides = entry.timing.slides.filter((c) => !bad.has(c.slide));
    return { ...entry, timing: { ...entry.timing, slides } };
  });
  return { ...song, order };
}

/** Hay errores de tiempos que `dropTroubledTimings` puede quitar. */
export function hasTroubledTimings(issues: SongIssue[]): boolean {
  return issues.some((i) => i.severity === "error" && i.at.entry);
}

/** Todos los fondos que usa la canción (el suyo y los de sus secciones). */
export function songBackgrounds(song: MediaSong): string[] {
  return [song.background, ...song.sections.map((s) => s.background)].filter((b): b is string => !!b);
}
