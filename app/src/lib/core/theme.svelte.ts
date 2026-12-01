// Tema de la consola: seguir el sistema, claro u oscuro. Se guarda en la base de datos local.
import { setSetting, settings } from "$lib/core/settings.svelte";

export type ThemeChoice = "system" | "light" | "dark";

export const theme = {
  get choice(): ThemeChoice {
    return settings.theme;
  },
};

export function setTheme(choice: ThemeChoice) {
  setSetting("theme", choice);
}

/** Tamaño de los controles: "auto" = compacta en ventanas bajas (app.css), si no cómoda. */
export type DensityChoice = "auto" | "comfortable" | "compact";

export function applyDensity(choice: DensityChoice) {
  if (choice === "auto") delete document.documentElement.dataset.density;
  else document.documentElement.dataset.density = choice;
}

export function applyTheme(choice: ThemeChoice) {
  // Sin atributo, las variables CSS siguen prefers-color-scheme.
  if (choice === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = choice;
}
