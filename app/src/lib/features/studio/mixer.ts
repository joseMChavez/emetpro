// Qué archivo suena para una mezcla de las partes (D-031 y D-039): la pista original si todo es normal; si no, la
// mezcla que hace Rust la primera vez (studio_mix) y luego reutiliza. `gaps`: donde canta alguien en vivo (D-033).
import { platform, type MediaSong, type Mix } from "$lib/platform";
import { compact, compensationOf, isOriginal, mixSources, songParts, voiceLevel } from "./mix";

export async function mixPath(song: MediaSong, mix: Mix | null, gaps: [number, number][] = []): Promise<string | null> {
  if (!song.audio) return null;
  const parts = songParts(song);
  const voice = voiceLevel(mix, parts);
  const live = voice === null || voice === "off" ? [] : gaps;
  if (parts.length === 0 || (isOriginal(mix) && live.length === 0)) return song.audio.path;
  const { offDb, lowDb } = compensationOf(song);
  return platform.studioMix(mixSources(song), compact(mix) ?? {}, offDb, lowDb, live.length > 0 ? live : undefined);
}
