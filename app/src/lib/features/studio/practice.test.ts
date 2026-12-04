import { describe, expect, it } from "vitest";
import { bandMix, STEM_PARTS } from "./mix";
import { practice, practiceRate, withPracticeInstrument } from "./practice.svelte";

describe("ensayo y práctica (D-040)", () => {
  it("la velocidad elegida vale solo en ensayo", () => {
    practice.rate = 0.75;
    expect(practiceRate(true)).toBe(0.75);
    expect(practiceRate(false)).toBe(1);
    practice.rate = 1;
  });

  it("el instrumento de quien practica se suma a la banda solo en ensayo, sin repetirse", () => {
    practice.instrument = "bass";
    expect(withPracticeInstrument(["drums"], true)).toEqual(["drums", "bass"]);
    expect(withPracticeInstrument(["drums"], false)).toEqual(["drums"]);
    expect(withPracticeInstrument(["bass"], true)).toEqual(["bass"]);
    practice.instrument = null;
    expect(withPracticeInstrument(["drums"], true)).toEqual(["drums"]);
  });

  it("el bajista que practica quita el bajo; el pianista suaviza el resto", () => {
    practice.instrument = "bass";
    expect(bandMix(withPracticeInstrument([], true), STEM_PARTS)).toEqual({ bass: "off" });
    practice.instrument = "piano";
    expect(bandMix(withPracticeInstrument([], true), STEM_PARTS)).toEqual({ other: "low" });
    practice.instrument = null;
  });
});
