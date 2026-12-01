// El clic sobre la pista (D-037): un golpe corto en cada tiempo del pulso, más agudo en el «1». Cada golpe se
// programa en el reloj del audio con un poco de antelación («A tale of two clocks», C. Wilson): así cae en su
// sitio aunque la interfaz vaya a tirones. Sirve a cualquiera que sepa por dónde va la pista: el editor (la pista
// suena ahí mismo) y el teléfono del músico (la sigue de lejos).
import type { SongBeat } from "$lib/platform";
import { beatInBar, beatIndexAfter } from "./tempo";

/** Cada cuánto se programa y cuánto por delante (s). */
const EVERY_MS = 25;
const AHEAD = 0.2;
const ACCENT_HZ = 1760;
const BEAT_HZ = 1320;
const LENGTH = 0.05;

export interface ClickSource {
  /** Por dónde va la pista ahora (ms), si avanza, a qué velocidad y un número que cambia con cada salto o pausa. */
  position(): { ms: number; playing: boolean; rate: number; epoch: number };
  beat(): SongBeat | null;
}

export class Click {
  /** De 0 a 1. */
  volume = 0.6;
  private timer: ReturnType<typeof setInterval> | null = null;
  private next = -1;
  private epoch = -1;
  private last: SongBeat | null = null;
  private pending: { node: OscillatorNode; at: number }[] = [];

  constructor(
    private ctx: AudioContext,
    private out: AudioNode,
    private source: ClickSource,
  ) {}

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.schedule(), EVERY_MS);
    this.schedule();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.cancel();
  }

  private cancel() {
    const now = this.ctx.currentTime;
    for (const { node, at } of this.pending) {
      try {
        if (at > now) node.stop();
      } catch {
        // Ya había terminado.
      }
    }
    this.pending = [];
    this.next = -1;
  }

  private schedule() {
    const { ms, playing, rate, epoch } = this.source.position();
    const beat = this.source.beat();
    // Pausa, salto o pulso corregido: fuera lo programado, se vuelve a empezar desde donde va.
    if (!playing || !beat || epoch !== this.epoch || beat !== this.last) {
      this.cancel();
      this.epoch = epoch;
      this.last = beat;
      if (!playing || !beat) return;
    }
    const now = this.ctx.currentTime;
    this.pending = this.pending.filter((p) => p.at > now);
    if (this.next < 0) this.next = beatIndexAfter(beat, ms);
    const horizon = ms + AHEAD * 1000 * rate;
    for (; this.next < beat.beats.length && beat.beats[this.next] < horizon; this.next++) {
      const at = now + (beat.beats[this.next] - ms) / 1000 / rate;
      if (at >= now) this.blip(at, beatInBar(beat, this.next) === 1);
    }
  }

  private blip(at: number, accent: boolean) {
    const node = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    node.frequency.value = accent ? ACCENT_HZ : BEAT_HZ;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(this.volume * (accent ? 1 : 0.7), at + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.001, at + LENGTH);
    node.connect(gain).connect(this.out);
    node.onended = () => gain.disconnect();
    node.start(at);
    node.stop(at + LENGTH + 0.01);
    this.pending.push({ node, at });
  }
}

/** El tiempo que suena en `ms` (índice en `beats`, −1 antes del primero) y cuál es dentro del compás (1 = el «1»). */
export function beatAt(beat: SongBeat, ms: number): { index: number; inBar: number } {
  const index = beatIndexAfter(beat, ms + 1) - 1;
  return { index, inBar: index < 0 ? 0 : beatInBar(beat, index) };
}
