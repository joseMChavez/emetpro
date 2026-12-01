// El audio del teléfono del músico (D-038), con auriculares: el clic sobre el pulso de la pista (D-037), la cuenta
// 1-2-3-4 en el compás antes de cada entrada suya y la voz que dice la sección que viene un compás antes. Todo lo
// pone el teléfono con su reloj, siguiendo la posición que publica la consola (TrackClock): no viaja audio por la
// red. El instrumento de referencia (su parte bajita) será otra opción, apagada por defecto.
import type { SongBeat } from "$lib/platform";
import { Click, type Tone } from "$lib/features/studio/click";
import { beatInBar } from "$lib/features/studio/tempo";
import { announcementAt } from "./guide";

/** Lo que elige cada músico; se queda en su teléfono. */
export interface AudioSettings {
  click: boolean;
  count: boolean;
  voice: boolean;
  /** De 0 a 1. */
  volume: number;
  /** Cuánto antes suena todo (ms), además de lo que el teléfono dice que tarda su salida: auriculares Bluetooth, red. */
  advanceMs: number;
}

export const DEFAULT_AUDIO: AudioSettings = { click: true, count: true, voice: true, volume: 0.7, advanceMs: 0 };
export const ADVANCE_RANGE = { min: -100, max: 400, step: 10 };

/** Lo que el motor lee de la página cada vez que lo necesita (siempre lo último). */
export interface AudioFeed {
  /** Por dónde va la pista (ms), si suena y el número que cambia con cada salto o pausa. */
  position(): { ms: number; playing: boolean; epoch: number };
  beat(): SongBeat | null;
  /** Tiempos de la cuenta (índice en `beats` → número que se cuenta). */
  counts(): Map<number, number>;
  /** Cuándo se anuncia cada sección. */
  announcements(): { at: number; start: number }[];
  /** Lo que se dice al anunciar (la sección que viene); null = nada. */
  nextName(): string | null;
  settings(): AudioSettings;
  /** Cambia cuando cambian los ajustes o la cuenta: se rehace lo programado. */
  version(): number;
  /** Idioma de la voz («es», «en», «it»). */
  lang(): string;
}

const VOICE_EVERY_MS = 100;

export class MusicianAudio {
  private ctx: AudioContext | null = null;
  private click: Click | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** La sección ya anunciada (su comienzo, ms) y en qué salto: no se repite. */
  private spoken = { start: -1, epoch: -1 };

  constructor(private feed: AudioFeed) {}

  get on(): boolean {
    return this.ctx !== null;
  }

  /** Con un toque del músico: el navegador solo deja sonar lo que se pidió con un gesto (iPhone sobre todo). */
  enable() {
    if (this.ctx) return;
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    ctx.resume().catch(() => {});
    this.ctx = ctx;
    const feed = this.feed;
    this.click = new Click(ctx, ctx.destination, {
      position: () => ({ ...feed.position(), rate: 1 }),
      beat: () => feed.beat(),
      version: () => feed.version(),
      tone: (index, beat): Tone => {
        const s = feed.settings();
        const normal: Tone = s.click ? (beatInBar(beat, index) === 1 ? "one" : "beat") : null;
        return feed.counts().has(index) && s.count ? "count" : normal;
      },
    });
    this.apply();
    this.click.start();
    // La voz también se desbloquea con el gesto: un anuncio vacío.
    try {
      speechSynthesis.speak(new SpeechSynthesisUtterance(""));
    } catch {
      // Sin voz en este navegador.
    }
    this.timer = setInterval(() => this.announce(), VOICE_EVERY_MS);
  }

  disable() {
    this.click?.stop();
    this.click = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.ctx?.close().catch(() => {});
    this.ctx = null;
    try {
      speechSynthesis.cancel();
    } catch {
      // Sin voz.
    }
  }

  /** Volumen y adelanto con los ajustes de ahora. */
  apply() {
    const ctx = this.ctx;
    if (!ctx || !this.click) return;
    const s = this.feed.settings();
    this.click.volume = s.volume;
    // Lo que tarda en oírse lo que sale por el audio (si el navegador lo sabe) más el ajuste del músico.
    const output = (ctx as AudioContext & { outputLatency?: number }).outputLatency ?? ctx.baseLatency ?? 0;
    this.click.lead = Math.max(0, output + s.advanceMs / 1000);
  }

  private announce() {
    const s = this.feed.settings();
    const { ms, playing, epoch } = this.feed.position();
    if (!playing || !s.voice) return;
    const due = announcementAt(this.feed.announcements(), ms + s.advanceMs);
    if (!due || (due.start === this.spoken.start && epoch === this.spoken.epoch)) return;
    this.spoken = { start: due.start, epoch };
    const name = this.feed.nextName();
    if (!name) return;
    try {
      const say = new SpeechSynthesisUtterance(name);
      say.lang = this.feed.lang();
      say.volume = Math.min(1, s.volume + 0.2);
      say.rate = 1.15;
      speechSynthesis.cancel();
      speechSynthesis.speak(say);
    } catch {
      // Sin voz en este navegador.
    }
  }
}
