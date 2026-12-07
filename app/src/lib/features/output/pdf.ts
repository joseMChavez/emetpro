// WebKit (macOS/Linux) no muestra PDF dentro de la página, así que se dibujan con pdf.js en un canvas.
import { getDocument, GlobalWorkerOptions, RenderingCancelledException, type PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

const documents = new Map<string, Promise<PDFDocumentProxy>>();

// Se descarga en el hilo principal: el worker no siempre puede leer el esquema asset:// del webview.
export function loadPdf(url: string): Promise<PDFDocumentProxy> {
  let doc = documents.get(url);
  if (!doc) {
    doc = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((data) => getDocument({ data }).promise);
    doc.catch(() => documents.delete(url));
    documents.set(url, doc);
  }
  return doc;
}

export async function pageCount(url: string): Promise<number> {
  return (await loadPdf(url)).numPages;
}

/**
 * Dibuja la página ajustada (sin recortar) al tamaño del contenedor. Devuelve false si se canceló.
 * Se dibuja en un canvas aparte y se copia al final: cambiar el tamaño del visible lo borra, y mientras pdf.js
 * dibujaba se veía en blanco (un parpadeo en la pantalla y en cada miniatura).
 */
export async function renderPage(
  url: string,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  box: { width: number; height: number },
  signal: AbortSignal,
): Promise<boolean> {
  const doc = await loadPdf(url);
  const page = await doc.getPage(Math.min(Math.max(pageNumber, 1), doc.numPages));
  if (signal.aborted) return false;

  const base = page.getViewport({ scale: 1 });
  const fit = Math.min(box.width / base.width, box.height / base.height);
  const dpr = window.devicePixelRatio || 1;
  const viewport = page.getViewport({ scale: fit * dpr });
  const drawn = document.createElement("canvas");
  drawn.width = Math.floor(viewport.width);
  drawn.height = Math.floor(viewport.height);

  const task = page.render({ canvas: drawn, viewport });
  signal.addEventListener("abort", () => task.cancel(), { once: true });
  try {
    await task.promise;
    if (signal.aborted) return false;
    canvas.width = drawn.width;
    canvas.height = drawn.height;
    canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
    canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;
    canvas.getContext("2d")?.drawImage(drawn, 0, 0);
    return true;
  } catch (e) {
    if (e instanceof RenderingCancelledException) return false;
    throw e;
  } finally {
    // Soltar la memoria del canvas aparte enseguida (WebKit la retiene si no).
    drawn.width = drawn.height = 0;
  }
}

/** La página como JPEG de `width` px de ancho (miniaturas para el teléfono). */
export async function pageJpeg(url: string, pageNumber: number, width: number): Promise<Uint8Array> {
  const doc = await loadPdf(url);
  const page = await doc.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: width / base.width });
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  try {
    // «print»: pdf.js no espera a requestAnimationFrame, que se detiene cuando la ventana no se ve (con un solo
    // monitor, la salida tapa la consola) y dejaba las miniaturas del teléfono a medias.
    await page.render({ canvas, viewport, intent: "print" }).promise;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.75));
    if (!blob) throw new Error("toBlob");
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    // Soltar la memoria del canvas enseguida (WebKit la retiene si no).
    canvas.width = canvas.height = 0;
  }
}
