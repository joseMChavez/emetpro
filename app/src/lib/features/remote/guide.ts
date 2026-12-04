// Lo que oye el músico en su teléfono además del clic (D-038): la cuenta 1-2-3-4 en el compás antes de cada
// entrada suya y la voz que dice la sección que viene un compás antes. Puro, para vitest.
import type { SongBeat } from "$lib/platform";
import { beatInBar, beatIndexAfter } from "$lib/features/studio/tempo";

/** Sin pulso, la sección se anuncia este tiempo antes. */
export const ANNOUNCE_MS = 2500;

/** El «1» más cercano a `ms` (índice en `beats`), a menos de medio compás; −1 si no hay. */
export function downbeatNear(beat: SongBeat, ms: number): number {
  const n = beat.beats.length;
  if (!n) return -1;
  let i = beatIndexAfter(beat, ms);
  if (i >= n || (i > 0 && ms - beat.beats[i - 1] < beat.beats[i] - ms)) i--;
  for (let d = 0; d <= beat.perBar / 2; d++) {
    for (const j of [i - d, i + d]) if (j >= 0 && j < n && beatInBar(beat, j) === 1) return j;
  }
  return -1;
}

/**
 * Los tiempos de la cuenta antes de cada entrada (`entries`, ms en que empieza a tocar): el compás entero antes del
 * «1» en que entra. Por cada tiempo, qué número se cuenta (1, 2, 3, 4).
 */
export function countIns(beat: SongBeat, entries: number[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const entry of entries) {
    const one = downbeatNear(beat, entry);
    // Sin un compás entero antes (entra al empezar la canción), no se cuenta.
    if (one < beat.perBar) continue;
    for (let k = 0; k < beat.perBar; k++) out.set(one - beat.perBar + k, k + 1);
  }
  return out;
}

/** Cuándo se anuncia cada comienzo de sección (`starts`, ms): un compás antes de su «1», o 2,5 s antes sin pulso. */
export function announceTimes(beat: SongBeat | null, starts: number[]): { at: number; start: number }[] {
  return starts
    .filter((start) => start > 0)
    .map((start) => {
      const one = beat ? downbeatNear(beat, start) : -1;
      const at = beat && one >= beat.perBar ? beat.beats[one - beat.perBar] : start - ANNOUNCE_MS;
      return { at: Math.max(0, at), start };
    });
}

/** El anuncio que toca en `ms` (el primero cuyo momento ya llegó y cuya sección aún no empezó), o null. */
export function announcementAt(times: { at: number; start: number }[], ms: number): { at: number; start: number } | null {
  return times.find((t) => ms >= t.at && ms < t.start) ?? null;
}
