// Que la computadora no se bloquee ni se apague la pantalla mientras hay un culto o un ensayo (D-040). Cada sistema
// con lo que ya trae, sin bibliotecas de más:
// - Linux: `systemd-inhibit --what=idle:sleep`, que respetan hypridle, KDE y otros. Se ata a la vida de la app con
//   `tail --pid`: si EmetPro se cierra de golpe, el bloqueo se suelta solo.
// - macOS: `caffeinate -d -i -w <pid>`, que también termina con la app.
// - Windows: SetThreadExecutionState desde un hilo propio que vive mientras dure.
// La interfaz pide además la Screen Wake Lock del navegador, por si el escritorio no hace caso a lo de aquí.
use std::sync::Mutex;

#[derive(Default)]
pub struct KeepAwake(Mutex<Option<Guard>>);

impl KeepAwake {
    /// Lo pide o lo suelta. Devuelve si quedó pedido (false si este sistema no lo permitió).
    pub fn set(&self, on: bool) -> bool {
        let mut guard = self.0.lock().unwrap();
        if !on {
            *guard = None;
            return false;
        }
        if guard.is_none() {
            *guard = Guard::take();
        }
        guard.is_some()
    }
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
pub struct Guard(std::process::Child);

#[cfg(any(target_os = "linux", target_os = "macos"))]
impl Guard {
    fn take() -> Option<Self> {
        use std::process::{Command, Stdio};
        let pid = std::process::id().to_string();
        #[cfg(target_os = "linux")]
        let mut command = {
            let mut c = Command::new("systemd-inhibit");
            c.args(["--what=idle:sleep", "--who=EmetPro", "--why=Culto o ensayo en curso", "--mode=block", "tail", "--pid", &pid, "-f", "/dev/null"]);
            c
        };
        #[cfg(target_os = "macos")]
        let mut command = {
            let mut c = Command::new("caffeinate");
            c.args(["-d", "-i", "-w", &pid]);
            c
        };
        let mut child = command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().ok()?;
        // Si el programa falla al empezar (no hay systemd, por ejemplo), no se da por pedido.
        std::thread::sleep(std::time::Duration::from_millis(150));
        match child.try_wait() {
            Ok(None) => Some(Self(child)),
            _ => {
                eprintln!("[despierta] no se pudo evitar el bloqueo de pantalla");
                None
            }
        }
    }
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
impl Drop for Guard {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[cfg(windows)]
pub struct Guard(Option<std::sync::mpsc::Sender<()>>);

#[cfg(windows)]
mod win {
    pub const ES_CONTINUOUS: u32 = 0x8000_0000;
    pub const ES_SYSTEM_REQUIRED: u32 = 0x0000_0001;
    pub const ES_DISPLAY_REQUIRED: u32 = 0x0000_0002;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        pub fn SetThreadExecutionState(flags: u32) -> u32;
    }
}

#[cfg(windows)]
impl Guard {
    fn take() -> Option<Self> {
        let (stop, wait) = std::sync::mpsc::channel::<()>();
        let (ready, started) = std::sync::mpsc::channel::<bool>();
        std::thread::spawn(move || {
            // SAFETY: función de kernel32 sin punteros; vale para este hilo mientras viva.
            let ok = unsafe { win::SetThreadExecutionState(win::ES_CONTINUOUS | win::ES_SYSTEM_REQUIRED | win::ES_DISPLAY_REQUIRED) } != 0;
            let _ = ready.send(ok);
            if ok {
                let _ = wait.recv();
                unsafe { win::SetThreadExecutionState(win::ES_CONTINUOUS) };
            }
        });
        started.recv().ok().filter(|ok| *ok).map(|_| Self(Some(stop)))
    }
}

#[cfg(windows)]
impl Drop for Guard {
    fn drop(&mut self) {
        // Al soltar el emisor, el hilo deja de esperar y lo devuelve como estaba.
        self.0.take();
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
pub struct Guard;

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
impl Guard {
    fn take() -> Option<Self> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// De verdad, en un Linux con systemd: el bloqueo aparece en `systemd-inhibit --list` y se va al soltarlo.
    /// cargo test evita_el_bloqueo -- --ignored
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore]
    fn evita_el_bloqueo_y_lo_suelta() {
        let list = || String::from_utf8(std::process::Command::new("systemd-inhibit").arg("--list").output().unwrap().stdout).unwrap();
        let awake = KeepAwake::default();
        assert!(awake.set(true));
        assert!(awake.set(true), "pedirlo dos veces no crea otro");
        assert_eq!(list().matches("Culto o ensayo en curso").count(), 1);
        assert!(!awake.set(false));
        std::thread::sleep(std::time::Duration::from_millis(200));
        assert!(!list().contains("Culto o ensayo en curso"));
    }
}
