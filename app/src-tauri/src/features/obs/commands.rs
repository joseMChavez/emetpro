use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, State};

use super::{client, obs_failed, ObsState};
use crate::core::error::CommandError;
use crate::features::output::OutputStore;

/// En modo ensayo nada llega a la transmisión (D-040), aunque la interfaz se equivoque y lo pida.
fn not_rehearsing(app: &AppHandle) -> Result<(), CommandError> {
    if app.state::<OutputStore>().rehearsing() {
        return Err(CommandError::Rehearsal);
    }
    Ok(())
}

#[tauri::command]
pub async fn obs_detect() -> client::Detection {
    client::detect()
}

#[tauri::command]
pub async fn obs_enable_websocket() -> Result<(), CommandError> {
    Ok(client::enable_websocket()?)
}

#[tauri::command]
pub async fn obs_launch() -> Result<(), CommandError> {
    Ok(client::launch()?)
}

#[tauri::command]
pub async fn obs_connect(state: State<'_, ObsState>) -> Result<(), CommandError> {
    let client = client::connect().await?;
    // Antes de que la interfaz pregunte por las escenas: si eran las de Selah, ya tienen el nombre nuevo.
    if let Err(e) = client::rename_legacy(&client).await {
        eprintln!("[obs] no se pudieron renombrar las escenas de Selah: {e}");
    }
    *state.0.write().await = Some(client);
    Ok(())
}

#[tauri::command]
pub async fn obs_disconnect(state: State<'_, ObsState>) -> Result<(), CommandError> {
    if let Some(mut client) = state.0.write().await.take() {
        client.disconnect().await;
    }
    Ok(())
}

/// Se consulta cada segundo. Si OBS no responde, se da la conexión por perdida.
#[tauri::command]
pub async fn obs_status(state: State<'_, ObsState>) -> Result<client::Status, CommandError> {
    let result = {
        let guard = state.0.read().await;
        let client = guard.as_ref().ok_or(CommandError::ObsNotConnected)?;
        client::status(client).await
    };
    match result {
        Ok(status) => Ok(status),
        Err(_) => {
            *state.0.write().await = None;
            Err(CommandError::ObsNotConnected)
        }
    }
}

#[tauri::command]
pub async fn obs_setup(state: State<'_, ObsState>, wait_text: String) -> Result<(), CommandError> {
    let guard = state.0.read().await;
    let client = guard.as_ref().ok_or(CommandError::ObsNotConnected)?;
    client::setup(client, &wait_text).await.map_err(obs_failed)
}

#[tauri::command]
pub async fn obs_set_scene(state: State<'_, ObsState>, scene: String) -> Result<(), CommandError> {
    let guard = state.0.read().await;
    let client = guard.as_ref().ok_or(CommandError::ObsNotConnected)?;
    client::set_scene(client, &scene).await.map_err(obs_failed)
}

#[tauri::command]
pub async fn obs_show_text(
    app: AppHandle,
    state: State<'_, ObsState>,
    source: String,
    text: String,
    credit: String,
) -> Result<client::TextShown, CommandError> {
    not_rehearsing(&app)?;
    let guard = state.0.read().await;
    let client = guard.as_ref().ok_or(CommandError::ObsNotConnected)?;
    client::show_text(client, &source, &text, &credit).await.map_err(obs_failed)
}

#[tauri::command]
pub async fn obs_hide_text(state: State<'_, ObsState>, source: String) -> Result<(), CommandError> {
    let guard = state.0.read().await;
    let client = guard.as_ref().ok_or(CommandError::ObsNotConnected)?;
    client::hide_text(client, &source).await.map_err(obs_failed)
}

#[tauri::command]
pub async fn obs_cameras(state: State<'_, ObsState>) -> Result<Vec<client::Camera>, CommandError> {
    let guard = state.0.read().await;
    let client = guard.as_ref().ok_or(CommandError::ObsNotConnected)?;
    client::cameras(client).await.map_err(obs_failed)
}

#[tauri::command]
pub async fn obs_find_cameras(state: State<'_, ObsState>) -> Result<client::CamerasFound, CommandError> {
    let guard = state.0.read().await;
    let client = guard.as_ref().ok_or(CommandError::ObsNotConnected)?;
    client::find_cameras(client).await.map_err(obs_failed)
}

#[tauri::command]
pub async fn obs_set_camera(state: State<'_, ObsState>, input: String) -> Result<(), CommandError> {
    let guard = state.0.read().await;
    let client = guard.as_ref().ok_or(CommandError::ObsNotConnected)?;
    client::set_camera(client, &input).await.map_err(obs_failed)
}

/// Como mucho tantas cámaras por petición (la cuadrícula llega a 12).
const MAX_SHOTS: usize = 16;

#[tauri::command]
pub async fn obs_camera_shots(state: State<'_, ObsState>, inputs: Vec<String>) -> Result<Vec<Option<String>>, CommandError> {
    let guard = state.0.read().await;
    let client = guard.as_ref().ok_or(CommandError::ObsNotConnected)?;
    let inputs: Vec<String> = inputs.into_iter().take(MAX_SHOTS).collect();
    Ok(client::camera_shots(client, &inputs).await)
}

/// Formatos de imagen que OBS sabe mostrar en una fuente de imagen.
const SCREEN_EXTENSIONS: [&str; 6] = ["jpg", "jpeg", "png", "webp", "gif", "bmp"];
const MAX_SCREEN_BYTES: usize = 40 * 1024 * 1024;

/// La pantalla del templo como imagen en la emisión. Llega el archivo en crudo (`x-ext`: su formato; `x-switch`:
/// "1" para ponerla al aire). Se guarda en la caché con un nombre nuevo cada vez (OBS no relee un archivo que no
/// cambió de nombre) y se borran las anteriores.
#[tauri::command]
pub async fn obs_show_screen(app: AppHandle, state: State<'_, ObsState>, request: Request<'_>) -> Result<(), CommandError> {
    not_rehearsing(&app)?;
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok()).map(str::to_ascii_lowercase);
    let ext = header("x-ext").filter(|e| SCREEN_EXTENSIONS.contains(&e.as_str())).ok_or_else(|| CommandError::Obs { message: "formato de imagen no admitido".into() })?;
    let switch = header("x-switch").as_deref() == Some("1");
    let InvokeBody::Raw(bytes) = request.body() else { return Err(CommandError::Obs { message: "sin imagen".into() }) };
    if bytes.is_empty() || bytes.len() > MAX_SCREEN_BYTES {
        return Err(CommandError::Obs { message: "imagen vacía o demasiado grande".into() });
    }
    let dir = app.path().app_cache_dir().map_err(|e| CommandError::Obs { message: e.to_string() })?.join("obs");
    std::fs::create_dir_all(&dir).map_err(|e| CommandError::Obs { message: e.to_string() })?;
    let file = dir.join(format!("pantalla-{}.{ext}", uuid::Uuid::new_v4().simple()));
    std::fs::write(&file, bytes).map_err(|e| CommandError::Obs { message: e.to_string() })?;
    let shown = {
        let guard = state.0.read().await;
        let client = guard.as_ref().ok_or(CommandError::ObsNotConnected)?;
        client::show_screen(client, &file.to_string_lossy(), switch).await.map_err(obs_failed)
    };
    // Solo queda la imagen que tiene OBS (o ninguna nueva, si falló).
    let keep = if shown.is_ok() { Some(file.clone()) } else { None };
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            if Some(entry.path()) != keep && entry.file_name().to_string_lossy().starts_with("pantalla-") {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
    shown
}

#[tauri::command]
pub async fn obs_preview(state: State<'_, ObsState>) -> Result<Option<String>, CommandError> {
    let guard = state.0.read().await;
    let client = guard.as_ref().ok_or(CommandError::ObsNotConnected)?;
    client::preview(client).await.map_err(obs_failed)
}

#[tauri::command]
pub async fn obs_set_destination(state: State<'_, ObsState>, server: String, key: String) -> Result<(), CommandError> {
    let guard = state.0.read().await;
    let client = guard.as_ref().ok_or(CommandError::ObsNotConnected)?;
    client::set_destination(client, &server, &key).await.map_err(obs_failed)
}

#[tauri::command]
pub async fn obs_start_stream(app: AppHandle, state: State<'_, ObsState>) -> Result<(), CommandError> {
    not_rehearsing(&app)?;
    let guard = state.0.read().await;
    let client = guard.as_ref().ok_or(CommandError::ObsNotConnected)?;
    client.streaming().start().await.map_err(obs_failed)
}

#[tauri::command]
pub async fn obs_stop_stream(state: State<'_, ObsState>) -> Result<(), CommandError> {
    let guard = state.0.read().await;
    let client = guard.as_ref().ok_or(CommandError::ObsNotConnected)?;
    client.streaming().stop().await.map_err(obs_failed)
}
