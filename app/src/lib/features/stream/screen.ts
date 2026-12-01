// La pantalla del templo como imagen para la emisión (D-035). Para imágenes, el archivo mismo (calidad completa);
// para PDF y presentaciones (convertidas a PDF), la página a 1920 px. Lo demás (textos, versículos) va como texto.
import { pageJpeg } from "$lib/features/output/pdf";
import { platform, type OutputContent } from "$lib/platform";

const PAGE_WIDTH = 1920;
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|bmp)$/i;

/** Se puede mandar como imagen. */
export function hasImage(content: OutputContent): boolean {
  return (content.kind === "image" && IMAGE_EXT.test(content.path)) || content.kind === "pdf";
}

/** Clave de lo que hay en pantalla: cambia con cada imagen o página distinta. */
export function imageKey(content: OutputContent): string | null {
  if (content.kind === "image") return content.path;
  if (content.kind === "pdf") return `${content.path}#${content.page}`;
  return null;
}

export async function screenImage(content: OutputContent): Promise<{ bytes: Uint8Array; ext: string } | null> {
  if (content.kind === "image") {
    const ext = IMAGE_EXT.exec(content.path)?.[1]?.toLowerCase();
    if (!ext) return null;
    const res = await fetch(platform.mediaUrl(content.path));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { bytes: new Uint8Array(await res.arrayBuffer()), ext };
  }
  if (content.kind === "pdf") {
    return { bytes: await pageJpeg(platform.mediaUrl(content.path), content.page, PAGE_WIDTH), ext: "jpg" };
  }
  return null;
}
