import { describe, expect, it } from "vitest";
import type { MediaSong } from "$lib/platform/types";
import { bandMix, changedParts, compact, isOriginal, isSilent, levelOf, rebanded, sameMix, songMix, voiceToggled, withBand, withLevel } from "./mix";

describe("mezcla de las partes", () => {
  it("sin nada guardado, todo normal", () => {
    expect(levelOf(null, "drums")).toBe("normal");
    expect(isOriginal(undefined)).toBe(true);
    expect(isOriginal({ bass: "normal" })).toBe(true);
    expect(isOriginal({ bass: "low" })).toBe(false);
  });

  it("guarda solo lo que no es normal", () => {
    expect(compact({ vocals: "normal", drums: "off" })).toEqual({ drums: "off" });
    expect(compact({ vocals: "normal" })).toBeNull();
    expect(withLevel({ drums: "off" }, "drums", "normal")).toEqual({});
    expect(withLevel({ drums: "off" }, "vocals", "low")).toEqual({ vocals: "low", drums: "off" });
  });

  it("todo quitado no suena", () => {
    expect(isSilent({ vocals: "off", drums: "off", bass: "off", other: "off" })).toBe(true);
    expect(isSilent({ vocals: "off", drums: "off", bass: "off", other: "low" })).toBe(false);
  });

  it("cambiar la voz deja lo demás", () => {
    expect(voiceToggled({ drums: "off" })).toEqual({ vocals: "off", drums: "off" });
    expect(voiceToggled({ vocals: "off", drums: "off" })).toEqual({ drums: "off" });
    // Con la voz baja, el cambio rápido es a sin voz.
    expect(voiceToggled({ vocals: "low" })).toEqual({ vocals: "off" });
    expect(sameMix({}, { other: "normal" })).toBe(true);
  });

  it("solo hay mezcla con partes", () => {
    const song = { stems: null, mix: { drums: "off" } } as unknown as MediaSong;
    expect(songMix(song)).toBeNull();
    const separated = { ...song, stems: {} } as unknown as MediaSong;
    expect(songMix(separated)).toEqual({ drums: "off" });
    expect(songMix({ ...separated, mix: null })).toEqual({});
  });
});

describe("la banda en vivo", () => {
  it("cada instrumento quita o suaviza su parte", () => {
    expect(bandMix([])).toEqual({});
    expect(bandMix(["drums", null, "vocals"])).toEqual({ drums: "off", vocals: "off" });
    // Piano y guitarra van en «resto» con todo lo demás: se suaviza, no se quita.
    expect(bandMix(["piano", "electricGuitar"])).toEqual({ other: "low" });
    expect(bandMix(["other"])).toEqual({});
  });

  it("encima de la mezcla de la canción", () => {
    expect(withBand({ vocals: "low", drums: "off" }, { vocals: "off" })).toEqual({ vocals: "off", drums: "off" });
  });

  it("al cambiar la banda, lo demás se queda", () => {
    const song = { vocals: "off" } as const;
    // Entra el baterista mientras suena, con el bajo suavizado a mano.
    expect(rebanded({ vocals: "off", bass: "low" }, song, {}, { drums: "off" })).toEqual({ vocals: "off", bass: "low", drums: "off" });
    // Se va el baterista: la batería vuelve a como estaba en la canción.
    expect(rebanded({ vocals: "off", drums: "off" }, song, { drums: "off" }, {})).toEqual({ vocals: "off" });
    // Se va el cantante: la voz vuelve a la guardada (quitada en esta canción).
    expect(rebanded({ vocals: "off" }, song, { vocals: "off" }, {})).toEqual({ vocals: "off" });
  });
});

describe("resumen de la mezcla", () => {
  it("dice qué está quitado y qué suave, en orden", () => {
    expect(changedParts({ other: "low", vocals: "off", drums: "off" })).toEqual({ off: ["vocals", "drums"], low: ["other"] });
    expect(changedParts(null)).toEqual({ off: [], low: [] });
  });
});
