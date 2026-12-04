import { describe, expect, it } from "vitest";
import type { MediaSong } from "$lib/platform/types";
import {
  bandMix,
  changedParts,
  compact,
  exportTracks,
  isOriginal,
  isSilent,
  levelOf,
  mixSources,
  partsFor,
  rebanded,
  sameMix,
  songMix,
  songParts,
  STEM_PARTS,
  voiceLevel,
  voiceToggled,
  withBand,
  withLevel,
  type Part,
} from "./mix";

const track = (name: string) => ({ path: `/p/${name}.flac`, name, durationMs: 1000 });

/** Una multipista como las de las tiendas: dos eléctricas, piano, batería, coros y voz. */
const multitrack: Part[] = [
  { id: "p1", kind: "drums", label: "Drums" },
  { id: "p2", kind: "piano", label: "Piano" },
  { id: "p3", kind: "electricGuitar", label: "EG 1" },
  { id: "p4", kind: "electricGuitar", label: "EG 2" },
  { id: "p5", kind: "choir", label: "BGVs" },
  { id: "p6", kind: "vocals", label: "Lead" },
];

const multitrackSong = {
  stems: null,
  multitrack: {
    parts: multitrack.map((p) => ({ id: p.id, kind: p.kind, label: p.label, track: track(p.label ?? p.id) })),
    click: track("Click"),
    guide: null,
    voiceOffDb: 3,
    voiceLowDb: 1,
  },
  mix: { p2: "off" },
} as unknown as MediaSong;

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
    expect(isSilent({ vocals: "off", drums: "off", bass: "off", other: "off" }, STEM_PARTS)).toBe(true);
    expect(isSilent({ vocals: "off", drums: "off", bass: "off", other: "low" }, STEM_PARTS)).toBe(false);
    expect(isSilent({ vocals: "off", drums: "off", bass: "off", other: "off" }, multitrack)).toBe(false);
  });

  it("cambiar la voz deja lo demás", () => {
    expect(voiceToggled({ drums: "off" }, STEM_PARTS)).toEqual({ vocals: "off", drums: "off" });
    expect(voiceToggled({ vocals: "off", drums: "off" }, STEM_PARTS)).toEqual({ drums: "off" });
    // Con la voz baja, el cambio rápido es a sin voz.
    expect(voiceToggled({ vocals: "low" }, STEM_PARTS)).toEqual({ vocals: "off" });
    expect(sameMix({}, { other: "normal" })).toBe(true);
    expect(sameMix({ p1: "off" }, { p1: "off", p2: "normal" })).toBe(true);
    expect(sameMix({ p1: "off" }, {})).toBe(false);
  });

  it("la voz de una multipista son sus pistas de voz principal, no los coros", () => {
    expect(voiceLevel({}, multitrack)).toBe("normal");
    expect(voiceToggled({ p1: "off" }, multitrack)).toEqual({ p1: "off", p6: "off" });
    // Sin pista de voz (muchas multipistas no la traen): no hay voz que quitar.
    const noVoice = multitrack.filter((p) => p.kind !== "vocals");
    expect(voiceLevel({}, noVoice)).toBeNull();
    expect(voiceToggled({ p1: "off" }, noVoice)).toEqual({ p1: "off" });
  });

  it("solo hay mezcla con partes", () => {
    const song = { stems: null, mix: { drums: "off" } } as unknown as MediaSong;
    expect(songMix(song)).toBeNull();
    const separated = { ...song, stems: {} } as unknown as MediaSong;
    expect(songMix(separated)).toEqual({ drums: "off" });
    expect(songMix({ ...separated, mix: null })).toEqual({});
    expect(songMix(multitrackSong)).toEqual({ p2: "off" });
  });

  it("las partes de una multipista, con su voz y sus pistas", () => {
    expect(songParts(multitrackSong).map((p) => p.label)).toEqual(["Drums", "Piano", "EG 1", "EG 2", "BGVs", "Lead"]);
    expect(mixSources(multitrackSong).filter((s) => s.voice).map((s) => s.id)).toEqual(["p6"]);
    // Se exportan también el clic y la guía.
    expect(exportTracks(multitrackSong).map((t) => t.name)).toEqual(["Drums", "Piano", "EG 1", "EG 2", "BGVs", "Lead", "Click"]);
  });
});

describe("la banda en vivo", () => {
  it("con una pista separada, cada instrumento quita o suaviza su parte", () => {
    expect(bandMix([], STEM_PARTS)).toEqual({});
    expect(bandMix(["drums", null, "vocals"], STEM_PARTS)).toEqual({ drums: "off", vocals: "off" });
    // Piano y guitarra van en «resto» con todo lo demás: se suaviza, no se quita.
    expect(bandMix(["piano", "electricGuitar"], STEM_PARTS)).toEqual({ other: "low" });
    expect(bandMix(["other"], STEM_PARTS)).toEqual({});
    expect(partsFor("piano", STEM_PARTS)).toEqual({ ids: ["other"], exact: false });
  });

  it("con una multipista, cada uno quita exactamente lo suyo", () => {
    // El pianista quita solo el piano; el guitarrista, las dos eléctricas.
    expect(bandMix(["piano"], multitrack)).toEqual({ p2: "off" });
    expect(bandMix(["electricGuitar", "drums"], multitrack)).toEqual({ p3: "off", p4: "off", p1: "off" });
    // Lo que la multipista no trae no toca nada (ni los coros por un cantante).
    expect(bandMix(["bass", "keys"], multitrack)).toEqual({});
    expect(bandMix(["vocals"], multitrack)).toEqual({ p6: "off" });
    expect(partsFor("electricGuitar", multitrack)).toEqual({ ids: ["p3", "p4"], exact: true });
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
    const ids = (parts: Part[]) => parts.map((p) => p.id);
    const changed = changedParts({ other: "low", vocals: "off", drums: "off" }, STEM_PARTS);
    expect({ off: ids(changed.off), low: ids(changed.low) }).toEqual({ off: ["vocals", "drums"], low: ["other"] });
    expect(changedParts(null, STEM_PARTS)).toEqual({ off: [], low: [] });
  });
});

describe("separada en 6 partes (htdemucs_6s)", () => {
  const four = { vocals: track("voz"), drums: track("bateria"), bass: track("bajo"), other: track("resto"), voiceOffDb: 0, voiceLowDb: 0 };
  const six = { ...four, guitar: track("guitarra"), piano: track("piano") };
  const song = (stems: unknown) => ({ stems, multitrack: null, mix: null }) as unknown as MediaSong;

  it("tiene guitarra y piano solo si las dos están", () => {
    expect(songParts(song(four)).map((p) => p.id)).toEqual(["vocals", "drums", "bass", "other"]);
    expect(songParts(song(six)).map((p) => p.id)).toEqual(["vocals", "drums", "bass", "guitar", "piano", "other"]);
    expect(songParts(song({ ...four, guitar: track("guitarra") })).map((p) => p.id)).toEqual(["vocals", "drums", "bass", "other"]);
    expect(mixSources(song(six)).map((s) => s.track.name)).toEqual(["voz", "bateria", "bajo", "guitarra", "piano", "resto"]);
  });

  it("el guitarrista y el pianista quitan su parte, no el resto", () => {
    const parts = songParts(song(six));
    expect(partsFor("electricGuitar", parts)).toEqual({ ids: ["guitar"], exact: true });
    expect(partsFor("acousticGuitar", parts)).toEqual({ ids: ["guitar"], exact: true });
    expect(partsFor("piano", parts)).toEqual({ ids: ["piano"], exact: true });
    // El teclado sigue en el resto: se suaviza.
    expect(bandMix(["piano", "keys"], parts)).toEqual({ piano: "off", other: "low" });
    // Con 4 partes, como antes.
    expect(bandMix(["piano"], STEM_PARTS)).toEqual({ other: "low" });
  });
});
