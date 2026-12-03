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

  it("con letra no se inventa nada, y sin título tampoco", () => {
    const withLyrics = song("Way Maker", {
      sections: [{ id: "v", kind: "verse", label: "", slides: [{ id: "a", lines: ["Aquí estás"] }] }],
      order: [{ id: "e", section: "v" }],
    });
    expect(withTitleSlide(withLyrics, id)).toEqual(withLyrics);
    // La letra escrita sin orden sigue avisando de que el orden está vacío.
    expect(withTitleSlide({ ...withLyrics, order: [] }, id).order).toEqual([]);
    expect(withTitleSlide(song("  "), id).order).toEqual([]);
    // Las canciones con letra no cambian en pantalla.
    const content = studioContent(withLyrics, "");
    expect(content.kind === "text" && content.rich).toBeFalsy();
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
