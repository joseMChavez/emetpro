// El clic sobre la pista (D-037): un golpe corto en cada tiempo del pulso, más agudo en el «1». Cada golpe se
// programa en el reloj del audio con un poco de antelación («A tale of two clocks», C. Wilson): así cae en su
// sitio aunque la interfaz vaya a tirones. Sirve a cualquiera que sepa por dónde va la pista: el editor (la pista
// suena ahí mismo) y el teléfono del músico (la sigue de lejos).
import type { SongBeat } from "$lib/platform";
import { beatInBar, beatIndexAfter } from "./tempo";

/** Cada cuánto se programa y cuánto por delante (s). */
const EVERY_MS = 25;
const AHEAD = 0.2;
const LENGTH = 0.05;

/** Cómo suena un tiempo: el «1», otro tiempo, uno de la cuenta antes de entrar (más grave y fuerte) o nada. */
export type Tone = "one" | "beat" | "count" | null;

export interface ClickSource {
  /** Por dónde va la pista ahora (ms), si avanza, a qué velocidad y un número que cambia con cada salto o pausa. */
  position(): { ms: number; playing: boolean; rate: number; epoch: number };
  beat(): SongBeat | null;
  /** Cómo suena el tiempo n.º `index`; sin esto, el «1» agudo y el resto normal. */
  tone?(index: number, beat: SongBeat): Tone;
  /** Ver cambiar el tono de los próximos tiempos (otra opción elegida): rehace lo programado. */
  version?(): number;
}

const TONES = {
  one: { hz: 1760, gain: 1, type: "sine" },
  beat: { hz: 1320, gain: 0.7, type: "sine" },
  count: { hz: 880, gain: 1, type: "triangle" },
} as const;

export class Click {
  /** De 0 a 1. */
  volume = 0.6;
  /** Cuánto antes suena cada golpe (s): lo que tarda en oírse (salida de audio, auriculares Bluetooth). */
  lead = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private next = -1;
  private epoch = -1;
  private last: SongBeat | null = null;
  private seen = -1;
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
    const version = this.source.version?.() ?? 0;
    if (!playing || !beat || epoch !== this.epoch || beat !== this.last || version !== this.seen) {
      this.cancel();
      this.epoch = epoch;
      this.last = beat;
      this.seen = version;
      if (!playing || !beat) return;
    }
    const now = this.ctx.currentTime;
    this.pending = this.pending.filter((p) => p.at > now);
    // Con `lead`, cada golpe se programa antes: se mira tanto más adelante en la pista.
    const ahead = ms + this.lead * 1000 * rate;
    if (this.next < 0) this.next = beatIndexAfter(beat, ahead);
    const horizon = ahead + AHEAD * 1000 * rate;
    for (; this.next < beat.beats.length && beat.beats[this.next] < horizon; this.next++) {
      const at = now + (beat.beats[this.next] - ms) / 1000 / rate - this.lead;
      const tone = this.source.tone ? this.source.tone(this.next, beat) : beatInBar(beat, this.next) === 1 ? "one" : "beat";
      if (at >= now && tone) this.blip(at, tone);
    }
  }

  /** Un golpe suelto en `at` (reloj del audio): para probar que suena. */
  ping(at: number, tone: Exclude<Tone, null>) {
    this.blip(at, tone);
  }

  private blip(at: number, tone: Exclude<Tone, null>) {
    const { hz, gain: level, type } = TONES[tone];
    const node = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    node.type = type;
    node.frequency.value = hz;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(this.volume * level, at + 0.002);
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
