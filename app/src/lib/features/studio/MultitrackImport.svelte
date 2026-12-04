<script lang="ts">
  // Importar una multipista (D-039): se elige la carpeta o el zip tal como se descargó de la tienda, la app propone
  // qué es cada pista por su nombre, el usuario lo revisa y se importa. El clic y la guía nunca suenan en el templo.
  import { onMount } from "svelte";
  import { t } from "$lib/i18n/index.svelte";
  import { platform, type ImportedMultitrack, type MultitrackRole, type MultitrackScan, type PartKind } from "$lib/platform";
  import { toMessage, type Message } from "$lib/core/messages";

  let {
    title,
    hasTrack,
    disabled = false,
    prepare,
    onimported,
  }: {
    /** El título de la canción (si está vacío, se propone el de la carpeta). */
    title: string;
    /** La canción ya tiene pista: se avisa que se reemplaza. */
    hasTrack: boolean;
    disabled?: boolean;
    /** Antes de importar (p. ej. pausar la pista del editor). */
    prepare?: () => void;
    onimported: (result: ImportedMultitrack, title: string) => void | Promise<void>;
  } = $props();

  const KINDS: PartKind[] = [
    "vocals", "choir", "drums", "percussion", "bass", "piano", "keys", "synth", "acousticGuitar", "electricGuitar", "guitar", "strings", "winds", "other",
  ];
  const SPECIAL = ["click", "guide", "skip"] as const;

  let scan = $state<MultitrackScan | null>(null);
  /** Lo elegido para cada archivo, en el orden de `scan.files`. */
  let rows = $state<{ role: MultitrackRole; label: string }[]>([]);
  let picking = $state(false);
  let progress = $state<{ done: number; total: number } | null>(null);
  let error = $state<Message | null>(null);

  let parts = $derived(rows.filter((r) => r.role !== "click" && r.role !== "guide" && r.role !== "skip").length);
  let clicks = $derived(rows.filter((r) => r.role === "click").length);
  let guides = $derived(rows.filter((r) => r.role === "guide").length);
  let importing = $derived(progress !== null);
  let problem = $derived<"multitrack.noPart" | "multitrack.oneClick" | null>(
    parts === 0 ? "multitrack.noPart" : clicks > 1 || guides > 1 ? "multitrack.oneClick" : null,
  );

  onMount(() => {
    const off = platform.onMultitrackProgress((p) => {
      if (progress) progress = p;
    });
    return () => {
      off.then((f) => f());
    };
  });

  async function pick(folder: boolean) {
    if (picking || disabled) return;
    picking = true;
    error = null;
    try {
      const found = await platform.studioMultitrackPick(folder, t("multitrack.pickTitle"), t("multitrack.filter"));
      if (!found) return;
      scan = found;
      rows = found.files.map((f) => ({ role: f.role, label: f.label }));
    } catch (e) {
      error = toMessage(e);
    } finally {
      picking = false;
    }
  }

  async function start() {
    if (!scan || problem) return;
    prepare?.();
    error = null;
    progress = { done: 0, total: rows.filter((r) => r.role !== "skip").length };
    const name = title.trim() || scan.title;
    try {
      const choices = rows.map((r, index) => ({ index, role: r.role, label: r.label }));
      const result = await platform.studioMultitrackImport(scan.id, choices, name);
      await onimported(result, name);
      scan = null;
    } catch (e) {
      const message = toMessage(e);
      if (message.key !== "error.multitrackCanceled") error = message;
      // La lista elegida se usó: hay que volver a elegir.
      scan = null;
    } finally {
      progress = null;
    }
  }

  function close() {
    scan = null;
    error = null;
  }

  function size(bytes: number): string {
    return `${Math.max(1, Math.round(bytes / 1_048_576))} MB`;
  }
</script>

<div class="multitrack">
  {#if !scan && !importing}
    <div class="row">
      <span class="muted small">{t("multitrack.import")}:</span>
      <button type="button" class="btn small-btn" onclick={() => pick(true)} disabled={disabled || picking}>{t("multitrack.pickFolder")}</button>
      <button type="button" class="btn small-btn" onclick={() => pick(false)} disabled={disabled || picking}>{t("multitrack.pickFiles")}</button>
    </div>
    <p class="muted small">{t("multitrack.hint")}</p>
  {/if}

  {#if scan && !importing}
    <div class="box" role="group" aria-label={t("multitrack.import")}>
      <p class="small">{t("multitrack.review")}</p>
      {#if hasTrack}<p class="warn small">{t("multitrack.replace")}</p>{/if}
      <table>
        <thead>
          <tr><th>{t("multitrack.file")}</th><th>{t("multitrack.role")}</th><th>{t("multitrack.name")}</th></tr>
        </thead>
        <tbody>
          {#each scan.files as file, i (i)}
            <tr class:skip={rows[i].role === "skip"}>
              <td class="file" title={file.name}>{file.name} <span class="muted">· {size(file.bytes)}</span></td>
              <td>
                <select class="field compact" bind:value={rows[i].role} aria-label={t("multitrack.role")}>
                  {#each KINDS as kind (kind)}<option value={kind}>{t(`part.kind.${kind}`)}</option>{/each}
                  {#each SPECIAL as role (role)}<option value={role}>{t(`multitrack.roleName.${role}`)}</option>{/each}
                </select>
              </td>
              <td><input class="field compact" bind:value={rows[i].label} maxlength="60" aria-label={t("multitrack.name")} disabled={rows[i].role === "skip"} /></td>
            </tr>
          {/each}
        </tbody>
      </table>
      {#if scan.unreadable.length > 0}<p class="warn small">{t("multitrack.unreadable", { files: scan.unreadable.join(", ") })}</p>{/if}
      <p class="muted small">{t("multitrack.clickNote")}</p>
      {#if problem}<p class="warn small" role="status">{t(problem)}</p>{/if}
      <div class="row end">
        <button type="button" class="btn ghost small-btn" onclick={close}>{t("multitrack.cancel")}</button>
        <button type="button" class="btn small-btn" onclick={start} disabled={!!problem || disabled}>{t("multitrack.confirm", { n: parts })}</button>
      </div>
    </div>
  {/if}

  {#if progress}
    <div class="row" role="status">
      <span class="small">{t("multitrack.importing", { done: progress.done, total: progress.total })}</span>
      <progress max={Math.max(1, progress.total)} value={progress.done}></progress>
      <button type="button" class="btn ghost small-btn" onclick={() => platform.studioMultitrackCancel()}>{t("multitrack.cancel")}</button>
    </div>
  {/if}
  {#if error}<p class="warn small" role="status">{t(error.key, error.params)}</p>{/if}
</div>

<style>
  .multitrack { display: flex; flex-direction: column; gap: 6px; }
  .multitrack p { margin: 0; }
  .row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  .row.end { justify-content: flex-end; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th { text-align: left; font-weight: 600; color: var(--muted); padding: 2px 4px; }
  td { padding: 2px 4px; vertical-align: middle; }
  td.file { max-width: 14em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  tr.skip td.file { text-decoration: line-through; color: var(--muted); }
  td input, td select { width: 100%; }
  /* Los tipos («Guitarra eléctrica», «Guía hablada») no deben cortarse. */
  td select { min-width: 12em; }
  progress { flex: 1; min-width: 120px; accent-color: var(--accent); }
</style>
