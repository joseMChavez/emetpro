// Los acordes de una canción para el teléfono del músico (D-036): el cifrado de cada sección y cuándo suena cada
// acorde en la pista, para que el teléfono muestre el que suena y el siguiente con su propio reloj. Puro.
import type { MediaSong, SongSection } from "$lib/platform";
import type { RemoteChordLine, RemoteChords } from "$lib/features/remote/protocol";
import { sectionWordTimes } from "./chords";

/** Tope de cambios publicados: una canción larga con acordes rápidos no pasa de unos cientos. */
const MAX_TIMELINE = 3000;

/** El cifrado de una sección: sus líneas de letra (con o sin acordes) y, delante de cada una, las de solo acordes. */
export function sectionChart(section: SongSection): RemoteChordLine[] {
  const chords = section.chords ?? [];
  const lines = section.slides.flatMap((s) => s.lines);
  const out: RemoteChordLine[] = [];
  const only = (before: number) => {
    for (const c of chords) if (c.before === before && c.marks.length) out.push({ text: null, marks: c.marks.map((m) => ({ ...m })) });
  };
  lines.forEach((text, i) => {
    only(i);
    out.push({ text, marks: (chords.find((c) => c.line === i)?.marks ?? []).map((m) => ({ ...m })) });
  });
  only(lines.length);
  return out;
}

/** El cifrado de las secciones con acordes y, con pista sincronizada, cuándo suena cada acorde. */
export function chordsFor(song: MediaSong, durationMs: number | null): RemoteChords | null {
  const sections: Record<string, RemoteChordLine[]> = {};
  for (const s of song.sections) if ((s.chords ?? []).some((c) => c.marks.length)) sections[s.id] = sectionChart(s);
  if (Object.keys(sections).length === 0) return null;
  const timeline: RemoteChords["timeline"] = [];
  if (song.mode === "track" && durationMs) {
    const timed = song.order.filter((e) => e.timing).sort((a, b) => a.timing!.startMs - b.timing!.startMs);
    timed.forEach((entry, k) => {
      const chart = sections[entry.section];
      const section = song.sections.find((s) => s.id === entry.section);
      if (!chart || !section || !entry.timing) return;
      const from = entry.timing.startMs;
      const to = timed.slice(k + 1).find((e) => e.timing!.startMs > from)?.timing!.startMs ?? durationMs;
      const words = sectionWordTimes(section, entry.timing, to);
      const firstOf = (line: number) => words.find((w) => w.line === line)?.ms;
      const lastOf = (line: number) => [...words].reverse().find((w) => w.line === line)?.ms;
      let lyric = 0;
      chart.forEach((line, li) => {
        if (line.text !== null) {
          const nextStart = words.find((w) => w.line > lyric)?.ms ?? to;
          line.marks.forEach((m, mi) => {
            const ms = words.find((w) => w.line === lyric && w.word === m.word)?.ms ?? (lastOf(lyric) ?? from) + ((nextStart - (lastOf(lyric) ?? from)) / 2);
            timeline.push([Math.round(ms), entry.section, li, mi]);
          });
          lyric++;
          return;
        }
        // Solo acordes delante de la línea `lyric`: repartidos entre lo anterior y esa línea.
        const start = lyric === 0 ? from : (lastOf(lyric - 1) ?? from);
        const end = firstOf(lyric) ?? to;
        const step = (end - start) / Math.max(1, line.marks.length);
        line.marks.forEach((_, mi) => timeline.push([Math.round(start + step * mi), entry.section, li, mi]));
      });
    });
    timeline.sort((a, b) => a[0] - b[0]);
  }
  return { sections, timeline: timeline.slice(0, MAX_TIMELINE) };
}

/** El acorde que suena en `ms` y el siguiente (índices en la línea de tiempo; -1 si no hay). */
export function chordAt(timeline: RemoteChords["timeline"], ms: number): { now: number; next: number } {
  let now = -1;
  for (let i = 0; i < timeline.length && timeline[i][0] <= ms; i++) now = i;
  return { now, next: now + 1 < timeline.length ? now + 1 : -1 };
}
