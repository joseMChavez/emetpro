import { describe, expect, it } from "vitest";
import { announceTimes, announcementAt, countIns, downbeatNear } from "./guide";
import type { SongBeat } from "$lib/platform";

// 120 por minuto, 4 por compás, el «1» en el tiempo n.º 1 (500 ms): compases en 500, 2500, 4500…
const beat: SongBeat = { beats: Array.from({ length: 40 }, (_, i) => i * 500), perBar: 4, first: 1 };

describe("guía del músico", () => {
  it("el «1» más cercano", () => {
    expect(downbeatNear(beat, 4400)).toBe(9);
    expect(downbeatNear(beat, 5200)).toBe(9);
    // A medio compás de dos «1», cualquiera de los dos sirve; lejos de todo, no hay.
    expect(downbeatNear({ ...beat, beats: [] }, 100)).toBe(-1);
  });

  it("cuenta el compás antes de cada entrada, aunque la entrada no caiga justo en el «1»", () => {
    const counts = countIns(beat, [8550, 0]);
    // Entra en el «1» de 8500 (n.º 17): se cuentan 6500, 7000, 7500 y 8000.
    expect([...counts]).toEqual([[13, 1], [14, 2], [15, 3], [16, 4]]);
  });

  it("anuncia la sección un compás antes de su «1», o 2,5 s antes sin pulso", () => {
    const times = announceTimes(beat, [0, 8500, 12600]);
    expect(times).toEqual([{ at: 6500, start: 8500 }, { at: 10500, start: 12600 }]);
    expect(announceTimes(null, [8500])).toEqual([{ at: 6000, start: 8500 }]);
    expect(announcementAt(times, 7000)).toEqual({ at: 6500, start: 8500 });
    expect(announcementAt(times, 9000)).toBeNull();
  });
});
