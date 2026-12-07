// El backend manda el estado completo con cada cambio, como objetos nuevos aunque lo que traen sea igual.
// Si se asignan tal cual, todo lo que los usa se vuelve a dibujar: con una presentación, cada miniatura de la tira
// se redibuja con pdf.js en el hilo de la interfaz y la consola entera parpadea y se traba (más visible en Windows).
// Por eso solo se asigna lo que de verdad cambió.

/** Iguales por contenido (los estados que llegan del backend son JSON). */
export function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** Copia a `target` solo los campos de `source` que cambiaron; los demás conservan su objeto (y lo ya dibujado). */
export function assignChanged<T extends object>(target: T, source: T): void {
  for (const key of Object.keys(source) as (keyof T)[]) {
    if (!sameValue(target[key], source[key])) target[key] = source[key];
  }
}
