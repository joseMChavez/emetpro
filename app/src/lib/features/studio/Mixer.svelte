<script lang="ts">
  // La mezcla de las partes de una pista (D-031): cada una normal, suave o quitada, de un toque. En el editor es la
  // mezcla guardada de la canción; en la consola, la de ahora (dura hasta otra canción).
  import { t } from "$lib/i18n/index.svelte";
  import type { Level, Mix, StemPart } from "$lib/platform";
  import { isSilent, LEVELS, levelOf, PARTS, withLevel } from "./mix";

  let {
    mix,
    disabled = false,
    busy = false,
    compact = false,
    onchange,
  }: {
    mix: Mix | null;
    disabled?: boolean;
    /** Preparando la mezcla pedida. */
    busy?: boolean;
    /** Más pequeño, para la barra de la consola. */
    compact?: boolean;
    onchange: (part: StemPart, level: Level) => void;
  } = $props();

  /** Quitar la única parte que suena dejaría la pista en silencio: ese botón no se ofrece. */
  function wouldSilence(part: StemPart, level: Level): boolean {
    return isSilent(withLevel(mix, part, level));
  }
</script>

<div class="mixer" class:compact role="group" aria-label={t("mix.title")} aria-busy={busy}>
  {#each PARTS as part (part)}
    {@const current = levelOf(mix, part)}
    <div class="part">
      <span class="name" title={part === "other" ? t("mix.part.otherHint") : undefined}>{t(`mix.part.${part}`)}</span>
      <div class="segmented" role="radiogroup" aria-label={t(`mix.part.${part}`)}>
        {#each LEVELS as level (level)}
          <button
            type="button"
            role="radio"
            aria-checked={current === level}
            class:off={level === "off"}
            disabled={disabled || (current !== level && wouldSilence(part, level))}
            onclick={() => current !== level && onchange(part, level)}>{t(`mix.level.${level}`)}</button
          >
        {/each}
      </div>
    </div>
  {/each}
  {#if busy}<p class="muted small" role="status">{t("mix.mixing")}</p>{/if}
</div>

<style>
  .mixer { display: flex; flex-direction: column; gap: 6px; }
  .part { display: flex; align-items: center; gap: 8px; }
  .name { min-width: 5.5em; font-size: 13px; font-weight: 600; color: var(--muted); }
  .compact .name { min-width: 4.5em; font-size: 12px; }
  .compact .segmented button { min-height: 28px; padding: 0 8px; font-size: 12px; }
  .segmented button.off[aria-checked="true"] { background: var(--live, #c0392b); border-color: var(--live, #c0392b); color: #fff; }
  .mixer p { margin: 0; }
</style>
