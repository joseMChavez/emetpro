import { describe, expect, it } from "vitest";
import type { MediaSong } from "$lib/platform/types";
import { emptySong, studioContent, withTitleSlide } from "./song";

let n = 0;
const id = () => `id${++n}`;

function song(title: string, patch: Partial<MediaSong> = {}): MediaSong {
  return { ...emptySong("s1"), title, ...patch };
}

describe("canción sin letra", () => {
  it("se guarda con una diapositiva con su título, en grande y centrado", () => {
    const ready = withTitleSlide(song("  Way Maker "), id);
    expect(ready.sections).toHaveLength(1);
    expect(ready.sections[0].kind).toBe("title");
    expect(ready.sections[0].slides[0].lines).toEqual(["Way Maker"]);
    expect(ready.order.map((e) => e.section)).toEqual([ready.sections[0].id]);

    const content = studioContent(ready, "");
    if (content.kind !== "text") throw new Error("debería ser texto");
    expect(content.slides).toEqual(["Way Maker"]);
    expect(content.rich).toEqual([[{ type: "title", align: "center", runs: [{ text: "Way Maker" }] }]]);
  });

  it("con letra, la portada va primero; sin orden o sin título no se inventa nada", () => {
    const withLyrics = song("Way Maker", {
      artist: "Sinach",
      sections: [{ id: "v", kind: "verse", label: "", slides: [{ id: "a", lines: ["Aquí estás"] }] }],
      order: [{ id: "e", section: "v" }],
    });
    const ready = withTitleSlide(withLyrics, id);
    expect(ready.order).toHaveLength(2);
    expect(ready.order[1]).toEqual(withLyrics.order[0]);
    const cover = ready.sections.find((s) => s.id === ready.order[0].section)!;
    expect(cover.kind).toBe("title");
    expect(cover.slides[0].lines).toEqual(["Way Maker", "Sinach"]);
    // Guardarla otra vez no añade otra.
    expect(withTitleSlide(ready, id)).toEqual(ready);
    // La letra escrita sin orden sigue avisando de que el orden está vacío.
    expect(withTitleSlide({ ...withLyrics, order: [] }, id).order).toEqual([]);
    expect(withTitleSlide(song("  "), id).order).toEqual([]);
    // En pantalla: el título en grande y el autor debajo; la letra, como siempre.
    const content = studioContent(ready, "");
    if (content.kind !== "text") throw new Error("debería ser texto");
    expect(content.slides).toEqual(["Way Maker\nSinach", "Aquí estás"]);
    expect(content.rich?.[0]).toEqual([
      { type: "title", align: "center", runs: [{ text: "Way Maker" }] },
      { type: "subtitle", align: "center", runs: [{ text: "Sinach" }] },
    ]);
    expect(content.rich?.[1]).toEqual([{ type: "body", runs: [{ text: "Aquí estás" }] }]);
  });

  it("la diapositiva de título sigue al título si se cambia", () => {
    const ready = withTitleSlide(song("Way Maker"), id);
    const renamed = withTitleSlide({ ...ready, title: "Abres camino" }, id);
    expect(renamed.sections).toHaveLength(1);
    expect(renamed.sections[0].slides[0].lines).toEqual(["Abres camino"]);
    expect(renamed.sections[0].slides[0].id).toBe(ready.sections[0].slides[0].id);
    const content = studioContent({ ...ready, title: "Abres camino" }, "");
    expect(content.kind === "text" && content.slides).toEqual(["Abres camino"]);
  });

  it("junto a la letra, solo la de título va en grande", () => {
    const mixed = song("Way Maker", {
      sections: [
        { id: "t", kind: "title", label: "", slides: [{ id: "a", lines: ["Way Maker"] }] },
        { id: "v", kind: "verse", label: "", slides: [{ id: "b", lines: ["Aquí estás", "obrando"] }] },
      ],
      order: [{ id: "e1", section: "t" }, { id: "e2", section: "v" }],
    });
    const content = studioContent(mixed, "");
    expect(content.kind === "text" && content.rich?.[1]).toEqual([
      { type: "body", runs: [{ text: "Aquí estás" }] },
      { type: "body", runs: [{ text: "obrando" }] },
    ]);
  });
});

describe("portada con la pista", () => {
  const timing = (startMs: number) => ({ startMs, slides: [] });
  function track(intro: number | null, verse: number, introSlides = 0): MediaSong {
    return song("Way Maker", {
      mode: "track",
      sections: [
        { id: "i", kind: "intro", label: "", slides: introSlides ? [{ id: "x", lines: ["Oh"] }] : [] },
        { id: "v", kind: "verse", label: "", slides: [{ id: "a", lines: ["Aquí estás"] }] },
      ],
      order: [
        ...(intro === null ? [] : [{ id: "ei", section: "i", timing: timing(intro) }]),
        { id: "ev", section: "v", timing: timing(verse) },
      ],
    });
  }
  const starts = (s: MediaSong) => s.order.map((e) => e.timing?.startMs ?? null);

  it("se ve desde el comienzo hasta lo primero que suena", () => {
    expect(starts(withTitleSlide(track(null, 8000), id))).toEqual([0, 8000]);
  });

  it("una introducción instrumental en 0 le cede sus primeros segundos", () => {
    expect(starts(withTitleSlide(track(0, 12000), id))).toEqual([0, 3000, 12000]);
    // Una introducción corta: hasta un segundo antes de la letra.
    expect(starts(withTitleSlide(track(0, 2500), id))).toEqual([0, 1500, 2500]);
    // Y es estable: guardarla otra vez no la mueve más.
    const once = withTitleSlide(track(0, 12000), id);
    expect(starts(withTitleSlide(once, id))).toEqual([0, 3000, 12000]);
  });

  it("si la letra empieza enseguida, la portada no se cronometra (se ve hasta darle a reproducir)", () => {
    expect(starts(withTitleSlide(track(null, 500), id))).toEqual([null, 500]);
    // Una introducción con letra en pantalla no se recorta.
    expect(starts(withTitleSlide(track(0, 12000, 1), id))).toEqual([null, 0, 12000]);
    // Ni una instrumental demasiado corta.
    expect(starts(withTitleSlide(track(0, 1500), id))).toEqual([null, 0, 1500]);
  });
});
