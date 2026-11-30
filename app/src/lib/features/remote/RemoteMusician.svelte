<script lang="ts">
  // Remoto del músico (D-032): el músico dice qué toca (su parte se quita o suaviza de la pista en la consola) y ve
  // en grande la sección que suena y la que sigue, la letra y la mezcla. No cambia lo que ve la congregación: el
  // servidor ignora sus otras órdenes para que un toque sin querer no cambie la pantalla. No es un control de acceso:
  // quien tiene la clave puede usar el remoto completo.
  import { t } from "$lib/i18n/index.svelte";
  import { INSTRUMENTS, UNIQUE_INSTRUMENTS, type Instrument, type PhoneChat, type PhoneMessage, type RemoteCommand, type RemoteStatus } from "./protocol";
  import PhoneMixer from "./PhoneMixer.svelte";
  import { onMount } from "svelte";
  import { clock, cueAt, partOf } from "$lib/features/studio/cues";

  let {
    status,
    chat,
    online,
    link,
    send,
    command,
    onleave,
    onname,
  }: {
    status: RemoteStatus | null;
    chat: PhoneChat | null;
    online: boolean;
    /** Cambia cada vez que se abre la conexión. */
    link: number;
    send: (message: PhoneMessage) => void;
    command: (c: RemoteCommand) => void;
    onleave: () => void;
    /** Pedir el nombre (hace falta para tocar). */
    onname: () => void;
  } = $props();

  const STORAGE = "emetpro-remote-instrument";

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

  function leave() {
    store(null);
    send({ type: "play", instrument: null });
    onleave();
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
  let part = $derived(partOf(chat?.instrument));
  let runs = $derived(part && status?.studio?.activity ? status.studio.activity[part] : null);
  let cue = $derived(runs ? cueAt(runs, position) : null);
  /** Lo que dura la canción, aproximado por lo último que suena (para la barra). */
  let length = $derived.by(() => {
    const all = Object.values(status?.studio?.activity ?? {}).flat();
    return Math.max(1, ...all.map((r) => r[1]), position);
  });

  let studio = $derived(status?.studio ?? null);
  let current = $derived(studio?.sections.find((s) => s.current)?.name ?? null);
  let lyric = $derived(status?.live.kind === "text" ? status.live.text : null);
  let instrument = $derived(chat?.instrument ?? null);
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
    <button class="btn ghost" onclick={leave}>{t("musician.leave")}</button>
  </div>
  {#if chat?.claim}
    <p class="notice" role="status">
      {t("musician.waiting", { instrument: t(`band.instrument.${chat.claim}`) })}
      <button class="btn ghost" onclick={cancelClaim} disabled={!online}>{t("musician.cancelClaim")}</button>
    </p>
  {/if}
  {#if instrument}<p class="muted small">{partNote(instrument)}</p>{/if}

  {#if cue && runs}
    <!-- Cuándo le toca: con su parte quitada de la pista, el músico no la oye; se lo dice la pantalla. -->
    <div class="cue {cue.kind}" role="status" aria-live="polite">
      {#if cue.kind === "playing"}
        <strong>{cue.endsIn !== null ? t("cue.ending", { s: Math.ceil(cue.endsIn / 1000) }) : t("cue.playing")}</strong>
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
    {#if part === "other"}<p class="muted small">{t("cue.approx")}</p>{/if}
  {:else if instrument && studio?.mix && !part}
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
  {#if lyric}<p class="lyric">{lyric}</p>{/if}
  {#if studio?.mix}
    <PhoneMixer mix={studio.mix} mixing={studio.mixing} {online} {command} />
  {/if}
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
        {#if instrument || chat?.claim}
          <button class="btn" onclick={() => (picking = false)}>{t("studio.cancel")}</button>
        {:else}
          <button class="btn" onclick={leave}>{t("musician.leave")}</button>
        {/if}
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
  .lyric { font-size: 20px; font-weight: 600; line-height: 1.35; white-space: pre-line; }
  .notice { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  .backdrop { position: fixed; inset: 0; z-index: 20; display: grid; place-items: center; padding: 16px; background: rgb(0 0 0 / 55%); }
  .sheet { width: min(480px, 100%); max-height: calc(100dvh - 32px); overflow: auto; padding: 18px; display: flex; flex-direction: column; gap: 12px; }
  .sheet h2 { font-size: 18px; margin: 0; }
  .instruments { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .instruments .btn { flex-direction: column; align-items: center; min-height: 56px; white-space: normal; text-align: center; }
  .instruments .btn[aria-pressed="true"] { border-color: var(--accent); background: var(--accent-soft); font-weight: 750; }
  .actions { display: flex; justify-content: flex-end; }
</style>
