// Ensayo y práctica (D-040): lo que elige el músico para ensayar una canción, en la iglesia o en su casa. Solo vale
// en modo ensayo; en culto la canción suena siempre a su velocidad y entera (menos lo que toca la banda en vivo).
import type { Instrument } from "$lib/features/remote/protocol";

/** Velocidades para aprender una parte: el tono no cambia (lo compensa el cambiador de tono del reproductor). */
export const PRACTICE_RATES = [1, 0.85, 0.75, 0.6] as const;

export const practice = $state({
  /** Velocidad de la pista (1 = la real). */
  rate: 1 as number,
  /** Lo que toca quien ensaya: su parte se quita de la pista, como con el remoto del músico. */
  instrument: null as Instrument | null,
  /** El clic sobre la pista (si la canción tiene pulso). */
  click: false,
});

/** La velocidad que tiene que sonar: la elegida en ensayo, la real en lo demás. */
export function practiceRate(rehearsing: boolean): number {
  return rehearsing ? practice.rate : 1;
}

/** Los instrumentos de la banda con el de quien ensaya (solo en ensayo; sin repetir). */
export function withPracticeInstrument<T extends Instrument>(band: T[], rehearsing: boolean): Instrument[] {
  const mine = rehearsing ? practice.instrument : null;
  return mine && !band.includes(mine as T) ? [...band, mine] : band;
}
