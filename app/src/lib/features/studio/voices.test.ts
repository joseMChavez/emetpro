import { describe, expect, it } from "vitest";
import type { MediaSong } from "$lib/platform/types";
import { emptySong } from "./song";
import { entrySpans, fitToVoice, gapsFor, hasSingers, merge, roleOf, runsFor, songVoices } from "./voices";

/** Intro, estrofa (solista), coro (todos), estrofa 8 (solo de Ana), coro final (coros). */
function song(): MediaSong {
  return {
    ...emptySong("s"),
    mode: "track",
    audio: { path: "/pistas/a.mp3", name: "a.mp3", durationMs: 100_000 },
    voices: [{ id: "ana", name: "Solo de Ana" }],
    sections: [
      { id: "intro", kind: "intro", label: "", slides: [] },
      { id: "v1", kind: "verse", label: "", slides: [{ id: "v1a", lines: ["Sublime gracia"] }] },
      { id: "coro", kind: "chorus", label: "", slides: [{ id: "c1", lines: ["Gloria"] }] },
      { id: "v8", kind: "verse", label: "", slides: [{ id: "v8a", lines: ["Y cuando en Sion"] }] },
    ],
    order: [
      { id: "e0", section: "intro", timing: { startMs: 0, slides: [] } },
      { id: "e1", section: "v1", timing: { startMs: 10_000, slides: [] }, singers: ["lead"] },
      { id: "e2", section: "coro", timing: { startMs: 30_000, slides: [] }, singers: ["all"] },
      { id: "e3", section: "v8", timing: { startMs: 50_000, slides: [] }, singers: ["ana"] },
      { id: "e4", section: "coro", timing: { startMs: 70_000, slides: [] }, singers: ["choir"] },
    ],
  };
}

describe("quién canta cuándo", () => {
  it("cada aparición dura hasta la siguiente", () => {
    expect(entrySpans(song(), 100_000)).toEqual([[0, 10_000], [10_000, 30_000], [30_000, 50_000], [50_000, 70_000], [70_000, 100_000]]);
  });

  it("sin nada marcado no hay preparado", () => {
    const s = song();
    s.order.forEach((e) => (e.singers = []));
    expect(hasSingers(s)).toBe(false);
    expect(songVoices(s, 100_000)).toBeNull();
    expect(gapsFor(s, 100_000, ["lead"])).toEqual([]);
  });

  it("cada papel canta lo suyo y lo de todos", () => {
    const s = song();
    expect(runsFor(s, 100_000, "lead")).toEqual([[10_000, 50_000]]);
    expect(runsFor(s, 100_000, "choir")).toEqual([[30_000, 50_000], [70_000, 100_000]]);
    expect(runsFor(s, 100_000, "ana")).toEqual([[30_000, 70_000]]);
    expect(runsFor(s, 100_000, "solo")).toEqual([[30_000, 50_000]]);
  });

  it("el papel propio se reconoce por su nombre", () => {
    expect(roleOf(song(), "solo de ana")).toBe("ana");
    expect(roleOf(song(), "choir")).toBe("choir");
    expect(roleOf(song(), "Voces graves")).toBeNull();
  });

  it("al teléfono van todos los papeles con sus tramos", () => {
    const voices = songVoices(song(), 100_000)!;
    expect(voices.roles).toEqual([{ id: "lead" }, { id: "choir" }, { id: "solo" }, { id: "ana", name: "Solo de Ana" }]);
    expect(voices.runs.ana).toEqual([[30_000, 70_000]]);
  });

  it("la voz de la pista se quita solo donde canta alguien presente", () => {
    const s = song();
    // Solo los coros: la estrofa del solista y la de Ana siguen con la voz de la pista.
    expect(gapsFor(s, 100_000, ["choir"])).toEqual([[30_000, 50_000], [70_000, 100_000]]);
    expect(gapsFor(s, 100_000, ["choir", "Solo de Ana"])).toEqual([[30_000, 100_000]]);
    // Sin decir qué canta: todo lo marcado.
    expect(gapsFor(s, 100_000, [null])).toEqual([[10_000, 100_000]]);
    // Un papel que esta canción no tiene: solo lo de todos.
    expect(gapsFor(s, 100_000, ["Voces graves"])).toEqual([[30_000, 50_000]]);
    expect(gapsFor(s, 100_000, [])).toEqual([]);
  });

  it("el aviso se ajusta a cuando entra la voz", () => {
    expect(fitToVoice([[10_000, 30_000]], [[12_500, 20_000], [21_000, 28_000]])).toEqual([[12_500, 28_000]]);
    // Donde la pista no trae voz, el tramo entero.
    expect(fitToVoice([[70_000, 100_000]], [[12_500, 20_000]])).toEqual([[70_000, 100_000]]);
    expect(fitToVoice([[1, 2]], null)).toEqual([[1, 2]]);
    expect(merge([[5, 9], [1, 3], [3, 4]])).toEqual([[1, 4], [5, 9]]);
  });
});
