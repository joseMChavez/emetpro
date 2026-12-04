<script lang="ts">
  // Hilo de Transmisión: controla OBS. Es independiente de la proyección (regla de los dos hilos): lo único que
  // cruza es «Pantalla del templo en la transmisión», una copia fija (texto o imagen) salvo que se pida seguirla.
  import { rehearsing } from "$lib/core/mode.svelte";
  import { onMount } from "svelte";
  import { t, type MessageKey } from "$lib/i18n/index.svelte";
  import { toMessage, type Message } from "$lib/core/messages";
  import { cameraColumns, cameraName, connect, detect, disconnect, formatDuration, launchAndConnect, obs, SCENES, waitMessage } from "$lib/features/stream/obs.svelte";
  import { hasImage, imageKey, screenImage } from "$lib/features/stream/screen";
  import { platform, type ObsCamera, type OutputContent } from "$lib/platform";
  import { setSetting, settings } from "$lib/core/settings.svelte";

  let {
    projectionLive,
    active,
    onerror,
  }: {
    projectionLive: OutputContent;
    /** La vista está a la vista: solo entonces se piden imágenes a OBS. */
    active: boolean;
    onerror: (message: Message) => void;
  } = $props();

  /** Una imagen cada 100 ms como mucho (~10 por segundo): con una por segundo parecía que la emisión iba a tirones.
   *  Se pide la siguiente cuando llega la anterior, así un OBS ocupado recibe menos peticiones, no una cola. */
  const PREVIEW_FRAME_MS = 100;
  const PREVIEW_IDLE_MS = 500;
  /** Las cámaras, pequeñas y unas 2 veces por segundo: basta para ver el encuadre sin cargar la PC. */
  const CAMERA_FRAME_MS = 500;
  /** Cada tantas vueltas se vuelve a preguntar qué cámaras hay (se pudo cambiar algo en OBS). */
  const CAMERA_LIST_EVERY = 6;
  const TEXT_SOURCE = "EmetPro · Texto";
  const STOP_CONFIRM_MS = 4000;
  const CAMERA_SCENES: string[] = [SCENES.camera, SCENES.cameraText];

  const appLayouts: { scene: string; label: MessageKey }[] = [
    { scene: SCENES.camera, label: "stream.layout.camera" },
    { scene: SCENES.cameraText, label: "stream.layout.cameraText" },
    { scene: SCENES.screen, label: "stream.layout.screen" },
    { scene: SCENES.wait, label: "stream.layout.wait" },
  ];

  let busy = $state(false);
  let preview = $state<string | null>(null);
  let text = $state("");
  let credit = $state("");
  let note = $state("");
  let cameras = $state<ObsCamera[]>([]);
  let shots = $state<Record<string, string | null>>({});
  let found = $state<number | null>(null);
  let screenNote = $state("");
  let server = $state("");
  let key = $state("");
  let confirmStop = $state(false);
  let wasConnected = $state(false);

  let status = $derived(obs.status);
  let streaming = $derived(status?.streaming.active ?? false);
  let program = $derived(status?.programScene ?? null);
  // Las escenas de EmetPro con su nombre traducido; el resto, tal como se llaman en OBS.
  let appScenes = $derived(appLayouts.filter((l) => status?.scenes.includes(l.scene)));
  let otherScenes = $derived((status?.scenes ?? []).filter((s) => !appLayouts.some((l) => l.scene === s)));
  let sources = $derived(status?.textSources ?? []);
  let textSource = $derived(settings.obsTextSource);
  let source = $derived(
    textSource && sources.includes(textSource)
      ? textSource
      : sources.includes(TEXT_SOURCE)
        ? TEXT_SOURCE
        : (sources[0] ?? null),
  );
  let columns = $derived(cameraColumns(cameras.length));
  let cameraLive = $derived(program !== null && CAMERA_SCENES.includes(program));
  let canImage = $derived(hasImage(projectionLive));
  let follow = $derived(settings.obsFollowScreen);

  function chooseTextSource(name: string) {
    setSetting("obsTextSource", name);
  }

  async function run(action: () => Promise<unknown>) {
    busy = true;
    try {
      await action();
    } catch (e) {
      onerror(toMessage(e));
    } finally {
      busy = false;
    }
  }

  const enable = () => run(async () => {
    await platform.obsEnableWebsocket();
    await detect();
  });
  const launch = () => run(launchAndConnect);
  const connectNow = () => run(connect);
  const createScenes = () => run(async () => {
    await platform.obsSetup(waitMessage());
    await platform.obsFindCameras();
    await loadCameras();
  });
  const setScene = (scene: string) => run(() => platform.obsSetScene(scene));

  async function loadCameras() {
    cameras = await platform.obsCameras().catch(() => cameras);
  }

  const findCameras = () => run(async () => {
    found = (await platform.obsFindCameras()).added;
    await loadCameras();
  });

  const chooseCamera = (cam: ObsCamera) => run(async () => {
    await platform.obsSetCamera(cam.input);
    await loadCameras();
  });

  // 1–9 ponen esa cámara, mientras se ve esta vista y no se está escribiendo.
  function onKeydown(e: KeyboardEvent) {
    if (!active || !obs.connected || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
    // Sin nada enfocado, la tecla llega a la ventana o al documento, que no son elementos.
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest("input, textarea, select, [contenteditable]")) return;
    const n = Number(e.key);
    if (!Number.isInteger(n) || n < 1 || n > 9 || n > cameras.length) return;
    e.preventDefault();
    chooseCamera(cameras[n - 1]);
  }

  function copyFromProjection() {
    note = "";
    const c = projectionLive;
    if (c.kind === "scripture") {
      const verse = c.verses[c.index];
      text = `${verse.text}\n${verse.reference} · ${c.version}`;
      credit = c.copyright;
    } else if (c.kind === "text") {
      text = c.slides[c.index] ?? "";
      credit = "";
    } else {
      note = t("stream.text.nothingToCopy");
    }
  }

  const showText = () => run(async () => {
    if (!source) return;
    note = "";
    const shown = await platform.obsShowText(source, text, credit);
    if (shown.kind === "switched") note = t("stream.text.switched", { scene: shown.scene });
    else if (shown.kind === "notInScene") note = t("stream.text.notInScene");
  });
  const hideText = () => run(async () => {
    if (source) await platform.obsHideText(source);
  });

  /** Manda la imagen de la pantalla del templo a «EmetPro · Pantalla»; con `onAir`, además la pone al aire. */
  async function sendScreen(content: OutputContent, onAir: boolean) {
    const image = await screenImage(content);
    if (!image) {
      screenNote = t("stream.screen.noImage");
      return;
    }
    await platform.obsShowScreen(image.bytes, image.ext, onAir);
    screenNote = "";
    sentKey = imageKey(content);
  }
  const showScreen = () => run(() => sendScreen(projectionLive, true));

  // «Seguir la pantalla del templo»: cada imagen o página nueva se manda sola, sin cambiar de escena.
  let sentKey: string | null = null;
  $effect(() => {
    const content = projectionLive;
    // En ensayo nada va a la transmisión (D-040; Rust también lo impide).
    if (!follow || rehearsing() || !obs.connected || !status?.scenes.includes(SCENES.screen) || !hasImage(content)) return;
    const next = imageKey(content);
    if (next === sentKey) return;
    sentKey = next;
    sendScreen(content, false).catch((e) => onerror(toMessage(e)));
  });

  const saveDestination = () => run(async () => {
    await platform.obsSetDestination(server.trim(), key.trim());
    key = "";
  });
  const start = () => run(() => platform.obsStartStream());

  // Finalizar pide un segundo clic: es la única acción de esta vista que no se puede deshacer.
  function stop() {
    if (!confirmStop) {
      confirmStop = true;
      setTimeout(() => (confirmStop = false), STOP_CONFIRM_MS);
      return;
    }
    confirmStop = false;
    run(() => platform.obsStopStream());
  }

  // Si se pierde la conexión, se avisa una vez.
  $effect(() => {
    if (obs.connected) wasConnected = true;
  });

  // Rellena el servidor con lo que ya tiene OBS, la primera vez que se conoce.
  $effect(() => {
    if (!server && status?.destination?.server) server = status.destination.server;
  });

  onMount(() => {
    if (!obs.connected) detect().catch(() => {});
  });

  // La vista previa solo se pide mientras esta vista está abierta y la ventana se ve.
  $effect(() => {
    if (!active || !obs.connected) return;
    let stopped = false;
    (async () => {
      while (!stopped) {
        const started = performance.now();
        if (!document.hidden) {
          const shot = await platform.obsPreview().catch(() => null);
          if (stopped) break;
          if (shot) {
            // Se decodifica antes de cambiarla: sin parpadeo entre una imagen y la siguiente.
            const img = new Image();
            img.src = shot;
            await img.decode().catch(() => {});
            if (stopped) break;
          }
          preview = shot;
        }
        const wait = document.hidden ? PREVIEW_IDLE_MS : Math.max(0, PREVIEW_FRAME_MS - (performance.now() - started));
        await new Promise((r) => setTimeout(r, wait));
      }
    })();
    return () => {
      stopped = true;
    };
  });

  // Lo que ve cada cámara, con la misma regla: solo con esta vista abierta y la ventana a la vista.
  $effect(() => {
    if (!active || !obs.connected) return;
    let stopped = false;
    (async () => {
      for (let round = 0; !stopped; round++) {
        const started = performance.now();
        if (!document.hidden) {
          if (round % CAMERA_LIST_EVERY === 0) await loadCameras();
          const names = cameras.map((c) => c.input);
          if (names.length > 0) {
            const images = await platform.obsCameraShots(names).catch(() => null);
            if (stopped) break;
            if (images) shots = Object.fromEntries(names.map((n, i) => [n, images[i] ?? null]));
          }
        }
        const wait = document.hidden ? PREVIEW_IDLE_MS * 2 : Math.max(0, CAMERA_FRAME_MS - (performance.now() - started));
        await new Promise((r) => setTimeout(r, wait));
      }
    })();
    return () => {
      stopped = true;
    };
  });
</script>

<svelte:window onkeydown={onKeydown} />

<div class="stream">
  <p class="independent muted small">{t("stream.independent")}</p>

  {#if !obs.connected || !status}
    <!-- Asistente: un paso cada vez, con una sola acción principal. -->
    <section class="card setup">
      <div class="card-head"><h2>{t("stream.setup.title")}</h2></div>
      <div class="card-body stack">
        {#if wasConnected && !obs.connected}<p class="alert">{t("stream.lost")}</p>{/if}
        <p>{t("stream.setup.intro")}</p>
        {#if !obs.detection}
          <p class="muted">…</p>
        {:else if !obs.detection.installed}
          <p>{t("stream.setup.notInstalled")}</p>
        {:else if !obs.detection.websocketEnabled}
          <p>{t("stream.setup.enableText")}</p>
          {#if obs.detection.running}<p class="alert">{t("stream.setup.closeFirst")}</p>{/if}
          <button class="btn primary big" onclick={enable} disabled={busy}>{t("stream.setup.enable")}</button>
        {:else if obs.detection.running && obs.detection.safeMode}
          <p class="alert">{t("stream.setup.safeMode")}</p>
          <button class="btn big" onclick={() => run(detect)} disabled={busy}>{t("stream.setup.checkAgain")}</button>
        {:else if obs.detection.running}
          <p>{t("stream.setup.runningText")}</p>
          <button class="btn primary big" onclick={connectNow} disabled={busy}>{t("stream.setup.connect")}</button>
        {:else}
          <button class="btn primary big" onclick={launch} disabled={busy || obs.busy}>
            {obs.busy ? t("stream.setup.launching") : t("stream.setup.launch")}
          </button>
        {/if}
      </div>
    </section>
  {:else}
    <div class="grid">
      <div class="main">
        <section class="card">
          <div class="card-head">
            <h2>{t("stream.cameras")}</h2>
            {#if cameras.length > 1}<span class="muted small">{t("stream.cameras.hint", { n: Math.min(9, cameras.length) })}</span>{/if}
            <button class="btn small-btn" onclick={findCameras} disabled={busy || !status.hasCamera} title={t("stream.cameras.findHint")}>{t("stream.cameras.find")}</button>
          </div>
          <div class="card-body stack">
            {#if cameras.length > 0}
              <div class="cams" style:--cols={columns}>
                {#each cameras as cam, i (cam.input)}
                  <button class="cam" class:on={cam.onAir} class:live={cam.onAir && cameraLive && streaming} onclick={() => chooseCamera(cam)} disabled={busy} aria-pressed={cam.onAir} title={cam.input}>
                    <span class="cam-img">
                      {#if shots[cam.input]}<img src={shots[cam.input]} alt="" />{:else}<span class="muted small">{t("stream.cameras.noImage")}</span>{/if}
                      {#if i < 9}<span class="num">{i + 1}</span>{/if}
                      {#if cam.onAir}<span class="tag">{!cameraLive ? t("stream.cameras.chosen") : streaming ? t("stream.onAir") : t("stream.cameras.inProgram")}</span>{/if}
                    </span>
                    <span class="cam-name">{cameraName(cam.input)}</span>
                  </button>
                {/each}
              </div>
              {#if found !== null}<p class="muted small" role="status">{found > 0 ? t("stream.cameras.added", { n: found }) : t("stream.cameras.noneNew")}</p>{/if}
            {:else}
              <p class="muted small">{status.hasCamera ? t("stream.cameras.loading") : t("stream.cameraNone")}</p>
            {/if}
          </div>
        </section>

        <section class="card">
          <div class="card-head"><h2>{t("stream.layouts")}</h2></div>
          <div class="card-body stack">
            <div class="layouts">
              {#each appScenes as layout (layout.scene)}
                <button class="layout" class:current={program === layout.scene} onclick={() => setScene(layout.scene)} disabled={busy} title={layout.scene}>
                  {#if program === layout.scene}<span class="dot" aria-hidden="true"></span>{/if}{t(layout.label)}
                </button>
              {/each}
              {#each otherScenes as scene (scene)}
                <button class="layout other" class:current={program === scene} onclick={() => setScene(scene)} disabled={busy}>
                  {#if program === scene}<span class="dot" aria-hidden="true"></span>{/if}{scene}
                </button>
              {/each}
            </div>
            {#if !status.emetproReady}
              <div class="optional">
                <p class="muted small">{t("stream.setup.scenesHint")}</p>
                <button class="btn" onclick={createScenes} disabled={busy}>{t("stream.setup.scenesOptional")}</button>
              </div>
            {/if}
          </div>
        </section>

        <section class="card">
          <div class="card-head"><h2>{t("stream.screen.title")}</h2></div>
          <div class="card-body stack">
            <p class="muted small">{t("stream.screen.intro")}</p>
            <h3>{t("stream.screen.asImage")}</h3>
            <div class="row">
              <button class="btn primary" onclick={showScreen} disabled={busy || !canImage}>{t("stream.screen.show")}</button>
              <label class="check">
                <input type="checkbox" checked={follow} onchange={(e) => setSetting("obsFollowScreen", e.currentTarget.checked)} />
                {t("stream.screen.follow")}
              </label>
            </div>
            <p class="muted small">{canImage ? t(follow ? "stream.screen.followHint" : "stream.screen.fixedHint") : t("stream.screen.notImage")}</p>
            {#if screenNote}<p class="muted small" role="status">{screenNote}</p>{/if}

            <h3>{t("stream.screen.asText")}</h3>
            <button class="btn start" onclick={copyFromProjection}>{t("stream.text.copyLive")}</button>
            <p class="muted small">{t("stream.text.copyHint")}</p>
            {#if note}<p class="muted small">{note}</p>{/if}
            {#if sources.length === 0}
              <p class="muted small">{t("stream.text.noSources")}</p>
            {:else}
              <label class="field-row">
                <span class="label">{t("stream.text.source")}</span>
                <select class="field" value={source} onchange={(e) => chooseTextSource(e.currentTarget.value)}>
                  {#each sources as name (name)}<option value={name}>{name}</option>{/each}
                </select>
              </label>
            {/if}
            <textarea class="field" rows="3" bind:value={text} placeholder={t("stream.text.placeholder")}></textarea>
            {#if credit}
              <p class="credit small">
                {t("stream.text.credit", { credit })}
                <button class="btn ghost tiny" onclick={() => (credit = "")} aria-label="✕">✕</button>
              </p>
            {/if}
            <div class="row">
              <button class="btn primary" onclick={showText} disabled={busy || !source || !text.trim()}>{t("stream.text.show")}</button>
              <button class="btn" onclick={hideText} disabled={busy || !source}>{t("stream.text.hide")}</button>
            </div>
          </div>
        </section>
      </div>

      <div class="side">
        <section class="card">
          <div class="card-head">
            <h2>{t("stream.preview")}</h2>
            <span class="badge" class:on={streaming} class:warn={status.streaming.reconnecting}>
              {status.streaming.reconnecting ? t("stream.pill.reconnecting") : streaming ? t("stream.onAir") : t("stream.offAir")}
            </span>
          </div>
          <div class="card-body stack">
            <div class="screen" class:live={streaming}>
              {#if preview}
                <img src={preview} alt={t("stream.preview")} />
              {:else}
                <p class="empty muted">{t("stream.previewEmpty")}</p>
              {/if}
            </div>
            <p class="muted small preview-note">{program ? t("stream.programScene", { scene: appLayouts.find((l) => l.scene === program) ? t(appLayouts.find((l) => l.scene === program)!.label) : program }) : t("stream.previewNote")}</p>
            {#if streaming}
              <p class="stats small">
                {t("stream.stats", {
                  time: formatDuration(status.streaming.durationMs),
                  congestion: Math.round(status.streaming.congestion * 100),
                  skipped: status.streaming.skippedFrames,
                })}
              </p>
              <button class="btn danger big" onclick={stop} disabled={busy}>
                {confirmStop ? t("stream.stopConfirm") : t("stream.stop")}
              </button>
            {:else}
              {#if !status.destination?.server}<p class="muted small">{t("stream.noDestination")}</p>{/if}
              <button class="btn primary big" onclick={start} disabled={busy || !status.destination?.server}>{t("stream.start")}</button>
            {/if}
          </div>
        </section>

        <!-- El destino se cambia poco: plegado, salvo que falte. -->
        <details class="card destination" open={!status.destination?.server}>
          <summary class="card-head">
            <h2>{t("stream.destination")}</h2>
            <span class="muted small">{status.destination?.server ? (status.destination.hasKey ? t("stream.destinationSaved") : t("stream.destinationNoKey")) : ""}</span>
          </summary>
          <div class="card-body stack">
            <label class="field-row">
              <span class="label">{t("stream.server")}</span>
              <input class="field" bind:value={server} placeholder="rtmp://a.rtmp.youtube.com/live2" spellcheck="false" />
            </label>
            <label class="field-row">
              <span class="label">{t("stream.key")}</span>
              <input class="field" type="password" bind:value={key} autocomplete="off" />
            </label>
            {#if status.destination?.hasKey}<p class="muted small">{t("stream.keySaved")}</p>{/if}
            <button class="btn" onclick={saveDestination} disabled={busy || !server.trim()}>{t("stream.saveDestination")}</button>
          </div>
        </details>

        <p class="muted small">{t("stream.obsKeeps")}</p>
        <button class="btn ghost small-btn" onclick={() => run(disconnect)} disabled={busy}>{t("stream.disconnect")}</button>
      </div>
    </div>
  {/if}
</div>

<style>
  .stream { display: flex; flex-direction: column; gap: 12px; min-height: 0; height: 100%; overflow: auto; }
  .independent { padding: 0 2px; }
  .setup { max-width: 640px; }
  /* Las cámaras y lo que se toca a la izquierda; la vista del programa, más pequeña, a la derecha. */
  .grid { display: grid; gap: 14px; grid-template-columns: minmax(0, 1.7fr) minmax(300px, 1fr); align-items: start; }
  .main, .side { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
  .card-head {
    display: flex;
    align-items: center;
    gap: 8px 12px;
    flex-wrap: wrap;
    padding: 10px 14px;
    border-bottom: 1px solid var(--border);
  }
  .card-head h2 { font-size: 16px; flex: 1; }
  .card-body { padding: 12px 14px; }
  .stack { display: flex; flex-direction: column; gap: 10px; }
  h3 { margin: 4px 0 0; font-size: 13px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
  .cams { display: grid; grid-template-columns: repeat(var(--cols), minmax(0, 1fr)); gap: 10px; }
  .cam {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 4px;
    font: inherit;
    color: var(--text);
    text-align: left;
    background: var(--surface-2);
    border: 2px solid var(--border);
    border-radius: 10px;
    cursor: pointer;
  }
  .cam:hover:not(:disabled) { border-color: var(--accent); }
  .cam.on { border-color: var(--accent); }
  .cam.live { border-color: var(--live); background: var(--live-soft); }
  .cam:disabled { cursor: default; }
  .cam-img { position: relative; display: grid; place-items: center; aspect-ratio: 16 / 9; overflow: hidden; border-radius: 6px; background: #000; }
  .cam-img img { width: 100%; height: 100%; object-fit: contain; display: block; }
  .num, .tag { position: absolute; top: 6px; font-size: 12px; font-weight: 750; padding: 1px 7px; border-radius: 5px; }
  .num { left: 6px; color: #fff; background: rgb(0 0 0 / 0.6); font-variant-numeric: tabular-nums; }
  .tag { right: 6px; color: #fff; background: var(--accent); letter-spacing: 0.04em; }
  .cam.live .tag { background: var(--live); }
  .cam-name { padding: 0 4px 2px; font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .screen img { width: 100%; height: 100%; object-fit: contain; display: block; }
  .empty { position: absolute; inset: 0; display: grid; place-items: center; color: #9aa0a6; }
  .preview-note { margin: -4px 0 0; }
  .optional { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding-top: 6px; border-top: 1px dashed var(--border); }
  .layouts { display: flex; flex-wrap: wrap; gap: 8px; }
  .layout {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: var(--ctl, 40px);
    padding: 0 14px;
    font: inherit;
    font-weight: 600;
    color: var(--text);
    background: var(--surface-2);
    border: 2px solid var(--border);
    border-radius: 999px;
    cursor: pointer;
  }
  .layout.other { font-weight: 500; }
  .layout.current { border-color: var(--live); background: var(--live-soft); color: var(--live); }
  .layout:disabled { opacity: 0.6; cursor: default; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--live); }
  .check { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; cursor: pointer; }
  .field-row { display: flex; flex-direction: column; gap: 4px; }
  .label { font-size: 13px; font-weight: 600; color: var(--muted); }
  textarea { resize: vertical; font-size: 15px; line-height: 1.45; }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; }
  .credit { display: flex; align-items: center; gap: 6px; color: var(--muted); }
  .btn.tiny { min-height: 26px; padding: 0 8px; }
  .btn.small-btn { min-height: 32px; font-size: 13px; }
  .side > .small-btn, .btn.start { align-self: flex-start; }
  .destination > summary { cursor: pointer; list-style: none; }
  .destination:not([open]) > summary { border-bottom: 0; }
  .stats { font-variant-numeric: tabular-nums; }
  .alert { padding: 8px 12px; border-radius: 8px; background: var(--warn-bg); color: var(--warn-text); }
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
  .badge.warn { background: var(--warn-bg); color: var(--warn-text); }
  @media (max-width: 1000px) {
    .grid { grid-template-columns: minmax(0, 1fr); }
  }
</style>
