import { describe, expect, it } from "vitest";
import { clock, cueAt, partOf } from "./cues";

const runs: [number, number][] = [
  [10_000, 30_000],
  [60_000, 90_000],
];

describe("avisos para el músico", () => {
  it("su parte según lo que toca", () => {
    expect(partOf("drums")).toBe("drums");
    expect(partOf("vocals")).toBe("vocals");
    expect(partOf("piano")).toBe("other");
    expect(partOf("acousticGuitar")).toBe("other");
    expect(partOf("other")).toBeNull();
    expect(partOf(null)).toBeNull();
  });

  it("descansa, cuenta atrás, toca y avisa que termina", () => {
    expect(cueAt(runs, 0)).toEqual({ kind: "rest", at: 10_000 });
    expect(cueAt(runs, 5_000)).toEqual({ kind: "soon", in: 5_000, at: 10_000 });
    expect(cueAt(runs, 10_000)).toEqual({ kind: "playing", endsIn: null });
    expect(cueAt(runs, 28_000)).toEqual({ kind: "playing", endsIn: 2_000 });
    expect(cueAt(runs, 30_000)).toEqual({ kind: "rest", at: 60_000 });
    expect(cueAt(runs, 95_000)).toEqual({ kind: "done" });
    expect(cueAt([], 0)).toEqual({ kind: "done" });
  });

  it("la hora de la canción", () => {
    expect(clock(83_400)).toBe("1:23");
    expect(clock(5_000)).toBe("0:05");
  });
});
