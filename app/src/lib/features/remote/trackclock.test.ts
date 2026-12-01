import { describe, expect, it } from "vitest";
import { TrackClock } from "./trackclock";

describe("reloj de la pista en el teléfono", () => {
  it("cuenta con su reloj y no salta por unos ms de diferencia", () => {
    const c = new TrackClock();
    c.update(1000, true, 0);
    const e = c.epoch;
    expect(c.position(2000)).toBe(3000);
    // Llega 30 ms distinto de lo esperado: se acerca 3 ms, sin salto.
    c.update(3030, true, 2000);
    expect(c.epoch).toBe(e);
    expect(c.position(2000)).toBe(3003);
  });

  it("un salto, una pausa o reanudar sí cambian `epoch`", () => {
    const c = new TrackClock();
    c.update(1000, true, 0);
    let e = c.epoch;
    c.update(40000, true, 2000);
    expect(c.epoch).toBe(++e);
    expect(c.position(2000)).toBe(40000);
    c.update(40500, false, 2500);
    expect(c.epoch).toBe(++e);
    expect(c.position(9000)).toBe(40500);
    // En pausa, la misma publicación otra vez no es nada nuevo.
    c.update(40500, false, 4500);
    expect(c.epoch).toBe(e);
    c.update(40500, true, 5000);
    expect(c.epoch).toBe(++e);
    expect(c.isPlaying).toBe(true);
  });
});
