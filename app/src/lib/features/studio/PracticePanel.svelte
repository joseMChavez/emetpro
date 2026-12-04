<script lang="ts">
  // Ensayo (D-040): velocidad, mi instrumento y clic para practicar la canción en pantalla. La repetición de una
  // sección ya está en los controles de la pista (🔁) y el tono, en su bloque.
  import { t } from "$lib/i18n/index.svelte";
  import { INSTRUMENTS, type Instrument } from "$lib/features/remote/protocol";
  import { Click } from "./click";
  import { onScreen, trackReady } from "./live.svelte";
  import { player } from "./player.svelte";
  import { PRACTICE_RATES, practice } from "./practice.svelte";

  let beat = $derived(onScreen.song?.beat ?? null);

  $effect(() => {
    const ctx = practice.click && beat && trackReady() ? player.audio() : null;
    if (!ctx) return;
    const click = new Click(ctx, ctx.destination, {
      position: () => ({ ms: player.now(), playing: player.playing, rate: player.rate, epoch: player.epoch }),
      beat: () => onScreen.song?.beat ?? null,
    });
    click.start();
    return () => click.stop();
  });

  function chooseInstrument(value: string) {
    practice.instrument = INSTRUMENTS.includes(value as Instrument) ? (value as Instrument) : null;
  }
</script>

<div class="practice">
  <div class="row">
    <span class="label">{t("practice.speed")}</span>
    <div class="segmented" role="radiogroup" aria-label={t("practice.speed")}>
      {#each PRACTICE_RATES as rate (rate)}
        <button type="button" role="radio" aria-checked={practice.rate === rate} onclick={() => (practice.rate = rate)}>{Math.round(rate * 100)} %</button>
      {/each}
    </div>
  </div>
  <label class="row">
    <span class="label">{t("practice.instrument")}</span>
    <select class="field compact" value={practice.instrument ?? ""} onchange={(e) => chooseInstrument(e.currentTarget.value)}>
      <option value="">{t("practice.instrumentNone")}</option>
      {#each INSTRUMENTS.filter((i) => i !== "other") as option (option)}
        <option value={option}>{t(`band.instrument.${option}`)}</option>
      {/each}
    </select>
  </label>
  <label class="check">
    <input type="checkbox" bind:checked={practice.click} disabled={!beat} />
    {t("practice.click")}
    {#if !beat}<span class="muted small">{t("practice.noBeat")}</span>{/if}
  </label>
  <p class="muted small">{t("practice.hint")}</p>
</div>

<style>
  .practice { display: flex; flex-direction: column; gap: 8px; }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .label { font-weight: 600; min-width: 8em; }
  .check { display: flex; align-items: center; gap: 6px; }
  .practice p { margin: 0; }
</style>
