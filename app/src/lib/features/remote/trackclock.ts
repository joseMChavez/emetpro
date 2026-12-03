// Por dónde va la pista en el teléfono del músico (D-037): la consola publica la posición al reproducir, pausar o
// saltar, y cada 2 s mientras suena; el teléfono cuenta el resto con su reloj. Cada publicación llega con unos ms
// de diferencia (la red, lo que tarda en dibujarse): si se tomara cada una, el clic daría un tirón cada 2 s. Por
// eso se sigue contando con lo que se tenía mientras la publicación diga casi lo mismo, y solo se salta (y se avisa
// con `epoch`) cuando se aparta de verdad: un salto, una pausa, el reloj del teléfono que se fue.

/** Cuánto puede apartarse lo publicado de lo que se esperaba sin que se tome por un salto. */
export const DRIFT_MS = 60;

/** Cuánto se acerca a cada publicación que dice casi lo mismo (unos pocos ms cada vez). */
const SLEW = 0.1;

export class TrackClock {
  /** Cambia con cada salto, pausa o reanudación: quien programa sonidos por delante los rehace. */
  epoch = 0;
  private ms = 0;
  private at = 0;
  private playing = false;

  /** Lo que publicó la consola (`ms`, si suena), recibido en el instante `now` del reloj del teléfono (ms). */
  update(ms: number, playing: boolean, now: number) {
    const expected = this.position(now);
    if (playing && this.playing && Math.abs(expected - ms) <= DRIFT_MS) {
      // Casi lo mismo: se acerca un poco (un 10 %) a lo publicado, sin saltar, para no ir a la deriva.
      this.ms = expected + SLEW * (ms - expected);
      this.at = now;
      return;
    }
    if (playing !== this.playing || Math.abs(expected - ms) > (playing ? DRIFT_MS : 0)) this.epoch++;
    this.ms = ms;
    this.at = now;
    this.playing = playing;
  }

  position(now: number): number {
    return this.ms + (this.playing ? now - this.at : 0);
  }

  get isPlaying(): boolean {
    return this.playing;
  }
}
