// Quién canta cuándo (D-033): en el ensayo se marca, aparición por aparición, qué papel canta (todos al unísono, la
// voz principal, los coros, un solo o uno propio de la canción). Con eso, el cantante ve cuándo entra, y la voz de
// la pista se quita solo donde canta alguien en vivo. Puro, para vitest.
import type { MediaSong, VoiceRole } from "$lib/platform/types";
import type { SongVoices } from "$lib/features/remote/protocol";
import { expand } from "./song";
import { slideRanges } from "./timeline";

/** Todos al unísono: no es un papel que se elija, marca lo que cantan todos. */
export const ALL = "all";
/** Los papeles fijos que puede elegir un cantante (además de los propios de cada canción). */
export const FIXED_ROLES = ["lead", "choir", "solo"] as const;
export type FixedRole = (typeof FIXED_ROLES)[number];

export type Run = [number, number];

export function isFixed(id: string): id is FixedRole {
  return (FIXED_ROLES as readonly string[]).includes(id);
}

/** Se preparó quién canta en alguna aparición. */
export function hasSingers(song: MediaSong | null | undefined): boolean {
  return !!song?.order.some((e) => (e.singers?.length ?? 0) > 0);
}

/** Los papeles propios de la canción. */
export function customRoles(song: MediaSong): VoiceRole[] {
  return song.voices ?? [];
}

/** El papel de la canción que corresponde a lo que eligió el cantante: fijo por su id, propio por su nombre. */
export function roleOf(song: MediaSong, voice: string | null | undefined): string | null {
  if (!voice) return null;
  if (isFixed(voice)) return voice;
  const key = voice.trim().toLowerCase();
  return customRoles(song).find((r) => r.name.trim().toLowerCase() === key)?.id ?? null;
}

/** Ordena y junta tramos que se tocan o se pisan. */
export function merge(runs: Run[]): Run[] {
  const sorted = runs.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out: Run[] = [];
  for (const [a, b] of sorted) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/**
 * Dónde suena cada aparición del orden en la grabación: [inicio, fin), o null si no tiene tiempos propios (una que
 * toma prestados los de otra aparición no se sabe dónde cae).
 */
export function entrySpans(song: MediaSong, durationMs: number): (Run | null)[] {
  const expanded = expand(song);
  const ranges = slideRanges(expanded, durationMs);
  const spans: (Run | null)[] = song.order.map(() => null);
  expanded.forEach((e, i) => {
    const range = ranges[i];
    if (!range?.own) return;
    const span = spans[e.entryIndex];
    spans[e.entryIndex] = span ? [Math.min(span[0], range.start), Math.max(span[1], range.end)] : [range.start, range.end];
  });
  return spans;
}

/** Las apariciones donde canta un papel (las marcadas con él o con «todos»). Sin papel: todas las marcadas. */
function sings(singers: string[] | undefined, role: string | null): boolean {
  if (!singers || singers.length === 0) return false;
  return role === null || singers.includes(ALL) || singers.includes(role);
}

/** Cuándo canta un papel en la canción. */
export function runsFor(song: MediaSong, durationMs: number, role: string | null): Run[] {
  const spans = entrySpans(song, durationMs);
  return merge(song.order.flatMap((e, i) => (sings(e.singers, role) && spans[i] ? [[...spans[i]!] as Run] : [])));
}

/** Lo que se publica al teléfono: cada papel de la canción con sus tramos. */
export function songVoices(song: MediaSong, durationMs: number): SongVoices | null {
  if (!hasSingers(song)) return null;
  const roles = [...FIXED_ROLES.map((id) => ({ id })), ...customRoles(song).map((r) => ({ id: r.id, name: r.name }))];
  const runs: Record<string, Run[]> = {};
  for (const { id } of roles) runs[id] = runsFor(song, durationMs, id);
  // Lo de todos, para un papel que esta canción no tiene.
  runs[ALL] = runsFor(song, durationMs, ALL);
  return { roles, runs };
}

/**
 * Dónde quitar la voz de la pista porque canta alguien en vivo: lo que cantan los presentes (`voices`, lo que eligió
 * cada uno; null = sin decir, cuenta como que canta todo lo marcado). Vacío si la canción no lo tiene preparado.
 */
export function gapsFor(song: MediaSong, durationMs: number, voices: (string | null)[]): Run[] {
  if (!hasSingers(song) || voices.length === 0) return [];
  return merge(voices.flatMap((v) => runsFor(song, durationMs, v === null ? null : (roleOf(song, v) ?? ALL))));
}

/**
 * Los tramos de un papel ajustados a cuándo suena de verdad la voz (las partes separadas): una sección puede empezar
 * con unos compases sin cantar, y el aviso «Entras en 3» tiene que ser cuando entra la voz. Si en un tramo la voz de
 * la pista no suena (la pista no la trae ahí), se deja el tramo entero.
 */
export function fitToVoice(runs: Run[], voice: Run[] | null | undefined): Run[] {
  if (!voice || voice.length === 0) return runs;
  return runs.map(([a, b]) => {
    const inside = voice.filter(([s, e]) => e > a && s < b);
    if (inside.length === 0) return [a, b] as Run;
    return [Math.max(a, inside[0][0]), Math.min(b, inside.at(-1)![1])] as Run;
  });
}
