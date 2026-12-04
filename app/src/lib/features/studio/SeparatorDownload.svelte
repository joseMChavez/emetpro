<script lang="ts">
  // Descarga del separador (motor y modelo): botón, avance y cancelar. La usan el editor de Media Studio y Ajustes.
  // `six`: el modelo de 6 partes (también guitarra y piano), que se ofrece en Ajustes con el de 4 ya descargado.
  import { t } from "$lib/i18n/index.svelte";
  import { cancelSeparator, downloadSeparator, separator } from "./separator.svelte";
  import { megabytes } from "./recognizer.svelte";

  let { onready, six = false }: { onready?: () => void; six?: boolean } = $props();

  let percent = $derived(separator.download && separator.download.total > 0 ? Math.floor((separator.download.done / separator.download.total) * 100) : 0);

  // Los pesos de htdemucs no son MIT (D-029): se descargan solo tras leer el aviso y aceptarlo.
  let accepted = $state(false);

  async function start() {
    if (await downloadSeparator(accepted, six)) onready?.();
  }
</script>

{#if separator.download}
  <div class="progress" role="status">
    <span class="small">{t("separator.downloading", { percent, done: megabytes(separator.download.done), total: megabytes(separator.download.total) })}</span>
    <progress max="100" value={percent}></progress>
    <button type="button" class="btn ghost" onclick={cancelSeparator}>{t("whisper.cancel")}</button>
  </div>
{:else if separator.status}
  <div class="terms">
    <p class="small">{t("separator.terms")}</p>
    <label class="small"><input type="checkbox" bind:checked={accepted} /> {t("separator.accept")}</label>
  </div>
  <div class="offer">
    {#if six}
      <button type="button" class="btn" onclick={start} disabled={separator.status.busy || !accepted}>{t("separator.downloadSix", { size: megabytes(separator.status.sixSize) })}</button>
    {:else}
      <button type="button" class="btn" onclick={start} disabled={separator.status.busy || !accepted}>{t("separator.download", { size: megabytes(separator.status.size) })}</button>
      <span class="muted small">{t("separator.downloadHint")}</span>
    {/if}
  </div>
{/if}

<style>
  .progress, .offer { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  .terms { display: flex; flex-direction: column; gap: 4px; margin-bottom: 6px; }
  .terms p { margin: 0; }
  .terms label { display: flex; align-items: center; gap: 6px; }
  progress { flex: 1; min-width: 120px; accent-color: var(--accent); }
</style>
