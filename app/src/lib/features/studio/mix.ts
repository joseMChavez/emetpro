// La mezcla de las partes de una pista (D-031 y D-039): cómo suena cada una (normal, baja o quitada). Las partes son
// las de una pista separada (voz, batería, bajo y resto; con el separador de 6 partes, también guitarra y piano) o
// las pistas de una multipista importada. Puro, para
// vitest; la mezcla de verdad la hace Rust (studio_mix) y la consola reproduce el resultado como cualquier pista.
import type { AudioTrack, Level, MediaSong, Mix, MixSource, PartKind, StemPart, Stems } from "$lib/platform/types";
import type { Instrument } from "$lib/features/remote/protocol";

/** Una parte que se puede mezclar. */
export interface Part {
  /** Su clave en la mezcla. */
  id: string;
  kind: PartKind;
  /** Su nombre en la multipista («EG 1»); null en una pista separada (se traduce por su id). */
  label: string | null;
  /** Lleva varios instrumentos juntos (el «resto» de una pista separada: pianos, guitarras, teclados…). */
  mixed?: boolean;
}

/** Las partes de una pista separada, en el orden en que se muestran: la voz primero, como «con voz / sin voz». */
export const STEM_PARTS: Part[] = [
  { id: "vocals", kind: "vocals", label: null },
  { id: "drums", kind: "drums", label: null },
  { id: "bass", kind: "bass", label: null },
  { id: "other", kind: "other", label: null, mixed: true },
];
/** Con el separador de 6 partes (htdemucs_6s): la guitarra y el piano salen del resto. */
export const SIX_STEM_PARTS: Part[] = [
  { id: "vocals", kind: "vocals", label: null },
  { id: "drums", kind: "drums", label: null },
  { id: "bass", kind: "bass", label: null },
  { id: "guitar", kind: "guitar", label: null },
  { id: "piano", kind: "piano", label: null },
  { id: "other", kind: "other", label: null, mixed: true },
];
/** El orden en que Rust guarda las partes y espera sus nombres (`STEM_FILES` en studio/commands.rs). */
export const STEM_ORDER: StemPart[] = ["vocals", "drums", "bass", "other", "guitar", "piano"];

/** Las partes de una pista separada: 6 si tiene guitarra y piano, si no 4. */
export function stemParts(stems: Stems): Part[] {
  return stems.guitar && stems.piano ? SIX_STEM_PARTS : STEM_PARTS;
}
export const LEVELS: Level[] = ["normal", "low", "off"];

/** Las partes de la canción: las de su multipista, las de su pista separada o ninguna. */
export function songParts(song: MediaSong | null | undefined): Part[] {
  if (song?.multitrack) return song.multitrack.parts.map((p) => ({ id: p.id, kind: p.kind, label: p.label }));
  return song?.stems ? stemParts(song.stems) : [];
}

export function hasParts(song: MediaSong | null | undefined): boolean {
  return songParts(song).length > 0;
}

/** Las pistas de cada parte, para mezclarlas o medirlas en Rust. */
export function mixSources(song: MediaSong): MixSource[] {
  if (song.multitrack) return song.multitrack.parts.map((p) => ({ id: p.id, track: p.track, voice: p.kind === "vocals" }));
  const stems = song.stems;
  if (!stems) return [];
  return stemParts(stems).map((p) => ({ id: p.id, track: stems[p.id as StemPart] as AudioTrack, voice: p.id === "vocals" }));
}

/** Cuánto se sube la mezcla con la voz quitada o baja (lo midió el separador o la importación). */
export function compensationOf(song: MediaSong): { offDb: number; lowDb: number } {
  const source = song.multitrack ?? song.stems;
  return { offDb: source?.voiceOffDb ?? 0, lowDb: source?.voiceLowDb ?? 0 };
}

/** Todas las pistas que se pueden exportar: las partes y, de una multipista, el clic y la guía. */
export function exportTracks(song: MediaSong): AudioTrack[] {
  const extra = song.multitrack ? [song.multitrack.click, song.multitrack.guide].filter((t): t is AudioTrack => !!t) : [];
  return [...mixSources(song).map((s) => s.track), ...extra];
}

export function levelOf(mix: Mix | null | undefined, part: string): Level {
  return mix?.[part] ?? "normal";
}

/** Todo normal: suena la pista original, sin mezclar. */
export function isOriginal(mix: Mix | null | undefined): boolean {
  return Object.values(mix ?? {}).every((l) => !l || l === "normal");
}

/** Todas las partes quitadas: no sonaría nada. */
export function isSilent(mix: Mix | null | undefined, parts: Part[]): boolean {
  return parts.length > 0 && parts.every((p) => levelOf(mix, p.id) === "off");
}

/** Solo las partes que no son normales (así se guarda); null si todas lo son. */
export function compact(mix: Mix | null | undefined): Mix | null {
  const out: Mix = {};
  for (const [part, level] of Object.entries(mix ?? {})) {
    if (level && level !== "normal") out[part] = level;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** La misma mezcla con una parte cambiada. */
export function withLevel(mix: Mix | null | undefined, part: string, level: Level): Mix {
  return compact({ ...mix, [part]: level }) ?? {};
}

/** La mezcla guardada de una canción con partes; null si no tiene partes. */
export function songMix(song: MediaSong): Mix | null {
  return hasParts(song) ? (compact(song.mix) ?? {}) : null;
}

export function sameMix(a: Mix | null | undefined, b: Mix | null | undefined): boolean {
  const ca = compact(a) ?? {};
  const cb = compact(b) ?? {};
  const keys = new Set([...Object.keys(ca), ...Object.keys(cb)]);
  return [...keys].every((k) => ca[k] === cb[k]);
}

/** Las partes de la voz principal. */
export function voiceParts(parts: Part[]): Part[] {
  return parts.filter((p) => p.kind === "vocals");
}

/** Cómo suena la voz principal: la más fuerte de sus partes; null si no tiene (una multipista sin voz). */
export function voiceLevel(mix: Mix | null | undefined, parts: Part[]): Level | null {
  const levels = voiceParts(parts).map((p) => levelOf(mix, p.id));
  if (levels.length === 0) return null;
  return levels.includes("normal") ? "normal" : levels.includes("low") ? "low" : "off";
}

/** La otra versión de la voz (con o sin), para tenerla lista de antemano y cambiar al momento. */
export function voiceToggled(mix: Mix | null | undefined, parts: Part[]): Mix {
  const next = voiceLevel(mix, parts) === "off" ? "normal" : "off";
  return voiceParts(parts).reduce<Mix>((m, p) => withLevel(m, p.id, next), compact(mix) ?? {});
}

/** Qué tipo de pista toca cada instrumento del remoto del músico. */
const KINDS_OF: Record<Instrument, PartKind[]> = {
  vocals: ["vocals"],
  drums: ["drums"],
  bass: ["bass"],
  piano: ["piano"],
  keys: ["keys"],
  acousticGuitar: ["acousticGuitar", "guitar"],
  electricGuitar: ["electricGuitar", "guitar"],
  winds: ["winds"],
  other: [],
};

/**
 * Las partes que toca un instrumento: las de su tipo; si no hay ninguna, la que lleva varios instrumentos juntos
 * (el «resto» de una pista separada, donde van pianos, guitarras, teclados y vientos). `exact`: si son de su tipo.
 */
export function partsFor(instrument: Instrument | null | undefined, parts: Part[]): { ids: string[]; exact: boolean } {
  if (!instrument) return { ids: [], exact: true };
  const kinds = KINDS_OF[instrument] ?? [];
  const own = parts.filter((p) => kinds.includes(p.kind) && !p.mixed);
  if (own.length > 0) return { ids: own.map((p) => p.id), exact: true };
  if (kinds.length === 0) return { ids: [], exact: true };
  return { ids: parts.filter((p) => p.mixed).map((p) => p.id), exact: false };
}

/**
 * Lo que la banda en vivo quita de la pista (remoto del músico, D-032): cada instrumento quita su parte. Si va junto
 * con otros (piano o guitarra en el «resto» de una pista separada), la suaviza: quitarla se llevaría también los
 * demás instrumentos de esa parte. Con una multipista, cada uno tiene la suya.
 */
export function bandMix(instruments: (Instrument | null | undefined)[], parts: Part[]): Mix {
  const out: Mix = {};
  for (const instrument of instruments) {
    const { ids, exact } = partsFor(instrument, parts);
    for (const id of ids) {
      if (exact) out[id] = "off";
      else if (out[id] !== "off") out[id] = "low";
    }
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
  for (const part of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (before[part] === after[part]) continue;
    out[part] = after[part] ?? levelOf(song, part);
  }
  return compact(out) ?? {};
}

/** Las partes quitadas y las suaves, en su orden (para decir cómo suena sin abrir el mezclador). */
export function changedParts(mix: Mix | null | undefined, parts: Part[]): { off: Part[]; low: Part[] } {
  return { off: parts.filter((p) => levelOf(mix, p.id) === "off"), low: parts.filter((p) => levelOf(mix, p.id) === "low") };
}
