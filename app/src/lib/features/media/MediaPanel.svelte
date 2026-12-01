<script lang="ts">
  import OfficeDownload from "$lib/features/presentations/OfficeDownload.svelte";
  import { t } from "$lib/i18n/index.svelte";
  import { canOfferOffice, loadOffice } from "$lib/features/presentations/office.svelte";
  import { toMessage, type Message } from "$lib/core/messages";
  import { platform, type MediaFile, type OutputContent } from "$lib/platform";

  let {
    prepared,
    onprepare,
    onerror,
  }: {
    prepared: OutputContent;
    onprepare: (content: OutputContent) => void;
    onerror: (message: Message) => void;
  } = $props();

  const ICONS = { image: "🖼", video: "🎬", pdf: "📄", presentation: "📊" } as const;

  let media = $state<MediaFile[]>([]);
  let note = $state("");
  let preparedPath = $derived("path" in prepared ? prepared.path : null);
  /** Presentación → PDF ya convertido, para no volver a pedirlo. */
  let converted = $state<Record<string, string>>({});
  /** Presentación que se está convirtiendo ahora. */
  let converting = $state<string | null>(null);
  /** Lo último que se pidió preparar: si llega tarde una conversión anterior, no lo pisa. */
  let requested: string | null = null;
  let officeMissing = $state(false);
  /** Presentación que no se pudo convertir: se ofrece descargar LibreOffice y, al terminar, se reintenta. */
  let needsOffice = $state<MediaFile | null>(null);

  function prepare(file: MediaFile) {
    requested = file.path;
    switch (file.kind) {
      case "image": return onprepare({ kind: "image", path: file.path });
      case "video": return onprepare({ kind: "video", path: file.path, paused: false });
      case "pdf": return onprepare({ kind: "pdf", path: file.path, page: 1 });
      case "presentation": return preparePresentation(file);
    }
  }

  // Una presentación se muestra como el PDF que hace de ella PowerPoint, Keynote o LibreOffice (diapositiva = página).
  async function preparePresentation(file: MediaFile) {
    let pdf = converted[file.path];
    if (!pdf) {
      converting = file.path;
      try {
        pdf = await platform.convertPresentation(file.path);
        converted[file.path] = pdf;
        officeMissing = false;
        needsOffice = null;
      } catch (e) {
        const missing = (e as { code?: string })?.code === "officeNotInstalled";
        await loadOffice().catch(() => {});
        if (canOfferOffice()) needsOffice = file;
        else if (missing) officeMissing = true;
        if (!missing) onerror(toMessage(e));
        return;
      } finally {
        if (converting === file.path) converting = null;
      }
    }
    if (requested === file.path) onprepare({ kind: "pdf", path: pdf, page: 1 });
  }

  function retryWithOffice() {
    const file = needsOffice;
    needsOffice = null;
    officeMissing = false;
    if (file) prepare(file);
  }

  /** Añade sin repetir y prepara el primero nuevo, para verlo enseguida en la vista previa. */
  function append(picked: MediaFile[]) {
    const known = new Set(media.map((m) => m.path));
    const fresh = picked.filter((m) => !known.has(m.path));
    media = [...media, ...fresh];
    if (fresh.length > 0) prepare(fresh[0]);
  }

  async function addFiles() {
    note = "";
    try {
      append(await platform.pickMedia(t("dialog.title"), t("dialog.filter")));
    } catch (e) {
      onerror(toMessage(e));
    }
  }

  async function addFolder() {
    note = "";
    try {
      const picked = await platform.pickMediaFolder(t("media.folderTitle"));
      if (picked === null) return;
      if (picked.length === 0) note = t("media.folderEmpty");
      append(picked);
    } catch (e) {
      onerror(toMessage(e));
    }
  }

  // Solo la lista: el archivo sigue en el disco y lo que está en pantalla no cambia.
  function remove(path: string) {
    media = media.filter((m) => m.path !== path);
  }

  function folderOf(path: string) {
    const parts = path.split(/[\\/]/);
    return parts.length > 1 ? parts[parts.length - 2] : "";
  }
</script>

<div class="media-panel">
  <div class="actions">
    <button class="btn" onclick={addFiles}>{t("media.addFiles")}</button>
    <button class="btn" onclick={addFolder}>{t("media.addFolder")}</button>
    {#if media.length > 0}
      <span class="muted small count">{t("media.count", { count: media.length })}</span>
      <button class="btn ghost" onclick={() => (media = [])}>{t("media.clear")}</button>
    {/if}
  </div>
  {#if note}<p class="muted small">{note}</p>{/if}
  {#if needsOffice}
    <div class="office">
      <p class="small">{t("media.officeOffer")}</p>
      <OfficeDownload onready={retryWithOffice} />
    </div>
  {:else if officeMissing}
    <p class="warn">{t("media.noOffice")}</p>
  {/if}

  {#if media.length === 0}
    <p class="muted">{t("media.empty")}</p>
  {:else}
    <!-- Una línea por archivo; la ✕ aparece al pasar el ratón (D-034). Las ayudas, en la etiqueta de la lista. -->
    <ul title={t("media.removeHint")}>
      {#each media as file (file.path)}
        <li class:chosen={file.path === preparedPath || (preparedPath !== null && converted[file.path] === preparedPath)}>
          <button class="item" onclick={() => prepare(file)} title={file.path}>
            <span class="icon" aria-hidden="true">{ICONS[file.kind]}</span>
            <span class="name">
              {file.name}
              <span class="muted small folder">{folderOf(file.path)}</span>
            </span>
            {#if converting === file.path}
              <span class="kind small busy" title={t("media.convertingHint")}>{t("media.converting")}</span>
            {:else}
              <span class="kind muted small" title={file.kind === "presentation" ? t("media.presentationNote") : undefined}>{t(`kind.${file.kind}`)}{file.kind === "presentation" ? " ?" : ""}</span>
            {/if}
          </button>
          <button class="remove" onclick={() => remove(file.path)} aria-label={t("media.remove", { name: file.name })} title={t("media.remove", { name: file.name })}>✕</button>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .media-panel { display: flex; flex-direction: column; gap: var(--gap); }
  .office { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; }
  .office p { margin: 0; }
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .count { margin-left: auto; }
  ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
  li {
    display: flex;
    align-items: stretch;
    border: 1px solid transparent;
    border-radius: 8px;
  }
  li:hover { background: var(--surface-2); }
  li.chosen { border-color: var(--accent); background: var(--accent-soft); }
  .item {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: var(--row);
    padding: 2px 8px;
    font: inherit;
    text-align: left;
    color: var(--text);
    background: transparent;
    border: 0;
    cursor: pointer;
  }
  .icon { font-size: 15px; }
  .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .folder { margin-left: 6px; }
  .remove {
    flex: none;
    display: none;
    width: var(--row);
    font: inherit;
    font-size: 15px;
    color: var(--muted);
    background: transparent;
    border: 0;
    border-radius: 0 8px 8px 0;
    cursor: pointer;
  }
  li:hover .remove, li:focus-within .remove { display: block; }
  .remove:hover { color: var(--live); background: var(--live-soft); }
  .busy { color: var(--accent); font-weight: 600; animation: pulse 1.2s ease-in-out infinite alternate; }
  @keyframes pulse { from { opacity: 1; } to { opacity: 0.45; } }
  .warn { padding: 8px 12px; border-radius: 8px; background: var(--warn-bg); color: var(--warn-text); font-size: 14px; }
</style>
