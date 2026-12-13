import { describe, expect, it } from "vitest";
import type { MediaSong } from "$lib/platform/types";
import { dropTroubledTimings, emptySong, expand, hasTroubledTimings, sectionText, studioContent, withText } from "./song";
import { activeWord, clearEntry, clearStart, clearWords, distributeSlides, entryHeads, formatTime, markInSequence, markSection, markStart, markWord, nextStart, occurrences, rowIndex, rowRef, slideAt, slideRanges, slideStarts, slideWords, step, wordsInSlide } from "./timeline";

function song(): MediaSong {
  return {
    ...emptySong("s"),
    title: "Sublime gracia",
    mode: "track",
    audio: { path: "/pistas/a.mp3", name: "a.mp3", durationMs: 100_000 },
    sections: [
      { id: "intro", kind: "intro", label: "", slides: [] },
      { id: "v1", kind: "verse", label: "", slides: [{ id: "v1a", lines: ["Sublime gracia"] }] },
      { id: "coro", kind: "chorus", label: "", slides: [{ id: "c1", lines: ["Gloria"] }, { id: "c2", lines: ["Amén"] }] },
    ],
    order: [
      { id: "e0", section: "intro", timing: { startMs: 0, slides: [] } },
      { id: "e1", section: "v1", timing: { startMs: 8_000, slides: [{ slide: "v1a", startMs: 8_000 }] } },
      { id: "e2", section: "coro", timing: { startMs: 20_000, slides: [{ slide: "c1", startMs: 20_000 }, { slide: "c2", startMs: 30_000 }] } },
      { id: "e3", section: "coro", timing: { startMs: 60_000, slides: [{ slide: "c1", startMs: 60_000 }, { slide: "c2", startMs: 70_000 }] } },
    ],
  };
}

describe("desplegar", () => {
  it("el coro aparece cada vez; la instrumental es una diapositiva vacía", () => {
    const content = studioContent(song(), "Sublime gracia");
    expect(content).toMatchObject({ kind: "text", slides: ["", "Sublime gracia", "Gloria", "Amén", "Gloria", "Amén"], index: 0, studio: "s" });
  });

  it("una aparición de una sección que no existe se salta", () => {
    const s = song();
    s.order.push({ id: "e9", section: "nada" });
    expect(expand(s)).toHaveLength(6);
  });

  it("al editar el texto, cada diapositiva conserva su id y con él sus tiempos", () => {
    const coro = song().sections[2];
    expect(sectionText(coro)).toBe("Gloria\n\nAmén");
    const edited = withText(coro, "Gloria a Dios\n\n Amén \n\nAleluya", () => "nueva");
    expect(edited.slides).toEqual([
      { id: "c1", lines: ["Gloria a Dios"] },
      { id: "c2", lines: ["Amén"] },
      { id: "nueva", lines: ["Aleluya"] },
    ]);
  });
});

describe("tiempo → diapositiva, [inicio, fin)", () => {
  const starts = slideStarts(expand(song()));

  it("comienzo de cada diapositiva desplegada", () => {
    expect(starts).toEqual([0, 8_000, 20_000, 30_000, 60_000, 70_000]);
  });

  it("la que suena en cada instante, con el comienzo incluido y el final excluido", () => {
    expect(slideAt(starts, 0)).toBe(0);
    expect(slideAt(starts, 7_999)).toBe(0);
    expect(slideAt(starts, 8_000)).toBe(1);
    expect(slideAt(starts, 29_999)).toBe(2);
    expect(slideAt(starts, 30_000)).toBe(3);
    // El segundo coro es otra aparición: otras posiciones.
    expect(slideAt(starts, 65_000)).toBe(4);
    expect(slideAt(starts, 99_999)).toBe(5);
  });

  it("sin tiempo no se elige; antes de la primera, ninguna", () => {
    expect(slideAt([null, 5_000], 1_000)).toBeNull();
    expect(slideAt([null, 5_000, null], 9_000)).toBe(1);
    expect(nextStart(starts, 20_000)).toBe(30_000);
    expect(nextStart(starts, 70_000)).toBeNull();
  });
});

describe("marcar tiempos", () => {
  it("marcar el primer coro mueve su aparición; el segundo coro no cambia", () => {
    const s = song();
    const ex = expand(s);
    const moved = markStart(s, ex, 2, 21_000);
    expect(moved.order[2].timing).toEqual({ startMs: 21_000, slides: [{ slide: "c1", startMs: 21_000 }, { slide: "c2", startMs: 30_000 }] });
    expect(moved.order[3]).toBe(s.order[3]);
    // La original no se toca.
    expect(s.order[2].timing!.startMs).toBe(20_000);
  });

  it("marcar una aparición sin tiempo la crea; quitar el último tiempo la deja sin tiempo", () => {
    const s = song();
    s.order[3].timing = null;
    const ex = expand(s);
    const second = markStart(s, ex, 5, 71_000);
    expect(second.order[3].timing).toEqual({ startMs: 71_000, slides: [{ slide: "c2", startMs: 71_000 }] });
    const both = markStart(second, expand(second), 4, 60_000);
    expect(both.order[3].timing).toEqual({ startMs: 60_000, slides: [{ slide: "c1", startMs: 60_000 }, { slide: "c2", startMs: 71_000 }] });
    const cleared = clearStart(clearStart(both, expand(both), 4), expand(both), 5);
    expect(cleared.order[3].timing).toBeNull();
  });

  it("al mover una diapositiva, sus líneas y palabras se mueven con ella", () => {
    const s = song();
    s.order[1].timing!.slides[0].lines = [{ startMs: 8_000, endMs: 9_000, words: [8_000, 8_500] }];
    const moved = markStart(s, expand(s), 1, 8_200);
    expect(moved.order[1].timing!.slides[0].lines).toEqual([{ startMs: 8_200, endMs: 9_200, words: [8_200, 8_700] }]);
  });

  it("instrumental: marca el comienzo de su aparición", () => {
    const s = song();
    expect(markStart(s, expand(s), 0, 500).order[0].timing).toEqual({ startMs: 500, slides: [] });
  });

  it("formato de tiempo", () => {
    expect(formatTime(0)).toBe("0:00.0");
    expect(formatTime(83_456)).toBe("1:23.4");
  });
});

describe("tramos en la grabación y avance (orden propio)", () => {
  // Desplegada: 0 intro, 1 estrofa, 2-3 coro, 4-5 coro otra vez. Pista de 100 s.
  const ranges = (s: MediaSong) => slideRanges(expand(s), s.audio!.durationMs);

  it("cada diapositiva dura hasta el siguiente comienzo en la grabación", () => {
    expect(ranges(song())).toEqual([
      { start: 0, end: 8_000, own: true },
      { start: 8_000, end: 20_000, own: true },
      { start: 20_000, end: 30_000, own: true },
      { start: 30_000, end: 60_000, own: true },
      { start: 60_000, end: 70_000, own: true },
      { start: 70_000, end: 100_000, own: true },
    ]);
  });

  it("una estrofa repetida al final sin tiempo propio usa el de la primera vez", () => {
    const s = song();
    s.order.push({ id: "e4", section: "v1" });
    expect(ranges(s)[6]).toEqual({ start: 8_000, end: 20_000, own: false });
    // Una sección que nunca suena no tiene tramo.
    s.sections.push({ id: "puente", kind: "bridge", label: "", slides: [{ id: "p1", lines: ["Puente"] }] });
    s.order.push({ id: "e5", section: "puente" });
    expect(ranges(s)[7]).toBeNull();
  });

  it("dentro de la diapositiva, nada; al terminarla, la siguiente donde sigue la grabación", () => {
    const s = song();
    const r = ranges(s);
    const st = slideStarts(expand(s));
    expect(step(r, st, 1, 15_000)).toEqual({ kind: "stay" });
    expect(step(r, st, 1, 20_000)).toEqual({ kind: "show", index: 2 });
    // La última: al final de la pista no hay siguiente.
    expect(step(r, st, 5, 100_000)).toEqual({ kind: "stay" });
  });

  it("orden propio: al terminar una diapositiva, la siguiente del orden salta a donde suena en la grabación", () => {
    // Pista de 200 s: intro 0, estrofa 8, coro 20/30, coro 60/70, y una intro final a los 90 s.
    // Orden propio: después del 2.º coro, otra vez la estrofa 1 (sin tiempo propio: usa el de los 8 s) y la intro final.
    const s = song();
    s.audio = { ...s.audio!, durationMs: 200_000 };
    s.order = [...s.order, { id: "otra", section: "v1" }, { id: "fin", section: "intro", timing: { startMs: 90_000, slides: [] } }];
    const r = slideRanges(expand(s), 200_000);
    const st = slideStarts(expand(s));
    // 0 intro, 1 estrofa, 2-3 coro, 4-5 coro, 6 estrofa repetida, 7 intro final.
    expect(r[5]).toEqual({ start: 70_000, end: 90_000, own: true });
    expect(r[6]).toEqual({ start: 8_000, end: 20_000, own: false });
    expect(step(r, st, 5, 90_000)).toEqual({ kind: "show", index: 6, seek: 8_000 });
    // Sonando la estrofa repetida (los 8-20 s de la grabación) no vuelve a la primera vez.
    expect(step(r, st, 6, 12_000)).toEqual({ kind: "stay" });
    // Al terminarla, la intro final, que suena a los 90 s: otro salto.
    expect(step(r, st, 6, 20_000)).toEqual({ kind: "show", index: 7, seek: 90_000 });
  });

  it("si se movió la barra a otra parte, la diapositiva que suena allí", () => {
    const s = song();
    expect(step(ranges(s), slideStarts(expand(s)), 1, 65_000)).toEqual({ kind: "show", index: 4 });
    expect(step(ranges(s), slideStarts(expand(s)), 4, 2_000)).toEqual({ kind: "show", index: 0 });
  });
});

describe("sincronizar sin dejar errores", () => {
  it("volver a marcar una diapositiva que se pasó quita las siguientes que quedarían antes", () => {
    // Desplegada: 0 intro (0), 1 estrofa (8 s), 2-3 coro (20/30), 4-5 coro (60/70).
    // Se pasó la estrofa: se vuelve a marcar a los 25 s, después del comienzo del coro (20 s).
    const s = song();
    const fixed = markInSequence(s, expand(s), 1, 25_000);
    expect(slideStarts(expand(fixed))).toEqual([0, 25_000, null, 30_000, 60_000, 70_000]);
    // Y la siguiente marca (el coro, a los 27 s) sigue en orden.
    const again = markInSequence(fixed, expand(fixed), 2, 27_000);
    expect(slideStarts(expand(again))).toEqual([0, 25_000, 27_000, 30_000, 60_000, 70_000]);
  });

  it("marcar en orden no quita nada", () => {
    const s = song();
    expect(markInSequence(s, expand(s), 2, 21_000).order[3]).toBe(s.order[3]);
    expect(slideStarts(expand(markInSequence(s, expand(s), 2, 21_000)))).toEqual([0, 8_000, 21_000, 30_000, 60_000, 70_000]);
  });

  it("quitar solo los tiempos con errores", () => {
    const s = song();
    const issues = [
      { code: "slideOutsideEntry" as const, severity: "error" as const, at: { entry: "e2", section: "coro", slide: "c2" } },
      { code: "timeOutOfTrack" as const, severity: "error" as const, at: { entry: "e3" } },
      { code: "untimedEntry" as const, severity: "warning" as const, at: { entry: "e1" } },
    ];
    expect(hasTroubledTimings(issues)).toBe(true);
    const clean = dropTroubledTimings(s, issues);
    expect(clean.order[2].timing!.slides.map((c) => c.slide)).toEqual(["c1"]);
    expect(clean.order[3].timing).toBeNull();
    // Los avisos no se tocan.
    expect(clean.order[1]).toBe(s.order[1]);
    expect(hasTroubledTimings([{ code: "missingTitle", severity: "error", at: {} }])).toBe(false);
  });
});

describe("palabra por palabra", () => {
  // La estrofa tiene una línea de dos palabras: «Sublime gracia». El coro: «Gloria» y «Amén».
  it("marcar cada palabra: la primera marca también la diapositiva; las palabras quedan en su línea", () => {
    let s = song();
    s.sections[1].slides[0].lines = ["Sublime gracia", "del Señor"];
    expect(wordsInSlide(s.sections[1].slides[0].lines)).toBe(4);
    for (const [w, ms] of [[0, 8_100], [1, 8_600], [2, 9_400], [3, 9_900]] as const) s = markWord(s, expand(s), 1, w, ms);
    const cue = s.order[1].timing!.slides[0];
    expect(cue.startMs).toBe(8_100);
    expect(cue.lines).toEqual([
      { startMs: 8_100, words: [8_100, 8_600] },
      { startMs: 9_400, words: [9_400, 9_900] },
    ]);
    expect(slideWords(expand(s))[1]).toEqual([8_100, 8_600, 9_400, 9_900]);
    // Volver a marcar la segunda palabra quita las que venían después.
    s = markWord(s, expand(s), 1, 1, 8_700);
    expect(slideWords(expand(s))[1]).toEqual([8_100, 8_700, null, null]);
    // Borrar las palabras deja la diapositiva marcada.
    s = clearWords(s, expand(s), 1);
    expect(s.order[1].timing!.slides[0]).toEqual({ slide: "v1a", startMs: 8_100 });
    expect(slideWords(expand(s))[1]).toBeNull();
  });

  it("la palabra que suena es la última que empezó", () => {
    const words = [1_000, 1_500, null, 2_500];
    expect(activeWord(words, 999)).toBeNull();
    expect(activeWord(words, 1_000)).toBe(0);
    expect(activeWord(words, 2_000)).toBe(1);
    expect(activeWord(words, 3_000)).toBe(3);
    expect(activeWord(null, 3_000)).toBeNull();
  });

  it("un coro repetido sin palabras propias usa las de la otra vez", () => {
    let s = song();
    s = markWord(s, expand(s), 2, 0, 20_000);
    expect(slideWords(expand(s))[2]).toEqual([20_000]);
    // El segundo coro (índice 4) no tiene palabras propias: usa las del primero (la pista salta allí).
    expect(slideWords(expand(s))[4]).toEqual([20_000]);
  });
});

describe("repetir una sección", () => {
  it("al terminar la última diapositiva de la sección, vuelve a su primera", () => {
    const s = song();
    const r = slideRanges(expand(s), 100_000);
    const st = slideStarts(expand(s));
    // El primer coro: diapositivas 2 (20-30 s) y 3 (30-60 s).
    const loop = { first: 2, last: 3 };
    expect(step(r, st, 3, 45_000, loop)).toEqual({ kind: "stay" });
    expect(step(r, st, 3, 59_950, loop)).toEqual({ kind: "show", index: 2, seek: 20_000 });
    // Sin repetir, sigue con la siguiente.
    expect(step(r, st, 3, 60_000)).toEqual({ kind: "show", index: 4 });
    // En la primera diapositiva de la sección no se repite todavía.
    expect(step(r, st, 2, 29_990, loop)).toEqual({ kind: "stay" });
  });
});

describe("marcar por secciones y repartir", () => {
  /** Un coro de tres diapositivas, con 4, 1 y 1 palabras. */
  function three(): MediaSong {
    const s = song();
    s.sections[2].slides = [
      { id: "c1", lines: ["Gloria a Dios", "Amén"] },
      { id: "c2", lines: ["Aleluya"] },
      { id: "c3", lines: ["Santo"] },
    ];
    s.order = [
      { id: "e0", section: "intro", timing: { startMs: 0, slides: [] } },
      { id: "e2", section: "coro", timing: { startMs: 20_000, slides: [] } },
      { id: "e1", section: "v1", timing: { startMs: 40_000, slides: [] } },
    ];
    return s;
  }

  it("reparte según las palabras hasta el siguiente comienzo en la grabación", () => {
    const { song: out, filled } = distributeSlides(three(), 100_000);
    expect(filled).toBe(2);
    // Pesos 7, 4, 4 sobre 20 s.
    const cues = out.order[1].timing!.slides;
    expect(cues.map((c) => [c.slide, c.startMs, c.auto])).toEqual([
      ["c2", 29_333, true],
      ["c3", 34_667, true],
    ]);
    // Avanza solo: cada una tiene su tramo.
    const ranges = slideRanges(expand(out), 100_000);
    expect(ranges.slice(1, 4).map((r) => [r!.start, r!.end])).toEqual([
      [20_000, 29_333],
      [29_333, 34_667],
      [34_667, 40_000],
    ]);
  });

  it("lo marcado a mano se queda y hace de tope; lo repartido se vuelve a repartir", () => {
    const s = three();
    s.order[1].timing!.slides = [{ slide: "c3", startMs: 36_000 }];
    const first = distributeSlides(s, 100_000).song;
    expect(first.order[1].timing!.slides.map((c) => [c.slide, c.startMs, !!c.auto])).toEqual([
      ["c2", 30_182, true],
      ["c3", 36_000, false],
    ]);
    // La sección siguiente empieza antes: se vuelve a repartir con el nuevo final.
    const moved = { ...first, order: first.order.map((e, i) => (i === 2 ? { ...e, timing: { startMs: 38_000, slides: [] } } : e)) };
    expect(distributeSlides(moved, 100_000).song.order[1].timing!.slides.map((c) => c.startMs)).toEqual([30_182, 36_000]);
    const clean = distributeSlides({ ...moved, order: moved.order.map((e, i) => (i === 1 ? { ...e, timing: { startMs: 20_000, slides: [] } } : e)) }, 100_000);
    expect(clean.song.order[1].timing!.slides.map((c) => c.startMs)).toEqual([28_400, 33_200]);
  });

  it("Espacio por secciones: marca la aparición y descarta lo repartido dentro de ella", () => {
    const repartida = distributeSlides(three(), 100_000).song;
    const ex = expand(repartida);
    expect(entryHeads(ex)).toEqual([0, 1, 4]);
    const out = markSection(repartida, ex, 1, 22_000);
    expect(out.order[1].timing).toEqual({ startMs: 22_000, slides: [{ slide: "c1", startMs: 22_000 }] });
    expect(clearEntry(out, 1).order[1].timing).toBeNull();
  });
});

describe("portada con la pista", () => {
  // Como «Por Encima del Sol»: la letra empieza a los 29,8 s, tras una introducción larga.
  const withCover: MediaSong = {
    ...emptySong("s"),
    title: "Por Encima del Sol",
    mode: "track",
    sections: [
      { id: "t", kind: "title", label: "", slides: [{ id: "p", lines: ["Por Encima del Sol"] }] },
      { id: "v", kind: "verse", label: "", slides: [{ id: "a", lines: ["Uno"] }, { id: "b", lines: ["Dos"] }] },
    ],
    order: [
      { id: "e0", section: "t", timing: { startMs: 0, slides: [] } },
      { id: "e1", section: "v", timing: { startMs: 29_786, slides: [{ slide: "b", startMs: 40_000 }] } },
    ],
  };
  const rows = expand(withCover);
  const ranges = slideRanges(rows, 300_000);
  const starts = slideStarts(rows);

  it("dura unos segundos y pasa a la primera letra sin mover la pista", () => {
    expect(ranges[0]).toMatchObject({ start: 0, end: 3000, cover: true });
    expect(step(ranges, starts, 0, 1000)).toEqual({ kind: "stay" });
    expect(step(ranges, starts, 0, 3050)).toEqual({ kind: "show", index: 1 });
    // Ya en la primera letra, mientras sigue la introducción, no vuelve a la portada.
    expect(step(ranges, starts, 1, 3200)).toEqual({ kind: "stay" });
    expect(step(ranges, starts, 1, 20_000)).toEqual({ kind: "stay" });
    expect(step(ranges, starts, 1, 40_100)).toEqual({ kind: "show", index: 2 });
  });

  it("al mover la barra al comienzo vuelve a la portada; más adelante, a lo que suena", () => {
    expect(step(ranges, starts, 2, 500)).toEqual({ kind: "show", index: 0 });
    expect(step(ranges, starts, 0, 15_000)).toEqual({ kind: "show", index: 1 });
  });
});

describe("la fila que toca marcar", () => {
  // Filas: 0 intro, 1 estrofa, 2-3 coro (e2), 4-5 coro otra vez (e3).
  it("sigue en su fila aunque se añada una sección antes en el orden (con un número, pasaba a ser otra)", () => {
    const s = song();
    const ref = rowRef(expand(s), 4); // el primer renglón del segundo coro
    s.order.splice(3, 0, { id: "eX", section: "v1" }); // se repite la estrofa antes del segundo coro
    const ex = expand(s);
    expect(ex[4].entry.id).toBe("eX"); // la fila 4 ahora es otra
    expect(rowIndex(ex, ref)).toBe(5);
    expect(ex[5]).toMatchObject({ entry: { id: "e3" }, slideIndex: 0 });
  });

  it("si su sección pierde diapositivas, queda en la última de esa aparición", () => {
    const s = song();
    const ref = rowRef(expand(s), 5); // segundo renglón del segundo coro
    s.sections[2] = { ...s.sections[2], slides: [s.sections[2].slides[0]] };
    const ex = expand(s);
    expect(ex[rowIndex(ex, ref)]).toMatchObject({ entry: { id: "e3" }, slideIndex: 0 });
  });

  it("si su aparición se quitó, pasa a la primera fila sin tiempo", () => {
    const s = song();
    const ref = rowRef(expand(s), 4);
    s.order = s.order.filter((e) => e.id !== "e3");
    s.order[2] = { ...s.order[2], timing: null };
    const ex = expand(s);
    expect(rowIndex(ex, ref, 1)).toBe(2);
    expect(rowIndex(expand(song()), null)).toBe(6);
  });

  it("dice qué vez suena cada sección repetida", () => {
    expect(occurrences(expand(song()))).toEqual([0, 0, 1, 1, 2, 2]);
  });
});
