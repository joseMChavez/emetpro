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
  // La diapositiva de título lleva el título de ahora (aunque se haya cambiado después de crearla).
  const isTitle = (e: Expanded) => e.section.kind === "title" && e.slide !== null;
  const slides = expanded.map((e) => (isTitle(e) ? song.title.trim() || slideText(e.slide) : slideText(e.slide)));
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
    // Con diapositiva de título: esa va en grande y centrada; las demás, como siempre (con el estilo general).
    ...(expanded.some(isTitle) ? { rich: expanded.map((e, i) => richSlide(slides[i], isTitle(e))) } : {}),
  };
}

function richSlide(text: string, title: boolean): RichSlide {
  if (title) return [{ type: "title", align: "center", runs: [{ text }] }];
  return text ? text.split("\n").map((line) => ({ type: "body" as const, runs: [{ text: line }] })) : [];
}

/**
 * Una canción sin letra (solo la pista o la multipista) se guarda con una diapositiva: su título, en grande y
 * centrado. Si ya tiene orden, no se toca; las secciones de título llevan siempre el título de ahora.
 */
export function withTitleSlide(song: MediaSong, id: () => string = newId): MediaSong {
  const title = song.title.trim();
  const sections = song.sections.map((s) => (s.kind === "title" && title ? { ...s, slides: [{ id: s.slides[0]?.id ?? id(), lines: [title] }] } : s));
  // Con letra escrita (aunque no esté en el orden) no se inventa nada: el aviso de «sin orden» lo explica.
  const lyrics = sections.some((s) => s.kind !== "title" && s.slides.length > 0);
  if (song.order.length > 0 || !title || lyrics) return { ...song, sections };
  const existing = sections.find((s) => s.kind === "title");
  const section: SongSection = existing ?? { id: id(), kind: "title", label: "", slides: [{ id: id(), lines: [title] }] };
  return {
    ...song,
    sections: existing ? sections : [section, ...sections],
    order: [{ id: id(), section: section.id, singers: [] }],
  };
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
