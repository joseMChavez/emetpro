// La mezcla de las partes de una pista (D-031): cómo suena cada una (normal, baja o quitada). Puro, para vitest;
// la mezcla de verdad la hace Rust (studio_mix) y la consola reproduce el resultado como cualquier pista.
import type { Level, MediaSong, Mix, StemPart } from "$lib/platform/types";

/** En el orden en que se muestran: la voz primero, como «con voz / sin voz». */
export const PARTS: StemPart[] = ["vocals", "drums", "bass", "other"];
export const LEVELS: Level[] = ["normal", "low", "off"];

export function levelOf(mix: Mix | null | undefined, part: StemPart): Level {
  return mix?.[part] ?? "normal";
}

/** Todo normal: suena la pista original, sin mezclar. */
export function isOriginal(mix: Mix | null | undefined): boolean {
  return PARTS.every((p) => levelOf(mix, p) === "normal");
}

/** Todo quitado: no sonaría nada. */
export function isSilent(mix: Mix | null | undefined): boolean {
  return PARTS.every((p) => levelOf(mix, p) === "off");
}

/** Solo las partes que no son normales (así se guarda); null si todas lo son. */
export function compact(mix: Mix | null | undefined): Mix | null {
  const out: Mix = {};
  for (const p of PARTS) {
    const level = levelOf(mix, p);
    if (level !== "normal") out[p] = level;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** La misma mezcla con una parte cambiada. */
export function withLevel(mix: Mix | null | undefined, part: StemPart, level: Level): Mix {
  return compact({ ...mix, [part]: level }) ?? {};
}

/** La mezcla guardada de una canción con partes; null si no tiene partes. */
export function songMix(song: MediaSong): Mix | null {
  return song.stems ? (compact(song.mix) ?? {}) : null;
}

export function sameMix(a: Mix | null | undefined, b: Mix | null | undefined): boolean {
  return PARTS.every((p) => levelOf(a, p) === levelOf(b, p));
}

/** La otra versión de la voz (con o sin), para tenerla lista de antemano y cambiar al momento. */
export function voiceToggled(mix: Mix | null | undefined): Mix {
  return withLevel(mix, "vocals", levelOf(mix, "vocals") === "off" ? "normal" : "off");
}
