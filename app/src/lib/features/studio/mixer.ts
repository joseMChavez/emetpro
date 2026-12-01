// Qué archivo suena para una mezcla de las partes (D-031): la pista original si todo es normal; si no, la mezcla
// que hace Rust la primera vez (studio_mix) y luego reutiliza. `gaps`: donde canta alguien en vivo (D-033).
import { platform, type MediaSong, type Mix } from "$lib/platform";
import { compact, isOriginal } from "./mix";

export async function mixPath(song: MediaSong, mix: Mix | null, gaps: [number, number][] = []): Promise<string | null> {
  if (!song.audio) return null;
  const live = mix?.vocals === "off" ? [] : gaps;
  if (!song.stems || (isOriginal(mix) && live.length === 0)) return song.audio.path;
  return platform.studioMix(song.stems, compact(mix) ?? {}, live.length > 0 ? live : undefined);
}
