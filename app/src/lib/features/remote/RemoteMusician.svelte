<script lang="ts">
  // Remoto del músico (D-032): el músico dice qué toca (su parte se quita o suaviza de la pista en la consola) y ve
  // en grande la sección que suena y la que sigue, la letra y la mezcla. Es lo que se abre con el QR de la banda:
  // con esa clave el servidor solo acepta la mezcla, el instrumento y los mensajes, nunca cambiar lo que ve la
  // congregación.
  import { t } from "$lib/i18n/index.svelte";
  import { INSTRUMENTS, UNIQUE_INSTRUMENTS, type Instrument, type PhoneChat, type PhoneMessage, type RemoteCommand, type RemoteStatus } from "./protocol";
  import PhoneMixer from "./PhoneMixer.svelte";
  import { onMount } from "svelte";
  import { clock, cueAt, mergeRuns } from "$lib/features/studio/cues";
  import { partsFor, STEM_PARTS, voiceParts } from "$lib/features/studio/mix";
  import { ALL, FIXED_ROLES, fitToVoice, isFixed } from "$lib/features/studio/voices";
  import { chordAt } from "$lib/features/studio/chordchart";
  import { displayChord, type ChordNotation } from "$lib/features/studio/chordpro";
  import { beatAt } from "$lib/features/studio/click";
  import { i18n } from "$lib/i18n/index.svelte";
  import { ADVANCE_RANGE, DEFAULT_AUDIO, MusicianAudio, type AudioSettings } from "./musicianaudio";
  import { TrackClock } from "./trackclock";
  import { announceTimes, countIns } from "./guide";

  let {
    status,
    chat,
    online,
    link,
    send,
    command,
    onname,
  }: {
    status: RemoteStatus | null;
    chat: PhoneChat | null;
    online: boolean;
    /** Cambia cada vez que se abre la conexión. */
    link: number;
    send: (message: PhoneMessage) => void;
    command: (c: RemoteCommand) => void;
    /** Pedir el nombre (hace falta para tocar). */
    onname: () => void;
  } = $props();

  const STORAGE = "emetpro-remote-instrument";
  /** Cómo quiere ver los acordes este músico (D-036): se queda en su teléfono. */
  const NOTATION_STORAGE = "emetpro-remote-notation";
  const NOTATIONS: ChordNotation[] = ["letters", "solfege", "numbers"];
  let notation = $state<ChordNotation>(readNotation());

  function readNotation(): ChordNotation {
    try {
      const value = localStorage.getItem(NOTATION_STORAGE);
      return NOTATIONS.includes(value as ChordNotation) ? (value as ChordNotation) : "letters";
    } catch {
      return "letters";
    }
  }

  function setNotation(value: ChordNotation) {
    notation = value;
    try {
      localStorage.setItem(NOTATION_STORAGE, value);
    } catch {
      // Sin almacenamiento: vale mientras la página siga abierta.
    }
  }
  /** Si canta, qué papel (D-033): «lead», «choir», «solo» o el nombre de uno propio de las canciones. */
  const VOICE_STORAGE = "emetpro-remote-voice";
  let chosenVoice = $state<string | null>(readVoice());

  function readVoice(): string | null {
    try {
      return localStorage.getItem(VOICE_STORAGE);
    } catch {
      return null;
    }
  }

  function sing(voice: string) {
    chosenVoice = voice;
    try {
      localStorage.setItem(VOICE_STORAGE, voice);
    } catch {
      // Sin almacenamiento: vale mientras la página siga abierta.
    }
    send({ type: "sing", voice });
  }

  /** Lo que eligió en este teléfono: al reconectarse (o si se reinició el control remoto) se vuelve a decir. */
  const saved = read();
  let chosen = $state<Instrument | null>(saved);
  let picking = $state(saved === null);
  let sentFor = -1;
  /** El instrumento que tenía en la conexión anterior a este aviso del servidor. */
  let had: Instrument | null = null;

  function read(): Instrument | null {
    try {
      const value = localStorage.getItem(STORAGE);
      return INSTRUMENTS.includes(value as Instrument) ? (value as Instrument) : null;
    } catch {
      return null;
    }
  }

  function store(value: Instrument | null) {
    chosen = value;
    try {
      if (value) localStorage.setItem(STORAGE, value);
      else localStorage.removeItem(STORAGE);
    } catch {
      // Sin almacenamiento: vale mientras la página siga abierta.
    }
  }

  // Al conectarse (ya presentado con su nombre), dice qué toca. Una vez por conexión: si la consola lo libera
  // mientras está conectado, no se lo vuelve a pedir solo.
  $effect(() => {
    const ready = online && !!chat?.name;
    if (!ready || link === sentFor || !chosen) return;
    sentFor = link;
    if (chat?.instrument !== chosen && chat?.claim !== chosen) send({ type: "play", instrument: chosen });
    if (chosenVoice && chat?.voice !== chosenVoice) send({ type: "sing", voice: chosenVoice });
  });

  // La consola lo dejó sin instrumento (lo liberó o se lo dio a otro): que elija otra vez.
  $effect(() => {
    const now = chat?.instrument ?? null;
    if (had && !now && !chat?.claim && link === sentFor) {
      store(null);
      picking = true;
    }
    had = now;
  });

  function pick(instrument: Instrument) {
    if (!chat?.name) {
      onname();
      return;
    }
    store(instrument);
    send({ type: "play", instrument });
    picking = false;
  }

  function cancelClaim() {
    // Volver a lo que tenía (o a nada): lo pedido deja de valer.
    const current = chat?.instrument ?? null;
    store(current);
    send({ type: "play", instrument: current });
    if (!current) picking = true;
  }

  /** Deja de tocar: su parte vuelve a la pista. Sigue viendo la canción y puede elegir otro instrumento. */
  function leave() {
    store(null);
    send({ type: "play", instrument: null });
    picking = false;
  }

  function takenBy(instrument: Instrument): string | null {
    if (!UNIQUE_INSTRUMENTS.includes(instrument)) return null;
    return chat?.taken?.find((x) => x.instrument === instrument)?.name ?? null;
  }

  /** Qué le pasa a su parte en la pista con lo que toca. */
  function partNote(instrument: Instrument): string {
    if (instrument === "drums" || instrument === "bass" || instrument === "vocals") return t("musician.removed");
    if (instrument === "other") return t("musician.notRemoved");
    return t("musician.softened");
  }

  // Por dónde va la pista: lo último que publicó la consola, más lo que pasó desde entonces si suena.
  let anchor = $state({ ms: 0, at: 0, playing: false });
  let now = $state(performance.now());
  $effect(() => {
    const st = status?.studio;
    anchor = { ms: st?.ms ?? 0, at: performance.now(), playing: st?.playing === true };
  });
  onMount(() => {
    const timer = setInterval(() => (now = performance.now()), 200);
    return () => clearInterval(timer);
  });
  let position = $derived(anchor.ms + (anchor.playing ? now - anchor.at : 0));
  /** Las partes de la pista que toca (con una consola anterior, las cuatro de una pista separada). */
  let mine = $derived(partsFor(chat?.instrument, status?.studio?.parts ?? STEM_PARTS));
  let singing = $derived(chat?.instrument === "vocals");
  /** Quién canta cuándo, si se preparó en el ensayo (D-033). */
  let voices = $derived(status?.studio?.voices ?? null);
  /** Su papel en esta canción: uno fijo, uno propio por su nombre; si la canción no lo tiene, lo de todos. */
  let roleId = $derived.by(() => {
    const voice = chat?.voice;
    if (!voice || !voices) return null;
    if (isFixed(voice)) return voice;
    const key = voice.trim().toLowerCase();
    return voices.roles.find((r) => r.name?.trim().toLowerCase() === key)?.id ?? ALL;
  });
  let runs = $derived.by(() => {
    const activity = status?.studio?.activity ?? null;
    // Cantante con su papel: lo preparado en el ensayo, ajustado a cuando entra la voz de la pista.
    const runsOf = (ids: string[]) => (activity && ids.length > 0 ? mergeRuns(ids.map((id) => activity[id] ?? [])) : null);
    const voice = runsOf(voiceParts(status?.studio?.parts ?? STEM_PARTS).map((p) => p.id));
    if (singing && voices && roleId) return fitToVoice(voices.runs[roleId] ?? [], voice ?? undefined);
    return runsOf(mine.ids);
  });
  /** Los papeles que puede elegir: los fijos, los propios de la canción en pantalla y el que ya tiene. */
  let roleOptions = $derived.by(() => {
    const options = FIXED_ROLES.map((id) => ({ value: id as string, label: t(`voice.role.${id}`) }));
    for (const r of voices?.roles ?? []) if (r.name) options.push({ value: r.name, label: r.name });
    const mine = chat?.voice;
    if (mine && !options.some((o) => o.value.toLowerCase() === mine.toLowerCase())) options.push({ value: mine, label: mine });
    return options;
  });
  let cue = $derived(runs ? cueAt(runs, position) : null);
  /** Lo que dura la canción, aproximado por lo último que suena (para la barra). */
  let length = $derived.by(() => {
    const all = Object.values(status?.studio?.activity ?? {}).flat();
    return Math.max(1, ...all.map((r) => r[1]), position);
  });

  let studio = $derived(status?.studio ?? null);
  let current = $derived(studio?.sections.find((s) => s.current)?.name ?? null);
  let lyric = $derived(status?.live.kind === "text" ? status.live.text : null);

  // Acordes (D-036): con pista, el que suena y el siguiente según el reloj; sin pista, el cifrado de la sección.
  let chords = $derived(studio?.chords ?? null);
  let timeline = $derived(chords?.timeline ?? []);
  let at = $derived(chordAt(timeline, position));
  let chordOpts = $derived({ transpose: studio?.transpose ?? 0, notation, key: studio?.key ?? null });
  let show = (chord: string) => displayChord(chord, chordOpts);
  /** Qué acorde es cada punto de la línea de tiempo. */
  function chordOf(i: number): string | null {
    const item = timeline[i];
    return item ? (chords?.sections[item[1]]?.[item[2]]?.marks[item[3]]?.chord ?? null) : null;
  }
  let nowChord = $derived(at.now >= 0 ? chordOf(at.now) : null);
  let nextChord = $derived(at.next >= 0 ? chordOf(at.next) : null);
  /** La sección del cifrado: la del acorde que suena (con pista) o la que está en pantalla. */
  let chartId = $derived(at.now >= 0 && anchor.playing ? timeline[at.now][1] : (studio?.sections.find((s) => s.current)?.id ?? null));
  let chart = $derived(chartId ? (chords?.sections[chartId] ?? null) : null);
  let lit = $derived(at.now >= 0 && timeline[at.now][1] === chartId ? { line: timeline[at.now][2], mark: timeline[at.now][3] } : null);
  let instrument = $derived(chat?.instrument ?? null);

  // Sonido en sus auriculares (D-038): clic, cuenta antes de entrar y voz guía, puestos por el teléfono.
  const AUDIO_STORAGE = "emetpro-remote-audio";
  let audioSettings = $state<AudioSettings>(readAudio());
  let audioOn = $state(false);

  function readAudio(): AudioSettings {
    try {
      const saved = JSON.parse(localStorage.getItem(AUDIO_STORAGE) ?? "null");
      return saved && typeof saved === "object" ? { ...DEFAULT_AUDIO, ...saved } : { ...DEFAULT_AUDIO };
    } catch {
      return { ...DEFAULT_AUDIO };
    }
  }

  function setAudio(patch: Partial<AudioSettings>) {
    audioSettings = { ...audioSettings, ...patch };
    try {
      localStorage.setItem(AUDIO_STORAGE, JSON.stringify(audioSettings));
    } catch {
      // Sin almacenamiento: vale mientras la página siga abierta.
    }
  }

  // El reloj de la pista para el sonido: no da un tirón con cada publicación de la consola.
  const trackClock = new TrackClock();
  $effect(() => {
    const st = status?.studio;
    trackClock.update(st?.ms ?? 0, st?.playing === true, performance.now());
  });
  let beatGrid = $derived(studio?.playing !== null ? (studio?.beat ?? null) : null);
  let counts = $derived(beatGrid && runs ? countIns(beatGrid, runs.map((r) => r[0])) : new Map<number, number>());
  let announces = $derived(announceTimes(beatGrid, studio?.starts ?? []));
  /** El número de la cuenta que toca ahora (se ve grande aunque no suene). */
  let counting = $derived.by(() => {
    if (!beatGrid || !anchor.playing || counts.size === 0) return null;
    return counts.get(beatAt(beatGrid, position).index) ?? null;
  });
  // Lo que ya está programado se rehace al cambiar los ajustes o la cuenta.
  let audioVersion = 0;
  const audio = new MusicianAudio({
    position: () => ({ ms: trackClock.position(performance.now()), playing: trackClock.isPlaying, epoch: trackClock.epoch }),
    beat: () => beatGrid,
    counts: () => counts,
    announcements: () => announces,
    nextName: () => studio?.next ?? null,
    settings: () => audioSettings,
    version: () => audioVersion,
    lang: () => i18n.locale,
  }, (running) => (audioRunning = running));
  /** El sistema no lo dejó sonar o lo suspendió (iPhone): hace falta otro toque. */
  let audioRunning = $state(true);
  $effect(() => {
    void counts;
    void JSON.stringify(audioSettings);
    audioVersion++;
    audio.apply();
  });
  onMount(() => () => audio.disable());

  function toggleAudio() {
    if (audio.on) audio.disable();
    else audio.enable();
    audioOn = audio.on;
    // Lo que diga el sistema en un momento (en iPhone, reanudar tarda un poco).
    setTimeout(() => (audioRunning = !audio.on || audio.running), 400);
  }
</script>

<section class="card musician">
  <div class="who">
    {#if instrument}
      <strong>{t("musician.you", { instrument: t(`band.instrument.${instrument}`) })}</strong>
    {:else}
      <strong>{t("musician.title")}</strong>
    {/if}
    <span class="grow"></span>
    <button class="btn ghost" onclick={() => (picking = true)} disabled={!online}>{t("musician.change")}</button>
    {#if instrument}<button class="btn ghost" onclick={leave} disabled={!online}>{t("musician.leave")}</button>{/if}
  </div>
  {#if chat?.claim}
    <p class="notice" role="status">
      {t("musician.waiting", { instrument: t(`band.instrument.${chat.claim}`) })}
      <button class="btn ghost" onclick={cancelClaim} disabled={!online}>{t("musician.cancelClaim")}</button>
    </p>
  {/if}
  {#if instrument}<p class="muted small">{instrument === "vocals" && voices ? t("musician.removedWhereSinging") : partNote(instrument)}</p>{/if}
  {#if instrument === "vocals"}
    <!-- Qué canta (D-033): con lo preparado en el ensayo, se le avisa cuándo entra y la voz de la pista se quita
         solo donde canta. -->
    <div class="sing" role="radiogroup" aria-label={t("musician.singAs")}>
      <span class="muted small">{t("musician.singAs")}</span>
      <div class="roles">
        {#each roleOptions as option (option.value)}
          <button class="btn" role="radio" aria-checked={chat?.voice?.toLowerCase() === option.value.toLowerCase()} disabled={!online} onclick={() => sing(option.value)}>{option.label}</button>
        {/each}
      </div>
      {#if !chat?.voice && voices}<p class="notice small">{t("musician.singHint")}</p>{/if}
    </div>
  {/if}

  {#if counting !== null}
    <div class="count" role="status" aria-live="assertive"><strong>{counting}</strong><span>{t("audio.countHint")}</span></div>
  {/if}
  {#if singing && voices && roleId && runs?.length === 0}
    <div class="cue rest" role="status"><strong>{t("cue.notInSong")}</strong></div>
  {:else if cue && runs}
    <!-- Cuándo le toca: con su parte quitada de la pista, el músico no la oye; se lo dice la pantalla. -->
    <div class="cue {cue.kind}" role="status" aria-live="polite">
      {#if cue.kind === "playing"}
        <strong>{cue.endsIn !== null ? t("cue.ending", { s: Math.ceil(cue.endsIn / 1000) }) : t(singing ? "cue.singing" : "cue.playing")}</strong>
      {:else if cue.kind === "soon"}
        <strong>{t("cue.soon", { s: Math.ceil(cue.in / 1000) })}</strong>
      {:else if cue.kind === "rest"}
        <strong>{t("cue.rest", { time: clock(cue.at) })}</strong>
      {:else}
        <strong>{t("cue.done")}</strong>
      {/if}
      {#if !anchor.playing}<span class="small">{t("cue.paused")}</span>{/if}
    </div>
    <div class="track" aria-hidden="true">
      {#each runs as run, i (i)}
        <span class="run" style:left="{(run[0] / length) * 100}%" style:width="{((run[1] - run[0]) / length) * 100}%"></span>
      {/each}
      <span class="head" style:left="{Math.min(100, (position / length) * 100)}%"></span>
    </div>
    {#if !mine.exact}<p class="muted small">{t("cue.approx")}</p>{/if}
  {:else if instrument && studio?.mix && mine.ids.length === 0}
    <p class="muted small">{t("cue.none")}</p>
  {/if}

  {#if studio && studio.sections.length > 0}
    <div class="sections">
      <div class="now">
        <span class="muted small">{t("musician.now")}</span>
        <strong>{current ?? "—"}</strong>
      </div>
      <div class="next">
        <span class="muted small">{t("musician.next")}</span>
        <strong>{studio.next ?? t("musician.last")}</strong>
      </div>
    </div>
  {:else}
    <p class="muted">{t("musician.noSong")}</p>
  {/if}
  {#if chords}
    {#if timeline.length > 0}
      <!-- Grandes, para leerlos desde el atril: el que suena y el siguiente. -->
      <div class="chords-now" aria-live="polite">
        <div class="chord-box now-chord">
          <span class="muted small">{t("chords.now")}</span>
          <strong>{nowChord ? show(nowChord) : "—"}</strong>
        </div>
        <div class="chord-box">
          <span class="muted small">{t("chords.next")}</span>
          <strong>{nextChord ? show(nextChord) : "—"}</strong>
        </div>
      </div>
    {/if}
    {#if chart}
      <div class="chart" aria-label={t("chords.chart")}>
        {#each chart as line, li (li)}
          {#if line.text === null}
            <div class="chord-row">
              {#each line.marks as m, mi (mi)}<span class="chord" class:lit={lit?.line === li && lit.mark === mi}>{show(m.chord)}</span>{/each}
            </div>
          {:else}
            {@const words = line.text.split(/\s+/).filter(Boolean)}
            <div class="lyric-row">
              {#each words as word, wi (wi)}
                {@const mi = line.marks.findIndex((m) => m.word === wi)}
                <span class="word"><span class="chord" class:lit={lit?.line === li && lit.mark === mi}>{mi >= 0 ? show(line.marks[mi].chord) : "\u00a0"}</span>{word}</span>
              {/each}
              {#each line.marks.filter((m) => m.word >= words.length) as m, ti (ti)}
                <span class="word"><span class="chord">{show(m.chord)}</span>&nbsp;</span>
              {/each}
            </div>
          {/if}
        {/each}
      </div>
    {:else if lyric}<p class="lyric">{lyric}</p>{/if}
    <div class="notation" role="radiogroup" aria-label={t("chords.notation")}>
      <span class="muted small">{t("chords.notation")}</span>
      {#each NOTATIONS as option (option)}
        <button class="btn" role="radio" aria-checked={notation === option} disabled={option === "numbers" && !studio?.key} onclick={() => setNotation(option)}>{t(`chords.notation.${option}`)}</button>
      {/each}
    </div>
  {:else if lyric}<p class="lyric">{lyric}</p>{/if}
  {#if studio?.mix}
    <PhoneMixer mix={studio.mix} parts={studio.parts ?? STEM_PARTS} mixing={studio.mixing} {online} {command} />
  {/if}
  <div class="audio">
    <div class="audio-head">
      <strong>{t("audio.title")}</strong>
      <button class="btn" class:primary={!audioOn} aria-pressed={audioOn} onclick={toggleAudio}>{audioOn ? t("audio.off") : t("audio.on")}</button>
    </div>
    <p class="muted small">{t("audio.hint")}</p>
    {#if audioOn}
      <div class="audio-head">
        <button class="btn" onclick={() => audio.test()}>{t("audio.test")}</button>
        {#if !audioRunning}<button class="btn primary" onclick={() => (audio.resume(), setTimeout(() => (audioRunning = audio.running), 400))}>{t("audio.resume")}</button>{/if}
      </div>
      {#if !audioRunning}<p class="notice small">{t("audio.suspended")}</p>{/if}
      <p class="muted small">{t("audio.testHint")}</p>
    {/if}
    <div class="audio-options">
      <label><input type="checkbox" checked={audioSettings.click} onchange={(e) => setAudio({ click: e.currentTarget.checked })} /> {t("audio.click")}</label>
      <label><input type="checkbox" checked={audioSettings.count} onchange={(e) => setAudio({ count: e.currentTarget.checked })} /> {t("audio.count")}</label>
      <label><input type="checkbox" checked={audioSettings.voice} onchange={(e) => setAudio({ voice: e.currentTarget.checked })} /> {t("audio.voice")}</label>
    </div>
    <label class="audio-slider">
      <span class="muted small">{t("audio.volume")}</span>
      <input type="range" min="0" max="1" step="0.05" value={audioSettings.volume} oninput={(e) => setAudio({ volume: +e.currentTarget.value })} />
    </label>
    <label class="audio-slider">
      <span class="muted small">{t("audio.advance", { ms: audioSettings.advanceMs })}</span>
      <input type="range" min={ADVANCE_RANGE.min} max={ADVANCE_RANGE.max} step={ADVANCE_RANGE.step} value={audioSettings.advanceMs} oninput={(e) => setAudio({ advanceMs: +e.currentTarget.value })} />
    </label>
    <p class="muted small">{t("audio.advanceHint")}</p>
    {#if studio && studio.playing !== null && !studio.beat}<p class="notice small">{t("audio.noBeat")}</p>{/if}
    {#if audioOn}<p class="muted small">{t("audio.keepAwake")}</p>{/if}
  </div>
</section>

{#if picking}
  <div class="backdrop" role="presentation">
    <div class="sheet card" role="dialog" aria-modal="true" aria-labelledby="musician-pick">
      <h2 id="musician-pick">{t("musician.title")}</h2>
      <p class="muted small">{t("musician.hint")}</p>
      {#if !chat?.name}<p class="notice small">{t("musician.nameFirst")}</p>{/if}
      <div class="instruments">
        {#each INSTRUMENTS as option (option)}
          {@const holder = takenBy(option)}
          <button class="btn big" aria-pressed={instrument === option} disabled={!online} onclick={() => pick(option)}>
            <span>{t(`band.instrument.${option}`)}</span>
            {#if holder}<span class="muted small">{t("musician.takenBy", { name: holder })} · {t("musician.ask")}</span>{/if}
          </button>
        {/each}
      </div>
      <div class="actions">
        <button class="btn" onclick={() => (picking = false)}>{t("studio.cancel")}</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .musician { display: flex; flex-direction: column; gap: 12px; padding: 16px; }
  .musician p { margin: 0; }
  .who { display: flex; align-items: center; gap: 8px; }
  .grow { flex: 1; }
  .sections { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .sections > div { display: flex; flex-direction: column; gap: 2px; padding: 12px; border-radius: 12px; border: 1px solid var(--border); }
  .now { border-color: var(--live) !important; background: var(--live-soft); }
  .sections strong { font-size: 22px; line-height: 1.2; }
  .cue { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 16px; border-radius: 14px; text-align: center; border: 2px solid var(--border); }
  .cue strong { font-size: 26px; line-height: 1.2; }
  .cue.playing { border-color: var(--ok); background: color-mix(in srgb, var(--ok) 14%, transparent); }
  .cue.soon { border-color: var(--live); background: var(--live-soft); }
  .cue.soon strong { font-size: 34px; }
  .track { position: relative; height: 14px; border-radius: 7px; background: var(--surface-2, var(--border)); overflow: hidden; }
  .run { position: absolute; top: 0; bottom: 0; background: var(--ok); opacity: 0.75; }
  .head { position: absolute; top: -2px; bottom: -2px; width: 3px; margin-left: -1px; background: var(--text); }
  .sing { display: flex; flex-direction: column; gap: 6px; }
  .roles { display: flex; flex-wrap: wrap; gap: 6px; }
  .roles .btn { flex: 1 1 auto; min-height: 44px; }
  .roles .btn[aria-checked="true"] { border-color: var(--accent); background: var(--accent-soft); font-weight: 750; }
  .lyric { font-size: 20px; font-weight: 600; line-height: 1.35; white-space: pre-line; }
  .chords-now { display: grid; grid-template-columns: 1.4fr 1fr; gap: 10px; }
  .chord-box { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 10px; border-radius: 14px; border: 2px solid var(--border); }
  .chord-box strong { font-size: 40px; line-height: 1.1; font-variant-numeric: tabular-nums; }
  .now-chord { border-color: var(--accent); background: var(--accent-soft); }
  .now-chord strong { font-size: 56px; color: var(--accent); }
  .chart { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-radius: 12px; border: 1px solid var(--border); }
  .lyric-row { display: flex; flex-wrap: wrap; column-gap: 0.35em; font-size: 18px; line-height: 1.2; }
  .word { display: inline-flex; flex-direction: column; }
  .chord { font-weight: 800; font-size: 0.85em; color: var(--accent); min-height: 1.2em; border-radius: 4px; padding: 0 2px; margin-left: -2px; }
  .chord.lit { color: #fff; background: var(--accent); }
  .chord-row { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 18px; }
  .notation { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
  .notation .btn { min-height: 36px; padding: 0 12px; }
  .notation .btn[aria-checked="true"] { border-color: var(--accent); background: var(--accent-soft); font-weight: 750; }
  .count { display: flex; flex-direction: column; align-items: center; padding: 8px; border-radius: 14px; border: 2px solid var(--live); background: var(--live-soft); }
  .count strong { font-size: 72px; line-height: 1; font-variant-numeric: tabular-nums; }
  .audio { display: flex; flex-direction: column; gap: 8px; padding: 12px; border-radius: 12px; border: 1px solid var(--border); }
  .audio-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .audio-head .btn { min-height: 44px; }
  .audio-options { display: flex; flex-wrap: wrap; gap: 8px 16px; }
  .audio-options label { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; }
  .audio-slider { display: flex; flex-direction: column; gap: 2px; }
  .audio-slider input { width: 100%; }
  .notice { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  .backdrop { position: fixed; inset: 0; z-index: 20; display: grid; place-items: center; padding: 16px; background: rgb(0 0 0 / 55%); }
  .sheet { width: min(480px, 100%); max-height: calc(100dvh - 32px); overflow: auto; padding: 18px; display: flex; flex-direction: column; gap: 12px; }
  .sheet h2 { font-size: 18px; margin: 0; }
  .instruments { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .instruments .btn { flex-direction: column; align-items: center; min-height: 56px; white-space: normal; text-align: center; }
  .instruments .btn[aria-pressed="true"] { border-color: var(--accent); background: var(--accent-soft); font-weight: 750; }
  .actions { display: flex; justify-content: flex-end; }
</style>
