<script lang="ts">
  // La mezcla de las partes en el teléfono (D-031): igual que en la consola, con botones grandes. La usan el remoto
  // y el remoto del músico.
  import { t } from "$lib/i18n/index.svelte";
  import type { Mix } from "$lib/platform/types";
  import { isSilent, LEVELS, levelOf, withLevel, type Part } from "$lib/features/studio/mix";
  import { partName } from "$lib/features/studio/partname";
  import type { RemoteCommand } from "./protocol";

  let {
    mix,
    parts,
    mixing = false,
    online,
    command,
  }: { mix: Mix; parts: Part[]; mixing?: boolean; online: boolean; command: (c: RemoteCommand) => void } = $props();
</script>

<div class="phone-mix" role="group" aria-label={t("mix.title")} aria-busy={mixing}>
  {#each parts as part (part.id)}
    {@const current = levelOf(mix, part.id)}
    {@const name = partName(part)}
    <div class="part" role="radiogroup" aria-label={name}>
      <span class="muted">{name}</span>
      {#each LEVELS as level (level)}
        <button
          class="btn"
          role="radio"
          aria-checked={current === level}
          class:off={level === "off"}
          disabled={!online || (current !== level && isSilent(withLevel(mix, part.id, level), parts))}
          onclick={() => current !== level && command({ type: "trackMix", part: part.id, level })}>{t(`mix.level.${level}`)}</button
        >
      {/each}
    </div>
  {/each}
  {#if mixing}<p class="muted small">{t("mix.mixing")}</p>{/if}
</div>

<style>
  .phone-mix { display: flex; flex-direction: column; gap: 6px; }
  .phone-mix p { margin: 0; }
  .part { display: flex; align-items: center; gap: 8px; }
  .part > .muted { width: 4.8em; flex: none; }
  .part .btn { flex: 1; min-width: 0; padding: 0 6px; }
  .part .btn[aria-checked="true"] { border-color: var(--accent); background: var(--accent-soft); font-weight: 750; }
  .part .btn.off[aria-checked="true"] { border-color: var(--live); background: var(--live-soft); }
</style>
