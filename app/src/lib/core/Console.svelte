<script lang="ts">
  import { onMount, untrack } from "svelte";
  import OutputView, { DEFAULT_STYLE } from "$lib/features/output/OutputView.svelte";
  import { sourcePanels } from "$lib/features";
  import SettingsView from "$lib/features/settings/SettingsView.svelte";
  import SlideStrip from "$lib/features/output/SlideStrip.svelte";
  import StylePanel from "$lib/features/output/StylePanel.svelte";
  import VideoControls from "$lib/features/output/VideoControls.svelte";
  import StreamWorkspace from "$lib/features/stream/StreamWorkspace.svelte";
  import { formatCountdown, pauseTimer, resumeTimer, startTimer } from "$lib/features/clock/clock";
  import { deckPosition, moveDeck } from "$lib/features/output/deck";
  import { i18n, t, tCount, type MessageKey } from "$lib/i18n/index.svelte";
  import { toMessage, type Message } from "$lib/core/messages";
  import { assignChanged } from "$lib/core/unchanged";
  import { pageCount } from "$lib/features/output/pdf";
  import { platform, type MonitorInfo, type OutputContent, type OutputState, type OutputStyle, type VideoTime } from "$lib/platform";
  import { formatDuration, init as initObs, obs } from "$lib/features/stream/obs.svelte";
  import { setSetting, settings, storage, storeProblemMessage } from "$lib/core/settings.svelte";
  import { loadScripture } from "$lib/features/bible/scripture";
  import { followVersion } from "$lib/features/bible/bibles.svelte";
  import { bookName } from "$lib/features/bible/books";
  import { chooseBible, findItem, remote, remoteStatus, syncRemote, syncThumbs, watchRemoteClients } from "$lib/features/remote/console.svelte";
  import { rememberLive, resume } from "$lib/features/output/history.svelte";
  import type { RemoteCommand } from "$lib/features/remote/protocol";
  import ChatPanel from "$lib/features/remote/ChatPanel.svelte";
  import { acknowledge, answerText, bandInstruments, bandVoices, chat as chatState, closeNote, decideClaim, gone, incoming, keepWaiting, personName, phrases as chatPhrases, releaseMusician, watchChat } from "$lib/features/remote/chat.svelte";
  import { layerKey } from "$lib/features/remote/board";
  import { sheetNumber, strokesOf, watchBoard } from "$lib/features/remote/board.svelte";
  import { openPlan } from "$lib/features/plans/plans.svelte";
  import { contentOf, fromPlan, problem as planProblem, saveMarks, session as planSession, title as planTitle } from "$lib/features/plans/items.svelte";
  import MarkTools from "$lib/features/marks/MarkTools.svelte";
  import { markTool } from "$lib/features/marks/tool.svelte";
  import { applyMark, clearMarks, type MarkPart } from "$lib/features/marks/marks";
  import { screenKey } from "$lib/features/output/history.svelte";
  import StudioTransport from "$lib/features/studio/StudioTransport.svelte";
  import BehindTrack from "$lib/features/studio/BehindTrack.svelte";
  import { armAutoplay, canChooseVoice as studioCanChooseVoice, canMix as studioCanMix, finishSong, goTo as studioGoTo, keepInBackground, onScreen as studioOnScreen, sectionTarget, setBand, setLevel, setVoiceless, songChanged, toggleLoop, trackReady as studioTrackReady, wordOnScreen } from "$lib/features/studio/live.svelte";
  import StudioSections from "$lib/features/studio/StudioSections.svelte";
  import StudioMix from "$lib/features/studio/StudioMix.svelte";
  import ToneControl from "$lib/features/studio/ToneControl.svelte";
  import { changedParts, sameMix, songMix, songParts } from "$lib/features/studio/mix";
  import { partName } from "$lib/features/studio/partname";
  import Fold from "$lib/core/Fold.svelte";
  import ModeSwitch from "$lib/core/ModeSwitch.svelte";
  import PracticePanel from "$lib/features/studio/PracticePanel.svelte";
  import { practice, practiceRate, withPracticeInstrument } from "$lib/features/studio/practice.svelte";
  import { rehearsing, syncMode } from "$lib/core/mode.svelte";
  import { workspace } from "$lib/core/workspace.svelte";
  import { player as studioPlayer } from "$lib/features/studio/player.svelte";
  import { studio as studioLibrary } from "$lib/features/studio/library.svelte";

  const MONITOR_POLL_MS = 2000;
  const SETTINGS_ICON = "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z";
  const STREAM_ICON = "M12 13a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM8.5 15.5a5 5 0 0 1 0-7M15.5 8.5a5 5 0 0 1 0 7M5.6 18.4a9 9 0 0 1 0-12.8M18.4 5.6a9 9 0 0 1 0 12.8";

  const TIMER_STEP_MS = 60_000;

  let monitors = $state<MonitorInfo[]>([]);
  let selectedIndex = $state<number | null>(null);
  let output = $state<OutputState>({ open: false, monitorName: null, content: { kind: "empty" }, style: DEFAULT_STYLE, mode: "normal", awake: false });
  // El modo (normal, culto o ensayo) llega con el estado de la salida (D-040).
  $effect(() => syncMode(output));
  let prepared = $state<OutputContent>({ kind: "empty" });
  let error = $state<Message | null>(null);
  /** El panel de mensajes al remoto, bajo su botón de la barra de arriba. */
  let chatOpen = $state(false);
  let chatIncoming = $derived(incoming());
  let busy = $state(false);

  // Video que este equipo no reproduce (HEVC de iPhone…): se ofrece convertirlo a MP4 (media/video.rs).
  let unplayable = $state<string | null>(null);
  let convertingVideo = $state(false);

  /** Ese contenido usa el video (como contenido o como fondo). */
  function usesVideo(content: OutputContent, path: string): boolean {
    if (content.kind === "video") return content.path === path;
    if ((content.kind === "text" || content.kind === "timer") && content.background === path) return true;
    return output.style.backgroundImage === path && (content.kind === "text" || content.kind === "scripture" || content.kind === "timer" || content.kind === "clock" || content.kind === "empty");
  }

  async function convertVideo() {
    if (!unplayable || convertingVideo) return;
    convertingVideo = true;
    try {
      await platform.convertVideo(unplayable);
      unplayable = null;
      error = null;
    } catch (e) {
      error = toMessage(e);
    } finally {
      convertingVideo = false;
    }
  }
  let pdfPages = $state<Record<string, number>>({});
  /** Los dos hilos: Proyección (Biblia, Textos, Medios) y Transmisión (OBS); y los Ajustes, que no se recuerdan. */
  let view = $state<"projection" | "stream" | "settings">(settings.view);
  let tab = $derived(sourcePanels.some((p) => p.id === settings.tab) ? settings.tab : sourcePanels[0].id);
  /** La sección de contenido ocupa toda la ventana; una barra inferior sigue mostrando preparado y en pantalla. */
  let expanded = $derived(settings.expanded);
  // El editor de canciones pide todo el ancho, pero solo mientras se ve: los paneles siguen montados al cambiar de
  // pestaña, y en Plan, Biblia o Textos la vista previa hace falta.
  let focused = $derived(workspace.focus && tab === "studio" && view === "projection");
  /** Qué pestaña se ve: la vista previa o lo que está en pantalla. Las flechas mueven la que se ve. */
  let stageTab = $state<"prepared" | "live">("live");
  /** Por dónde va el video en la pantalla (lo avisa la ventana de salida), para verlo igual en la consola. */
  let videoTime = $state<(VideoTime & { at: number }) | null>(null);
  /** Lo que había antes de poner la pantalla en negro, para volver con un clic. */
  let beforeBlack = $state<OutputContent | null>(null);

  let selected = $derived(monitors.find((m) => m.index === selectedIndex) ?? null);
  // Si el monitor de la salida desaparece, el compositor mueve la ventana a otro: hay que avisar.
  let outputMonitorLost = $derived(
    output.open && output.monitorName !== null && !monitors.some((m) => m.name === output.monitorName),
  );
  let preparedPosition = $derived(deckPosition(prepared, pdfPages));
  let livePosition = $derived(deckPosition(output.content, pdfPages));
  /** Lo dibujado desde el teléfono sobre lo que está en pantalla (la pizarra, D-021). */
  let liveLayer = $derived(layerKey(output.content));
  let liveDrawn = $derived(strokesOf(liveLayer).length > 0);

  /** Quitar lo dibujado encima de lo que está en pantalla. */
  function wipeLive() {
    if (liveLayer) platform.remoteBoardOp({ type: "wipe", layer: liveLayer }).catch(() => {});
  }

  function baseName(path: string): string {
    return path.split(/[\\/]/).pop() ?? path;
  }

  function describe(content: OutputContent): string {
    switch (content.kind) {
      case "empty": return t("describe.empty");
      case "black": return t("describe.black");
      case "testPattern": return t("describe.testPattern");
      case "text": return t("describe.text", { n: content.index + 1, total: content.slides.length });
      case "scripture": return t("describe.scripture", { reference: content.verses[content.index]?.reference ?? "", version: content.version });
      case "image": return t("describe.image", { name: baseName(content.path) });
      case "video": return t(content.paused ? "describe.videoPaused" : "describe.video", { name: baseName(content.path) });
      case "pdf": return t("describe.pdf", { name: baseName(content.path), n: content.page });
      case "clock": return t("describe.clock");
      case "board": return t("describe.board", { n: sheetNumber(content.sheet) || 1 });
      case "timer": {
        const timer = t(content.endsAt === null ? "describe.timerPaused" : "describe.timer", { time: formatCountdown(content.durationMs) });
        return content.label ? `${timer} · ${content.label}` : timer;
      }
    }
  }

  async function run(action: () => Promise<unknown>) {
    busy = true;
    error = null;
    try {
      await action();
    } catch (e) {
      error = toMessage(e);
      platform.logError(`comando fallido: ${JSON.stringify(e)}`).catch(() => {});
    } finally {
      busy = false;
    }
  }

  async function ensurePageCount(path: string) {
    if (pdfPages[path]) return;
    try {
      pdfPages[path] = await pageCount(platform.mediaUrl(path));
    } catch (e) {
      error = { key: "error.pdfOpen", params: { name: baseName(path), error: String(e) } };
    }
  }

  function prepare(content: OutputContent) {
    // Volver a elegir una presentación que ya estuvo en pantalla la deja en la página donde quedó.
    content = resume(content);
    prepared = content;
    // Algo nuevo para ver antes de enviarlo: se muestra la vista previa.
    stageTab = "prepared";
    if (content.kind === "pdf") ensurePageCount(content.path);
  }

  function chooseTab(id: string) {
    setSetting("tab", id);
    chooseView("projection");
  }

  function chooseView(v: "projection" | "stream" | "settings") {
    view = v;
    if (v !== "settings") setSetting("view", v);
  }

  function setExpanded(value: boolean) {
    setSetting("expanded", value);
  }

  async function refreshMonitors() {
    try {
      monitors = await platform.listMonitors();
    } catch (e) {
      error = { key: "error.monitors", params: { error: String(e) } };
      return;
    }
    if (selectedIndex === null || !monitors.some((m) => m.index === selectedIndex)) {
      // Por defecto, un monitor que no sea el principal: suele ser el proyector.
      selectedIndex = (monitors.find((m) => !m.isPrimary && m.index > 0) ?? monitors.at(-1))?.index ?? null;
    }
  }

  const openOutput = () => run(async () => {
    if (selectedIndex !== null) assignChanged(output, await platform.openOutput(selectedIndex));
  });
  const closeOutput = () => run(() => platform.closeOutput());

  function isTyping(el: Element | null): boolean {
    if (!el) return false;
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
    if (el instanceof HTMLInputElement) return !["radio", "checkbox", "button", "submit"].includes(el.type);
    return (el as HTMLElement).isContentEditable;
  }

  const send = (content: OutputContent) => run(async () => {
    // En WebKit hacer clic en un botón no le quita el foco al cuadro de texto; sin esto las flechas no navegarían.
    if (isTyping(document.activeElement)) (document.activeElement as HTMLElement).blur();
    if (content.kind !== "black") beforeBlack = null;
    assignChanged(output, await platform.setOutputContent(content));
  });

  /** Lo que espera confirmación para ir a la pantalla; null si no se está preguntando. */
  let pendingSend = $state<OutputContent | null>(null);
  let dontAskAgain = $state(false);

  /** «Enviar a pantalla» desde la consola: antes pregunta, salvo que se haya desactivado en Ajustes. */
  function requestSend(content: OutputContent) {
    if (busy || content.kind === "empty") return;
    if (!settings.confirmSend) return sendPrepared(content);
    dontAskAgain = false;
    pendingSend = content;
  }

  function confirmSend() {
    const content = pendingSend;
    pendingSend = null;
    if (dontAskAgain) setSetting("confirmSend", false);
    if (content) sendPrepared(content);
  }

  /** «Enviar a pantalla»: si la salida está cerrada, se abre sola en el monitor elegido. */
  const sendPrepared = (content: OutputContent) => run(async () => {
    // Una canción de Media Studio con pista empieza a sonar al llegar a la pantalla, como un video (D-029).
    armAutoplay(content);
    if (isTyping(document.activeElement)) (document.activeElement as HTMLElement).blur();
    // En ensayo no se abre la pantalla del templo (Rust tampoco lo permitiría): se ve solo en la consola.
    if (!output.open && selectedIndex !== null && !rehearsing()) assignChanged(output, await platform.openOutput(selectedIndex));
    // Un temporizador preparado empieza a contar al llegar a la pantalla.
    if (content.kind === "timer") content = startTimer(content);
    beforeBlack = null;
    assignChanged(output, await platform.setOutputContent(content));
    // Ya está en pantalla: se ve lo que ve la congregación.
    stageTab = "live";
  });

  function changeTimer(change: "toggle" | "restart" | "add") {
    const c = output.content;
    if (c.kind !== "timer") return;
    const now = Date.now();
    switch (change) {
      case "toggle": return send(c.endsAt === null ? resumeTimer(c, now) : pauseTimer(c, now));
      case "restart": return send(c.endsAt === null ? { ...c, remainingMs: c.durationMs } : startTimer(c, now));
      case "add":
        return send(c.endsAt === null ? { ...c, remainingMs: c.remainingMs + TIMER_STEP_MS } : { ...c, endsAt: c.endsAt + TIMER_STEP_MS });
    }
  }

  function toggleBlack() {
    if (output.content.kind === "black") {
      if (beforeBlack) send(beforeBlack);
      return;
    }
    const previous = output.content;
    send({ kind: "black" }).then(() => (beforeBlack = previous));
  }

  /** Cambia directamente lo que está en pantalla (n empieza en 1). */
  function goLive(n: number) {
    if (busy) return;
    // Una canción de Media Studio con pista: la pista salta allí y la pantalla la sigue (D-029).
    if (studioGoTo(output.content, n)) return;
    showLive(n);
  }

  /** Pone en pantalla la posición n de lo que ya está, sin más (Media Studio lo usa tras mover su pista). */
  function showLive(n: number): boolean {
    if (busy) return false;
    const next = moveDeck(output.content, n, pdfPages);
    if (next) send(next);
    return true;
  }

  /** Palabras resaltadas (D-023): lo preparado y lo que está en pantalla, si son lo mismo, quedan con las mismas
   *  marcas; y si vienen del plan, se guardan en él. */
  function marked(next: OutputContent, where: "prepared" | "live") {
    const other = where === "live" ? prepared : output.content;
    const same = screenKey(other) !== null && screenKey(other) === screenKey(next) && (next.kind === "text" || next.kind === "scripture");
    if (where === "live") {
      // Al momento, sin esperar al backend: dos clics seguidos no se pisan.
      output.content = next;
      send(next);
      if (same) prepared = { ...prepared, marks: next.marks } as OutputContent;
    } else {
      prepared = next;
      if (same) {
        output.content = { ...output.content, marks: next.marks } as OutputContent;
        send(output.content);
      }
    }
    saveMarks(next);
  }

  function markWords(where: "prepared" | "live", part: MarkPart, from: number, to: number, style = markTool.style, color = markTool.color) {
    const next = applyMark(where === "live" ? output.content : prepared, part, from, to, style, color);
    if (next) marked(next, where);
  }

  function clearWords(where: "prepared" | "live") {
    const next = clearMarks(where === "live" ? output.content : prepared);
    if (next) marked(next, where);
  }

  function goPrepared(n: number) {
    const next = moveDeck(prepared, n, pdfPages);
    if (next) prepared = next;
  }

  function changeStyle(style: OutputStyle) {
    setSetting("outputStyle", style);
    run(async () => {
      assignChanged(output, await platform.setOutputStyle(style));
    });
  }

  /** Un paso adelante o atrás en lo que está en pantalla (teclado de la consola o de la salida). */
  function stepLive(forward: boolean) {
    if (livePosition) goLive(livePosition.n + (forward ? 1 : -1));
  }

  function onKeydown(event: KeyboardEvent) {
    // Mientras se pregunta, el teclado es del diálogo (Enter confirma en su botón, Escape cancela).
    if (pendingSend) {
      if (event.key === "Escape") pendingSend = null;
      return;
    }
    if (event.key === "Escape" && expanded) {
      setExpanded(false);
      return;
    }
    // No interferir mientras se escribe. En los controles de selección sí se navega.
    // En la vista de Transmisión las flechas no tocan la proyección: no se vería el cambio.
    if (view !== "projection" || isTyping(event.target as Element)) return;
    const forward = event.key === "ArrowRight" || event.key === "PageDown";
    if (!forward && event.key !== "ArrowLeft" && event.key !== "PageUp") return;
    // Las flechas mueven la pestaña que se ve. Ampliado, la barra de abajo es la de lo que está en pantalla.
    if (stageTab === "prepared" && !expanded) {
      if (!preparedPosition) return;
      event.preventDefault();
      goPrepared(preparedPosition.n + (forward ? 1 : -1));
    } else if (livePosition) {
      event.preventDefault();
      stepLive(forward);
    }
  }

  $effect(() => {
    if (output.content.kind === "pdf") ensurePageCount(output.content.path);
  });

  /** Órdenes del teléfono: hacen lo mismo que los botones de «En pantalla». */
  function onRemoteCommand(command: RemoteCommand) {
    switch (command.type) {
      case "next": return stepLive(true);
      case "previous": return stepLive(false);
      case "black": return toggleBlack();
      case "clear": return send({ kind: "empty" });
      case "scripture": return showFromRemote(command.book, command.chapter, command.verse);
      case "setBible": return chooseBible(command.id);
      case "planItem": return showPlanItem(command.id);
      case "goTo": return goLive(command.n);
      // Una hoja de la pizarra: va directo, como una página (D-021).
      case "showSheet": return sendPrepared({ kind: "board", sheet: command.id });
      // Resaltar palabras va directo, como dibujar (D-023).
      case "mark": return markWords("live", command.part, command.from, command.to, command.style, command.color);
      case "clearMarks": return clearWords("live");
      // Media Studio (D-029): la pista de la canción en pantalla.
      case "trackToggle": return studioPlayer.toggle();
      case "trackLoop": return toggleLoop();
      case "trackFinish": return finishSong();
      case "trackBackground": return keepInBackground();
      case "trackTone": return studioPlayer.setTranspose(command.semitones);
      case "trackVoice": return setVoiceless(command.voiceless);
      case "trackMix": return void setLevel(command.part, command.level);
      case "studioSection": {
        const n = sectionTarget(command.id);
        if (n !== null) goLive(n);
        return;
      }
      case "show": {
        // Lo preparado o algo que estuvo en pantalla (la presentación en la página donde quedó). Ya se confirmó en el teléfono.
        const content = findItem(command.key, prepared);
        if (content) sendPrepared(content);
        return;
      }
    }
  }

  // Lo que pasa por la pantalla se recuerda para poder volver a ello (Medios, teléfono) donde quedó.
  $effect(() => {
    const content = output.content;
    untrack(() => rememberLive(content));
  });

  // Si lo que vuelve a pantalla es un versículo de otra versión, la consola (y el teléfono) pasan a esa versión.
  // Solo cuando llega a pantalla: elegir otra en el panel mientras sigue el mismo pasaje no se deshace.
  let liveVersion: string | null = null;
  $effect(() => {
    const content = output.content;
    if (content.kind !== "scripture") {
      liveVersion = null;
      return;
    }
    const version = `${content.version}\u0001${content.second?.version ?? ""}`;
    if (version === liveVersion) return;
    liveVersion = version;
    untrack(() => followVersion(content.version, content.second?.version ?? null));
  });

  /** Un elemento del plan pedido desde el teléfono. Ya se confirmó allí, así que va directo a la pantalla. */
  async function showPlanItem(id: string) {
    const item = openPlan.plan?.items.find((i) => i.id === id);
    if (!item || item.kind === "section" || planProblem(item)) return;
    try {
      const content = await contentOf(item);
      if (!content || content.kind === "empty") {
        if (item.kind === "scripture") error = { key: "plans.verseNotFound", params: { reference: planTitle(item) } };
        return;
      }
      planSession.current = { id: item.id, content };
      prepare(content);
      sendPrepared(prepared);
    } catch (e) {
      error = toMessage(e);
    }
  }

  /** Un versículo pedido desde el teléfono. Ya se confirmó allí, así que va directo a la pantalla. */
  async function showFromRemote(book: number, chapter: number, verse: number) {
    const content = await loadScripture(book, chapter, verse);
    if (!content) {
      error = { key: "remote.notFound", params: { reference: `${bookName(book, i18n.locale)} ${chapter}:${verse}` } };
      return;
    }
    prepare(content);
    sendPrepared(content);
  }

  // El servidor sigue al ajuste (también al restablecer Ajustes).
  $effect(() => {
    const enabled = settings.remoteEnabled;
    untrack(() => syncRemote(enabled));
  });

  // Cada cambio en pantalla llega a los teléfonos. El servidor guarda el último para los que se conecten después.
  $effect(() => {
    const status = remoteStatus(output, prepared, livePosition, output.content.kind === "black" && beforeBlack !== null, describe);
    platform.remotePublish(status).catch(() => {});
  });

  // Lo que toca la banda en vivo se quita (o suaviza) de la pista en todas las canciones (D-032); la voz, solo donde
  // cantan los presentes si en el ensayo se preparó quién canta (D-033).
  // En ensayo, quien practica quita también su instrumento (D-040).
  $effect(() => {
    const band = withPracticeInstrument(bandInstruments(), rehearsing());
    const voices = bandVoices();
    untrack(() => setBand(band, voices));
  });

  // La velocidad de práctica, solo en ensayo; al salir de él, la real.
  $effect(() => {
    const rate = practiceRate(rehearsing());
    untrack(() => {
      // Solo si lo que suena es la canción en pantalla (el editor maneja su propia velocidad).
      if (studioOnScreen.song && studioPlayer.path === studioOnScreen.path) studioPlayer.setRate(rate);
    });
  });

  // La canción en pantalla se cambió en el editor: sus tiempos y quién canta valen al momento (D-033).
  $effect(() => {
    const id = studioOnScreen.song?.id;
    const saved = id ? studioLibrary.songs.find((s) => s.id === id) : undefined;
    if (saved) untrack(() => songChanged(saved));
  });

  // Las frases que el teléfono ofrece para mandar a la consola, en el idioma de la consola.
  $effect(() => {
    const list = chatPhrases();
    untrack(() => platform.remoteChatPhrases(list).catch(() => {}));
  });

  // Lo que llega del remoto, también como notificación del sistema si así se eligió en Ajustes: siempre, o solo
  // si la consola no está al frente (tapada por la salida, minimizada o detrás de otra aplicación; lo mira el
  // backend). En escritorios que no minimizan (Hyprland…) la consola casi siempre está al frente: «siempre».
  const notified = new Set<string>();
  $effect(() => {
    const fresh = chatIncoming.filter((note) => !notified.has(note.id));
    for (const note of fresh) notified.add(note.id);
    const mode = settings.remoteNotify;
    if (mode === "app") return;
    untrack(() => {
      for (const note of fresh) {
        const [title, body] =
          note.from !== null
            ? [t("chat.notify.sayTitle", { name: personName(note.from) }), note.text]
            : [t("chat.notify.answerTitle", { name: personName(note.answer?.by ?? null), answer: answerText(note) }), note.text];
        platform.remoteNotify(title, body, mode === "always").catch(() => {});
      }
    });
  });

  // Miniaturas del PDF en pantalla para los teléfonos. Solo con teléfonos conectados.
  $effect(() => {
    const content = output.content;
    const path = content.kind === "pdf" && (remote.info?.clients ?? 0) > 0 ? content.path : null;
    const page = content.kind === "pdf" ? content.page : 1;
    untrack(() => syncThumbs(path, page));
  });

  onMount(() => {
    refreshMonitors();
    initObs();
    platform.getOutputState().then((state) => {
      assignChanged(output, state);
      // El estilo elegido la última vez se aplica al arrancar.
      const saved = settings.outputStyle;
      if (saved) changeStyle({ ...DEFAULT_STYLE, ...saved, logo: { ...DEFAULT_STYLE.logo, ...saved.logo } });
    });
    const unlisten = platform.onOutputState((state) => assignChanged(output, state));
    const unlistenError = platform.onOutputError((message) => (error = { key: "error.fromOutput", params: { message } }));
    const unlistenNavigate = platform.onOutputNavigate(stepLive);
    const unlistenVideo = platform.onVideoTime((time) => (videoTime = { ...time, at: performance.now() }));
    const unlistenRemote = platform.onRemoteCommand(onRemoteCommand);
    const stopWatchingClients = watchRemoteClients();
    const stopWatchingChat = watchChat();
    // El sistema solo deja sonar audio pedido con un gesto: el primer clic en la consola habilita la pista de
    // Media Studio para el resto de la sesión (arrancar al enviar, o desde el teléfono).
    const unlockAudio = () => studioPlayer.unlock();
    window.addEventListener("pointerdown", unlockAudio, { once: true });
    window.addEventListener("keydown", unlockAudio, { once: true });
    watchBoard();
    const timer = setInterval(refreshMonitors, MONITOR_POLL_MS);
    return () => {
      clearInterval(timer);
      unlisten.then((fn) => fn());
      unlistenError.then((fn) => fn());
      unlistenNavigate.then((fn) => fn());
      unlistenVideo.then((fn) => fn());
      unlistenRemote.then((fn) => fn());
      stopWatchingClients();
      stopWatchingChat();
    };
  });

  // ---- Resúmenes de los bloques plegables de «En pantalla» (se leen sin abrirlos) ----

  let practiceText = $derived(
    [
      practice.rate !== 1 ? `${Math.round(practice.rate * 100)} %` : "",
      practice.instrument ? t(`band.instrument.${practice.instrument}`) : "",
      practice.click ? t("practice.click") : "",
    ].filter(Boolean).join(" · ") || t("practice.none"),
  );
  let toneText = $derived(
    studioPlayer.transpose === 0
      ? t("studio.tone.original")
      : `${studioPlayer.transpose > 0 ? "+" : "−"}${tCount("studio.tone.semitones", Math.abs(studioPlayer.transpose))}`,
  );
  let toneChanged = $derived(studioOnScreen.song !== null && studioPlayer.transpose !== (studioOnScreen.song.transpose ?? 0));
  let mixText = $derived.by(() => {
    if (!studioCanMix()) return studioOnScreen.voiceless ? t("separator.withoutVoice") : t("separator.withVoice");
    const { off, low } = changedParts(studioOnScreen.mix, songParts(studioOnScreen.song));
    const parts = (list: typeof off) => list.map((p) => (p.label ?? partName(p).toLowerCase())).join(", ");
    const out: string[] = [];
    if (off.length) out.push(t("mix.summary.off", { parts: parts(off) }));
    if (low.length) out.push(t("mix.summary.low", { parts: parts(low) }));
    return out.join(" · ") || t("mix.summary.normal");
  });
  let mixChanged = $derived(studioOnScreen.song !== null && studioCanMix() && !sameMix(studioOnScreen.mix, songMix(studioOnScreen.song)));
</script>

<svelte:window onkeydown={onKeydown} />

<div class="app">
  <header class="topbar">
    <div class="brand"><img src="/favicon.svg" alt="" />EmetPro</div>
    <ModeSwitch onchange={(o) => assignChanged(output, o)} onerror={(e) => (error = toMessage(e))} />

    {#if output.mode === "rehearsal"}
      <p class="status warn" role="status"><span class="dot" aria-hidden="true"></span>{t("mode.rehearsalStatus")}</p>
    {:else}
      <p class="status" class:on={output.open} role="status">
        <span class="dot" aria-hidden="true"></span>
        {output.open ? t("status.live", { monitor: output.monitorName ?? "" }) : t("status.closed")}
      </p>
    {/if}
    <!-- Una canción sigue sonando con otra cosa en pantalla: se ve y se para desde cualquier pestaña. -->
    <BehindTrack compact />
    {#if obs.connected && obs.status}
      {@const s = obs.status.streaming}
      <button class="status stream-pill" class:on={s.active} class:warn={s.reconnecting} onclick={() => chooseView("stream")}>
        <span class="dot" aria-hidden="true"></span>
        {s.reconnecting ? t("stream.pill.reconnecting") : s.active ? t("stream.pill.onAir", { time: formatDuration(s.durationMs) }) : t("stream.pill.ready")}
      </button>
    {/if}

    {#if remote.info?.running}
      <!-- Abre los mensajes al remoto; el número rojo es lo que espera ser leído. -->
      <div class="chat-anchor">
        <button class="status stream-pill" class:on={remote.info.clients > 0} data-chat-toggle aria-expanded={chatOpen} onclick={() => (chatOpen = !chatOpen)}>
          <span class="dot" aria-hidden="true"></span>
          {t("remote.pill", { n: remote.info.clients })}
          <svg class="chat-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H8l-4 4V5Z" /></svg>
          {#if chatIncoming.length > 0}<span class="unread" aria-label={t("chat.unread", { n: chatIncoming.length })}>{chatIncoming.length}</span>{/if}
        </button>
        {#if chatOpen}
          <ChatPanel onclose={() => (chatOpen = false)} onsettings={() => { chatOpen = false; chooseView("settings"); }} />
        {/if}
      </div>
    {/if}

    {#if output.mode !== "rehearsal"}
    <div class="output-controls">
      <label class="inline">
        <span class="muted small">{t("topbar.output")}</span>
        <select class="field compact" bind:value={selectedIndex} disabled={monitors.length === 0}>
          {#if monitors.length === 0}<option value={null}>{t("monitors.none")}</option>{/if}
          {#each monitors as m (m.index)}
            <option value={m.index}>
              {t("monitors.option", { name: m.name, width: m.width, height: m.height })}
              {m.isPrimary ? t("monitors.primary") : ""}
            </option>
          {/each}
        </select>
      </label>
      {#if !output.open}
        <button class="btn primary" onclick={openOutput} disabled={busy || selected === null}>{t("topbar.open")}</button>
      {:else}
        {#if selected && selected.name !== output.monitorName}
          <button class="btn" onclick={openOutput} disabled={busy}>{t("topbar.move")}</button>
        {/if}
        <button class="btn" onclick={closeOutput} disabled={busy}>{t("topbar.close")}</button>
      {/if}
    </div>

    <!-- Lo urgente del culto, a la vista desde cualquier pestaña: pantalla en negro y quitar lo que se ve. -->
    <div class="emergency">
      {#if output.content.kind === "black" && beforeBlack}
        <button class="btn danger" onclick={toggleBlack} disabled={busy}>{t("live.unblack")}</button>
      {:else}
        <button class="btn urgent" onclick={toggleBlack} disabled={busy || output.content.kind === "black"}>■ {t("live.black")}</button>
      {/if}
      <button class="btn urgent" onclick={() => send({ kind: "empty" })} disabled={busy || output.content.kind === "empty"}>✕ {t("live.clear")}</button>
    </div>
    {/if}
  </header>

  {#if outputMonitorLost || error || storage.error || storage.problem || chatIncoming.length > 0 || chatState.claims.length > 0 || gone().length > 0}
    <div class="alerts">
      <!-- Remoto del músico: quien pide un instrumento que ya tiene otro, y quien se fue con su parte quitada. -->
      {#each chatState.claims as claim (claim.id)}
        <p class="alert chat-alert" role="alert">
          <span>{t("band.claim", { name: personName(claim.device), instrument: t(`band.instrument.${claim.instrument}`), holder: personName(claim.holder) })}</span>
          <button class="btn" onclick={() => decideClaim(claim.id, true)}>{t("band.grant", { name: personName(claim.device) })}</button>
          <button class="btn ghost" onclick={() => decideClaim(claim.id, false)}>{t("band.keep", { name: personName(claim.holder) })}</button>
        </p>
      {/each}
      {#each gone() as person (person.device)}
        <p class="alert chat-alert" role="alert">
          <span>{t("band.gone", { name: person.name, instrument: t(`band.instrument.${person.instrument!}`) })}</span>
          <button class="btn" onclick={() => releaseMusician(person.device)}>{t("band.restore")}</button>
          <button class="btn ghost" onclick={() => keepWaiting(person.device)}>{t("band.wait")}</button>
        </p>
      {/each}
      <!-- Lo que llega de los teléfonos: frases para la consola y respuestas a sus mensajes. -->
      {#each chatIncoming as note (note.id)}
        <p class="alert chat-alert" role="alert">
          {#if note.from !== null}
            <span><strong>{personName(note.from)}:</strong> {note.text}</span>
            <button class="btn" onclick={() => closeNote(note.id)}>{t("chat.gotIt")}</button>
          {:else}
            <span>{t("chat.answerAlert", { name: personName(note.answer?.by ?? null), answer: answerText(note), text: note.text })}</span>
            <button class="btn ghost" onclick={() => acknowledge(note.id)} aria-label={t("error.dismiss")}>✕</button>
          {/if}
        </p>
      {/each}
      {#if storage.problem}
        {@const message = storeProblemMessage(storage.problem)}
        <p class="alert" role="alert">
          <span>{t(message.key, message.params)}</span>
          <button class="btn ghost" onclick={() => (storage.problem = null)} aria-label={t("error.dismiss")}>✕</button>
        </p>
      {/if}
      {#if storage.error}
        <p class="alert" role="alert">
          <span>{t("error.storage", { message: storage.error })}</span>
          <button class="btn ghost" onclick={() => (storage.error = null)} aria-label={t("error.dismiss")}>✕</button>
        </p>
      {/if}
      {#if outputMonitorLost}
        <p class="alert" role="alert">{t("monitors.lost", { monitor: output.monitorName ?? "" })}</p>
      {/if}
      {#if error}
        <p class="alert" role="alert">
          <span>{t(error.key, error.params)}</span>
          <button class="btn ghost" onclick={() => (error = null)} aria-label={t("error.dismiss")}>✕</button>
        </p>
      {/if}
    </div>
  {/if}

  <div class="body">
  <nav class="sidebar" aria-label={t("sources.title")}>
    {#each sourcePanels as tb (tb.id)}
      <button class="nav-item" aria-current={view === "projection" && tab === tb.id ? "page" : undefined} onclick={() => chooseTab(tb.id)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={tb.icon} /></svg>
        <span>{t(tb.label)}</span>
      </button>
    {/each}
    <hr />
    <button class="nav-item" aria-current={view === "stream" ? "page" : undefined} onclick={() => chooseView("stream")}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={STREAM_ICON} /></svg>
      <span>{t("nav.stream")}</span>
    </button>
    <button class="nav-item settings-item" aria-current={view === "settings" ? "page" : undefined} onclick={() => chooseView("settings")}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={SETTINGS_ICON} /></svg>
      <span>{t("nav.settings")}</span>
    </button>
  </nav>

  <!-- Las dos vistas siguen montadas: cambiar de una a otra no pierde búsquedas ni textos a medias. -->
  <main class="stream-area" hidden={view !== "stream"}>
    <StreamWorkspace projectionLive={output.content} active={view === "stream"} onerror={(m) => (error = m)} />
  </main>

  {#if view === "settings"}
    <main class="settings-area">
      <SettingsView style={output.style} onstylechange={changeStyle} onerror={(m) => (error = m)} />
    </main>
  {/if}

  <!-- Ampliado (lo elige el operador) o a todo el ancho porque un panel lo pide (el editor de una canción). -->
  <main class="workspace" class:expanded={expanded || focused} hidden={view !== "projection"}>
    <section class="card sources" aria-labelledby="sources-title">
      <div class="card-head">
        <h2 id="sources-title">{t(sourcePanels.find((p) => p.id === tab)!.label)}</h2>
        {#if !focused}
        <button class="btn ghost" onclick={() => setExpanded(!expanded)} title={expanded ? undefined : t("layout.expandHint")}>
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d={expanded ? "M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" : "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"} />
          </svg>
          {expanded ? t("layout.collapse") : t("layout.expand")}
        </button>
        {/if}
      </div>
      <!-- Los paneles se ocultan en vez de destruirse, para no perder la búsqueda ni el texto al cambiar de pestaña. -->
      {#each sourcePanels as panel (panel.id)}
        <div class="card-body" hidden={tab !== panel.id}>
          <panel.component
            {prepared}
            live={output.content}
            onprepare={prepare}
            onsend={(content) => {
              prepare(content);
              requestSend(prepared);
            }}
            onerror={(m) => (error = m)}
          />
        </div>
      {/each}
    </section>

    {#snippet videoFix(content: OutputContent)}
      {#if unplayable && usesVideo(content, unplayable)}
        <div class="video-fix" role="status">
          <p>{t("video.unplayable", { name: baseName(unplayable) })}</p>
          <button class="btn primary" onclick={convertVideo} disabled={convertingVideo}>
            {convertingVideo ? t("video.converting") : t("video.convert")}
          </button>
        </div>
      {/if}
    {/snippet}

    <!-- Vista previa y En pantalla en pestañas: siempre a la vista junto al contenido, sin confundirse. Al preparar algo
         nuevo se abre la vista previa; al enviarlo, lo que está en pantalla. -->
    <section class="card stage">
      <div class="stage-tabs" role="tablist">
        <button class="stage-tab" role="tab" id="tab-prepared" aria-controls="pane-prepared" aria-selected={stageTab === "prepared"} onclick={() => (stageTab = "prepared")}>
          <span class="stage-title">{t("stage.preview")}</span>
          <span class="stage-what">{prepared.kind === "empty" ? t("prepared.tag") : describe(prepared)}</span>
        </button>
        <button class="stage-tab live" role="tab" id="tab-live" aria-controls="pane-live" aria-selected={stageTab === "live"} onclick={() => (stageTab = "live")}>
          <span class="stage-title"><span class="live-dot" class:on={output.open} aria-hidden="true"></span>{t("live.title")}</span>
          <span class="stage-what">{describe(output.content)}</span>
        </button>
      </div>
      {#snippet slideLayout()}
        <div class="segmented layout" role="group" aria-label={t("stage.slides")}>
          <button type="button" aria-pressed={settings.slideView === "list"} onclick={() => setSetting("slideView", "list")}>{t("stage.list")}</button>
          <button type="button" aria-pressed={settings.slideView === "grid"} onclick={() => setSetting("slideView", "grid")}>{t("stage.grid")}</button>
        </div>
      {/snippet}
      <div class="card-body stack pane" role="tabpanel" id="pane-prepared" aria-labelledby="tab-prepared" hidden={stageTab !== "prepared"}>
        <div class="top">
          <div class="screen preview">
            <OutputView content={prepared} style={output.style} preview animated={stageTab === "prepared" && !expanded} playing={stageTab === "prepared" && !expanded} marking={markTool.on} onmark={(part, from, to) => markWords("prepared", part, from, to)} onunplayable={(path) => (unplayable = path)} />
            <span class="screen-tag">{t("stage.previewTag")}</span>
          </div>
          <div class="side">
            <button class="btn primary big send" onclick={() => requestSend(prepared)} disabled={busy || prepared.kind === "empty"}>
              {t("prepared.send")} →
            </button>
            {#if preparedPosition}
              <div class="nav-row">
                <button class="btn" onclick={() => goPrepared(preparedPosition!.n - 1)} disabled={preparedPosition.n <= 1} aria-label={t("live.previous")}>◀</button>
                <span class="position" title={t("prepared.keysHint")}>{t(preparedPosition.label, { n: preparedPosition.n, total: preparedPosition.total ?? "…" })}</span>
                <button class="btn" onclick={() => goPrepared(preparedPosition!.n + 1)} disabled={preparedPosition.total !== null && preparedPosition.n >= preparedPosition.total} aria-label={t("live.next")}>▶</button>
              </div>
            {/if}
            <MarkTools content={prepared} saved={fromPlan(prepared)} onclear={() => clearWords("prepared")} />
          </div>
        </div>
        {@render videoFix(prepared)}
        {#if prepared.kind === "empty"}
          <p class="muted">{t("prepared.empty")}</p>
        {/if}
        {#if preparedPosition && (preparedPosition.total ?? 0) > 1}
          <div class="slides-head"><span class="label">{t("stage.slides")}</span>{@render slideLayout()}</div>
          <SlideStrip content={prepared} style={output.style} tone="prepared" layout={settings.slideView} pages={preparedPosition.total} onselect={goPrepared} />
        {/if}
        {#if preparedPosition}<p class="muted small keys-hint">{t("prepared.keysHint")}</p>{/if}
      </div>
      <div class="card-body stack pane" role="tabpanel" id="pane-live" aria-labelledby="tab-live" hidden={stageTab !== "live"}>
        <div class="top">
          <div class="screen live">
            <OutputView content={output.content} style={output.style} preview animated={stageTab === "live" && !expanded} playing={stageTab === "live" && !expanded && output.open} follow={videoTime} word={wordOnScreen(output.content)} marking={markTool.on} onmark={(part, from, to) => markWords("live", part, from, to)} onunplayable={(path) => (unplayable = path)} />
            <span class="screen-tag live">{output.mode === "rehearsal" ? t("mode.rehearsal") : output.open ? t("live.badge") : t("live.closedBadge")}</span>
          </div>
          <div class="side">
            {#if livePosition}
              <div class="nav-row">
                <button class="btn big" onclick={() => goLive(livePosition!.n - 1)} disabled={busy || livePosition.n <= 1}>{t("live.previous")}</button>
                <button class="btn big" onclick={() => goLive(livePosition!.n + 1)} disabled={busy || (livePosition.total !== null && livePosition.n >= livePosition.total)}>{t("live.next")}</button>
              </div>
              <span class="position" title={t("live.keysHint")}>{t(livePosition.label, { n: livePosition.n, total: livePosition.total ?? "…" })}</span>
            {/if}
            <StudioTransport content={output.content} disabled={busy} onshow={showLive} />
            <MarkTools content={output.content} saved={fromPlan(output.content)} onclear={() => clearWords("live")} />
            {#if liveDrawn || output.content.kind === "timer" || output.content.kind === "video"}
              <div class="quick">
                {#if liveDrawn}
                  <button class="btn" onclick={wipeLive}>{t("live.wipeDrawing")}</button>
                {/if}
                {#if output.content.kind === "timer"}
                  <button class="btn" onclick={() => changeTimer("toggle")} disabled={busy}>
                    {t(output.content.endsAt === null ? "live.timerResume" : "live.timerPause")}
                  </button>
                  <button class="btn" onclick={() => changeTimer("restart")} disabled={busy}>{t("live.timerRestart")}</button>
                  <button class="btn" onclick={() => changeTimer("add")} disabled={busy}>{t("live.timerAdd")}</button>
                {/if}
                {#if output.content.kind === "video"}
                  <VideoControls content={output.content} time={videoTime} onchange={send} />
                {/if}
              </div>
            {/if}
          </div>
        </div>
        {@render videoFix(output.content)}
        {#if output.mode === "rehearsal"}<p class="muted small">{t("mode.rehearsalHint")}</p>
        {:else if !output.open}<p class="muted small">{t(selected ? "live.autoOpenHint" : "live.closedHint")}</p>{/if}

        <!-- Lo que se toca poco, plegado: cada bloque dice cómo está sin abrirlo (D-034). -->
        {#if (livePosition && (livePosition.total ?? 0) > 1) || studioOnScreen.song}
          <Fold id="slides" title={t("stage.slides")} summary={livePosition ? t(livePosition.label, { n: livePosition.n, total: livePosition.total ?? "…" }) : ""}>
            <StudioSections content={output.content} disabled={busy} onshow={showLive} />
            {#if livePosition && (livePosition.total ?? 0) > 1}
              <div class="slides-head">{@render slideLayout()}</div>
              <SlideStrip content={output.content} style={output.style} tone="live" layout={settings.slideView} pages={livePosition.total} disabled={busy} onselect={goLive} />
              <p class="muted small keys-hint">{t("live.keysHint")}</p>
            {/if}
          </Fold>
        {/if}
        {#if studioTrackReady() && output.mode === "rehearsal"}
          <Fold id="practice" title={t("practice.title")} summary={practiceText} changed={practice.rate !== 1 || practice.instrument !== null || practice.click}>
            <PracticePanel />
          </Fold>
        {/if}
        {#if studioTrackReady()}
          <Fold id="tone" title={t("studio.tone")} summary={toneText} changed={toneChanged}>
            <ToneControl bare value={studioPlayer.transpose} songKey={studioOnScreen.song?.key} onchange={(n) => studioPlayer.setTranspose(n)} />
          </Fold>
          {#if studioCanMix() || studioCanChooseVoice() || studioOnScreen.mixMissing || studioOnScreen.voicelessMissing}
            <Fold id="mix" title={t("mix.title")} summary={mixText} changed={mixChanged}>
              <StudioMix />
            </Fold>
          {/if}
        {/if}
        <Fold id="style" title={t("style.title")}>
          <StylePanel style={output.style} onchange={changeStyle} onerror={(m) => (error = m)} />
          <button class="btn ghost small" onclick={() => send({ kind: "testPattern" })} disabled={busy}>{t("style.testPattern")}</button>
        </Fold>
      </div>
    </section>
  </main>
  </div>

  {#if expanded && !focused && view === "projection"}
    <!-- Modo ampliado: lo esencial de «Preparado» y «En pantalla» sigue a mano. -->
    <footer class="dock">
      <div class="dock-part">
        <div class="mini screen"><OutputView content={prepared} style={output.style} preview /></div>
        <div class="dock-info">
          <span class="dock-title">{t("stage.preview")}</span>
          {#if preparedPosition}
            <span class="muted small">{t(preparedPosition.label, { n: preparedPosition.n, total: preparedPosition.total ?? "…" })}</span>
          {/if}
        </div>
        <button class="btn primary big" onclick={() => requestSend(prepared)} disabled={busy || prepared.kind === "empty"}>
          {t("prepared.send")} →
        </button>
      </div>
      <div class="dock-part">
        <div class="mini screen live"><OutputView content={output.content} style={output.style} preview playing={expanded && output.open} follow={videoTime} /></div>
        <div class="dock-info">
          <span class="badge" class:on={output.open}>{output.mode === "rehearsal" ? t("mode.rehearsal") : output.open ? t("live.badge") : t("live.closedBadge")}</span>
          <span class="small"><strong>{describe(output.content)}</strong></span>
        </div>
        {#if livePosition}
          <button class="btn big" onclick={() => goLive(livePosition!.n - 1)} disabled={busy || livePosition.n <= 1} aria-label={t("live.previous")}>◀</button>
          <button class="btn big" onclick={() => goLive(livePosition!.n + 1)} disabled={busy || (livePosition.total !== null && livePosition.n >= livePosition.total)} aria-label={t("live.next")}>▶</button>
        {/if}
        {#if output.content.kind === "black" && beforeBlack}
          <button class="btn danger big" onclick={toggleBlack} disabled={busy}>{t("live.unblack")}</button>
        {:else}
          <button class="btn big" onclick={toggleBlack} disabled={busy || output.content.kind === "black"}>{t("live.black")}</button>
        {/if}
      </div>
    </footer>
  {/if}
</div>

{#if pendingSend}
  <div class="confirm-backdrop" role="presentation" onclick={() => (pendingSend = null)}>
    <div class="confirm card" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-what" onclick={(e) => e.stopPropagation()} onkeydown={() => {}} tabindex="-1">
      <h2 id="confirm-title">{t("confirm.title")}</h2>
      <p id="confirm-what"><strong>{describe(pendingSend)}</strong></p>
      <p class="muted small">
        {output.open
          ? t("confirm.live", { monitor: output.monitorName ?? "" })
          : t("confirm.opens", { monitor: monitors.find((m) => m.index === selectedIndex)?.name ?? "" })}
      </p>
      <label class="check small"><input type="checkbox" bind:checked={dontAskAgain} /> {t("confirm.dontAsk")}</label>
      <div class="confirm-actions">
        <button class="btn ghost" onclick={() => (pendingSend = null)}>{t("confirm.cancel")}</button>
        <!-- svelte-ignore a11y_autofocus -->
        <button class="btn primary" onclick={confirmSend} autofocus>{t("confirm.send")}</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .app { height: 100vh; display: flex; flex-direction: column; }

  .topbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 14px;
    min-height: var(--bar);
    padding: 4px 12px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
  }
  .brand { display: flex; align-items: center; gap: 8px; font-size: calc(var(--font) + 3px); font-weight: 750; letter-spacing: 0.01em; }
  .brand img { width: calc(var(--bar) * 0.5); height: calc(var(--bar) * 0.5); }
  .status {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 3px 10px;
    font-size: calc(var(--font) - 1px);
    font-weight: 600;
    border-radius: 999px;
    background: var(--surface-2);
    color: var(--muted);
  }
  .status .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--muted); }
  .status.on { background: var(--live-soft); color: var(--live); }
  .status.on .dot { background: var(--live); box-shadow: 0 0 0 3px rgb(239 107 99 / 0.25); }
  .output-controls, .emergency { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .emergency { margin-left: auto; }
  .btn.urgent { background: var(--surface); border-color: var(--live); color: var(--live); font-weight: 650; }
  .btn.urgent:hover:not(:disabled) { background: var(--live-soft); border-color: var(--live); }
  .inline { display: flex; align-items: center; gap: 6px; }
  .field.compact { width: auto; min-height: calc(var(--ctl) - 2px); padding: 2px 8px; }

  .alerts { padding: var(--pad) var(--pad) 0; display: flex; flex-direction: column; gap: 6px; }
  .alert {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 8px 8px 14px;
    border-radius: 8px;
    background: var(--warn-bg);
    color: var(--warn-text);
  }
  .alert .btn { min-height: 30px; padding: 0 10px; color: inherit; border-color: transparent; }

  .body { flex: 1; min-height: 0; display: flex; }
  .workspace[hidden], .stream-area[hidden] { display: none; }
  .settings-area { flex: 1; min-width: 0; min-height: 0; padding: 14px 16px 16px; overflow: auto; }
  .settings-item { margin-top: auto; }
  .stream-area { flex: 1; min-width: 0; min-height: 0; padding: 14px 16px 16px; overflow: auto; }
  .sidebar hr { width: 100%; margin: 6px 0; border: 0; border-top: 1px solid var(--border); }
  .chat-anchor { position: relative; }
  .chat-icon { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linejoin: round; }
  .unread { min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px; background: var(--live); color: #fff; font-size: 11.5px; display: inline-grid; place-items: center; }
  .chat-alert { background: var(--accent-soft); color: var(--text); }
  .stream-pill { font: inherit; font-size: calc(var(--font) - 1px); font-weight: 600; border: 0; cursor: pointer; }
  .status.warn { background: var(--warn-bg); color: var(--warn-text); }
  .sidebar {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--pad) 6px;
    overflow-y: auto;
    background: var(--surface);
    border-right: 1px solid var(--border);
  }
  .nav-item {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    width: calc(var(--row) + 26px);
    padding: calc(var(--pad) - 4px) 4px;
    font: inherit;
    font-size: calc(var(--font) - 2px);
    font-weight: 600;
    color: var(--muted);
    background: none;
    border: 0;
    border-radius: 10px;
    cursor: pointer;
  }
  .nav-item:hover { background: var(--surface-2); color: var(--text); }
  .nav-item[aria-current="page"] { background: var(--accent-soft); color: var(--text); }
  .nav-item[aria-current="page"] svg { stroke: var(--accent); }
  svg { width: calc(var(--row) * 0.56); height: calc(var(--row) * 0.56); fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
  svg.icon { width: 18px; height: 18px; }

  .workspace {
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: grid;
    gap: var(--pad);
    padding: var(--pad);
    grid-template-columns: minmax(340px, 1fr) minmax(0, 1.15fr);
    grid-template-areas: "sources stage";
  }
  .sources { grid-area: sources; }
  .stage { grid-area: stage; overflow: hidden; }
  .stage-tabs { display: grid; grid-template-columns: 1fr 1fr; border-bottom: 1px solid var(--border); }
  .stage-tab {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    min-width: 0;
    padding: calc(var(--pad) - 3px) var(--pad) calc(var(--pad) - 4px);
    font: inherit;
    text-align: left;
    color: var(--muted);
    background: var(--surface-2);
    border: 0;
    border-bottom: 3px solid transparent;
    cursor: pointer;
  }
  .stage-tab:first-child { border-top-left-radius: inherit; }
  .stage-tab:last-child { border-top-right-radius: inherit; border-left: 1px solid var(--border); }
  .stage-tab:hover { color: var(--text); }
  .stage-tab[aria-selected="true"] { color: var(--text); background: transparent; border-bottom-color: var(--accent); }
  .stage-tab.live[aria-selected="true"] { border-bottom-color: var(--live); }
  .stage-title { display: flex; align-items: center; gap: 7px; font-size: calc(var(--font) + 1px); font-weight: 700; }
  .stage-what { max-width: 100%; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .live-dot { width: 9px; height: 9px; border-radius: 50%; background: var(--muted); }
  .live-dot.on { background: var(--live); box-shadow: 0 0 0 3px rgb(239 107 99 / 0.25); }
  /* Arriba de cada pestaña, lo que se usa a cada momento: la pantalla y, a su lado (o debajo, si no cabe), los
     controles. Lo demás va en bloques plegables debajo (D-034). */
  .pane { container: pane / inline-size; }
  .top { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--gap); align-items: start; }
  @container pane (min-width: 520px) {
    .top { grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); }
  }
  .top .screen { width: 100%; max-width: 560px; justify-self: center; }
  .side { display: flex; flex-direction: column; gap: var(--gap); min-width: 0; }
  .side .nav-row .btn { flex: 1; }
  .slides-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .slides-head .label { font-weight: 650; }
  .layout button { min-height: calc(var(--ctl) - 8px); font-size: 13px; }
  /* La vista previa no se parece a la pantalla: borde punteado y su etiqueta. */
  .screen.preview { border-style: dashed; border-color: var(--accent); }
  .screen-tag {
    position: absolute;
    top: 8px;
    left: 8px;
    z-index: 5;
    padding: 3px 8px;
    font-size: 11px;
    font-weight: 750;
    letter-spacing: 0.06em;
    border-radius: 5px;
    background: var(--accent);
    color: var(--accent-text);
    pointer-events: none;
  }
  .screen-tag.live { background: var(--live); color: #fff; }
  .card { display: flex; flex-direction: column; min-height: 0; }
  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    padding: calc(var(--pad) - 4px) var(--pad);
    border-bottom: 1px solid var(--border);
  }
  .card-head h2 { font-size: calc(var(--font) + 1px); }
  .card-body { flex: 1; min-height: 0; overflow: auto; padding: var(--pad); }
  .card-body[hidden] { display: none; }
  .stack { display: flex; flex-direction: column; gap: var(--gap); }

  .nav-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .video-fix {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface-2);
  }
  .video-fix p { flex: 1 1 220px; margin: 0; font-size: 14px; }
  .position { font-weight: 600; font-variant-numeric: tabular-nums; text-align: center; }
  .send { width: 100%; }
  .quick { display: flex; flex-wrap: wrap; gap: 8px; }

  .badge {
    font-size: 12px;
    font-weight: 750;
    letter-spacing: 0.06em;
    padding: 3px 8px;
    border-radius: 5px;
    background: var(--surface-2);
    color: var(--muted);
  }
  .badge.on { background: var(--live); color: #fff; }

  .workspace.expanded { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); grid-template-areas: "sources"; }
  .workspace.expanded .stage { display: none; }
  .workspace.expanded .sources { position: static; max-height: none; }

  .dock {
    display: flex;
    flex-wrap: wrap;
    gap: 10px 24px;
    padding: 10px 16px;
    background: var(--surface);
    border-top: 1px solid var(--border);
  }
  .dock-part { display: flex; align-items: center; gap: 12px; flex: 1 1 420px; min-width: 0; }
  .dock .mini { width: 150px; flex: none; }
  .dock-info { display: flex; flex-direction: column; gap: 4px; min-width: 0; flex: 1; }
  .dock-title { font-weight: 650; }


  /* Ventana baja: el menú lateral se aprieta para que quepa entero (y si no, se desplaza). La leyenda de las
     flechas pasa a ser la ayuda de la posición, y ese sitio es para la pantalla. */
  @media (max-height: 820px) {
    .keys-hint { display: none; }
  }

  /* Ventana estrecha: una columna, con las pestañas arriba (siempre a la vista); la página entera se desplaza. */
  @media (max-width: 860px) {
    .app { height: auto; min-height: 100vh; }
    .workspace {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas: "stage" "sources";
      overflow: visible;
      padding: 12px;
    }
    .sources { position: static; max-height: none; }
    .card-body { overflow: visible; }
    .body { flex-direction: column; }
    /* El menú en una fila que se desplaza de lado si no cabe (centrado si cabe, sin cortar el primero). */
    .sidebar { flex-direction: row; padding: 6px; overflow-x: auto; overflow-y: hidden; border-right: 0; border-bottom: 1px solid var(--border); }
    .sidebar > :first-child { margin-left: auto; }
    .sidebar > :last-child { margin-right: auto; }
    .settings-item { margin-top: 0; }
    .sidebar hr { flex: none; width: auto; height: auto; margin: 0 4px; border-top: 0; border-left: 1px solid var(--border); }
    .nav-item { flex: none; flex-direction: row; width: auto; padding: 8px 12px; white-space: nowrap; }
    .dock { position: sticky; bottom: 0; }
    .emergency { margin-left: 0; }
  }
  .confirm-backdrop { position: fixed; inset: 0; z-index: 50; display: grid; place-items: center; padding: 16px; background: rgb(0 0 0 / 45%); }
  .confirm { width: min(440px, 100%); padding: 20px; display: flex; flex-direction: column; gap: 10px; box-shadow: 0 12px 40px rgb(0 0 0 / 35%); }
  .confirm h2 { margin: 0; font-size: 1.1rem; }
  .confirm p { margin: 0; }
  .confirm .check { display: flex; gap: 8px; align-items: center; }
  .confirm-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px; }
</style>
