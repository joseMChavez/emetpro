// La mezcla de las partes de una pista (D-031): cómo suena cada una (normal, baja o quitada). Puro, para vitest;
// la mezcla de verdad la hace Rust (studio_mix) y la consola reproduce el resultado como cualquier pista.
import type { Level, MediaSong, Mix, StemPart } from "$lib/platform/types";
import type { Instrument } from "$lib/features/remote/protocol";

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

/**
 * Lo que la banda en vivo quita de la pista (remoto del músico, D-032): batería, bajo y voz quitan su parte; un
 * piano, teclado, guitarra o vientos suavizan «resto», donde van todos juntos (quitarlo se llevaría también los
 * demás instrumentos de esa parte).
 */
export function bandMix(instruments: (Instrument | null | undefined)[]): Mix {
  const out: Mix = {};
  for (const instrument of instruments) {
    if (instrument === "drums") out.drums = "off";
    else if (instrument === "bass") out.bass = "off";
    else if (instrument === "vocals") out.vocals = "off";
    else if (instrument && instrument !== "other" && out.other !== "off") out.other = "low";
  }
  return out;
}

/** La mezcla con lo que quita la banda encima. */
export function withBand(mix: Mix | null | undefined, band: Mix): Mix {
  return compact({ ...mix, ...band }) ?? {};
}

/**
 * Cambió la banda con una canción sonando: las partes que la banda deja de tocar vuelven a como estaban en la
 * canción, las que empieza a tocar se quitan o suavizan, y lo demás (lo que cambió el operador) se queda.
 */
export function rebanded(current: Mix | null | undefined, song: Mix | null | undefined, before: Mix, after: Mix): Mix {
  const out: Mix = { ...current };
  for (const part of PARTS) {
    if (before[part] === after[part]) continue;
    out[part] = after[part] ?? levelOf(song, part);
  }
  return compact(out) ?? {};
}

/** Las partes quitadas y las suaves, en el orden de PARTS (para decir cómo suena sin abrir el mezclador). */
export function changedParts(mix: Mix | null | undefined): { off: StemPart[]; low: StemPart[] } {
  return { off: PARTS.filter((p) => levelOf(mix, p) === "off"), low: PARTS.filter((p) => levelOf(mix, p) === "low") };
}
