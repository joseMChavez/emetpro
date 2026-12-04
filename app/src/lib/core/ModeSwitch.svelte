<script lang="ts">
  // Normal, Culto o Ensayo (D-040), en la barra de arriba: se cambia de un toque, sin horarios.
  import { t } from "$lib/i18n/index.svelte";
  import type { AppMode, OutputState } from "$lib/platform";
  import { appMode, setMode } from "./mode.svelte";

  let { disabled = false, onchange, onerror }: { disabled?: boolean; onchange?: (output: OutputState) => void; onerror?: (e: unknown) => void } = $props();

  const MODES: AppMode[] = ["normal", "service", "rehearsal"];
  let busy = $state(false);

  async function choose(mode: AppMode) {
    if (mode === appMode.mode || busy) return;
    busy = true;
    try {
      onchange?.(await setMode(mode));
    } catch (e) {
      onerror?.(e);
    } finally {
      busy = false;
    }
  }

  let hint = $derived(
    appMode.mode === "normal" ? t("mode.hint.normal") : appMode.awake ? t(`mode.hint.${appMode.mode}`) : `${t(`mode.hint.${appMode.mode}`)} ${t("mode.noAwake")}`,
  );
</script>

<div class="segmented mode" role="radiogroup" aria-label={t("mode.label")} title={hint}>
  {#each MODES as mode (mode)}
    <button type="button" role="radio" class={mode} aria-checked={appMode.mode === mode} disabled={disabled || busy} onclick={() => choose(mode)}>
      {t(`mode.${mode}`)}
    </button>
  {/each}
</div>

<style>
  .mode button { min-height: calc(var(--ctl) - 6px); padding: 0 10px; font-size: calc(var(--font) - 1px); font-weight: 600; }
  .mode button.service[aria-checked="true"] { background: var(--live); border-color: var(--live); color: #fff; }
  .mode button.rehearsal[aria-checked="true"] { background: var(--warn-bg); color: var(--warn-text); }
</style>
