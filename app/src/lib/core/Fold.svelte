<script lang="ts">
  // Un bloque que se abre y se cierra (en «En pantalla», el editor…). Cerrado, la cabecera dice cómo está lo de
  // dentro («Mezcla: voz quitada»), así no hace falta abrirlo para saberlo. Lo abierto se recuerda en Ajustes.
  import type { Snippet } from "svelte";
  import { setSetting, settings } from "$lib/core/settings.svelte";

  let {
    id,
    title,
    summary = "",
    changed = false,
    children,
  }: {
    /** Clave con que se recuerda abierto. */
    id: string;
    title: string;
    /** Cómo está, en pocas palabras, para verlo cerrado. */
    summary?: string;
    /** Lo de dentro no está como se guardó: la cabecera lo destaca. */
    changed?: boolean;
    children: Snippet;
  } = $props();

  let open = $derived(settings.stageOpen.includes(id));

  function toggle() {
    const rest = settings.stageOpen.filter((x) => x !== id);
    setSetting("stageOpen", open ? rest : [...rest, id]);
  }
</script>

<section class="fold" class:open>
  <button type="button" class="head" aria-expanded={open} onclick={toggle}>
    <span class="caret" aria-hidden="true">{open ? "▾" : "▸"}</span>
    <span class="title">{title}</span>
    {#if summary}<span class="summary" class:changed>{summary}</span>{/if}
  </button>
  {#if open}
    <div class="body">{@render children()}</div>
  {/if}
</section>

<style>
  .fold { flex: none; border: 1px solid var(--border); border-radius: 8px; }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: var(--ctl);
    padding: 0 10px;
    font: inherit;
    font-weight: 650;
    text-align: left;
    color: var(--text);
    background: none;
    border: 0;
    border-radius: inherit;
    cursor: pointer;
  }
  .head:hover { background: var(--surface-2); }
  .caret { width: 1em; color: var(--muted); font-size: 0.8em; }
  .title { flex: none; }
  .summary { margin-left: auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; font-size: 0.9em; color: var(--muted); }
  .summary.changed { color: var(--accent); font-weight: 650; }
  .body { display: flex; flex-direction: column; gap: 8px; padding: 2px 10px 10px; }
</style>
