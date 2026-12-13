<script lang="ts">
  // Editor de una canción de Media Studio (D-029). La vista previa es «Preparado» de la consola, como en Textos.
  import { practiceRate } from "./practice.svelte";
  import { rehearsing } from "$lib/core/mode.svelte";
  import { untrack } from "svelte";
  import { t, tCount } from "$lib/i18n/index.svelte";
  import { toMessage, type Message } from "$lib/core/messages";
  import { platform, type AudioTrack, type Level, type MediaSong, type MusicalKey, type OutputContent, type PreparedTrack, type SectionKind, type SongBeat, type SongIssue, type SongSection, type Stems, type ImportedMultitrack } from "$lib/platform";
  import { saveStudioSong, songCredit } from "./library.svelte";
  import { onScreen } from "./live.svelte";
  import { player } from "./player.svelte";
  import { issuePlace, issueText, kindName, sectionName } from "./names";
  import BackgroundField from "./BackgroundField.svelte";
  import Waveform, { type Mark } from "./Waveform.svelte";
  import ToneControl from "./ToneControl.svelte";
  import { ANALYSIS_RATE, detectKey } from "./key";
  import { detectChords, placeChords } from "./chords";
  import { bpmOf, detectBeat, doubleTime, halfTime, shiftDownbeat, withPerBar } from "./tempo";
  import { Click, beatAt } from "./click";
  import { chordText, hasChords, parseChordText } from "./chordpro";
  import { keyFromValue, keyLabel, keyValue } from "./keylabel";
  import TrackAssistant from "./TrackAssistant.svelte";
  import MultitrackImport from "./MultitrackImport.svelte";
  import VoiceRemover from "./VoiceRemover.svelte";
  import Mixer from "./Mixer.svelte";
  import { compact, compensationOf, exportTracks, hasParts, songMix, songParts, withLevel } from "./mix";
  import { mixPath } from "./mixer";
  import { alignSlides, applySync, heardWords, type PrepareChoice } from "./sync";
  import { heardLines, lyricsDraft } from "./whisper";
  import { parseLyrics } from "./parse";
  import { dropTroubledTimings, expand, isCover, withTitleSlide, hasTroubledTimings, newId, sectionOf, sectionText, SECTION_KINDS, slideText, studioContent, trackPath, withText } from "./song";
  import { ALL, FIXED_ROLES } from "./voices";
  import { clearEntry, clearStart, clearWords, distributeSlides, entryHeads, formatTime, markInSequence, markSection, markStart, markWord, occurrences, rowIndex, rowRef, slideAt, slideStarts, slideWords, wordsInSlide, type RowRef } from "./timeline";

  let {
    initial,
    onclose,
    onprepare,
    onerror,
  }: {
    initial: MediaSong;
    /** saved: la canción guardada, o null si se canceló. */
    onclose: (saved: MediaSong | null) => void;
    onprepare: (content: OutputContent) => void;
    onerror: (message: Message) => void;
  } = $props();

  // Los campos que una canción más vieja no traiga empiezan vacíos.
  let song = $state<MediaSong>(
    untrack(() => {
      const copy = structuredClone($state.snapshot(initial)) as MediaSong;
      return { ...copy, reference: copy.reference ?? "" };
    }),
  );
  let issues = $state<SongIssue[] | null>(null);
  let saving = $state(false);
  /** Secciones con el fondo propio a la vista (sin fondo, se esconde). */
  let bgOpen = $state<string[]>([]);
  let pasteOpen = $state(untrack(() => initial.sections.length === 0));
  let pasteText = $state("");
  /** Lo que dejó «Preparar con la pista», para avisarlo (y qué revisar). */
  let prepared = $state<{ lyrics: boolean; noLyrics: boolean; loops: number; synced: number; total: number; review: number; voice: boolean; cleanVoice: boolean } | null>(null);
  /** Filas que la sincronización automática dejó para revisar (por aparición y diapositiva). */
  let reviewRows = $state(new Set<string>());
  let syncOpen = $state(false);
  /** Lo escrito en cada sección tal cual (con sus líneas en blanco a medio escribir); el modelo se lee de ahí. */
  let drafts = $state<Record<string, string>>({});
  /** La primera fila que se marca: la portada (título y autor) no se canta, se coloca sola al guardar. */
  function firstRow(): number {
    if (!isCover(song, song.order[0])) return 0;
    const k = expand(song).findIndex((e) => e.entryIndex > 0);
    return k < 0 ? expand(song).length : k;
  }

  /** La portada al día con la letra nueva o con los tiempos propuestos (lo mismo que se hará al guardar). */
  function placeCover() {
    const ready = withTitleSlide(snapshot());
    song.sections = ready.sections;
    song.order = ready.order;
  }

  /**
   * La siguiente diapositiva desplegada que se marcará con Espacio, guardada por su aparición (`RowRef`) y no por su
   * número: así sigue siendo la misma aunque se cambie el orden o la letra con la sincronización abierta.
   */
  let nextRef = $state<RowRef | null>(untrack(() => rowRef(expand(song), firstRow())));
  /**
   * Qué marca Espacio: el comienzo de cada sección (la app reparte sus diapositivas: lo más fácil, sin saberse la
   * letra), de cada diapositiva, o de cada palabra (para iluminar la que suena).
   */
  let markBy = $state<"sections" | "slides" | "words">("sections");
  let byWord = $derived(markBy === "words");
  /** Velocidad al sincronizar (los tiempos siguen siendo los de la pista). */
  const RATES = [1, 0.75, 0.5];
  let syncNotice = $state<string | null>(null);
  /** En modo palabra: la siguiente palabra de la diapositiva `next`. */
  let nextWord = $state(0);

  let expanded = $derived(expand(song));
  let starts = $derived(slideStarts(expanded));
  let next = $derived(rowIndex(expanded, nextRef, firstRow()));
  /** Qué vez suena cada fila de una sección repetida («2.ª vez»), para distinguir las filas con el mismo texto. */
  let rowTimes = $derived(occurrences(expanded));
  function setNext(k: number) {
    nextRef = rowRef(expanded, k);
  }
  /** Cuántas palabras de cada diapositiva tienen su tiempo. */
  let timedWords = $derived(slideWords(expanded).map((w) => (w ? w.filter((x) => x !== null).length : 0)));
  let playingRow = $derived(syncOpen ? slideAt(starts, player.positionMs) : null);
  let errors = $derived(issues?.filter((i) => i.severity === "error") ?? []);
  /** Lo último que cargó el editor (la original, la sin voz o una mezcla de las partes). */
  let editorPath = $state<string | null>(null);
  /** La pista cargada es la de esta canción (la original, la sin voz o su mezcla). */
  let ownTrack = $derived(
    player.path !== null && (player.path === song.audio?.path || player.path === song.instrumental?.path || player.path === editorPath),
  );
  /** La pista de la canción en pantalla está sonando: el editor no la interrumpe. */
  let liveBusy = $derived(player.playing && onScreen.song !== null && !ownTrack);
  let heads = $derived(entryHeads(expanded));
  /** La onda de la pista cargada (se calcula una vez por pista). */
  let peaks = $derived(syncOpen && ownTrack && player.status === "ready" ? player.peaks(1200) : null);
  let marks = $derived.by((): Mark[] =>
    expanded.flatMap((e, k): Mark[] => {
      const start = starts[k];
      if (start === null) return [];
      const head = heads.includes(k);
      const auto = e.entry.timing?.slides.find((c) => c.slide === e.slide?.id)?.auto;
      return [{ ms: start, kind: head ? "section" : auto ? "auto" : "slide", label: head ? sectionName(song, e.section) : slideText(e.slide).split("\n")[0] }];
    }),
  );
  let autoRows = $derived(expanded.map((e) => !!e.entry.timing?.slides.find((c) => c.slide === e.slide?.id)?.auto));

  function snapshot(): MediaSong {
    return $state.snapshot(song) as MediaSong;
  }

  function preview(index = 0) {
    const content = studioContent(snapshot(), songCredit(song));
    onprepare(content.kind === "text" ? { ...content, index: Math.min(index, content.slides.length - 1) } : content);
  }

  /** Hay cambios sin guardar (para no perder, por ejemplo, los tiempos marcados al pulsar Cancelar). */
  let dirty = $state(false);
  let confirmDiscard = $state(false);
  let issuesBox = $state<HTMLElement>();

  function changed() {
    issues = null;
    dirty = true;
    confirmDiscard = false;
    preview();
  }

  // Mientras se sincroniza, «Preparado» va con la pista.
  $effect(() => {
    const row = playingRow;
    if (row !== null) untrack(() => preview(row));
  });

  // ---- Pista ----

  /** Mientras se elige la pista (sacar el audio de un video puede tardar unos segundos). */
  let picking = $state(false);

  async function pickAudio() {
    if (liveBusy || picking) return;
    picking = true;
    try {
      const picked = await platform.studioPickAudio(t("studio.pickAudio"), t("studio.audioFilter"));
      if (!picked) return;
      const duration = await player.load(picked.path);
      if (duration === null) {
        onerror({ key: "studio.trackError", params: { error: player.error ?? "" } });
        return;
      }
      song.audio = { path: picked.path, name: picked.name, durationMs: duration };
      song.mode = "track";
      // La pista sin voz y las partes eran de la anterior.
      song.instrumental = null;
      song.voiceless = false;
      song.stems = null;
      song.multitrack = null;
      song.mix = null;
      mixMissing = false;
      // Pista nueva, tonalidad por saber: se escucha enseguida.
      song.key = null;
      changed();
      detectTrackKey();
    } catch (e) {
      onerror(toMessage(e));
    } finally {
      picking = false;
    }
  }

  /**
   * Una multipista importada (D-039): la pista completa pasa a ser la de la canción y cada instrumento, una parte
   * del mezclador. Lo separado antes (con voz o sin voz, partes) era de la pista anterior.
   */
  async function useMultitrack(result: ImportedMultitrack, title: string) {
    const duration = await player.load(result.audio.path);
    if (duration === null) {
      onerror({ key: "studio.trackError", params: { error: player.error ?? "" } });
      return;
    }
    song.audio = { ...result.audio, durationMs: duration };
    song.mode = "track";
    song.instrumental = null;
    song.voiceless = false;
    song.stems = null;
    song.multitrack = result.multitrack;
    song.mix = null;
    mixMissing = false;
    voicelessMissing = false;
    if (!song.title.trim()) song.title = title;
    song.key = null;
    changed();
    detectTrackKey();
  }

  async function openReference() {
    try {
      await platform.studioOpenReference(song.reference.trim());
    } catch (e) {
      onerror(toMessage(e));
    }
  }

  /** La versión sin voz elegida no se pudo cargar: se trabaja con la original y se avisa. */
  let voicelessMissing = $state(false);

  /**
   * Sin la voz hay que subir tanto la música para igualar el volumen (el tope es +12 dB) que casi no hay música: la
   * pista era solo voz, o ya era una parte separada. Lo que queda son restos del separador y suena mal.
   */
  const ALMOST_ONLY_VOICE_DB = 11.5;

  /** Las partes no se pudieron leer: se trabaja con la original y se avisa. */
  let mixMissing = $state(false);
  /** Preparando la mezcla elegida. */
  let mixBusy = $state(false);

  /** Lo que tiene que sonar en el editor: la mezcla guardada (con partes), con o sin voz, o la original. */
  async function editorTrackPath(): Promise<string> {
    const audio = song.audio!;
    if (hasParts(song) && !mixMissing) {
      try {
        return (await mixPath(song, songMix(song))) ?? audio.path;
      } catch {
        mixMissing = true;
        return audio.path;
      }
    }
    return voicelessMissing ? audio.path : trackPath(song)!;
  }

  async function ensureTrack(): Promise<boolean> {
    if (!song.audio || liveBusy) return false;
    const path = await editorTrackPath();
    if (player.path === path && player.status === "ready") return true;
    // La otra versión de esta misma canción ya está cargada: se cambia en el mismo punto.
    if (ownTrack && player.status === "ready" && (await player.switchTo(path))) {
      editorPath = path;
      return true;
    }
    let duration = await player.load(path);
    if (duration === null && path !== song.audio.path) {
      if (hasParts(song)) mixMissing = true;
      else voicelessMissing = true;
      duration = await player.load(song.audio.path);
    }
    editorPath = player.path;
    if (duration !== null && player.path === song.audio.path && duration !== song.audio.durationMs) song.audio.durationMs = duration;
    if (duration !== null) player.setTranspose(song.transpose ?? 0);
    return duration !== null;
  }

  // Tonalidad de la pista: la propone la app al escucharla; quien prepara la corrige si no es.
  let keyState = $state<"idle" | "detecting" | "detected" | "failed">("idle");
  /** El texto de las secciones con acordes (ChordPro) o solo la letra (D-036). */
  let chordMode = $state(untrack(() => hasChords(initial.sections)));
  let chordState = $state<"idle" | "detecting" | "done" | "noTiming" | "failed">("idle");
  /** Detectar otra vez reemplaza los acordes escritos: pide un segundo clic. */
  let confirmChords = $state(false);
  let canDetectChords = $derived(song.mode === "track" && !!song.audio && song.order.some((e) => e.timing));

  function setChordMode(on: boolean) {
    chordMode = on;
    drafts = {};
  }

  function textOf(section: SongSection): string {
    return drafts[section.id] ?? (chordMode ? chordText(section) : sectionText(section));
  }

  /** Detecta los acordes de la pista y los pone sobre la letra, en la palabra que suena en cada cambio. */
  async function detectSongChords() {
    if (chordState === "detecting" || !song.audio) return;
    if (!song.order.some((e) => e.timing)) {
      chordState = "noTiming";
      return;
    }
    if (hasChords(song.sections) && !confirmChords) {
      confirmChords = true;
      setTimeout(() => (confirmChords = false), 4000);
      return;
    }
    confirmChords = false;
    if (!(await ensureTrack())) return;
    chordState = "detecting";
    const path = player.path;
    await new Promise((r) => setTimeout(r, 30));
    const audio = await player.mono(ANALYSIS_RATE);
    if (!audio || player.path !== path) {
      chordState = "failed";
      return;
    }
    const segments = detectChords(audio.samples, audio.rate, song.key ?? null);
    const placed = placeChords(snapshot(), segments, song.audio.durationMs);
    song.sections = snapshot().sections.map((section) => ({ ...section, chords: placed.get(section.id) ?? [] }));
    chordMode = true;
    drafts = {};
    chordState = "done";
    changed();
  }
  /** La segunda candidata, a un clic: si falla, casi siempre es esta (la relativa o la dominante). */
  let keyAlternative = $state<MusicalKey | null>(null);
  const KEY_OPTIONS = Array.from({ length: 12 }, (_, tonic) => tonic);

  async function detectTrackKey() {
    if (keyState === "detecting" || !(await ensureTrack())) return;
    keyState = "detecting";
    const path = player.path;
    // Un respiro para que se vea «Escuchando la pista…» antes del cálculo.
    await new Promise((r) => setTimeout(r, 30));
    const audio = await player.mono(ANALYSIS_RATE);
    const guess = audio && player.path === path ? detectKey(audio.samples, audio.rate) : null;
    if (!guess) {
      keyState = "failed";
      return;
    }
    song.key = guess.key;
    keyAlternative = guess.alternative;
    keyState = "detected";
    changed();
  }

  let beatState = $state<"idle" | "detecting" | "detected" | "failed">("idle");
  const PER_BAR = [2, 3, 4, 6, 12];

  async function detectTrackBeat() {
    if (beatState === "detecting" || !(await ensureTrack())) return;
    beatState = "detecting";
    const path = player.path;
    await new Promise((r) => setTimeout(r, 30));
    const audio = await player.mono(ANALYSIS_RATE);
    const found = audio && player.path === path ? detectBeat(audio.samples, audio.rate) : null;
    if (!found) {
      beatState = "failed";
      return;
    }
    song.beat = found;
    beatState = "detected";
    changed();
  }

  function editBeat(next: SongBeat) {
    song.beat = next;
    changed();
  }

  /** El clic sobre la pista del editor, para comprobar el pulso de oído. Se apaga al cerrar. */
  let clickOn = $state(false);
  $effect(() => {
    const ctx = clickOn && ownTrack ? player.audio() : null;
    if (!ctx) return;
    const click = new Click(ctx, ctx.destination, {
      position: () => ({ ms: player.now(), playing: player.playing, rate: player.rate, epoch: player.epoch }),
      beat: () => song.beat ?? null,
    });
    click.start();
    return () => click.stop();
  });
  /** El tiempo que suena (para las luces del compás). */
  let nowBeat = $derived(song.beat && ownTrack ? beatAt(song.beat, player.positionMs) : null);

  function setKey(value: string) {
    song.key = keyFromValue(value);
    keyState = "idle";
    changed();
  }

  /** El tono de la canción: se guarda con ella y, si su pista está cargada, se oye enseguida. */
  function setTone(semitones: number) {
    song.transpose = semitones;
    if (ownTrack) player.setTranspose(semitones);
    changed();
  }

  async function togglePlay() {
    if (await ensureTrack()) player.toggle();
  }

  async function back(seconds: number) {
    if (await ensureTrack()) player.seek(player.now() - seconds * 1000);
  }

  // ---- Letra, secciones y orden ----

  const rowKey = (e: { entry: { id: string }; slide: { id: string } | null }) => `${e.entry.id}-${e.slide?.id ?? "inst"}`;

  /** Lo que tiene letra para sincronizar. */
  let hasLyrics = $derived(song.sections.some((s) => s.slides.some((x) => x.lines.some((l) => l.trim()))));

  /** Lo que dejó «Preparar con la pista»: letra (si no había), tiempos y versión sin voz. Queda para revisar. */
  async function usePrepared(result: PreparedTrack, choice: PrepareChoice) {
    const note = { lyrics: false, noLyrics: false, loops: 0, synced: 0, total: 0, review: 0, voice: false, cleanVoice: result.cleanVoice };
    if (choice.lyrics && !hasLyrics) {
      const { lines, loops } = heardLines(result.segments);
      note.loops = loops;
      const parsed = lines.length ? parseLyrics(lyricsDraft(lines, { verse: t("studio.draft.verse"), chorus: t("studio.draft.chorus") }), newId) : null;
      if (parsed && parsed.sections.length) {
        song.sections = parsed.sections;
        song.order = parsed.order;
        placeCover();
        drafts = {};
        setNext(firstRow());
        note.lyrics = true;
      } else note.noLyrics = true;
    }
    if (choice.sync && hasLyrics) {
      const source = snapshot();
      const rows = expand(source);
      const result2 = alignSlides(rows, heardWords(result.segments), result.onsets);
      song.order = applySync(source, rows, result2.starts).order;
      placeCover();
      reviewRows = new Set(rows.flatMap((e, k) => (result2.doubtful[k] ? [rowKey(e)] : [])));
      Object.assign(note, { synced: result2.synced, total: result2.total, review: reviewRows.size });
      syncOpen = true;
    }
    if (result.stems) {
      note.voice = true;
      await useStems(result.stems);
    }
    prepared = note;
    issues = null;
    changed();
  }

  /** Antes de preparar: la pista del editor deja de sonar (se va a leer entera). */
  function pauseForPrepare() {
    if (ownTrack) player.pause();
  }

  // ---- Las partes y su mezcla (D-031) ----

  /** Recién separada: queda sin voz (para eso se separaba antes) y lo demás normal; se cambia con un clic. */
  async function useStems(stems: Stems) {
    mixMissing = false;
    voicelessMissing = false;
    song.stems = stems;
    song.multitrack = null;
    // Lo que se separó antes de la 0.13 (una sola versión sin voz) ya no hace falta.
    song.instrumental = null;
    song.voiceless = false;
    song.mix = { vocals: "off" };
    changed();
    await playEditorMix();
  }

  /** Cambia la mezcla guardada de la canción; si suena en el editor, se oye enseguida en el mismo punto. */
  async function setMix(part: string, level: Level) {
    song.mix = compact(withLevel(song.mix, part, level));
    changed();
    await playEditorMix();
  }

  async function playEditorMix() {
    if (!ownTrack || !song.audio) return;
    mixBusy = true;
    try {
      const path = await editorTrackPath();
      if (await player.switchTo(path)) editorPath = path;
    } finally {
      mixBusy = false;
    }
  }

  /** Quita las partes (separadas o de la multipista): queda la pista completa. */
  async function dropStems() {
    song.stems = null;
    song.multitrack = null;
    song.mix = null;
    mixMissing = false;
    changed();
    if (ownTrack && song.audio && (await player.switchTo(song.audio.path))) editorPath = song.audio.path;
  }

  let exported = $state<number | null>(null);

  async function exportStems() {
    if (!hasParts(song)) return;
    exported = null;
    try {
      const tracks = exportTracks($state.snapshot(song) as MediaSong);
      exported = await platform.studioExportStems(tracks, song.title.trim() || "EmetPro", t("mix.exportTitle"));
    } catch (e) {
      onerror(toMessage(e));
    }
  }

  // ---- Con voz o sin voz (canciones separadas antes de la 0.13) ----

  async function setVoiceless(voiceless: boolean) {
    song.voiceless = voiceless;
    changed();
    const path = trackPath(song);
    if (ownTrack && path) await player.switchTo(path);
  }

  async function dropInstrumental() {
    const old = song.instrumental?.path;
    song.instrumental = null;
    song.voiceless = false;
    changed();
    if (old && player.path === old && song.audio) await player.switchTo(song.audio.path);
  }

  function applyPaste() {
    const parsed = parseLyrics(pasteText, newId);
    if (parsed.sections.length === 0) return;
    // Los tiempos eran de las apariciones anteriores: se empieza de cero.
    song.sections = parsed.sections;
    song.order = parsed.order;
    placeCover();
    drafts = {};
    pasteOpen = false;
    pasteText = "";
    setNext(firstRow());
    changed();
  }

  function addSection(kind: SectionKind) {
    const section = { id: newId(), kind, label: "", slides: [] };
    song.sections.push(section);
    song.order.push({ id: newId(), section: section.id });
    changed();
  }

  function removeSection(id: string) {
    song.sections = song.sections.filter((s) => s.id !== id);
    song.order = song.order.filter((e) => e.section !== id);
    changed();
  }

  function setText(id: string, text: string) {
    drafts[id] = text;
    const i = song.sections.findIndex((s) => s.id === id);
    if (i < 0) return;
    if (chordMode) {
      // Con acordes: la letra limpia a las diapositivas y los acordes aparte.
      const { plain, chords } = parseChordText(text);
      song.sections[i] = { ...withText(snapshot().sections[i], plain, newId), chords };
    } else song.sections[i] = withText(snapshot().sections[i], text, newId);
    changed();
  }

  function addEntry(sectionId: string) {
    if (!sectionId) return;
    song.order.push({ id: newId(), section: sectionId });
    changed();
  }

  function moveEntry(i: number, by: number) {
    const j = i + by;
    if (j < 0 || j >= song.order.length) return;
    const order = snapshot().order;
    // Los tiempos dicen dónde suena cada aparición en la grabación: se quedan. Con pista, la pista salta para
    // seguir el orden nuevo.
    [order[i], order[j]] = [order[j], order[i]];
    song.order = order;
    changed();
  }

  function removeEntry(i: number) {
    song.order.splice(i, 1);
    changed();
  }

  // ---- Quién canta (D-033): se prepara en el ensayo, aparición por aparición ----

  let newRole = $state("");

  /** Los papeles que se pueden marcar: todos, los fijos y los propios de la canción. */
  function roleChoices(): { id: string; name: string; custom: boolean }[] {
    return [
      { id: ALL, name: t("voice.role.all"), custom: false },
      ...FIXED_ROLES.map((id) => ({ id, name: t(`voice.role.${id}`), custom: false })),
      ...(song.voices ?? []).map((v) => ({ id: v.id, name: v.name, custom: true })),
    ];
  }

  function toggleSinger(i: number, role: string) {
    const entry = song.order[i];
    const now = entry.singers ?? [];
    entry.singers = now.includes(role) ? now.filter((r) => r !== role) : [...now, role];
    changed();
  }

  function addRole() {
    const name = newRole.trim().replace(/\s+/g, " ").slice(0, 40);
    if (!name) return;
    const taken = roleChoices().some((r) => r.name.toLowerCase() === name.toLowerCase());
    if (!taken) song.voices = [...(song.voices ?? []), { id: newId(), name }];
    newRole = "";
    changed();
  }

  function removeRole(id: string) {
    song.voices = (song.voices ?? []).filter((v) => v.id !== id);
    for (const entry of song.order) if (entry.singers?.includes(id)) entry.singers = entry.singers.filter((r) => r !== id);
    changed();
  }

  // ---- Sincronizar: Espacio marca dónde empieza la siguiente diapositiva ----

  let syncBlock = $state<HTMLElement>();

  function toggleSync() {
    syncOpen = !syncOpen;
    // Queda al final de un editor largo: se trae a la vista para marcar viendo las filas.
    if (syncOpen) requestAnimationFrame(() => syncBlock?.scrollIntoView({ block: "start", behavior: "smooth" }));
  }

  /** La primera fila de la sección de la fila k (al marcar por secciones, Espacio marca secciones). */
  function headOf(k: number): number {
    return [...heads].reverse().find((h) => h <= k) ?? 0;
  }

  function setMarkBy(mode: typeof markBy) {
    markBy = mode;
    nextWord = 0;
    if (mode === "sections") setNext(headOf(Math.min(next, expanded.length - 1)));
  }

  /** Reparte con la duración de la pista. Devuelve cuántas repartió. */
  function spread(source: MediaSong): number {
    const { song: out, filled } = distributeSlides(source, song.audio?.durationMs ?? 0);
    song.order = out.order;
    return filled;
  }

  function distribute() {
    const filled = spread(snapshot());
    syncNotice = filled > 0 ? tCount("studio.distributed", filled) : t("studio.nothingToDistribute");
    issues = null;
    dirty = true;
  }

  function mark() {
    if (!ownTrack || next >= expanded.length) return;
    const slide = expanded[next].slide;
    syncNotice = null;
    if (markBy === "sections") {
      const k = headOf(next);
      // Marcar una sección también reparte: las anteriores quedan con su final y esta llega hasta la siguiente.
      spread(markSection(snapshot(), expanded, k, player.now()));
      setNext(heads.find((h) => h > k) ?? expanded.length);
      nextWord = 0;
    } else if (byWord && slide && wordsInSlide(slide.lines) > 0) {
      song.order = markWord(snapshot(), expanded, next, nextWord, player.now()).order;
      nextWord++;
      if (nextWord >= wordsInSlide(slide.lines)) {
        setNext(next + 1);
        nextWord = 0;
      }
    } else {
      song.order = markInSequence(snapshot(), expanded, next, player.now()).order;
      setNext(next + 1);
      nextWord = 0;
    }
    issues = null;
    dirty = true;
  }

  function unmark() {
    if (markBy === "sections") {
      const previous = [...heads].reverse().find((h) => h < next && h >= firstRow());
      if (previous === undefined) return;
      setNext(previous);
      spread(clearEntry(snapshot(), expanded[previous].entryIndex));
      issues = null;
      dirty = true;
      return;
    }
    // Por palabra, a mitad de una diapositiva: se borran sus palabras para marcarla otra vez desde la primera.
    if (byWord && nextWord > 0) {
      song.order = clearWords(snapshot(), expanded, next).order;
      nextWord = 0;
      issues = null;
      dirty = true;
      return;
    }
    if (next <= firstRow()) return;
    const k = next - 1;
    setNext(k);
    song.order = clearStart(snapshot(), expanded, k).order;
    issues = null;
    dirty = true;
  }

  async function goRow(k: number) {
    setNext(markBy === "sections" ? headOf(k) : k);
    nextWord = 0;
    const start = starts[k];
    if (start !== null && (await ensureTrack())) player.seek(start);
    preview(k);
  }

  async function seekTo(ms: number) {
    if (await ensureTrack()) player.seek(ms);
  }

  function nudge(k: number, ms: number) {
    const start = starts[k];
    if (start === null) return;
    song.order = markStart(snapshot(), expanded, k, start + ms).order;
    issues = null;
    dirty = true;
  }

  function isTyping(el: EventTarget | null): boolean {
    return el instanceof HTMLElement && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
  }

  function onKeydown(event: KeyboardEvent) {
    if (!syncOpen || isTyping(event.target)) return;
    if (event.key === " ") {
      event.preventDefault();
      if (player.playing) mark();
      else togglePlay();
    } else if (event.key === "Backspace") {
      event.preventDefault();
      unmark();
    }
  }

  /** Espacio pulsa el botón con el foco al soltarse: mientras se sincroniza, Espacio solo marca. */
  function onKeyup(event: KeyboardEvent) {
    if (syncOpen && event.key === " " && !isTyping(event.target)) event.preventDefault();
  }

  // ---- Guardar ----

  /** El resultado queda al final de un editor largo: se trae a la vista, como al no poder guardar. */
  async function validate() {
    try {
      issues = await platform.studioValidate(snapshot());
      requestAnimationFrame(() => issuesBox?.scrollIntoView({ block: "center", behavior: "smooth" }));
    } catch (e) {
      onerror(toMessage(e));
    }
  }

  /** Quita solo las marcas con errores y vuelve a revisar: el resto de la sincronización se conserva. */
  async function dropTroubled() {
    if (!issues) return;
    song.order = dropTroubledTimings(snapshot(), issues).order;
    dirty = true;
    await validate();
  }

  async function save() {
    if (saving) return;
    saving = true;
    try {
      // Sin letra: se guarda con una diapositiva con su título (se ve en el editor si no se pudo guardar).
      const ready = withTitleSlide(snapshot());
      const outcome = await saveStudioSong(ready);
      issues = outcome.issues;
      song.sections = ready.sections;
      song.order = ready.order;
      if (outcome.saved) {
        dirty = false;
        close(ready);
      } else {
        // No se guardó: que se vea por qué.
        requestAnimationFrame(() => issuesBox?.scrollIntoView({ block: "center", behavior: "smooth" }));
      }
    } catch (e) {
      onerror(toMessage(e));
    } finally {
      saving = false;
    }
  }

  function cancel() {
    if (dirty && !confirmDiscard) {
      confirmDiscard = true;
      return;
    }
    close(null);
  }

  function close(saved: MediaSong | null) {
    // La pista del editor se para; la de la canción en pantalla sigue sonando.
    const live = onScreen.song;
    const liveTrack = live !== null && player.path === onScreen.path;
    if (ownTrack && !liveTrack) player.pause();
    // La canción en pantalla sigue a su velocidad: la real o, en ensayo, la de práctica (D-040).
    player.setRate(liveTrack ? practiceRate(rehearsing()) : 1);
    // Fuera del editor, el tono es el de la canción en pantalla (si es esta pista) o el original.
    if (ownTrack) player.setTranspose(liveTrack ? (live?.transpose ?? 0) : 0);
    onclose(saved);
  }
</script>

<svelte:window onkeydown={onKeydown} onkeyup={onKeyup} />

<form class="editor" onsubmit={(e) => { e.preventDefault(); save(); }}>
  <div class="pair area-head">
    <label class="field-row">
      <span class="label">{t("studio.title")}</span>
      <!-- svelte-ignore a11y_autofocus -->
      <input class="field" bind:value={song.title} oninput={changed} autofocus={!song.title} />
    </label>
    <label class="field-row">
      <span class="label">{t("studio.artist")}</span>
      <input class="field" bind:value={song.artist} oninput={changed} />
    </label>
  </div>

  <!-- Izquierda: lo de la pista, en tarjetas con la etiqueta a la izquierda y el control a la derecha. -->
  <div class="col area-track">
  <section class="box">
    <h3>{t("studio.track")}</h3>
    <div class="kv">
      <span class="label">{t("studio.mode")}</span>
      <div class="segmented" role="group" aria-label={t("studio.mode")}>
        <button type="button" aria-pressed={song.mode === "track"} onclick={() => ((song.mode = "track"), changed())}>{t("studio.mode.track")}</button>
        <button type="button" aria-pressed={song.mode === "live"} onclick={() => ((song.mode = "live"), (syncOpen = false), changed())}>{t("studio.mode.live")}</button>
      </div>
      <span></span>
      <p class="muted small">{t(song.mode === "track" ? "studio.mode.trackHint" : "studio.mode.liveHint")}</p>
      <span class="label">{t("studio.trackFile")}</span>
      <div class="row">
        {#if song.audio}
          <span class="name" title={song.audio.name}>{song.audio.name}</span>
          <span class="muted small">{formatTime(song.audio.durationMs)}</span>
        {:else}
          <span class="muted small">{t("studio.noTrack")}</span>
        {/if}
        <button type="button" class="btn small-btn" onclick={pickAudio} disabled={liveBusy || picking}>{t(song.audio ? "studio.changeTrack" : "studio.pickTrack")}</button>
      </div>
      {#if song.audio && song.mode === "live"}<span></span><p class="muted small">{t("studio.trackKept")}</p>{/if}
    </div>
    {#if picking}<p class="muted small" role="status">{t("studio.preparingTrack")}</p>{/if}
    <MultitrackImport title={song.title} hasTrack={!!song.audio} disabled={liveBusy || picking} prepare={pauseForPrepare} onimported={useMultitrack} />
    {#if liveBusy}<p class="muted small">{t("studio.liveBusy")}</p>{/if}
    {#if song.audio}
      <TrackAssistant audio={song.audio} title={song.title} {hasLyrics} hasStems={hasParts(song)} multitrack={!!song.multitrack} disabled={liveBusy} prepare={pauseForPrepare} onprepared={usePrepared} />
      {#if prepared}
        <div class="prepared" role="status">
          {#if prepared.lyrics}<p class="small">{t("prepare.lyricsDone")}</p>{/if}
          {#if prepared.noLyrics}<p class="small">{t("whisper.nothing")}</p>{/if}
          {#if prepared.loops > 0}<p class="small">{t("whisper.loops", { count: prepared.loops })}</p>{/if}
          {#if prepared.total > 0}
            <p class="small">{t(prepared.review > 0 ? "prepare.syncedReview" : "prepare.synced", { synced: prepared.synced, total: prepared.total, review: prepared.review })}{#if !prepared.cleanVoice} {t("prepare.syncedMix")}{/if}</p>
          {/if}
          {#if prepared.voice}<p class="small">{t("separator.ready")}</p>{/if}
          {#if prepared.lyrics || prepared.total > 0}<p class="small">{t("prepare.rights")}</p>{/if}
          <div class="row end"><button type="button" class="btn ghost small-btn" onclick={() => (prepared = null)}>{t("prepare.understood")}</button></div>
        </div>
      {/if}
    {/if}
  </section>
    {#if song.audio}
      <section class="box">
        <h3>{t("studio.keyAndTone")}</h3>
        <div class="kv">
          <span class="label">{t("studio.key")}</span>
          <div class="row">
          <select class="field compact key-select" value={keyValue(song.key)} onchange={(e) => setKey(e.currentTarget.value)} disabled={liveBusy || keyState === "detecting"} aria-label={t("studio.key")}>
            <option value="">{t("studio.key.unknown")}</option>
            <optgroup label={t("studio.key.majors")}>
              {#each KEY_OPTIONS as tonic (tonic)}<option value={keyValue({ tonic, minor: false })}>{keyLabel({ tonic, minor: false })}</option>{/each}
            </optgroup>
            <optgroup label={t("studio.key.minors")}>
              {#each KEY_OPTIONS as tonic (tonic)}<option value={keyValue({ tonic, minor: true })}>{keyLabel({ tonic, minor: true })}</option>{/each}
            </optgroup>
          </select>
          <button type="button" class="btn small-btn" onclick={detectTrackKey} disabled={liveBusy || keyState === "detecting"}>
            {keyState === "detecting" ? t("studio.key.detecting") : t("studio.key.detect")}
          </button>
          </div>
          <span class="label" title={t("studio.tone.hint")}>{t("studio.tone")}</span>
          <ToneControl bare value={song.transpose ?? 0} songKey={song.key} onchange={setTone} disabled={liveBusy} />
        </div>
      {#if keyState === "detected"}
        <p class="muted small key-note" role="status">
          {t("studio.key.detected")}
          {#if keyAlternative}
            <button type="button" class="btn ghost small-btn" onclick={() => setKey(keyValue(keyAlternative))}>{t("studio.key.orMaybe", { key: keyLabel(keyAlternative) })}</button>
          {/if}
        </p>
      {/if}
      {#if keyState === "failed"}<p class="small warn" role="status">{t("studio.key.failed")}</p>{/if}
      </section>
      <section class="box">
        <h3>{t("beat.title")}</h3>
        <div class="kv">
          <span class="label">{t("beat.tempo")}</span>
          <div class="row">
            {#if song.beat}
              <span class="bpm">{t("beat.bpm", { n: Math.round(bpmOf(song.beat) ?? 0) })}</span>
              <button type="button" class="btn ghost small-btn" title={t("beat.halfHint")} onclick={() => editBeat(halfTime(song.beat!))} disabled={liveBusy}>{t("beat.half")}</button>
              <button type="button" class="btn ghost small-btn" title={t("beat.doubleHint")} onclick={() => editBeat(doubleTime(song.beat!))} disabled={liveBusy}>{t("beat.double")}</button>
            {:else}
              <span class="muted small">{t("beat.none")}</span>
            {/if}
            <button type="button" class="btn small-btn" onclick={detectTrackBeat} disabled={liveBusy || beatState === "detecting"}>
              {beatState === "detecting" ? t("beat.detecting") : t("beat.detect")}
            </button>
          </div>
          {#if song.beat}
            <span class="label">{t("beat.perBar")}</span>
            <div class="row">
              <select class="field compact" value={song.beat.perBar} onchange={(e) => editBeat(withPerBar(song.beat!, +e.currentTarget.value))} disabled={liveBusy} aria-label={t("beat.perBar")}>
                {#each PER_BAR as n (n)}<option value={n}>{t("beat.perBarValue", { n })}</option>{/each}
              </select>
              <span class="muted small">{t("beat.one")}</span>
              <button type="button" class="btn ghost small-btn" title={t("beat.earlier")} aria-label={t("beat.earlier")} onclick={() => editBeat(shiftDownbeat(song.beat!, -1))} disabled={liveBusy}>←</button>
              <button type="button" class="btn ghost small-btn" title={t("beat.later")} aria-label={t("beat.later")} onclick={() => editBeat(shiftDownbeat(song.beat!, 1))} disabled={liveBusy}>→</button>
            </div>
            <span class="label">{t("beat.listen")}</span>
            <div class="row">
              <button type="button" class="btn small-btn" onclick={togglePlay} disabled={liveBusy}>{player.playing && ownTrack ? t("beat.pause") : t("beat.play")}</button>
              <button type="button" class="btn ghost small-btn" aria-pressed={clickOn} onclick={() => (clickOn = !clickOn)} disabled={liveBusy}>{t("beat.click")}</button>
              <span class="beat-lights" aria-hidden="true">
                {#each Array.from({ length: song.beat.perBar }, (_, i) => i + 1) as n (n)}
                  <span class:one={n === 1} class:on={player.playing && nowBeat?.inBar === n}></span>
                {/each}
              </span>
            </div>
          {/if}
        </div>
        {#if beatState === "detected"}<p class="muted small" role="status">{t("beat.detected")}</p>{/if}
        {#if beatState === "failed"}<p class="small warn" role="status">{t("beat.failed")}</p>{/if}
      </section>
      {#if hasParts(song) || song.instrumental}
      <section class="box">
      {#if voicelessMissing && song.instrumental}<p class="warn small" role="status">{t("separator.missingEditor")}</p>{/if}
      {#if mixMissing && hasParts(song)}<p class="warn small" role="status">{t(song.multitrack ? "multitrack.missingEditor" : "mix.missingEditor")}</p>{/if}
      {#if hasParts(song)}
          <h3>{t(song.multitrack ? "multitrack.mixTitle" : "mix.title")}</h3>
          {#if !song.multitrack && compensationOf(song).offDb >= ALMOST_ONLY_VOICE_DB}
            <!-- Sin la voz casi no queda música: suele ser una pista que ya era solo voz (o una parte ya separada). -->
            <p class="warn small" role="status">{t("mix.onlyVoice")}</p>
          {/if}
          <Mixer mix={song.mix ?? null} parts={songParts(song)} disabled={liveBusy || mixMissing} busy={mixBusy} onchange={setMix} />
          <p class="muted small">{t(song.multitrack ? "multitrack.mixHint" : "mix.hint")}</p>
          {#if song.multitrack && (song.multitrack.click || song.multitrack.guide)}
            <p class="muted small">{t("multitrack.kept", { tracks: [song.multitrack.click && t("multitrack.roleName.click"), song.multitrack.guide && t("multitrack.roleName.guide")].filter(Boolean).join(" · ") })}</p>
          {/if}
          <div class="mix-actions">
            <button type="button" class="btn ghost small-btn" onclick={exportStems} disabled={liveBusy || mixMissing}>{t("mix.export")}</button>
            <button type="button" class="btn ghost small-btn" onclick={dropStems} disabled={liveBusy}>{t(song.multitrack ? "multitrack.remove" : "mix.remove")}</button>
            {#if exported !== null}<span class="muted small" role="status">{t("mix.exported", { n: exported })}</span>{/if}
          </div>
      {:else if song.instrumental}
        <VoiceRemover voiceless={!!song.voiceless} disabled={liveBusy} onvoice={setVoiceless} onremove={dropInstrumental} />
      {/if}
      </section>
      {/if}
    {/if}
    <section class="box">
      <h3>{t("studio.referenceAndBg")}</h3>
      <div class="row">
        <input class="field compact grow" type="url" bind:value={song.reference} oninput={() => (issues = null)} placeholder="https://www.youtube.com/watch?v=…" aria-label={t("studio.reference")} title={t("studio.referenceHint")} />
        <button type="button" class="btn small-btn" onclick={openReference} disabled={!/^https?:\/\/\S{4,}$/i.test(song.reference.trim())}>{t("studio.openReference")}</button>
      </div>
      <BackgroundField compact value={song.background} inherit={t("studio.bg.inheritGeneral")} onchange={(path) => ((song.background = path), changed())} {onerror} />
    </section>
  </div>

  <!-- Derecha: el orden (corto) arriba y la letra debajo. -->
  <div class="col area-text">
  <section class="box">
    <h3>{t("studio.order")}</h3>
    <p class="muted small">{t("studio.orderHint")}</p>
    <ol class="order">
      {#each song.order as entry, i (entry.id)}
        {@const section = sectionOf(song, entry.section)}
        <li class="chip">
          <span class="chip-name">{section ? sectionName(song, section) : "?"}</span>
          <button type="button" class="mini" onclick={() => moveEntry(i, -1)} disabled={i === 0} aria-label={t("studio.moveEarlier")}>◀</button>
          <button type="button" class="mini" onclick={() => moveEntry(i, 1)} disabled={i === song.order.length - 1} aria-label={t("studio.moveLater")}>▶</button>
          <button type="button" class="mini" onclick={() => removeEntry(i)} aria-label={t("studio.removeFromOrder")}>✕</button>
        </li>
      {/each}
      {#if song.sections.length > 0}
        <li>
          <select class="field compact" value="" aria-label={t("studio.addToOrder")} onchange={(e) => { addEntry(e.currentTarget.value); e.currentTarget.value = ""; }}>
            <option value="" disabled>{t("studio.addToOrder")}</option>
            {#each song.sections as section (section.id)}<option value={section.id}>{sectionName(song, section)}</option>{/each}
          </select>
        </li>
      {/if}
    </ol>
  </section>

  <section class="box">
    <div class="row">
      <h3>{t("studio.sections")}</h3>
      <div class="segmented" role="group" aria-label={t("chords.view")}>
        <button type="button" aria-pressed={!chordMode} onclick={() => setChordMode(false)}>{t("chords.lyricsOnly")}</button>
        <button type="button" aria-pressed={chordMode} onclick={() => setChordMode(true)}>{t("chords.withChords")}</button>
      </div>
      <button type="button" class="btn ghost small-btn" onclick={() => (pasteOpen = !pasteOpen)}>{t("studio.pasteLyrics")}</button>
    </div>
    {#if chordMode}
      <div class="row chord-bar">
        <p class="muted small grow">{t("chords.hint")}</p>
        {#if song.mode === "track" && song.audio}
          <button type="button" class="btn small-btn" class:danger={confirmChords} onclick={detectSongChords} disabled={liveBusy || chordState === "detecting" || !canDetectChords} title={canDetectChords ? t("chords.detectHint") : t("chords.noTiming")}>
            {chordState === "detecting" ? t("chords.detecting") : confirmChords ? t("chords.detectReplace") : t("chords.detect")}
          </button>
        {/if}
      </div>
      {#if chordState === "done"}<p class="notice small" role="status">{t("chords.detected")}</p>{/if}
      {#if chordState === "noTiming"}<p class="warn small" role="status">{t("chords.noTiming")}</p>{/if}
      {#if chordState === "failed"}<p class="warn small" role="status">{t("chords.failed")}</p>{/if}
    {/if}
    {#if pasteOpen}
      <div class="paste">
        <textarea class="field" rows="10" bind:value={pasteText} placeholder={t("studio.pastePlaceholder")}></textarea>
        <p class="muted small">{t("studio.pasteHint")}</p>
        <div class="row end">
          {#if song.sections.length > 0}<span class="muted small">{t("studio.pasteReplaces")}</span>{/if}
          <button type="button" class="btn" onclick={() => (pasteOpen = false)}>{t("studio.cancel")}</button>
          <button type="button" class="btn primary" onclick={applyPaste} disabled={!pasteText.trim()}>{t("studio.pasteApply")}</button>
        </div>
      </div>
    {/if}
    {#each song.sections as section (section.id)}
      <div class="section-card">
        <div class="row">
          <select class="field compact" value={section.kind} aria-label={t("studio.sectionKind")} onchange={(e) => ((section.kind = e.currentTarget.value as SectionKind), changed())}>
            {#each SECTION_KINDS as kind (kind)}<option value={kind}>{kindName(kind)}</option>{/each}
          </select>
          <input class="field compact grow" bind:value={section.label} oninput={changed} placeholder={sectionName(song, { ...section, label: "" })} aria-label={t("studio.sectionLabel")} />
          <span class="muted small">{section.slides.length === 0 ? t("studio.instrumental") : tCount("text.count", section.slides.length)}</span>
          <!-- El fondo propio de la sección casi nunca se usa: escondido hasta que se pide o ya hay uno. -->
          <button type="button" class="link-btn" class:on={!!section.background} aria-expanded={!!section.background || bgOpen.includes(section.id)} onclick={() => (bgOpen = bgOpen.includes(section.id) ? bgOpen.filter((x) => x !== section.id) : [...bgOpen, section.id])}>{t("studio.bg.label")}</button>
          <button type="button" class="icon-btn" onclick={() => removeSection(section.id)} aria-label={t("studio.removeSection")} title={t("studio.removeSection")}>✕</button>
        </div>
        {#if section.background || bgOpen.includes(section.id)}
          <BackgroundField compact value={section.background} inherit={t("studio.bg.inheritSong")} onchange={(path) => ((section.background = path), changed())} {onerror} />
        {/if}
        <textarea class="field" class:chords={chordMode} rows={Math.min(14, Math.max(2, textOf(section).split("\n").length + 1))} value={textOf(section)} oninput={(e) => setText(section.id, e.currentTarget.value)} placeholder={t("studio.sectionPlaceholder")} aria-label={sectionName(song, section)}></textarea>
      </div>
    {/each}
    <div class="row">
      <select class="field compact" value="" aria-label={t("studio.addSection")} onchange={(e) => { addSection(e.currentTarget.value as SectionKind); e.currentTarget.value = ""; }}>
        <option value="" disabled>{t("studio.addSection")}</option>
        {#each SECTION_KINDS as kind (kind)}<option value={kind}>{kindName(kind)}</option>{/each}
      </select>
    </div>
  </section>
  </div>

  {#if song.mode === "track" && song.order.length > 0}
    <!-- Quién canta (D-033): se prepara en el ensayo. El cantante ve en su teléfono cuándo entra, y la voz de la
         pista se quita solo donde canta alguien en vivo. -->
    <section class="box area-singers">
      <h3>{t("singers.title")}</h3>
      <p class="muted small">{t("singers.hint")}</p>
      <ol class="singers">
        {#each song.order as entry, i (entry.id)}
          {@const section = sectionOf(song, entry.section)}
          <li>
            <span class="singers-name">{i + 1}. {section ? sectionName(song, section) : "?"}</span>
            <div class="singers-roles" role="group" aria-label={t("singers.who", { section: section ? sectionName(song, section) : "?" })}>
              {#each roleChoices() as role (role.id)}
                <button type="button" class="role" aria-pressed={entry.singers?.includes(role.id) ?? false} onclick={() => toggleSinger(i, role.id)}>{role.name}</button>
              {/each}
            </div>
          </li>
        {/each}
      </ol>
      <div class="row">
        {#each song.voices ?? [] as role (role.id)}
          <span class="chip"><span class="chip-name">{role.name}</span><button type="button" class="mini" onclick={() => removeRole(role.id)} aria-label={t("singers.remove", { name: role.name })}>✕</button></span>
        {/each}
        <input class="field compact" bind:value={newRole} maxlength={40} placeholder={t("singers.newRole")} aria-label={t("singers.newRole")} onkeydown={(e) => e.key === "Enter" && (e.preventDefault(), addRole())} />
        <button type="button" class="btn" onclick={addRole} disabled={!newRole.trim()}>{t("singers.add")}</button>
      </div>
    </section>
  {/if}

  {#if song.mode === "track" && song.audio}
    <section class="box area-sync" bind:this={syncBlock}>
      <div class="row">
        <h3>{t("studio.sync")}</h3>
        <button type="button" class="btn ghost small-btn" onclick={toggleSync} aria-expanded={syncOpen}>{t(syncOpen ? "studio.syncClose" : "studio.syncOpen")}</button>
      </div>
      {#if syncOpen}
        <div class="row">
          <span class="label">{t("studio.markBy")}</span>
          <div class="segmented" role="group">
            <button type="button" aria-pressed={markBy === "sections"} onclick={() => setMarkBy("sections")}>{t("studio.markBy.sections")}</button>
            <button type="button" aria-pressed={markBy === "slides"} onclick={() => setMarkBy("slides")}>{t("studio.markBy.slides")}</button>
            <button type="button" aria-pressed={markBy === "words"} onclick={() => setMarkBy("words")}>{t("studio.markBy.words")}</button>
          </div>
          <span class="label">{t("studio.speed")}</span>
          <div class="segmented" role="group" title={t("studio.speedHint")}>
            {#each RATES as rate (rate)}
              <button type="button" aria-pressed={player.rate === rate} onclick={() => player.setRate(rate)}>{Math.round(rate * 100)} %</button>
            {/each}
          </div>
        </div>
        <p class="muted small">{t(markBy === "words" ? "studio.syncHintWords" : markBy === "sections" ? "studio.syncHintSections" : "studio.syncHint")}</p>
        <Waveform {peaks} durationMs={song.audio.durationMs} positionMs={ownTrack ? player.positionMs : 0} {marks} onseek={seekTo} />
        <div class="row transport">
          <button type="button" class="btn primary" onclick={togglePlay} disabled={liveBusy || (ownTrack && player.status === "loading")}>
            {ownTrack && player.playing ? `⏸ ${t("studio.pause")}` : `▶ ${t("studio.play")}`}
          </button>
          <button type="button" class="btn" onclick={() => back(5)} disabled={liveBusy}>{t("studio.back5")}</button>
          <span class="time">{ownTrack ? formatTime(player.positionMs) : formatTime(0)} / {formatTime(song.audio.durationMs)}</span>
          <button type="button" class="btn" onclick={mark} disabled={!ownTrack || next >= expanded.length}>{t("studio.markNext")}</button>
          <button type="button" class="btn ghost" onclick={unmark} disabled={next === 0}>{t("studio.unmark")}</button>
          {#if markBy !== "words"}
            <button type="button" class="btn ghost" onclick={distribute} title={t("studio.distributeHint")}>{t("studio.distribute")}</button>
          {/if}
        </div>
        {#if syncNotice}<p class="notice small" role="status">{syncNotice}</p>{/if}
        <ol class="rows">
          {#each expanded as e, k (`${e.entry.id}-${e.slide?.id ?? "inst"}`)}
            <li class:playing={playingRow === k} class:next={next === k}>
              <button type="button" class="row-main" onclick={() => goRow(k)}>
                <span class="when" class:auto={autoRows[k]} title={autoRows[k] ? t("studio.autoTime") : undefined}>{starts[k] === null ? "—" : formatTime(starts[k]!)}</span>
                <span class="what">
                  <strong>{sectionName(song, e.section)}</strong>
                  {#if rowTimes[k] > 1}<span class="times">{t("studio.occurrence", { n: rowTimes[k] })}</span>{/if}
                  {#if byWord && next === k && e.slide}
                    <!-- La letra entera, con la palabra que toca marcar destacada. -->
                    <span class="words">{#each e.slide.lines.join(" ").split(/\s+/).filter(Boolean) as w, wi (wi)}<span class:target={wi === nextWord} class:done={wi < nextWord}>{w}</span>{" "}{/each}</span>
                  {:else}
                    <span class="muted">{e.slide ? slideText(e.slide).split("\n")[0] : t("studio.instrumental")}</span>
                  {/if}
                </span>
                {#if e.slide && timedWords[k] > 0}<span class="badge-words" title={t("studio.wordsTimed")}>{timedWords[k]}/{wordsInSlide(e.slide.lines)}</span>{/if}
                {#if autoRows[k] && reviewRows.has(rowKey(e))}<span class="review" title={t("prepare.reviewHint")}>{t("prepare.review")}</span>{/if}
                {#if next === k}<span class="tag">{t("studio.nextTag")}</span>{/if}
              </button>
              <button type="button" class="mini" onclick={() => nudge(k, -100)} disabled={starts[k] === null} aria-label={t("studio.earlier")}>−0,1</button>
              <button type="button" class="mini" onclick={() => nudge(k, 100)} disabled={starts[k] === null} aria-label={t("studio.later")}>+0,1</button>
            </li>
          {/each}
        </ol>
      {/if}
    </section>
  {/if}

  <details class="box area-rights">
    <summary class="label">{t("studio.rights")}</summary>
    <p class="muted small">{t("studio.rightsHint")}</p>
    <div class="pair">
      <label class="field-row"><span class="label">{t("studio.rights.composition")}</span><input class="field" bind:value={song.rights.composition} /></label>
      <label class="field-row"><span class="label">{t("studio.rights.lyrics")}</span><input class="field" bind:value={song.rights.lyrics} /></label>
      <label class="field-row"><span class="label">{t("studio.rights.recording")}</span><input class="field" bind:value={song.rights.recording} /></label>
      <label class="field-row"><span class="label">{t("studio.rights.license")}</span><input class="field" bind:value={song.rights.license} /></label>
    </div>
    <label class="field-row"><span class="label">{t("studio.rights.notes")}</span><input class="field" bind:value={song.rights.notes} /></label>
  </details>

  {#if issues}
    <div class="issues area-issues" role="status" bind:this={issuesBox}>
      {#if issues.length === 0}
        <p class="ok">✓ {t("studio.valid")}</p>
      {:else}
        <p class="small">{errors.length > 0 ? t("studio.hasErrors") : t("studio.onlyWarnings")}</p>
        {#if hasTroubledTimings(issues)}
          <button type="button" class="btn" onclick={dropTroubled}>{t("studio.dropTroubled")}</button>
        {/if}
        <ul>
          {#each issues as issue, i (i)}
            <li class={issue.severity}>
              <span class="sev">{issue.severity === "error" ? t("studio.error") : t("studio.warning")}</span>
              {issueText(issue.code)}
              {#if issuePlace(song, issue)}<span class="muted"> · {issuePlace(song, issue)}</span>{/if}
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}

  <!-- Guardar siempre a mano: fijo abajo mientras se desplaza el editor. -->
  <div class="row end actions area-actions">
    {#if confirmDiscard}<span class="small discard">{t("studio.discardConfirm")}</span>{/if}
    <button type="button" class="btn ghost" class:danger={confirmDiscard} onclick={cancel}>{t(confirmDiscard ? "studio.discard" : "studio.cancel")}</button>
    <button type="button" class="btn" onclick={validate}>{t("studio.validate")}</button>
    <button type="submit" class="btn primary" disabled={saving}>{t("studio.save")}</button>
  </div>
</form>

<style>
  .editor { display: flex; flex-direction: column; gap: 14px; }
  /* La sombra del color del panel tapa el margen de abajo: lo que se desplaza no asoma por debajo de la barra. */
  .actions { position: sticky; bottom: 0; z-index: 3; padding: 8px 0; background: var(--surface); border-top: 1px solid var(--border); box-shadow: 0 var(--pad) 0 0 var(--surface); }
  /* Con el editor a todo el ancho (D-034): a la izquierda la pista, el tono y la mezcla; a la derecha la letra y el
     orden; la sincronización y lo demás debajo, a lo ancho. */
  @container studio (min-width: 900px) {
    .editor {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr);
      grid-template-areas: "head head" "track text" "singers singers" "sync sync" "rights rights" "issues issues" "actions actions";
      gap: 14px 18px;
      align-items: start;
    }
    .area-head { grid-area: head; }
    .area-track { grid-area: track; }
    .area-text { grid-area: text; }
    .area-singers { grid-area: singers; }
    .area-sync { grid-area: sync; }
    .area-rights { grid-area: rights; }
    .area-issues { grid-area: issues; }
    .area-actions { grid-area: actions; }
  }
  .col { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
  /* Cada grupo en su tarjeta, con el título arriba: se ve qué va con qué. */
  .box { display: flex; flex-direction: column; gap: 10px; margin: 0; padding: 12px var(--pad, 12px); min-width: 0; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); }
  .box > p, .box p.small { margin: 0; }
  /* Etiqueta a la izquierda, control a la derecha, todas alineadas. */
  .bpm { font-weight: 650; font-variant-numeric: tabular-nums; }
  .beat-lights { display: inline-flex; gap: 6px; margin-left: 4px; }
  .beat-lights > span { width: 12px; height: 12px; border-radius: 50%; border: 1.5px solid var(--muted); }
  .beat-lights > span.one { border-color: var(--accent); }
  .beat-lights > span.on { background: var(--text); border-color: var(--text); }
  .beat-lights > span.one.on { background: var(--accent); border-color: var(--accent); }
  .btn[aria-pressed="true"] { color: var(--accent); border-color: var(--accent); }
  .kv { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 8px 14px; align-items: center; }
  .kv > p { margin: -4px 0 0; }
  .kv > .segmented { justify-self: start; }
  /* El contenido cerrado de <details> ocupa hueco en un flex: aquí va en bloque. */
  details.box { display: block; }
  details.box > :global(* + *) { margin-top: 10px; }
  details.box > summary { font-size: 14px; font-weight: 700; color: var(--text); }
  .link-btn { flex: none; min-height: 32px; padding: 0 8px; font: inherit; font-size: 13px; color: var(--muted); background: none; border: 0; border-radius: 6px; cursor: pointer; }
  .link-btn:hover { color: var(--text); background: var(--surface); }
  .link-btn.on { color: var(--accent); font-weight: 650; }
  .block { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; border: 0; min-width: 0; }
  h3 { margin: 0; font-size: 14px; font-weight: 700; flex: 1; }
  .label { font-size: 13px; font-weight: 600; color: var(--muted); }
  .field-row { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .key-select { width: auto; min-width: 13em; }
  .prepared { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-radius: 8px; background: var(--warn-bg); color: var(--warn-text); }
  .prepared p { margin: 0; }
  .review { flex: none; font-size: 11px; font-weight: 750; padding: 1px 6px; border-radius: 5px; background: var(--warn-bg); color: var(--warn-text); }
  .key-note { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; }
  .key-note .small-btn { min-height: 32px; padding: 0 10px; font-size: 13px; }
  .warn { color: var(--warn-text, var(--live)); }
  .row.end { justify-content: flex-end; }
  .grow { flex: 1; min-width: 8em; }
  .name { max-width: 16em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
  .field.compact { width: auto; min-height: 36px; padding: 4px 8px; }
  .small-btn { min-height: 34px; padding: 0 10px; font-size: 13px; }
  .mix-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  textarea { resize: vertical; font-size: 15px; line-height: 1.45; }
  .paste { display: flex; flex-direction: column; gap: 6px; }
  /* Con acordes, letra monoespaciada: los cifrados pegados con los acordes encima quedan en su columna. */
  textarea.chords { font-family: ui-monospace, "DejaVu Sans Mono", monospace; font-size: 14px; }
  .chord-bar { flex-wrap: nowrap; }
  .section-card { display: flex; flex-direction: column; gap: 6px; padding: 8px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-2); }
  .order li:not(.chip) { display: flex; }
  .icon-btn { min-width: 36px; min-height: 36px; font: inherit; color: var(--muted); background: transparent; border: 0; border-radius: 8px; cursor: pointer; }
  .icon-btn:hover { color: var(--live); background: var(--live-soft); }
  .order { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
  .chip { display: flex; align-items: center; gap: 2px; padding: 2px 4px 2px 10px; border: 1px solid var(--border); border-radius: 999px; background: var(--surface-2); }
  .chip-name { font-weight: 600; font-size: 14px; margin-right: 4px; }
  .singers { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
  .singers li { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; }
  .singers-name { min-width: 9em; font-weight: 600; font-size: 14px; }
  .singers-roles { display: flex; flex-wrap: wrap; gap: 4px; }
  .role { min-height: 30px; padding: 0 10px; font: inherit; font-size: 13px; color: var(--text); background: var(--surface-2); border: 1px solid var(--border); border-radius: 999px; cursor: pointer; }
  .role[aria-pressed="true"] { border-color: var(--accent); background: var(--accent-soft); font-weight: 700; }
  .mini { min-width: 30px; min-height: 30px; font: inherit; font-size: 12px; color: var(--text); background: transparent; border: 0; border-radius: 6px; cursor: pointer; }
  .mini:hover:not(:disabled) { background: var(--surface); }
  .mini:disabled { opacity: 0.35; cursor: default; }
  .transport .time { font-variant-numeric: tabular-nums; }
  .rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; max-height: 360px; overflow-y: auto; }
  .rows li { display: flex; align-items: center; gap: 2px; border: 2px solid transparent; border-radius: 8px; }
  .rows li.next { border-color: var(--accent); }
  .rows li.playing { background: var(--live-soft); }
  .row-main { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; min-height: 40px; padding: 4px 8px; font: inherit; text-align: left; color: var(--text); background: transparent; border: 0; cursor: pointer; }
  .when.auto { font-style: italic; opacity: 0.7; }
  .notice { margin: 0; color: var(--accent); font-weight: 600; }
  .when { flex: none; width: 5em; font-variant-numeric: tabular-nums; color: var(--muted); }
  .what { flex: 1; min-width: 0; display: flex; gap: 8px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .what .muted { overflow: hidden; text-overflow: ellipsis; }
  .words { white-space: normal; line-height: 1.5; }
  .words .done { color: var(--muted); }
  .words .target { font-weight: 800; text-decoration: underline; text-decoration-color: var(--accent); text-decoration-thickness: 3px; }
  .badge-words { flex: none; font-size: 12px; font-variant-numeric: tabular-nums; color: var(--muted); }
  .times { flex: none; font-size: 12px; font-weight: 700; color: var(--muted); }
  .tag { flex: none; font-size: 12px; font-weight: 700; padding: 1px 6px; border-radius: 5px; background: var(--accent-soft); color: var(--accent); }
  .issues { padding: 8px 10px; border-radius: 8px; background: var(--surface-2); }
  .issues ul { margin: 4px 0 0; padding-left: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; font-size: 14px; }
  .sev { font-weight: 700; margin-right: 6px; }
  .issues li.error .sev { color: var(--live); }
  .issues li.warning .sev { color: var(--warn-text, var(--muted)); }
  .ok { margin: 0; color: var(--ok, var(--accent)); font-weight: 600; }
  .actions { position: sticky; bottom: 0; padding: 8px 0; background: var(--surface); }
  summary { cursor: pointer; }
  .discard { color: var(--live); font-weight: 600; }
</style>
