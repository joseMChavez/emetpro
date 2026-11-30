// Qué archivo suena para una mezcla de las partes (D-031): la pista original si todo es normal; si no, la mezcla
// que hace Rust la primera vez (studio_mix) y luego reutiliza.
import { platform, type MediaSong, type Mix } from "$lib/platform";
import { compact, isOriginal } from "./mix";

export async function mixPath(song: MediaSong, mix: Mix | null): Promise<string | null> {
  if (!song.audio) return null;
  if (!song.stems || isOriginal(mix)) return song.audio.path;
  return platform.studioMix(song.stems, compact(mix) ?? {});
}
