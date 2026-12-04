// Media Studio en pantalla (D-029): une la pista con lo que está en pantalla.
// Modo híbrido: mientras suena, la diapositiva sale del tiempo de la pista. Si el operador elige otra, la pista salta
// a su comienzo y sigue sonando o en pausa como estaba (seek-preserve), y el avance automático sigue desde ahí.
// En directo no hay pista: la consola avanza como con cualquier letra.
import { platform, type Level, type MediaSong, type Mix, type OutputContent, type SongSection, type StemActivity } from "$lib/platform";
import type { Instrument } from "$lib/features/remote/protocol";
import { player } from "./player.svelte";
import { bandMix, hasParts, isSilent, mixSources, rebanded, sameMix, songMix, songParts, voiceLevel, voiceParts, voiceToggled, withBand, withLevel } from "./mix";
import { mixPath } from "./mixer";
import { expand, trackPath, type Expanded } from "./song";
import { activeWord, nextStart, slideRanges, slideStarts, step, type Range } from "./timeline";
import { studio } from "./library.svelte";
import { gapsFor, hasSingers, type Run } from "./voices";
import { practiceRate } from "./practice.svelte";
import { rehearsing } from "$lib/core/mode.svelte";

export const onScreen = $state({
  /** La canción de Media Studio en pantalla, o null. */
  song: null as MediaSong | null,
  /** La diapositiva en pantalla (desde 0). */
  index: 0,
  /** Repetir la sección en pantalla: al terminarla, la pista vuelve a su comienzo (una banda que se queda en el
   *  coro mientras se ora). Se quita al elegir otra diapositiva o sección. */
  loop: false,
  /** Suena la pista sin voz (si la canción la tiene). Empieza como se guardó y se cambia en el momento. */
  voiceless: false,
  /** Se eligió sin voz pero su archivo no se pudo cargar (borrado, movido): suena la original y se avisa. */
  voicelessMissing: false,
  /** Cómo suena cada parte, si la canción tiene partes (D-031); null si no. Dura hasta otra canción. */
  mix: null as Mix | null,
  /** Preparando la mezcla pedida (la primera vez tarda un momento). */
  mixing: false,
  /** Las partes no se pudieron leer (borradas, movidas): suena la original y se avisa. */
  mixMissing: false,
  /** El archivo que tiene que sonar ahora (la original, la sin voz o la mezcla); null mientras se prepara. */
  path: null as string | null,
  /** Cuándo suena cada parte (si la canción tiene partes): para avisar al músico cuándo entra (D-032). */
  activity: null as StemActivity | null,
  /** Donde canta alguien en vivo y la voz de la pista se quita (D-033); vacío si no. */
  gaps: [] as Run[],
});

/**
 * Se puso otra cosa en pantalla (una cita, un anuncio) mientras sonaba la canción: sigue sonando y la consola
 * pregunta si terminarla o dejarla de fondo, más suave. Si se estaba repitiendo una sección, de fondo se sigue
 * repitiendo (la banda que se queda en el coro mientras se ora).
 */
export const behind = $state({
  /** El título de la canción que sigue sonando, o null. */
  title: null as string | null,
  /** Todavía no se eligió entre terminarla y dejarla de fondo. */
  asking: false,
  /** Repetir de fondo el tramo de la sección que estaba en pantalla. */
  loop: false,
  range: null as { start: number; end: number } | null,
});

/** Se pidió terminar la canción de fondo: al quedar en pausa tras el fundido, el aviso se quita. */
let endingBehind = false;

function clearBehind() {
  endingBehind = false;
  behind.title = null;
  behind.asking = false;
  behind.loop = false;
  behind.range = null;
}

/** Dejar de fondo, más suave, la canción que siguió sonando. */
export function keepInBackground() {
  behind.asking = false;
  player.setBackground(true);
}

/** Canción recién enviada a pantalla: al llegar, su pista empieza a sonar (como un video). */
let autoplay: string | null = null;

/** La consola va a enviar esta canción a pantalla: que suene al llegar. */
export function armAutoplay(content: OutputContent) {
  autoplay = content.kind === "text" && content.studio ? content.studio : null;
}

let expanded: Expanded[] = [];
/** Comienzos propios de cada diapositiva desplegada (para saber cuál suena en un instante). */
let starts: (number | null)[] = [];
/** Su tramo en la grabación, propio o el de otra vez que suena su sección (para saltar y seguir un orden propio). */
let ranges: (Range | null)[] = [];
/** Diapositiva sin tiempo elegida a mano: se respeta hasta que la pista llegue al siguiente comienzo. */
let hold: { until: number | null } | null = null;
/** La diapositiva que sigue la pista: la última pedida a la pantalla (aunque todavía no haya llegado). */
let cursor = 0;
/** La consola estaba ocupada y no la mostró: se vuelve a pedir en el próximo aviso. */
let pending = false;
let show: ((n: number) => boolean) | null = null;

/** El que muestra diapositivas en pantalla (n desde 1). Lo registra la consola al ver una canción en pantalla. */
export function attach(onshow: (n: number) => boolean): () => void {
  show = onshow;
  const unsubscribe = player.subscribe(onTime);
  return () => {
    unsubscribe();
    if (show === onshow) show = null;
  };
}

function hasTrack(song: MediaSong | null): song is MediaSong & { audio: NonNullable<MediaSong["audio"]> } {
  return song?.mode === "track" && song.audio !== null;
}

/** La pista de la canción en pantalla según lo elegido: con partes, la de su mezcla; si no, con o sin voz. */
async function wantedPath(song: MediaSong): Promise<string | null> {
  if (hasParts(song) && onScreen.mix && !onScreen.mixMissing) return mixPath(song, onScreen.mix, onScreen.gaps);
  return trackPath(song, onScreen.voiceless);
}

/** Mientras se cambia de versión (voz o mezcla), la que sigue sonando también cuenta como lista: sin parpadeos. */
const switching = $state({ from: null as string | null });

/** Cambia a otra versión de la canción en pantalla en el mismo punto; si no se puede, sigue la que sonaba. */
async function switchOnScreen(path: string): Promise<boolean> {
  const previous = onScreen.path;
  switching.from = previous;
  onScreen.path = path;
  try {
    if (await player.switchTo(path)) return true;
    onScreen.path = previous;
    return false;
  } finally {
    switching.from = null;
  }
}

/** La pista de la canción en pantalla está cargada y lista. */
export function trackReady(): boolean {
  const song = onScreen.song;
  const current = player.path === onScreen.path || (switching.from !== null && player.path === switching.from);
  return hasTrack(song) && onScreen.path !== null && current && player.status === "ready";
}

/** La canción en pantalla tiene partes: se puede cambiar la mezcla en el momento. */
export function canMix(): boolean {
  return hasTrack(onScreen.song) && hasParts(onScreen.song) && onScreen.mix !== null && !onScreen.mixMissing;
}

/** La canción en pantalla tiene pista sin voz (o partes con voz): se puede elegir con o sin voz en el momento. */
export function canChooseVoice(): boolean {
  if (canMix()) return voiceParts(songParts(onScreen.song)).length > 0;
  return hasTrack(onScreen.song) && !!onScreen.song.instrumental && !onScreen.voicelessMissing;
}

/** Con voz o sin voz, en el momento: sigue en el mismo punto, sin silencio. Dura hasta otra canción. */
export async function setVoiceless(voiceless: boolean) {
  const song = onScreen.song;
  if (canMix()) {
    const level = voiceless ? "off" : "normal";
    return applyMix(voiceParts(songParts(song)).reduce<Mix>((m, p) => withLevel(m, p.id, level), onScreen.mix ?? {}));
  }
  if (!hasTrack(song) || !song.instrumental || voiceless === onScreen.voiceless) return;
  const before = onScreen.voiceless;
  onScreen.voiceless = voiceless;
  const path = trackPath(song, voiceless);
  if (!path || !(await switchOnScreen(path))) onScreen.voiceless = before;
}

/** Sin voz en lo que suena ahora (con partes: la voz quitada). */
export function voicelessNow(): boolean {
  return onScreen.mix ? voiceLevel(onScreen.mix, songParts(onScreen.song)) === "off" : onScreen.voiceless;
}

/** Cada cambio de mezcla pedido: si llega otro mientras se prepara, el anterior ya no se aplica. */
let mixTurn = 0;

/**
 * Cambia cómo suena una parte, en el momento: la nueva mezcla sigue en el mismo punto con un fundido cruzado. La
 * primera vez que se pide una combinación tarda un momento (se mezcla); después es al instante. Dura hasta otra
 * canción. Devuelve false si no se pudo (sigue la que sonaba).
 */
export async function setLevel(part: string, level: Level): Promise<boolean> {
  // Desde el teléfono puede llegar una parte de la canción anterior: solo vale una de la que está en pantalla.
  if (!songParts(onScreen.song).some((p) => p.id === part)) return false;
  return applyMix(withLevel(onScreen.mix, part, level));
}

/** Lo que toca la banda en vivo (remoto del músico, D-032): se quita de todas las canciones. */
let band: Instrument[] = [];
/** Los cantantes presentes y su papel (null = sin decir), D-033. */
let singers: (string | null)[] = [];

/**
 * Lo que la banda quita de esta canción. Si en el ensayo se preparó quién canta, la voz de la pista no se quita
 * entera por haber cantantes: solo donde cantan (`gapsNow`).
 */
function bandFor(song: MediaSong): Mix {
  const playing = hasSingers(song) ? band.filter((i) => i !== "vocals") : band;
  return bandMix(playing, songParts(song));
}

/** Donde cantan los presentes en esta canción, si se preparó en el ensayo. */
function gapsNow(song: MediaSong): Run[] {
  const voice = voiceParts(songParts(song)).length > 0;
  return voice && song.audio && band.includes("vocals") ? gapsFor(song, song.audio.durationMs, singers) : [];
}

function sameRuns(a: Run[], b: Run[]): boolean {
  return a.length === b.length && a.every((r, i) => r[0] === b[i][0] && r[1] === b[i][1]);
}

/**
 * Cambió la banda (entró o se fue un músico, o un cantante cambió de papel): las canciones que lleguen ya vienen con
 * su parte quitada o suave, y la que suena cambia en el momento, dejando lo que el operador ya había tocado.
 */
export function setBand(next: Instrument[], voices: (string | null)[] = []) {
  const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((v, i) => v === b[i]);
  if (same(next, band) && same(voices, singers)) return;
  const song = onScreen.song;
  const before = song ? bandFor(song) : {};
  band = next;
  singers = voices;
  if (song && canMix()) applyMix(rebanded(onScreen.mix, songMix(song), before, bandFor(song)), gapsNow(song));
}

/**
 * La canción en pantalla se cambió en el editor (en el ensayo no, pero en un caso extraordinario se puede durante el
 * culto): sus tiempos y quién canta valen al momento, sin volver a enviarla.
 */
export function songChanged(song: MediaSong) {
  if (onScreen.song?.id !== song.id || onScreen.song === song) return;
  onScreen.song = song;
  expanded = expand(song);
  starts = slideStarts(expanded);
  ranges = slideRanges(expanded, song.audio?.durationMs ?? 0);
  if (canMix()) applyMix(onScreen.mix ?? {}, gapsNow(song));
}

/** Pasa a la mezcla `next` en el mismo punto. Devuelve false si no se pudo (sigue la que sonaba). */
async function applyMix(next: Mix, gaps: Run[] = onScreen.gaps): Promise<boolean> {
  const song = onScreen.song;
  if (!hasTrack(song) || !canMix()) return false;
  if ((sameMix(next, onScreen.mix) && sameRuns(gaps, onScreen.gaps)) || isSilent(next, songParts(song))) return false;
  const turn = ++mixTurn;
  const before = onScreen.mix;
  const gapsBefore = onScreen.gaps;
  onScreen.mix = next;
  onScreen.gaps = gaps;
  onScreen.mixing = true;
  try {
    const path = await mixPath(song, next, gaps);
    if (turn !== mixTurn || onScreen.song?.id !== song.id || !path) return false;
    if (await switchOnScreen(path)) {
      preloadVoiceToggle(song);
      return true;
    }
  } catch (e) {
    platform.logError(`media studio: mezcla: ${(e as { message?: string })?.message ?? JSON.stringify(e)}`).catch(() => {});
  } finally {
    if (turn === mixTurn) onScreen.mixing = false;
  }
  if (turn === mixTurn) {
    onScreen.mix = before;
    onScreen.gaps = gapsBefore;
  }
  return false;
}

/** La misma mezcla con o sin voz, lista de antemano: el cambio más usado en el culto es al instante. */
function preloadVoiceToggle(song: MediaSong) {
  const parts = songParts(song);
  if (!onScreen.mix || voiceParts(parts).length === 0) return;
  mixPath(song, voiceToggled(onScreen.mix, parts), onScreen.gaps)
    .then((path) => {
      if (path && onScreen.song?.id === song.id) player.preload(path);
    })
    .catch(() => {});
}

/** Sigue lo que está en pantalla. Al llegar una canción con pista, la carga en pausa en su diapositiva. */
export function follow(content: OutputContent) {
  if (content.kind !== "text" || !content.studio) {
    // Sonaba la canción y se puso otra cosa: sigue sonando, y se pregunta qué hacer.
    if (onScreen.song && player.playing && trackReady() && !player.finishing) {
      const occ = occurrence(cursor);
      const first = occ && ranges[occ.first];
      const last = occ && ranges[occ.last];
      behind.title = onScreen.song.title;
      behind.asking = !player.background;
      behind.range = first && last && last.end > first.start ? { start: first.start, end: last.end } : null;
      behind.loop = onScreen.loop && behind.range !== null;
    }
    onScreen.song = null;
    onScreen.loop = false;
    return;
  }
  // Vuelve una canción a pantalla: lo de fondo termina ahí, y suena al volumen completo.
  clearBehind();
  player.setBackground(false);
  const song = studio.songs.find((s) => s.id === content.studio) ?? null;
  const changed = song?.id !== onScreen.song?.id;
  if (song !== onScreen.song) {
    onScreen.song = song;
    expanded = song ? expand(song) : [];
    starts = slideStarts(expanded);
    ranges = slideRanges(expanded, song?.audio?.durationMs ?? 0);
  }
  if (content.index !== onScreen.index && !pending) cursor = content.index;
  onScreen.index = content.index;
  const play = autoplay !== null && autoplay === song?.id;
  if (play) autoplay = null;
  if (!hasTrack(song)) return;
  // En pantalla a la velocidad real (el editor la baja para sincronizar con calma), salvo en ensayo (D-040).
  player.setRate(practiceRate(rehearsing()));
  // La misma canción enviada otra vez (en pausa o ya terminada): suena desde la diapositiva enviada.
  if (!changed) {
    if (play && trackReady() && !player.playing) {
      cursor = content.index;
      player.seek(ranges[content.index]?.start ?? 0);
      player.play();
    }
    return;
  }
  hold = null;
  pending = false;
  onScreen.loop = false;
  // Con partes, la mezcla guardada; sin partes, con o sin voz como se guardó.
  const saved = songMix(song);
  // Lo que toca la banda en vivo se quita también de esta canción (si así no quedara en silencio).
  const withLive = saved && withBand(saved, bandFor(song));
  onScreen.mix = withLive && !isSilent(withLive, songParts(song)) ? withLive : saved;
  onScreen.gaps = saved ? gapsNow(song) : [];
  onScreen.voiceless = !hasParts(song) && !!song.voiceless && !!song.instrumental;
  onScreen.voicelessMissing = false;
  onScreen.mixMissing = false;
  onScreen.mixing = false;
  mixTurn++;
  onScreen.path = null;
  onScreen.activity = null;
  if (hasParts(song)) {
    const id = song.id;
    platform
      .studioStemActivity(mixSources($state.snapshot(song) as MediaSong))
      .then((activity) => {
        if (onScreen.song?.id === id) onScreen.activity = activity;
      })
      .catch(() => {});
  }
  cursor = content.index;
  // El tono guardado de la canción (lo que se cambie en vivo dura hasta otra canción).
  player.setTranspose(song.transpose ?? 0);
  loadOnScreen(song, content.index, play);
}

/** Carga la pista de la canción que llegó a pantalla, en pausa en su diapositiva (o sonando si se envió). */
async function loadOnScreen(song: MediaSong & { audio: NonNullable<MediaSong["audio"]> }, index: number, play: boolean) {
  let path: string | null = null;
  try {
    path = await wantedPath(song);
  } catch (e) {
    platform.logError(`media studio: mezcla: ${(e as { message?: string })?.message ?? JSON.stringify(e)}`).catch(() => {});
  }
  if (onScreen.song?.id !== song.id) return;
  // Sin sus partes (borradas, movidas) la canción tiene que sonar igual: con la original, y se avisa.
  if (path === null && onScreen.mix) {
    onScreen.mixMissing = true;
    path = song.audio.path;
  }
  if (path === null) return;
  onScreen.path = path;
  // Si ya sonaba esta misma pista (se volvió a enviar), no se toca.
  if (player.path === path && player.playing) return;
  let duration = await player.load(path);
  // Sin su versión sin voz (o su mezcla) la canción tiene que sonar igual: con la original, y se avisa.
  if (duration === null && path !== song.audio.path && onScreen.song?.id === song.id) {
    if (onScreen.mix) onScreen.mixMissing = true;
    else {
      onScreen.voiceless = false;
      onScreen.voicelessMissing = true;
    }
    onScreen.path = song.audio.path;
    duration = await player.load(song.audio.path);
  }
  if (duration === null || onScreen.song?.id !== song.id) return;
  player.seek(ranges[index]?.start ?? 0);
  // Enviada a pantalla: empieza a sonar sola, como un video. Restaurada al abrir la consola, no.
  if (play) player.play();
  // La otra versión (con o sin voz) lista de antemano, para cambiar en el momento sin silencio.
  if (canMix()) preloadVoiceToggle(song);
  else {
    const other = song.instrumental && !onScreen.voicelessMissing ? trackPath(song, !onScreen.voiceless) : null;
    if (other) player.preload(other);
  }
}

/** Mostrar la diapositiva n (desde 1). Con pista, la pista salta allí; devuelve false si no es cosa de Media Studio. */
export function goTo(content: OutputContent, n: number): boolean {
  if (content.kind !== "text" || !content.studio || content.studio !== onScreen.song?.id || !trackReady() || !show) return false;
  const i = n - 1;
  if (i < 0 || i >= expanded.length) return true;
  const range = ranges[i];
  // Elegir otra cosa es salir de la repetición.
  if (expanded[i]?.entryIndex !== expanded[cursor]?.entryIndex) onScreen.loop = false;
  display(i);
  // La pista salta a donde suena esa diapositiva (sus tiempos o los de otra vez que suena su sección).
  if (range) {
    hold = null;
    player.seek(range.start);
  } else {
    hold = { until: nextStart(starts, player.now()) };
  }
  return true;
}

/** La sección que viene después de la que está en pantalla (para el remoto del músico); null si es la última. */
export function nextSection(): SongSection | null {
  const here = expanded[onScreen.index]?.entryIndex;
  if (here === undefined) return null;
  return expanded.find((e) => e.entryIndex > here)?.section ?? null;
}

/** Primera y última diapositiva desplegada de la aparición de la diapositiva i. */
function occurrence(i: number): { first: number; last: number } | null {
  const entry = expanded[i]?.entryIndex;
  if (entry === undefined) return null;
  const first = expanded.findIndex((e) => e.entryIndex === entry);
  let last = first;
  while (expanded[last + 1]?.entryIndex === entry) last++;
  return { first, last };
}

/** Terminar la canción con el fundido: también deja de repetir. */
export function finishSong() {
  onScreen.loop = false;
  behind.loop = false;
  behind.asking = false;
  if (!onScreen.song && behind.title !== null) endingBehind = true;
  player.finish();
}

/** Repetir (o dejar de repetir) la sección en pantalla. */
export function toggleLoop() {
  if (!onScreen.song) {
    // De fondo: repetir el tramo que estaba en pantalla al salir la canción.
    behind.loop = !behind.loop && behind.range !== null;
    return;
  }
  onScreen.loop = !onScreen.loop;
}

/** La canción de fondo, para el teléfono y la barra de la consola: null si no hay. */
export function behindStatus(): { title: string; asking: boolean; soft: boolean } | null {
  return behind.title === null ? null : { title: behind.title, asking: behind.asking, soft: player.background };
}

/** Quitar el aviso de la canción de fondo (ya en pausa). */
export function dismissBehind() {
  clearBehind();
  player.setBackground(false);
}

/** La canción en pantalla tiene algún tiempo marcado: si no, la pista suena de corrido y no sigue a la pantalla. */
export function synced(): boolean {
  return ranges.some((r) => r !== null);
}

/** Secciones de la canción en pantalla, en el orden en que aparecen por primera vez. */
export function sectionsOnScreen(): { id: string; current: boolean }[] {
  const current = expanded[onScreen.index]?.section.id;
  const seen = new Set<string>();
  const out: { id: string; current: boolean }[] = [];
  for (const e of expanded) {
    if (seen.has(e.section.id)) continue;
    seen.add(e.section.id);
    out.push({ id: e.section.id, current: e.section.id === current });
  }
  return out;
}

/**
 * Saltar a una sección: la siguiente vez que aparece desde donde se está (la que viene en la canción). Si ya no
 * vuelve a aparecer, la última vez que apareció (repetir el coro al final). Devuelve la diapositiva (desde 1).
 */
export function sectionTarget(sectionId: string): number | null {
  const here = expanded[onScreen.index]?.entryIndex ?? -1;
  const firsts = expanded.map((e, i) => ({ e, i })).filter(({ e }) => e.section.id === sectionId && (e.slide === null || e.slideIndex === 0));
  const ahead = firsts.find(({ e }) => e.entryIndex > here);
  const target = ahead ?? firsts.filter(({ e }) => e.entryIndex <= here).pop();
  return target ? target.i + 1 : null;
}

/** Pide a la pantalla la diapositiva i y la deja como la que sigue la pista. */
function display(i: number) {
  cursor = i;
  pending = !show?.(i + 1);
}

/** El último aviso de tiempo a la salida: no se repite mientras la pista vaya por donde se espera. */
let lastSent = { song: "", ms: -1, playing: false, at: 0 };

/**
 * Avisa a la salida por dónde va la pista, para iluminar la palabra que suena: al reproducir, pausar o saltar, si
 * se desvía de lo previsto, y una vez por segundo mientras suena. La salida cuenta el resto con su reloj.
 */
function sendTime(ms: number) {
  const song = onScreen.song;
  if (!song || !trackReady()) return;
  const now = performance.now();
  const expected = lastSent.playing ? lastSent.ms + (now - lastSent.at) : lastSent.ms;
  const same = lastSent.song === song.id && lastSent.playing === player.playing;
  if (same && Math.abs(ms - expected) < 120 && now - lastSent.at < 1000) return;
  lastSent = { song: song.id, ms, playing: player.playing, at: now };
  platform.reportStudioTime({ song: song.id, ms: Math.round(ms), playing: player.playing }).catch(() => {});
}

/** La palabra que suena de lo que está en pantalla (para la vista de la consola); null si no hay. */
export function wordOnScreen(content: OutputContent): number | null {
  if (content.kind !== "text" || !content.studio || content.studio !== onScreen.song?.id || !trackReady()) return null;
  return activeWord(content.words?.[content.index], player.positionMs);
}

/** Cada aviso de la pista mientras suena (cada cuadro, y cada 100 ms aunque la consola esté tapada). */
function onTime(ms: number) {
  if (!onScreen.song && behind.title !== null) {
    // Terminó sola (o con «Terminar»): ya no hay nada de fondo.
    if (!player.playing && (endingBehind || ms >= player.durationMs - 50)) clearBehind();
    const range = behind.range;
    if (player.playing && behind.loop && range && ms >= range.end - 60 && ms < range.end + 1000) player.seek(range.start, "auto");
    return;
  }
  sendTime(ms);
  if (!show || !player.playing || !trackReady()) return;
  // La consola estaba ocupada enviando: se vuelve a intentar.
  if (pending) pending = !show(cursor + 1);
  if (hold) {
    if (hold.until === null || ms < hold.until) return;
    hold = null;
  }
  const next = step(ranges, starts, cursor, ms, onScreen.loop ? occurrence(cursor) : null);
  if (next.kind === "stay") return;
  display(next.index);
  // Orden propio o repetir: la siguiente suena en otra parte de la grabación.
  if (next.seek !== undefined) player.seek(next.seek, "auto");
}
