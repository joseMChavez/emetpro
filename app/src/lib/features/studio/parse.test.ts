import { describe, expect, it } from "vitest";
import { parseHeader, parseLyrics, parseRepeat } from "./parse";

function ids() {
  let n = 0;
  return () => `id${++n}`;
}

/** El orden como nombres de tipo, para leerlo fácil. */
function shape(text: string) {
  const { sections, order } = parseLyrics(text, ids());
  const kindOf = new Map(sections.map((s) => [s.id, s.kind]));
  return { sections, order: order.map((e) => kindOf.get(e.section)), sectionOf: (i: number) => order[i].section };
}

describe("encabezados", () => {
  it("reconoce nombres en español, inglés e italiano, con número, corchetes, dos puntos y repeticiones", () => {
    expect(parseHeader("Coro:")).toEqual({ kind: "chorus", number: 0, times: 1 });
    expect(parseHeader("[Estrofa 2]")).toEqual({ kind: "verse", number: 2, times: 1 });
    expect(parseHeader("(Pre-Coro)")).toEqual({ kind: "preChorus", number: 0, times: 1 });
    expect(parseHeader("Chorus x2")).toEqual({ kind: "chorus", number: 0, times: 2 });
    expect(parseHeader("Ritornello")).toEqual({ kind: "chorus", number: 0, times: 1 });
    expect(parseHeader("PUENTE")).toEqual({ kind: "bridge", number: 0, times: 1 });
    expect(parseHeader("Final")).toEqual({ kind: "outro", number: 0, times: 1 });
  });

  it("no confunde una línea de la letra con un encabezado", () => {
    expect(parseHeader("Coro de ángeles que cantan")).toBeNull();
    expect(parseHeader("Santo, santo, santo")).toBeNull();
  });
});

describe("letra con encabezados", () => {
  const text = `Intro

Estrofa 1
Sublime gracia del Señor
que a un pecador salvó

Coro:
Gloria a Dios
por siempre

Amén, amén

Estrofa 2
En los peligros y aflicción

Coro

Puente
Tú eres fiel

Coro x2
Final`;

  it("el coro se escribe una vez y el orden lo repite", () => {
    const { sections, order, sectionOf } = shape(text);
    expect(order).toEqual(["intro", "verse", "chorus", "verse", "chorus", "bridge", "chorus", "chorus", "outro"]);
    expect(sections.filter((s) => s.kind === "chorus")).toHaveLength(1);
    expect(sectionOf(2)).toBe(sectionOf(4));
    expect(sectionOf(4)).toBe(sectionOf(7));
  });

  it("dentro de una sección, una línea en blanco separa diapositivas", () => {
    const { sections } = shape(text);
    const chorus = sections.find((s) => s.kind === "chorus")!;
    expect(chorus.slides.map((s) => s.lines)).toEqual([["Gloria a Dios", "por siempre"], ["Amén, amén"]]);
  });

  it("intro y final sin texto son secciones sin diapositivas", () => {
    const { sections } = shape(text);
    expect(sections.find((s) => s.kind === "intro")!.slides).toEqual([]);
    expect(sections.find((s) => s.kind === "outro")!.slides).toEqual([]);
  });

  it("estrofas distintas son secciones distintas", () => {
    const { sections } = shape(text);
    expect(sections.filter((s) => s.kind === "verse")).toHaveLength(2);
  });

  it("los asteriscos también separan diapositivas", () => {
    const { sections } = shape("Coro\nUno\n**\nDos");
    expect(sections[0].slides.map((s) => s.lines)).toEqual([["Uno"], ["Dos"]]);
  });

  it("lo que va antes del primer encabezado es una estrofa", () => {
    const { order } = shape("Cuán grande es Él\n\nCoro\nMi corazón");
    expect(order).toEqual(["verse", "chorus"]);
  });
});

describe("letra sin encabezados", () => {
  it("los bloques repetidos son el coro y los demás, estrofas", () => {
    const { sections, order, sectionOf } = shape("A\nB\n\nGloria\nAleluya\n\nC\n\ngloria\naleluya");
    expect(order).toEqual(["verse", "chorus", "verse", "chorus"]);
    expect(sectionOf(1)).toBe(sectionOf(3));
    expect(sections).toHaveLength(3);
  });

  it("texto vacío no arma nada", () => {
    expect(parseLyrics("  \n\n ", ids())).toEqual({ sections: [], order: [] });
  });
});

describe("letra pegada con acordes", () => {
  it("los acordes van a la sección y la letra queda limpia", () => {
    const text = "Intro\nG  D  Em  C\n\nEstrofa\nG          D\nSublime gracia del Señor\n\nCoro\n[C]Gloria a [G]Dios";
    const { sections } = parseLyrics(text, ids());
    expect(sections.map((s) => s.slides.map((x) => x.lines))).toEqual([[], [["Sublime gracia del Señor"]], [["Gloria a Dios"]]]);
    expect(sections[0].chords).toEqual([{ before: 0, marks: ["G", "D", "Em", "C"].map((chord, word) => ({ word, chord })) }]);
    expect(sections[1].chords).toEqual([{ line: 0, marks: [{ word: 0, chord: "G" }, { word: 1, chord: "D" }] }]);
    expect(sections[2].chords).toEqual([{ line: 0, marks: [{ word: 0, chord: "C" }, { word: 2, chord: "G" }] }]);
  });
});

describe("marcas de repetición (D-041)", () => {
  it("reconoce «volver a», «repetir desde», «back to», «torna a» y el inicio, con x2", () => {
    expect(parseRepeat("Volver a Estrofa 1")).toEqual({ target: { kind: "verse", number: 1 }, times: 1 });
    expect(parseRepeat("(Volver a la estrofa 2)")).toEqual({ target: { kind: "verse", number: 2 }, times: 1 });
    expect(parseRepeat("Repetir desde el coro:")).toEqual({ target: { kind: "chorus", number: 0 }, times: 1 });
    expect(parseRepeat("[Volver al inicio x2]")).toEqual({ target: "start", times: 2 });
    expect(parseRepeat("Desde el principio")).toEqual({ target: "start", times: 1 });
    expect(parseRepeat("Back to Verse 1")).toEqual({ target: { kind: "verse", number: 1 }, times: 1 });
    expect(parseRepeat("Repeat from the top")).toEqual({ target: "start", times: 1 });
    expect(parseRepeat("Torna alla Strofa 2")).toEqual({ target: { kind: "verse", number: 2 }, times: 1 });
    expect(parseRepeat("Da capo")).toEqual({ target: "start", times: 1 });
  });

  it("no confunde una línea de la letra con una marca", () => {
    expect(parseRepeat("Vuelve a mí, Señor")).toBeNull();
    expect(parseRepeat("Regresa al Padre")).toBeNull();
    expect(parseRepeat("Volver")).toBeNull();
    expect(parseRepeat("Coro x2")).toBeNull();
  });

  it("«Volver a Estrofa 1» repite desde la estrofa 1 hasta la marca, y la letra sigue después", () => {
    const { sections, order } = shape(`Estrofa 1
Sublime gracia

Coro
Gloria a Dios

Volver a Estrofa 1

Puente
Tú eres fiel`);
    expect(order).toEqual(["verse", "chorus", "verse", "chorus", "bridge"]);
    expect(sections).toHaveLength(3);
  });

  it("«Volver a Estrofa 2» no repite la estrofa 1", () => {
    const { order, sectionOf } = shape(`Estrofa 1
Uno

Estrofa 2
Dos

Coro
Gloria

Volver a Estrofa 2 x2`);
    expect(order).toEqual(["verse", "verse", "chorus", "verse", "chorus", "verse", "chorus"]);
    expect(sectionOf(3)).toBe(sectionOf(1));
  });

  it("estrofas sin número: «Estrofa 2» es la segunda que aparece", () => {
    const { sectionOf, order } = shape(`Estrofa
Uno

Estrofa
Dos

Coro
Gloria

Volver a la estrofa 2`);
    expect(order).toEqual(["verse", "verse", "chorus", "verse", "chorus"]);
    expect(sectionOf(3)).toBe(sectionOf(1));
  });

  it("sin encabezados: «Volver al inicio» repite todo lo anterior", () => {
    const { order, sections } = shape(`Sublime gracia
del Señor

Gloria a Dios
por siempre

Volver al inicio`);
    expect(order).toHaveLength(4);
    expect(sections).toHaveLength(2);
  });

  it("una marca a una sección que no existe se ignora y no entra como letra", () => {
    const { order, sections } = shape(`Coro
Gloria

Volver a Estrofa 3`);
    expect(order).toEqual(["chorus"]);
    expect(sections.flatMap((s) => s.slides.flatMap((d) => d.lines))).toEqual(["Gloria"]);
  });

  it("vuelve a la última vez que sonó la sección, no a la primera", () => {
    const { order } = shape(`Estrofa 1
Uno

Estrofa 2
Dos

Coro
Gloria

Volver a Estrofa 2

Puente
Tú eres fiel

Volver al coro x2`);
    expect(order).toEqual(["verse", "verse", "chorus", "verse", "chorus", "bridge", "chorus", "bridge", "chorus", "bridge"]);
  });
});
