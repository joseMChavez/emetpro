<script lang="ts">
  // Las secciones de la canción en pantalla (D-029): saltar con un clic siguiendo de oído a los cantantes. Con
  // pista, la música va detrás de lo que se elija.
  import { t } from "$lib/i18n/index.svelte";
  import type { OutputContent } from "$lib/platform";
  import { goTo, onScreen, sectionTarget, sectionsOnScreen } from "./live.svelte";
  import { sectionName } from "./names";
  import { sectionOf } from "./song";

  let { content, disabled = false, onshow }: { content: OutputContent; disabled?: boolean; onshow: (n: number) => boolean } = $props();

  let song = $derived(onScreen.song);
  let sections = $derived(song ? (void onScreen.index, sectionsOnScreen()) : []);

  function jump(sectionId: string) {
    const n = sectionTarget(sectionId);
    if (n === null) return;
    if (!goTo(content, n)) onshow(n);
  }
</script>

{#if song && sections.length > 0}
  <div class="sections" role="group" aria-label={t("studio.sections")}>
    {#each sections as s (s.id)}
      {@const section = sectionOf(song, s.id)}
      {#if section}
        <button class="btn section" aria-pressed={s.current} {disabled} onclick={() => jump(s.id)}>
          {#if s.current}<span class="dot" aria-hidden="true"></span>{/if}{sectionName(song, section)}
        </button>
      {/if}
    {/each}
  </div>
{/if}

<style>
  .sections { display: flex; flex-wrap: wrap; gap: 6px; }
  .section { gap: 6px; }
  .section[aria-pressed="true"] { border-color: var(--live); background: var(--live-soft); font-weight: 700; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--live); }
</style>
