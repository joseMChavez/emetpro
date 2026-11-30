// Avisos para el músico (D-032): con su parte quitada de la pista, cuándo le toca entrar y cuándo descansa. Puro,
// para vitest. Los tramos salen de las partes separadas (studio_stem_activity).
import type { StemPart } from "$lib/platform/types";
import type { Instrument } from "$lib/features/remote/protocol";

/** Desde cuántos segundos antes se cuenta hacia atrás la entrada. */
export const COUNTDOWN_MS = 8000;
/** Desde cuántos segundos antes se avisa que la parte termina. */
export const ENDING_MS = 3000;

/** La parte de la pista que corresponde a lo que toca (piano, teclado, guitarras y vientos van en «resto»). */
export function partOf(instrument: Instrument | null | undefined): StemPart | null {
  if (!instrument || instrument === "other") return null;
  if (instrument === "drums" || instrument === "bass" || instrument === "vocals") return instrument;
  return "other";
}

export type Cue =
  /** Toca ahora; `endsIn`: ms hasta que su parte calla, si es pronto. */
  | { kind: "playing"; endsIn: number | null }
  /** Entra en `in` ms (cuenta atrás). */
  | { kind: "soon"; in: number; at: number }
  /** Descansa hasta `at` (ms de la canción). */
  | { kind: "rest"; at: number }
  /** Ya no vuelve a tocar en esta canción. */
  | { kind: "done" };

/** Qué le toca al músico en el instante `ms` de la canción, según los tramos en que suena su parte. */
export function cueAt(runs: [number, number][], ms: number): Cue {
  const current = runs.find(([start, end]) => ms >= start && ms < end);
  if (current) {
    const left = current[1] - ms;
    return { kind: "playing", endsIn: left <= ENDING_MS ? left : null };
  }
  const next = runs.find(([start]) => start > ms);
  if (!next) return { kind: "done" };
  const wait = next[0] - ms;
  return wait <= COUNTDOWN_MS ? { kind: "soon", in: wait, at: next[0] } : { kind: "rest", at: next[0] };
}

/** «1:23» */
export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
