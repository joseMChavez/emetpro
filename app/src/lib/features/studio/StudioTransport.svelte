<script lang="ts">
  // «En pantalla» con una canción de Media Studio (D-029): la pista (▶/⏸, repetir, terminar y por dónde va). Las
  // secciones, el tono y la mezcla van en sus bloques plegables (StudioSections, StudioMix). Este componente es el
  // que sigue lo que está en pantalla: va siempre montado mientras se ve «En pantalla».
  import { onMount, untrack } from "svelte";
  import { t } from "$lib/i18n/index.svelte";
  import type { OutputContent } from "$lib/platform";
  import { studio, loadStudio } from "./library.svelte";
  import { attach, finishSong, follow, onScreen, synced, toggleLoop, trackReady } from "./live.svelte";
  import { player } from "./player.svelte";
  import BehindTrack from "./BehindTrack.svelte";
  import { formatTime } from "./timeline";

  let {
    content,
    disabled = false,
    onshow,
  }: {
    content: OutputContent;
    disabled?: boolean;
    /** Muestra la diapositiva n (desde 1) tal cual, sin tocar la pista. */
    onshow: (n: number) => boolean;
  } = $props();

  onMount(() => {
    if (!studio.loaded) loadStudio();
    return attach((n) => onshow(n));
  });

  // Sigue lo que está en pantalla, y la canción misma si se editó o acaba de cargarse la biblioteca.
  $effect(() => {
    const current = content;
    if (current.kind === "text" && current.studio) void studio.songs.find((s) => s.id === current.studio);
    untrack(() => follow(current));
  });

  let song = $derived(onScreen.song);
  let withTrack = $derived(song?.mode === "track" && song.audio !== null);
  /** La pista que se está cargando o que falló es de esta canción (con o sin voz, o su mezcla). */
  let ownPath = $derived(
    player.path !== null && (player.path === onScreen.path || player.path === song?.audio?.path || player.path === song?.instrumental?.path),
  );
</script>

{#if song}
  <div class="studio-live">
    {#if withTrack}
      <div class="transport">
        {#if player.status === "loading" && ownPath}
          <span class="muted small">{t("studio.loadingTrack")}</span>
        {:else if player.status === "error" && ownPath}
          <span class="error small" role="alert">{t("studio.trackError", { error: player.error ?? "" })}</span>
        {:else if trackReady()}
          <button class="btn primary play" onclick={() => player.toggle()} aria-label={player.playing ? t("studio.pause") : t("studio.play")}>
            {player.playing ? "⏸" : "▶"} <span>{player.playing ? t("studio.pause") : t("studio.play")}</span>
          </button>
          <!-- Como una banda que se queda en el coro mientras se ora: al terminar la sección vuelve a su comienzo. -->
          <button class="btn" aria-pressed={onScreen.loop} onclick={toggleLoop} title={t("studio.loopHint")}>🔁 {t("studio.loop")}</button>
          <button class="btn ghost" onclick={finishSong} disabled={!player.playing || player.finishing} title={t("studio.finishHint")}>
            {player.finishing ? t("studio.finishing") : t("studio.finish")}
          </button>
        {/if}
      </div>
      {#if trackReady()}
        <div class="transport">
          <span class="time" aria-live="off">{formatTime(player.positionMs)} / {formatTime(player.durationMs)}</span>
          <input
            class="bar"
            type="range"
            min="0"
            max={player.durationMs}
            step="100"
            value={player.positionMs}
            aria-label={t("studio.position")}
            onchange={(e) => player.seek(Number(e.currentTarget.value), "scrub")}
          />
        </div>
      {/if}
      {#if trackReady() && !synced()}
        <!-- Sin tiempos la pista no tiene a dónde saltar: que se note, no que parezca que falla. -->
        <p class="notice small" role="status">{t("studio.notSynced")}</p>
      {/if}
    {:else}
      <p class="muted small">{t("studio.liveHint")}</p>
    {/if}
  </div>
{:else}
  <!-- Se puso otra cosa en pantalla mientras sonaba la canción: terminarla o dejarla de fondo. -->
  <BehindTrack />
{/if}

<style>
  .studio-live { display: flex; flex-direction: column; gap: 6px; }
  .transport { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .play { min-width: 7.5em; gap: 6px; }
  .time { font-variant-numeric: tabular-nums; font-size: 13px; }
  .bar { flex: 1; min-width: 120px; accent-color: var(--live); }
  .transport .btn[aria-pressed="true"] { border-color: var(--live); background: var(--live-soft); font-weight: 700; }
  .error { color: var(--live); }
  .notice { margin: 0; padding: 6px 10px; border-radius: 8px; background: var(--warn-bg); color: var(--warn-text); }
</style>
