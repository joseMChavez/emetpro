import { describe, expect, it, vi } from "vitest";
import { Click, beatAt } from "./click";
import type { SongBeat } from "$lib/platform";

/** Un AudioContext de mentira: apunta cuándo empieza cada golpe y cuáles se cancelan. */
function fakeAudio() {
  const started: { at: number; hz: number; stopped: boolean }[] = [];
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const ctx = {
    currentTime: 10,
    createGain: () => ({ gain: param(), connect: (n: unknown) => n, disconnect() {} }),
    createOscillator() {
      const rec = { at: -1, hz: 0, stopped: false };
      const node = {
        frequency: param(),
        connect: (n: unknown) => n,
        onended: null,
        start(at: number) {
          rec.at = at;
          rec.hz = node.frequency.value;
          started.push(rec);
        },
        stop(at?: number) {
          if (at === undefined) rec.stopped = true;
        },
      };
      return node;
    },
  };
  return { ctx: ctx as unknown as AudioContext & { currentTime: number }, started };
}

describe("clic", () => {
  const beat: SongBeat = { beats: [1000, 1500, 2000, 2500, 3000, 3500], perBar: 4, first: 1 };

  it("programa cada tiempo en el reloj del audio, más agudo en el «1», y sigue la velocidad", () => {
    vi.useFakeTimers();
    const { ctx, started } = fakeAudio();
    const pos = { ms: 900, playing: true, rate: 1, epoch: 1 };
    const click = new Click(ctx, {} as AudioNode, { position: () => pos, beat: () => beat });
    click.start();
    // Con 200 ms por delante desde 900: el tiempo de 1000 ms, 0,1 s después del reloj del audio.
    expect(started.map((s) => [s.at, s.hz])).toEqual([[10.1, 1320]]);
    ctx.currentTime = 10.4;
    pos.ms = 1400;
    vi.advanceTimersByTime(25);
    expect(started.map((s) => [+s.at.toFixed(3), s.hz])).toEqual([[10.1, 1320], [10.5, 1760]]);
    // A media velocidad, 500 ms de pista son 1 s de reloj.
    ctx.currentTime = 11;
    pos.ms = 1950;
    pos.rate = 0.5;
    vi.advanceTimersByTime(25);
    expect(+started[2].at.toFixed(3)).toBe(11.1);
    click.stop();
    vi.useRealTimers();
  });

  it("al saltar o pausar cancela lo programado y vuelve a empezar desde donde va", () => {
    vi.useFakeTimers();
    const { ctx, started } = fakeAudio();
    const pos = { ms: 950, playing: true, rate: 1, epoch: 1 };
    let current = beat;
    const click = new Click(ctx, {} as AudioNode, { position: () => pos, beat: () => current });
    click.start();
    expect(started).toHaveLength(1);
    pos.ms = 2900;
    pos.epoch = 2;
    vi.advanceTimersByTime(25);
    expect(started[0].stopped).toBe(true);
    expect(started.map((s) => +s.at.toFixed(3))).toEqual([10.05, 10.1]);
    // Pulso corregido (otro «1»): lo programado se rehace con el nuevo.
    current = { ...beat, first: 0 };
    vi.advanceTimersByTime(25);
    expect(started[1].stopped).toBe(true);
    expect(started.map((s) => s.hz)).toEqual([1320, 1320, 1760]);
    pos.playing = false;
    vi.advanceTimersByTime(25);
    expect(started[2].stopped).toBe(true);
    click.stop();
    vi.useRealTimers();
  });

  it("qué tiempo suena", () => {
    expect(beatAt(beat, 500)).toEqual({ index: -1, inBar: 0 });
    expect(beatAt(beat, 1000)).toEqual({ index: 0, inBar: 4 });
    expect(beatAt(beat, 1700)).toEqual({ index: 1, inBar: 1 });
  });
});
