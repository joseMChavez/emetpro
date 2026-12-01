<script lang="ts">
  import "../app.css";
  import { i18n } from "$lib/i18n/index.svelte";
  import { loadLibrary } from "$lib/features/songs/library.svelte";
  import { loadPlans } from "$lib/features/plans/plans.svelte";
  import { platform } from "$lib/platform";
  import { loadSettings, settings } from "$lib/core/settings.svelte";
  import { applyDensity, applyTheme, theme } from "$lib/core/theme.svelte";

  // Cualquier error no controlado queda en el registro de la app para poder diagnosticarlo.
  window.addEventListener("error", (e) => {
    if (location.pathname.startsWith("/remote")) return;
    platform.logError(`${e.message} (${e.filename}:${e.lineno})`).catch(() => {});
  });
  window.addEventListener("unhandledrejection", (e) => {
    if (location.pathname.startsWith("/remote")) return;
    const reason = e.reason instanceof Error ? `${e.reason.message}\n${e.reason.stack}` : JSON.stringify(e.reason);
    platform.logError(`promesa sin capturar: ${reason}`).catch(() => {});
  });

  let { children } = $props();

  // Los ajustes se leen antes de dibujar: así no se ve un instante con el idioma o el tema equivocados.
  // La biblioteca de letras, los planes y la migración desde localStorage solo hacen falta en la consola.
  // El control remoto (/remote) se abre en el navegador del teléfono: no hay Tauri ni ajustes que leer.
  const isOutput = location.pathname.startsWith("/output");
  const isRemote = location.pathname.startsWith("/remote");
  const ready = isRemote
    ? Promise.resolve()
    : isOutput
      ? loadSettings({ migrate: false })
      : loadSettings({ migrate: true }).then(() => Promise.all([loadLibrary(), loadPlans()]));

  $effect(() => applyTheme(theme.choice));
  $effect(() => applyDensity(settings.density));
  $effect(() => {
    document.documentElement.lang = i18n.locale;
  });
</script>

{#await ready then}
  {@render children()}
{/await}
