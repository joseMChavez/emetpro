<script lang="ts">
  // La mezcla de las partes de una pista (D-031): cada una normal, suave o quitada, de un toque. En el editor es la
  // mezcla guardada de la canción; en la consola, la de ahora (dura hasta otra canción).
  import { t } from "$lib/i18n/index.svelte";
  import type { Level, Mix } from "$lib/platform";
  import { isSilent, LEVELS, levelOf, withLevel, type Part } from "./mix";
  import { partName } from "./partname";

  let {
    mix,
    parts,
    disabled = false,
    busy = false,
    compact = false,
    onchange,
  }: {
    mix: Mix | null;
    /** Las partes de la canción, en orden. */
    parts: Part[];
    disabled?: boolean;
    /** Preparando la mezcla pedida. */
    busy?: boolean;
    /** Más pequeño, para la barra de la consola. */
    compact?: boolean;
    onchange: (part: string, level: Level) => void;
  } = $props();

  /** Quitar la única parte que suena dejaría la pista en silencio: ese botón no se ofrece. */
  function wouldSilence(part: string, level: Level): boolean {
    return isSilent(withLevel(mix, part, level), parts);
  }
</script>

<div class="mixer" class:compact role="group" aria-label={t("mix.title")} aria-busy={busy}>
  {#each parts as part (part.id)}
    {@const current = levelOf(mix, part.id)}
    {@const name = partName(part)}
    <div class="part">
      <span class="name" title={part.mixed ? t(parts.some((p) => p.id === "guitar") ? "mix.part.otherHintSix" : "mix.part.otherHint") : part.label ? t(`part.kind.${part.kind}`) : undefined}>{name}</span>
      <div class="segmented" role="radiogroup" aria-label={name}>
        {#each LEVELS as level (level)}
          <button
            type="button"
            role="radio"
            aria-checked={current === level}
            class:off={level === "off"}
            disabled={disabled || (current !== level && wouldSilence(part.id, level))}
            onclick={() => current !== level && onchange(part.id, level)}>{t(`mix.level.${level}`)}</button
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
