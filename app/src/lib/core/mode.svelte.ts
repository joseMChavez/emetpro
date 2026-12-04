// El modo de la app (D-040): normal, culto o ensayo. Lo elige el operador, sin horarios: un culto puede alargarse.
// Lo guarda Rust en el estado de la salida (y lo hace cumplir: en ensayo no abre la pantalla del templo ni manda
// nada a OBS); aquí solo se refleja para la interfaz. Además de lo que pide Rust al sistema para que la computadora
// no se bloquee, se pide la Screen Wake Lock del navegador, por si el escritorio no le hace caso a lo de Rust.
import { platform, type AppMode, type OutputState } from "$lib/platform";

export const appMode = $state({
  mode: "normal" as AppMode,
  /** Rust consiguió que la computadora no se bloquee. */
  awake: false,
});

export function rehearsing(): boolean {
  return appMode.mode === "rehearsal";
}

/** Lo que dice Rust (cada aviso del estado de la salida). */
export function syncMode(output: Pick<OutputState, "mode" | "awake">) {
  appMode.mode = output.mode ?? "normal";
  appMode.awake = output.awake ?? false;
  void updateWakeLock();
}

export async function setMode(mode: AppMode): Promise<OutputState> {
  const output = await platform.setOutputMode(mode);
  syncMode(output);
  return output;
}

type Sentinel = { released: boolean; release(): Promise<void> };
let lock: Sentinel | null = null;
let listening = false;

async function updateWakeLock() {
  const want = appMode.mode !== "normal";
  const api = (navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<Sentinel> } }).wakeLock;
  if (!want) {
    const held = lock;
    lock = null;
    await held?.release().catch(() => {});
    return;
  }
  if (!api || (lock && !lock.released) || document.visibilityState !== "visible") return;
  try {
    lock = await api.request("screen");
  } catch {
    // El webview no lo permite: queda lo que pidió Rust.
  }
  if (!listening) {
    listening = true;
    // El navegador lo suelta al ocultarse la ventana: se vuelve a pedir al volver.
    document.addEventListener("visibilitychange", () => void updateWakeLock());
  }
}
