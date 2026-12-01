<script lang="ts">
  // Recorrido rápido por una serie: miniaturas para diapositivas de texto, números para versículos. En tira ("list")
  // para ir de una en una, o todas a la vez ("grid") para saltar muy atrás o muy adelante en una serie larga.
  import OutputView from "$lib/features/output/OutputView.svelte";
  import { t } from "$lib/i18n/index.svelte";
  import type { OutputContent, OutputStyle } from "$lib/platform";

  let {
    content,
    style,
    tone,
    disabled = false,
    layout = "list",
    onselect,
  }: {
    content: OutputContent;
    style: OutputStyle;
    /** "live" marca en rojo la posición actual: elegir otra cambia la pantalla al momento. */
    tone: "prepared" | "live";
    disabled?: boolean;
    layout?: "list" | "grid";
    onselect: (n: number) => void;
  } = $props();

  let strip = $state<HTMLOListElement>();

  // Mantiene visible la posición actual al avanzar, desplazando solo la tira de lado. scrollIntoView movía
  // también la columna (o la página, en ventana estrecha) hacia abajo con cada clic.
  $effect(() => {
    if (content.kind !== "text") return;
    void content.index;
    void layout;
    const current = strip?.querySelector<HTMLElement>("[aria-current='true']");
    if (!strip || !current) return;
    // En cuadrícula se ven todas: solo hace falta acercar la actual si quedó fuera de la columna.
    if (layout === "grid") {
      current.scrollIntoView({ block: "nearest" });
      return;
    }
    const box = strip.getBoundingClientRect();
    const rect = current.getBoundingClientRect();
    const left = rect.left - box.left + strip.scrollLeft;
    const right = left + rect.width;
    if (left < strip.scrollLeft) strip.scrollTo({ left: left - 8, behavior: "smooth" });
    else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollTo({ left: right - strip.clientWidth + 8, behavior: "smooth" });
  });
</script>

{#if content.kind === "text" && content.slides.length > 1}
  <ol class="thumbs {tone}" class:grid={layout === "grid"} bind:this={strip}>
    {#each content.slides as _, i (i)}
      <li>
        <button
          class="thumb"
          aria-current={i === content.index}
          aria-label={t("position.slide", { n: i + 1, total: content.slides.length })}
          {disabled}
          onclick={() => onselect(i + 1)}
        >
          <span class="mini"><OutputView content={{ ...content, index: i }} {style} preview /></span>
          <span class="num">{i + 1}</span>
        </button>
      </li>
    {/each}
  </ol>
{:else if content.kind === "scripture" && content.verses.length > 1}
  <ol class="chips {tone}" bind:this={strip}>
    {#each content.verses as verse, i (i)}
      <li>
        <button
          class="chip"
          aria-current={i === content.index}
          title={verse.text}
          {disabled}
          onclick={() => onselect(i + 1)}
        >
          {verse.reference.split(":").pop()}
        </button>
      </li>
    {/each}
  </ol>
{/if}

<style>
  /* flex: none: dentro de la columna de la consola, una lista con scroll se podía encoger hasta casi
     desaparecer en una ventana baja, y la leyenda de las flechas quedaba encima de las miniaturas. */
  ol { flex: none; list-style: none; margin: 0; padding: 2px; display: flex; gap: 8px; overflow-x: auto; }
  .thumbs li { flex: 0 0 calc(var(--row) * 3); }
  .thumbs.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(calc(var(--row) * 2.9), 1fr)); overflow: visible; }
  .thumb {
    position: relative;
    width: 100%;
    padding: 3px;
    background: var(--surface-2);
    border: 2px solid var(--border);
    border-radius: 8px;
    cursor: pointer;
  }
  .mini { position: relative; display: block; aspect-ratio: 16 / 9; border-radius: 4px; overflow: hidden; pointer-events: none; }
  .num {
    position: absolute;
    left: 7px;
    bottom: 6px;
    padding: 0 6px;
    font-size: 12px;
    font-weight: 700;
    border-radius: 4px;
    background: rgb(0 0 0 / 0.65);
    color: #fff;
  }
  .chips { flex-wrap: wrap; overflow: visible; gap: 6px; }
  .chip {
    min-width: var(--ctl);
    min-height: calc(var(--ctl) - 2px);
    padding: 0 10px;
    font: inherit;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--text);
    background: var(--surface-2);
    border: 2px solid var(--border);
    border-radius: 8px;
    cursor: pointer;
  }
  button:disabled { cursor: default; opacity: 0.6; }
  .prepared [aria-current="true"] { border-color: var(--accent); background: var(--accent-soft); }
  .live [aria-current="true"] { border-color: var(--live); background: var(--live-soft); }
</style>
