// El control remoto visto desde la consola: encender y apagar el servidor, y contarle a los teléfonos
// lo que hay en pantalla. Las órdenes del teléfono las aplica Console.svelte, igual que sus botones.
import { untrack } from "svelte";
import { bookLanguage } from "$lib/features/bible/scripture";
import { bibleByAbbreviation, currentBibles, visibleBibles } from "$lib/features/bible/bibles.svelte";
import { parseQuery } from "$lib/features/bible/reference";
import type { DeckPosition } from "$lib/features/output/deck";
import { lastSeen, recentScreens, screenKey } from "$lib/features/output/history.svelte";
import { toMessage, type Message } from "$lib/core/messages";
import { setSetting, settings } from "$lib/core/settings.svelte";
import { platform, type OutputContent, type OutputState, type RemoteInfo } from "$lib/platform";
import { openPlan } from "$lib/features/plans/plans.svelte";
import { detail, icon, problem, session, title } from "$lib/features/plans/items.svelte";
import { pageCount, pageJpeg } from "$lib/features/output/pdf";
import type { RemoteCanvas, RemoteItem, RemoteLive, RemotePlan, RemoteStatus, RemoteStrip, RemoteStudio } from "./protocol";
import { behind as studioBehind, behindStatus, canMix as studioCanMix, nextSection, onScreen as studioOnScreen, sectionsOnScreen, trackReady as studioTrackReady } from "$lib/features/studio/live.svelte";
import { player as studioPlayer } from "$lib/features/studio/player.svelte";
import { sectionName } from "$lib/features/studio/names";
import { songVoices } from "$lib/features/studio/voices";
import { chordsFor } from "$lib/features/studio/chordchart";
import { songParts } from "$lib/features/studio/mix";
import type { MediaSong, SongBeat } from "$lib/platform";
import type { RemoteChords } from "./protocol";
import { layerKey } from "./board";

const MAX_ITEMS = 6;
/** Ancho de las miniaturas para el teléfono: legibles al ver una página en grande (y acercarla), ligeras para el
 *  Wi‑Fi. Con 480 la letra de una diapositiva no se alcanzaba a leer. */
const THUMB_WIDTH = 800;
/** Largo máximo de la etiqueta de una diapositiva de texto en la tira del teléfono. */
const LABEL_CHARS = 40;

export const remote = $state({
  info: null as RemoteInfo | null,
  busy: false,
  error: null as Message | null,
});

/** Enciende o apaga el servidor según el ajuste «remoteEnabled». La consola lo llama cada vez que cambia. */
export async function syncRemote(enabled: boolean) {
  if (remote.busy) return;
  remote.busy = true;
  remote.error = null;
  try {
    const info = await platform.remoteInfo();
    if (enabled === info.running) remote.info = info;
    else remote.info = enabled ? await platform.remoteStart() : await platform.remoteStop();
  } catch (e) {
    remote.error = toMessage(e);
  } finally {
    remote.busy = false;
  }
  // Si el ajuste cambió mientras se encendía o apagaba, se aplica el último.
  if (remote.info && remote.info.running !== settings.remoteEnabled && !remote.error) syncRemote(settings.remoteEnabled);
}

export async function resetRemoteKey() {
  try {
    remote.info = await platform.remoteResetKey();
  } catch (e) {
    remote.error = toMessage(e);
  }
}

/** Solo el código de la banda: el operador sigue conectado. */
export async function resetBandKey() {
  try {
    remote.info = await platform.remoteResetBandKey();
  } catch (e) {
    remote.error = toMessage(e);
  }
}

/** Mantiene al día cuántos teléfonos hay conectados. */
export function watchRemoteClients(): () => void {
  const unlisten = platform.onRemoteClients((count) => {
    if (remote.info) remote.info.clients = count;
  });
  return () => void unlisten.then((fn) => fn());
}

/** El PDF cuyas miniaturas tienen los teléfonos. `doc` lo identifica ante el servidor; vacío si no hay ninguno. */
export const thumbs = $state({ doc: "", path: "" });
let generation = 0;

/** Las páginas en el orden en que conviene dibujarlas: la actual, luego las de alrededor. */
export function thumbOrder(page: number, total: number): number[] {
  const order: number[] = [];
  const start = Math.min(Math.max(page, 1), total);
  for (let d = 0; order.length < total; d++) {
    if (start + d <= total) order.push(start + d);
    if (d > 0 && start - d >= 1) order.push(start - d);
  }
  return order;
}

/** Deja pasar lo pendiente (clics, mensajes) antes de seguir. Un MessageChannel no se frena con la ventana oculta. */
function yieldToEvents(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve();
    channel.port2.postMessage(null);
  });
}

/** Prepara las miniaturas del PDF `path` para los teléfonos: una vez por documento, en segundo plano,
 *  empezando por la página `page`. Con null (otra cosa en pantalla, en negro, sin teléfonos) no hace nada:
 *  las ya dibujadas se guardan hasta el próximo PDF, así volver a él no las dibuja otra vez. */
export async function syncThumbs(path: string | null, page: number) {
  if (!path || path === thumbs.path) return;
  const mine = ++generation;
  thumbs.doc = "";
  thumbs.path = path;
  const doc = crypto.randomUUID();
  try {
    const url = platform.mediaUrl(path);
    const total = await pageCount(url);
    if (mine !== generation || !(await platform.remoteThumbsStart(doc, total)) || mine !== generation) return;
    thumbs.doc = doc;
    for (const n of thumbOrder(page, total)) {
      if (mine !== generation) return;
      try {
        await platform.remoteThumb(doc, n, await pageJpeg(url, n, THUMB_WIDTH));
      } catch {
        // Una página que no se pudo dibujar: el teléfono muestra su número en su lugar.
      }
      // Que la consola siga respondiendo mientras tanto, sin setTimeout: con la consola tapada se frena.
      await yieldToEvents();
    }
  } catch {
    // Sin miniaturas el teléfono sigue funcionando: muestra los números de página.
  }
}

/** El contenido de un elemento de «Para mostrar». Si también estuvo en pantalla, vale cómo quedó allí
 *  (la presentación en la página a la que se llegó, no en la que se preparó). */
export function findItem(key: string, prepared: OutputContent): OutputContent | null {
  return lastSeen(key) ?? (screenKey(prepared) === key ? prepared : null);
}

/** El teléfono elige versión: cambia la de arriba en la consola (si era la de abajo, deja de serlo). */
export function chooseBible(id: string) {
  if (!visibleBibles().some((b) => b.id === id)) return;
  if (settings.bible2 === id) setSetting("bible2", null);
  setSetting("bible", id);
}

function items(live: OutputContent, prepared: OutputContent, describe: (c: OutputContent) => string): RemoteItem[] {
  const liveKey = screenKey(live);
  const preparedKey = screenKey(prepared);
  const list: RemoteItem[] = [];
  // Lo preparado solo si no estuvo ya en pantalla: si estuvo, se ofrece cómo quedó allí.
  if (preparedKey && preparedKey !== liveKey && !lastSeen(preparedKey)) {
    list.push({ key: preparedKey, label: describe(prepared), prepared: true });
  }
  for (const c of recentScreens()) {
    const key = screenKey(c)!;
    if (key !== liveKey) list.push({ key, label: describe(c), prepared: false });
  }
  return list.slice(0, MAX_ITEMS);
}

/** El plan abierto, contado para el teléfono: el predicador tiene sus versículos y lo demás a un toque. */
function planOf(): RemotePlan | null {
  const plan = openPlan.plan;
  if (!plan) return null;
  const shown = session.shown[plan.id] ?? [];
  return {
    id: plan.id,
    name: plan.name,
    items: plan.items.map((item) =>
      item.kind === "section"
        ? { kind: "section", id: item.id, title: item.title }
        : {
            kind: "item",
            id: item.id,
            icon: icon(item),
            title: title(item),
            detail: problem(item) ?? detail(item),
            available: problem(item) === null,
            shown: shown.includes(item.id),
            current: session.current?.id === item.id,
          },
    ),
  };
}

/** Primera línea de una diapositiva, corta, para reconocerla en la tira. */
function firstLine(text: string): string {
  const line = text.trim().split("\n")[0]?.trim() ?? "";
  return line.length > LABEL_CHARS ? `${line.slice(0, LABEL_CHARS - 1)}…` : line;
}

function stripOf(content: OutputContent, total: number | null): RemoteStrip | null {
  switch (content.kind) {
    case "pdf":
      return thumbs.doc && thumbs.path === content.path && total ? { kind: "pages", doc: thumbs.doc, total } : null;
    case "text":
      return content.slides.length > 1 ? { kind: "labels", labels: content.slides.map(firstLine) } : null;
    case "scripture":
      return content.verses.length > 1 ? { kind: "labels", labels: content.verses.map((v) => v.reference.split(":").pop() ?? "") } : null;
    default:
      return null;
  }
}

function liveOf(content: OutputContent, description: string): RemoteLive {
  switch (content.kind) {
    case "empty":
    case "black":
      return { kind: content.kind };
    case "scripture": {
      const verse = content.verses[content.index];
      const reference = verse?.reference ?? "";
      // Dónde está, para que el teléfono abra ese capítulo en esa versión.
      const bible = bibleByAbbreviation(content.version);
      const at = bible ? parseQuery(reference, bookLanguage(bible)).reference : null;
      return {
        kind: "scripture",
        reference,
        text: verse?.text ?? "",
        version: content.version,
        bible: bible?.id ?? null,
        place: at && at.verseStart !== null ? { book: at.book, chapter: at.chapter, verse: at.verseStart } : null,
      };
    }
    case "pdf":
      return { kind: "pdf", name: content.path.split(/[\\/]/).pop() ?? content.path };
    case "text":
      return { kind: "text", text: content.slides[content.index] ?? "" };
    case "board":
      return { kind: "board", sheet: content.sheet };
    default:
      return { kind: "other", description };
  }
}

/** Sobre qué dibuja el teléfono, y qué le sirve de fondo para apuntar. */
function canvasOf(content: OutputContent, description: string): RemoteCanvas | null {
  const layer = layerKey(content);
  if (!layer) return null;
  switch (content.kind) {
    case "board":
      return { layer, under: { kind: "sheet", id: content.sheet } };
    case "pdf":
      return thumbs.doc && thumbs.path === content.path
        ? { layer, under: { kind: "page", doc: thumbs.doc, n: content.page } }
        : { layer, under: { kind: "other", description } };
    case "scripture": {
      const verse = content.verses[content.index];
      return { layer, under: { kind: "text", text: verse ? `${verse.text}\n${verse.reference}` : "" } };
    }
    case "text":
      return { layer, under: { kind: "text", text: content.slides[content.index] ?? "" } };
    default:
      return { layer, under: { kind: "other", description } };
  }
}

/** Lo que verán los teléfonos. `description` es el texto de la consola para lo que el teléfono no sabe contar. */
/** La canción de Media Studio en pantalla, para el teléfono: la pista y sus secciones. */
/**
 * Mientras suena una canción, se vuelve a publicar cada tanto con la posición al día. El teléfono cuenta desde que
 * recibe el estado: uno que se conecta (o se reconecta) un rato después de la última publicación creía que la pista
 * iba atrasada, y los avisos de entrada y los acordes quedaban fuera de tiempo.
 */
const REFRESH_MS = 2000;
const refresh = $state({ tick: 0 });
setInterval(() => {
  if (studioPlayer.playing) refresh.tick++;
}, REFRESH_MS);

/**
 * Lo que el teléfono del músico necesita de la canción y no cambia mientras suena (acordes, pulso, dónde empieza
 * cada sección): se calcula una vez por canción (cambia al guardarla).
 */
let songCache: { song: MediaSong; chords: RemoteChords | null; beat: SongBeat | null; starts: number[] } | null = null;
function songGuide(song: MediaSong) {
  if (songCache?.song !== song) {
    const track = song.mode === "track" && song.audio ? song.audio : null;
    const starts = track ? [...new Set(song.order.flatMap((e) => (e.timing ? [e.timing.startMs] : [])))].sort((a, b) => a - b) : [];
    songCache = { song, chords: chordsFor(song, track?.durationMs ?? null), beat: track ? (song.beat ?? null) : null, starts };
  }
  return songCache;
}

function studioOf(): RemoteStudio | null {
  const song = studioOnScreen.song;
  const background = behindStatus();
  if (!song) {
    // Otra cosa en pantalla y la canción sigue sonando: el teléfono también la puede parar o dejar de fondo.
    if (!background) return null;
    return { playing: studioPlayer.playing, finishing: studioPlayer.finishing, loop: studioBehind.loop, transpose: studioPlayer.transpose, sections: [], behind: background };
  }
  void studioOnScreen.index;
  const next = nextSection();
  // Por dónde va la pista: se publica al reproducir, pausar o saltar (`epoch`), no en cada cuadro; el teléfono
  // cuenta el resto con su reloj.
  void studioPlayer.epoch;
  void refresh.tick;
  const ms = untrack(() => Math.round(studioPlayer.now()));
  return {
    playing: song.mode === "track" && studioTrackReady() ? studioPlayer.playing : null,
    finishing: studioPlayer.finishing,
    loop: studioOnScreen.loop,
    transpose: studioPlayer.transpose,
    key: song.key ?? null,
    voiceless: !studioOnScreen.mix && song.instrumental ? studioOnScreen.voiceless : null,
    mix: studioCanMix() ? studioOnScreen.mix : null,
    parts: studioCanMix() ? songParts(song) : null,
    mixing: studioOnScreen.mixing,
    next: next ? sectionName(song, next) : null,
    ms,
    activity: studioCanMix() ? studioOnScreen.activity : null,
    voices: song.mode === "track" && song.audio ? songVoices(song, song.audio.durationMs) : null,
    chords: songGuide(song).chords,
    beat: songGuide(song).beat,
    starts: songGuide(song).starts,
    sections: sectionsOnScreen().flatMap((s) => {
      const section = song.sections.find((x) => x.id === s.id);
      return section ? [{ id: s.id, name: sectionName(song, section), current: s.current }] : [];
    }),
  };
}

export function remoteStatus(
  output: OutputState,
  prepared: OutputContent,
  position: DeckPosition | null,
  canUnblack: boolean,
  describe: (c: OutputContent) => string,
): RemoteStatus {
  const { bible } = currentBibles();
  const description = describe(output.content);
  const kind = output.content.kind;
  return {
    open: output.open,
    live: liveOf(output.content, description),
    position: position && { n: position.n, total: position.total, unit: kind === "pdf" ? "page" : kind === "scripture" ? "verse" : "slide" },
    canUnblack,
    confirmSend: settings.confirmSend,
    strip: stripOf(output.content, position?.total ?? null),
    items: items(output.content, prepared, describe),
    canvas: canvasOf(output.content, description),
    plan: planOf(),
    studio: studioOf(),
    bibles: visibleBibles().map((b) => ({ id: b.id, abbreviation: b.abbreviation, name: b.name })),
    bible: bible && { id: bible.id, abbreviation: bible.abbreviation, language: bookLanguage(bible), books: bible.books },
  };
}
