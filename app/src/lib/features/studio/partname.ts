// El nombre de una parte para mostrarlo: el de la multipista («EG 1») o, en una pista separada, el traducido.
import { t } from "$lib/i18n/index.svelte";
import type { StemPart } from "$lib/platform/types";
import type { Part } from "./mix";

export function partName(part: Part): string {
  return part.label ?? t(`mix.part.${part.id as StemPart}`);
}
