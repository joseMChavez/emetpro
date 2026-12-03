<script lang="ts">
  // La mezcla de la canción en pantalla, en el momento (D-031): quitar o suavizar lo que se toca en vivo, en el
  // mismo punto y con un fundido. Sin partes, con o sin voz (si la canción tiene pista sin voz).
  import { t } from "$lib/i18n/index.svelte";
  import type { Level } from "$lib/platform";
  import { songParts } from "./mix";
  import { canChooseVoice, canMix, onScreen, setLevel, setVoiceless } from "./live.svelte";
  import Mixer from "./Mixer.svelte";

  let mixFailed = $state(false);

  async function changeLevel(part: string, level: Level) {
    mixFailed = false;
    const done = await setLevel(part, level);
    // Si no se aplicó porque se pidió otro cambio encima, no es un fallo.
    if (!done && !onScreen.mixing) mixFailed = true;
  }
</script>

{#if onScreen.voicelessMissing}<p class="notice small" role="status">{t("separator.missing")}</p>{/if}
{#if onScreen.mixMissing}<p class="notice small" role="status">{t("mix.missing")}</p>{/if}
{#if canMix()}
  <Mixer mix={onScreen.mix} parts={songParts(onScreen.song)} busy={onScreen.mixing} compact onchange={changeLevel} />
  {#if mixFailed}<p class="notice small" role="status">{t("mix.failed")}</p>{/if}
{:else if canChooseVoice()}
  <!-- Si quien dirige no llegó, sin voz al momento (o al revés): sigue en el mismo punto, sin silencio. -->
  <div class="voice" role="group" aria-label={t("separator.plays")}>
    <span class="muted small">{t("separator.plays")}</span>
    <div class="segmented">
      <button type="button" aria-pressed={!onScreen.voiceless} onclick={() => setVoiceless(false)}>{t("separator.withVoice")}</button>
      <button type="button" aria-pressed={onScreen.voiceless} onclick={() => setVoiceless(true)}>{t("separator.withoutVoice")}</button>
    </div>
  </div>
{/if}

<style>
  .voice { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .notice { margin: 0; padding: 6px 10px; border-radius: 8px; background: var(--warn-bg); color: var(--warn-text); }
</style>
