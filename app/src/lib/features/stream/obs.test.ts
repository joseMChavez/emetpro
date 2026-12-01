import { describe, expect, it } from "vitest";
import { cameraColumns, cameraName } from "./obs.svelte";

describe("cuadrícula de cámaras", () => {
  it("reparte las cámaras como en la propuesta", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 9, 10, 12].map(cameraColumns)).toEqual([2, 2, 3, 2, 3, 3, 3, 3, 4, 4]);
  });
  it("acorta el nombre de las cámaras de EmetPro", () => {
    expect(cameraName("EmetPro · Cámara · Púlpito")).toBe("Púlpito");
    expect(cameraName("EmetPro · Cámara (dispositivo)")).toBe("Cámara (dispositivo)");
    expect(cameraName("Cámara NDI")).toBe("Cámara NDI");
  });
});
