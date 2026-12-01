// Transmisión con OBS por obs-websocket 5 (D-008).
// EmetPro prepara OBS (activa el WebSocket con permiso del usuario y con OBS cerrado), lo abre y se conecta.
// Crea sus propias escenas «EmetPro · …» y solo toca esas: el resto de la configuración de OBS queda igual.
use std::path::PathBuf;
use std::process::Command;
use std::time::Duration;

use obws::Client;
use obws::common::{Alignment, BoundsType};
use obws::requests::inputs::{Create as CreateInput, InputId, SetSettings};
use obws::requests::scene_items::{
    Bounds, CreateSceneItem, Id as SceneItemLookup, Position, SceneItemTransform, SetEnabled, SetIndex, SetTransform,
};
use obws::requests::sources::{SourceId, TakeScreenshot};
use serde::Serialize;
use serde_json::{Value, json};

pub const SCENE_CAMERA: &str = "EmetPro · Cámara";
pub const SCENE_CAMERA_TEXT: &str = "EmetPro · Cámara + texto";
pub const SCENE_WAIT: &str = "EmetPro · Espera";
const SCENES: [&str; 3] = [SCENE_CAMERA, SCENE_CAMERA_TEXT, SCENE_WAIT];
/// Lo que se ve en la pantalla del templo, como imagen a pantalla completa. Se crea la primera vez que se usa.
pub const SCENE_SCREEN: &str = "EmetPro · Pantalla";
const CAMERA_SCENES: [&str; 2] = [SCENE_CAMERA, SCENE_CAMERA_TEXT];

const INPUT_CAMERA: &str = "EmetPro · Cámara (dispositivo)";
const INPUT_BAND: &str = "EmetPro · Banda";
const INPUT_TEXT: &str = "EmetPro · Texto";
const INPUT_CREDIT: &str = "EmetPro · Créditos";
const INPUT_WAIT_BG: &str = "EmetPro · Fondo de espera";
const INPUT_WAIT_TEXT: &str = "EmetPro · Texto de espera";
const INPUTS: [&str; 6] = [INPUT_CAMERA, INPUT_BAND, INPUT_TEXT, INPUT_CREDIT, INPUT_WAIT_BG, INPUT_WAIT_TEXT];
const INPUT_SCREEN: &str = "EmetPro · Imagen de la pantalla";
/// Las cámaras que crea «Buscar cámaras», una por dispositivo: «EmetPro · Cámara · <nombre>».
const CAMERA_PREFIX: &str = "EmetPro · Cámara · ";

/// Clases de fuente de OBS que son cámaras: las de captura de vídeo de cada sistema y NDI.
const CAMERA_KINDS: [&str; 6] = ["v4l2_input", "dshow_input", "macos-avcapture", "av_capture_input_v2", "av_capture_input", "ndi_source"];
/// Las que tienen una lista de dispositivos a elegir (NDI no: sus fuentes se eligen en OBS).
const CAPTURE_KINDS: [&str; 5] = ["v4l2_input", "dshow_input", "macos-avcapture", "av_capture_input_v2", "av_capture_input"];
const CAMERA_SHOT_WIDTH: u32 = 320;

/// Prefijo de las escenas y fuentes que creaba la app cuando se llamaba Selah (hasta la 0.8).
const LEGACY_PREFIX: &str = "Selah · ";
const PREFIX: &str = "EmetPro · ";

const DEFAULT_PORT: u16 = 4455;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
const PREVIEW_WIDTH: u32 = 640;

pub enum ObsError {
    NotInstalled,
    /// OBS está abierto: si se cambia su configuración ahora, OBS la sobrescribe al cerrar.
    Running,
    /// OBS está abierto en modo seguro: no carga el WebSocket, así que EmetPro no puede conectarse.
    SafeMode,
    Failed(String),
}

impl<E: std::fmt::Display> From<E> for ObsError {
    fn from(e: E) -> Self {
        ObsError::Failed(e.to_string())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Detection {
    pub installed: bool,
    pub websocket_enabled: bool,
    pub running: bool,
    /// Abierto en modo seguro (sin WebSocket): hay que cerrarlo y abrirlo normal.
    pub safe_mode: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamInfo {
    pub active: bool,
    pub reconnecting: bool,
    pub duration_ms: i64,
    pub congestion: f32,
    pub skipped_frames: u32,
    pub total_frames: u32,
}

/// Destino de la emisión. La clave nunca sale de OBS: solo se indica si hay una.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Destination {
    pub kind: String,
    pub server: String,
    pub has_key: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub obs_version: String,
    pub program_scene: Option<String>,
    /// Todas las escenas de OBS, en el orden en que OBS las muestra (las del usuario y las de EmetPro).
    pub scenes: Vec<String>,
    /// Fuentes de texto de OBS que EmetPro puede rellenar.
    pub text_sources: Vec<String>,
    /// Las tres escenas de EmetPro existen en OBS.
    pub emetpro_ready: bool,
    pub has_camera: bool,
    pub streaming: StreamInfo,
    pub destination: Option<Destination>,
}

/// Una cámara de OBS (una fuente de tipo cámara), de EmetPro o del usuario.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Camera {
    /// Nombre de la fuente en OBS: con él se elige y se pide su imagen.
    pub input: String,
    pub kind: String,
    /// Es la que se ve en las escenas de cámara de EmetPro.
    pub on_air: bool,
}

/// Lo que hizo «Buscar cámaras».
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CamerasFound {
    pub added: usize,
}

// --- Detección, preparación y arranque (sin conexión) ---

fn home() -> Option<PathBuf> {
    std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from)
}

/// Carpetas de configuración de OBS posibles, la nativa primero.
fn config_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if cfg!(target_os = "windows") {
        if let Some(appdata) = std::env::var_os("APPDATA") {
            dirs.push(PathBuf::from(appdata).join("obs-studio"));
        }
    } else if cfg!(target_os = "macos") {
        if let Some(home) = home() {
            dirs.push(home.join("Library/Application Support/obs-studio"));
        }
    } else {
        let config = std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).or_else(|| home().map(|h| h.join(".config")));
        if let Some(config) = config {
            dirs.push(config.join("obs-studio"));
        }
        if let Some(home) = home() {
            dirs.push(home.join(".var/app/com.obsproject.Studio/config/obs-studio"));
        }
    }
    dirs
}

fn websocket_config_path() -> Option<PathBuf> {
    let dirs = config_dirs();
    let dir = dirs.iter().find(|d| d.is_dir()).or(dirs.first())?;
    Some(dir.join("plugin_config/obs-websocket/config.json"))
}

fn read_websocket_config() -> Option<Value> {
    let text = std::fs::read_to_string(websocket_config_path()?).ok()?;
    serde_json::from_str(&text).ok()
}

fn find_in_path(name: &str) -> Option<PathBuf> {
    std::env::split_paths(&std::env::var_os("PATH")?).map(|d| d.join(name)).find(|p| p.is_file())
}

/// Programa y argumentos para abrir OBS.
fn launcher() -> Option<(PathBuf, Vec<&'static str>)> {
    if cfg!(target_os = "windows") {
        let base = std::env::var_os("ProgramFiles").map(PathBuf::from).unwrap_or_else(|| "C:\\Program Files".into());
        let exe = base.join("obs-studio\\bin\\64bit\\obs64.exe");
        return exe.is_file().then_some((exe, vec![]));
    }
    if cfg!(target_os = "macos") {
        let exe = PathBuf::from("/Applications/OBS.app/Contents/MacOS/OBS");
        return exe.is_file().then_some((exe, vec![]));
    }
    if let Some(exe) = find_in_path("obs") {
        return Some((exe, vec![]));
    }
    let flatpak = find_in_path("flatpak")?;
    let installed = Command::new(&flatpak).args(["info", "com.obsproject.Studio"]).output().ok()?.status.success();
    installed.then_some((flatpak, vec!["run", "com.obsproject.Studio"]))
}

fn is_running() -> bool {
    if cfg!(target_os = "windows") {
        Command::new("tasklist")
            .args(["/FI", "IMAGENAME eq obs64.exe", "/NH"])
            .output()
            .is_ok_and(|o| String::from_utf8_lossy(&o.stdout).contains("obs64.exe"))
    } else {
        let name = if cfg!(target_os = "macos") { "OBS" } else { "obs" };
        Command::new("pgrep").args(["-x", name]).output().is_ok_and(|o| o.status.success())
    }
}

pub fn detect() -> Detection {
    let config = read_websocket_config();
    let running = is_running();
    Detection {
        installed: launcher().is_some(),
        websocket_enabled: config.as_ref().and_then(|c| c["server_enabled"].as_bool()).unwrap_or(false),
        running,
        safe_mode: running && in_safe_mode(),
    }
}

/// Si OBS no se cerró bien (se colgó, se apagó el equipo…), al abrirlo otra vez pregunta si arrancar en modo
/// seguro; en ese modo no carga el WebSocket. OBS 32 pregunta aunque reciba --disable-shutdown-check.
/// Lo detecta por los archivos que deja en `.sentinel/` mientras está abierto: con OBS cerrado, los que queden
/// son de una sesión que terminó mal. Se borran justo antes de que EmetPro lo abra, para que arranque normal.
fn clear_unclean_shutdown() {
    for dir in config_dirs() {
        let Ok(entries) = std::fs::read_dir(dir.join(".sentinel")) else { continue };
        for entry in entries.flatten() {
            if entry.file_name().to_string_lossy().starts_with("run_") {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

/// OBS abierto en modo seguro: lo dice el registro de la sesión actual (el más reciente).
fn in_safe_mode() -> bool {
    config_dirs().iter().any(|dir| {
        let Ok(entries) = std::fs::read_dir(dir.join("logs")) else { return false };
        let newest = entries
            .flatten()
            .filter(|e| e.path().extension().is_some_and(|x| x == "txt"))
            .max_by_key(|e| e.metadata().and_then(|m| m.modified()).ok());
        newest
            .and_then(|e| std::fs::read(e.path()).ok())
            .is_some_and(|log| log_says_safe_mode(&String::from_utf8_lossy(&log)))
    })
}

fn log_says_safe_mode(log: &str) -> bool {
    log.lines().take(200).any(|l| l.contains("Safe Mode enabled") || l.contains("[Safe Mode] Safe mode launch selected"))
}

/// Activa el servidor WebSocket en la configuración de OBS. Solo con OBS cerrado.
/// Conserva el puerto y la contraseña que hubiera; si no hay contraseña, crea una.
pub fn enable_websocket() -> Result<(), ObsError> {
    if is_running() {
        return Err(ObsError::Running);
    }
    let path = websocket_config_path().ok_or(ObsError::NotInstalled)?;
    let mut config: Value = std::fs::read_to_string(&path)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_else(|| json!({}));
    config["server_enabled"] = json!(true);
    config["auth_required"] = json!(true);
    config["alerts_enabled"] = json!(false);
    config["first_load"] = json!(false);
    if config["server_port"].as_u64().is_none() {
        config["server_port"] = json!(DEFAULT_PORT);
    }
    if config["server_password"].as_str().is_none_or(str::is_empty) {
        config["server_password"] = json!(uuid::Uuid::new_v4().simple().to_string()[..16]);
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(&path, serde_json::to_string_pretty(&config)?)?;
    Ok(())
}

pub fn launch() -> Result<(), ObsError> {
    if is_running() {
        return Ok(());
    }
    let (program, args) = launcher().ok_or(ObsError::NotInstalled)?;
    clear_unclean_shutdown();
    let mut command = Command::new(&program);
    // Sin el aviso de «OBS no se cerró bien», que bloquearía el arranque esperando al usuario.
    command.args(args).arg("--disable-shutdown-check");
    // En Windows OBS necesita arrancar desde su propia carpeta.
    if let Some(dir) = program.parent().filter(|_| cfg!(target_os = "windows")) {
        command.current_dir(dir);
    }
    command.spawn()?;
    Ok(())
}

// --- Con conexión ---

pub async fn connect() -> Result<Client, ObsError> {
    let config = read_websocket_config().ok_or(ObsError::NotInstalled)?;
    let port = config["server_port"].as_u64().and_then(|p| u16::try_from(p).ok()).unwrap_or(DEFAULT_PORT);
    let password = config["auth_required"]
        .as_bool()
        .unwrap_or(true)
        .then(|| config["server_password"].as_str().unwrap_or_default().to_string());
    let connected = tokio::time::timeout(CONNECT_TIMEOUT, Client::connect("127.0.0.1", port, password)).await;
    match connected {
        Ok(Ok(client)) => Ok(client),
        // Sin WebSocket no hay a qué conectarse: si es por el modo seguro, se dice eso y no un error genérico.
        _ if is_running() && in_safe_mode() => Err(ObsError::SafeMode),
        Ok(Err(e)) => Err(e.into()),
        Err(_) => Err(ObsError::Failed("OBS no responde".into())),
    }
}

/// Las escenas y fuentes «Selah · …» de antes del cambio de nombre pasan a llamarse «EmetPro · …». Se renombran
/// en vez de crear otras: así conservan lo que el usuario les haya ajustado en OBS (cámara, posiciones, filtros).
/// Si ya existe la de nombre nuevo, la vieja se deja como está. Se repite en cada conexión sin efecto.
pub async fn rename_legacy(client: &Client) -> obws::error::Result<()> {
    let scenes: Vec<String> = client.scenes().list().await?.scenes.into_iter().map(|s| s.id.name).collect();
    for new in SCENES {
        let old = legacy_name(new);
        if scenes.contains(&old) && !scenes.iter().any(|s| s == new) {
            client.scenes().set_name(old.as_str().into(), new).await?;
        }
    }
    let inputs: Vec<String> = client.inputs().list(None).await?.into_iter().map(|i| i.id.name).collect();
    for new in INPUTS {
        let old = legacy_name(new);
        if inputs.contains(&old) && !inputs.iter().any(|i| i == new) {
            client.inputs().set_name(InputId::Name(&old), new).await?;
        }
    }
    Ok(())
}

fn legacy_name(name: &str) -> String {
    name.replacen(PREFIX, LEGACY_PREFIX, 1)
}

pub async fn status(client: &Client) -> obws::error::Result<Status> {
    let version = client.general().version().await?;
    let mut scenes = client.scenes().list().await?.scenes;
    // OBS lista las escenas al revés de como las muestra en su ventana.
    scenes.sort_by(|a, b| b.index.cmp(&a.index));
    let names: Vec<String> = scenes.into_iter().map(|s| s.id.name).collect();
    let program = client.scenes().current_program_scene().await.ok().map(|s| s.id.name);
    let inputs = client.inputs().list(None).await?;
    let stream = client.streaming().status().await?;
    let destination = client.config().stream_service_settings::<Value>().await.ok().map(|s| Destination {
        server: s.settings["server"].as_str().unwrap_or_default().to_string(),
        has_key: s.settings["key"].as_str().is_some_and(|k| !k.is_empty()),
        kind: s.r#type,
    });
    let text_sources = inputs
        .iter()
        .filter(|i| is_text_kind(&i.kind) && i.id.name != INPUT_CREDIT && i.id.name != INPUT_WAIT_TEXT)
        .map(|i| i.id.name.clone())
        .collect();
    Ok(Status {
        obs_version: version.obs_studio_version.to_string(),
        program_scene: program,
        emetpro_ready: SCENES.iter().all(|s| names.iter().any(|n| n == s)),
        scenes: names,
        text_sources,
        has_camera: inputs.iter().any(|i| is_camera_kind(&i.kind)),
        streaming: StreamInfo {
            active: stream.active,
            reconnecting: stream.reconnecting,
            duration_ms: stream.duration.whole_milliseconds() as i64,
            congestion: stream.congestion,
            skipped_frames: stream.skipped_frames,
            total_frames: stream.total_frames,
        },
        destination,
    })
}

/// Clase de fuente de OBS disponible en este sistema, la primera que exista de la lista.
fn pick_kind(kinds: &[String], wanted: &[&str]) -> Option<String> {
    wanted.iter().find(|w| kinds.iter().any(|k| k == *w)).map(|w| w.to_string())
}

/// Nombre del ajuste del dispositivo de cámara según la clase de fuente.
fn camera_property(kind: &str) -> &'static str {
    match kind {
        "dshow_input" => "video_device_id",
        "v4l2_input" => "device_id",
        _ => "device",
    }
}

fn text_settings(kind: &str, text: &str, size: f32, width: f32, color: u32) -> Value {
    if kind.starts_with("text_gdiplus") {
        // GDI+ usa color BGR sin alfa.
        json!({ "text": text, "font": { "face": "Arial", "size": size as i64 }, "color": color & 0x00FF_FFFF,
                "extents": true, "extents_cx": width as i64, "extents_cy": (size * 3.2) as i64, "extents_wrap": true })
    } else {
        json!({ "text": text, "font": { "face": "Sans Serif", "size": size as i64, "style": "Regular", "flags": 0 },
                "color1": color, "color2": color, "word_wrap": true, "custom_width": width as i64, "drop_shadow": true })
    }
}

/// Crea la fuente en la escena si no existe en OBS; si ya existe, la añade a la escena si falta.
/// Devuelve el id del elemento en esa escena.
async fn ensure_item(
    client: &Client,
    existing_inputs: &[String],
    scene: &str,
    input: &str,
    kind: &str,
    settings: Value,
) -> obws::error::Result<i64> {
    if !existing_inputs.iter().any(|i| i == input) {
        let created = client
            .inputs()
            .create(CreateInput { scene: scene.into(), input, kind, settings: Some(settings), enabled: Some(true) })
            .await?;
        return Ok(created.scene_item_id);
    }
    let lookup = SceneItemLookup { scene: scene.into(), source: input, search_offset: None };
    match client.scene_items().id(lookup).await {
        Ok(id) => Ok(id),
        Err(_) => {
            let create = CreateSceneItem { scene: scene.into(), source: SourceId::Name(input), enabled: Some(true) };
            client.scene_items().create(create).await
        }
    }
}

async fn place(client: &Client, scene: &str, item_id: i64, x: f32, y: f32, bounds: Option<(f32, f32)>, alignment: Alignment) -> obws::error::Result<()> {
    let transform = SceneItemTransform {
        position: Some(Position { x: Some(x), y: Some(y) }),
        alignment: Some(alignment),
        bounds: bounds.map(|(width, height)| Bounds {
            r#type: Some(BoundsType::ScaleInner),
            alignment: Some(Alignment::CENTER),
            width: Some(width),
            height: Some(height),
        }),
        ..Default::default()
    };
    client.scene_items().set_transform(SetTransform { scene: scene.into(), item_id, transform }).await
}

/// Crea o completa las escenas de EmetPro. Se puede repetir sin duplicar nada.
pub async fn setup(client: &Client, wait_text: &str) -> obws::error::Result<()> {
    let video = client.config().video_settings().await?;
    let (w, h) = (video.base_width as f32, video.base_height as f32);
    let kinds = client.inputs().list_kinds(false).await?;
    let camera_kind = pick_kind(&kinds, &["v4l2_input", "dshow_input", "macos-avcapture", "av_capture_input_v2", "av_capture_input"]);
    let text_kind = pick_kind(&kinds, &["text_ft2_source_v2", "text_gdiplus_v3", "text_gdiplus_v2", "text_gdiplus"])
        .unwrap_or_else(|| "text_ft2_source_v2".into());
    let color_kind = pick_kind(&kinds, &["color_source_v3", "color_source_v2", "color_source"]).unwrap_or_else(|| "color_source_v3".into());

    let scenes: Vec<String> = client.scenes().list().await?.scenes.into_iter().map(|s| s.id.name).collect();
    for scene in SCENES {
        if !scenes.iter().any(|s| s == scene) {
            client.scenes().create(scene).await?;
        }
    }
    let mut inputs: Vec<String> = client.inputs().list(None).await?.into_iter().map(|i| i.id.name).collect();
    let top_left = Alignment::TOP | Alignment::LEFT;

    // Cámara a pantalla completa en las dos escenas con cámara.
    if let Some(kind) = &camera_kind {
        for scene in [SCENE_CAMERA, SCENE_CAMERA_TEXT] {
            let id = ensure_item(client, &inputs, scene, INPUT_CAMERA, kind, json!({})).await?;
            inputs.push(INPUT_CAMERA.into());
            place(client, scene, id, 0.0, 0.0, Some((w, h)), top_left).await?;
        }
    }

    // Banda inferior semitransparente con el texto y los créditos encima.
    let band = ensure_item(client, &inputs, SCENE_CAMERA_TEXT, INPUT_BAND, &color_kind,
        json!({ "color": 0xB400_0000u32, "width": w as i64, "height": (h * 0.24) as i64 })).await?;
    place(client, SCENE_CAMERA_TEXT, band, 0.0, h * 0.76, None, top_left).await?;
    let text = ensure_item(client, &inputs, SCENE_CAMERA_TEXT, INPUT_TEXT, &text_kind,
        text_settings(&text_kind, "", h * 0.042, w * 0.9, 0xFFFF_FFFF)).await?;
    place(client, SCENE_CAMERA_TEXT, text, w * 0.05, h * 0.785, None, top_left).await?;
    let credit = ensure_item(client, &inputs, SCENE_CAMERA_TEXT, INPUT_CREDIT, &text_kind,
        text_settings(&text_kind, "", h * 0.018, w * 0.9, 0xFFC8_C8C8)).await?;
    place(client, SCENE_CAMERA_TEXT, credit, w * 0.05, h * 0.955, None, top_left).await?;

    // Pantalla de espera: fondo azul noche y un mensaje centrado.
    let bg = ensure_item(client, &inputs, SCENE_WAIT, INPUT_WAIT_BG, &color_kind,
        json!({ "color": 0xFF30_170Bu32, "width": w as i64, "height": h as i64 })).await?;
    place(client, SCENE_WAIT, bg, 0.0, 0.0, None, top_left).await?;
    let wait = ensure_item(client, &inputs, SCENE_WAIT, INPUT_WAIT_TEXT, &text_kind,
        text_settings(&text_kind, wait_text, h * 0.07, w * 0.8, 0xFFFF_FFFF)).await?;
    place(client, SCENE_WAIT, wait, w / 2.0, h / 2.0, None, Alignment::CENTER).await?;
    set_input_text(client, INPUT_WAIT_TEXT, wait_text).await
}

async fn set_input_text(client: &Client, input: &str, text: &str) -> obws::error::Result<()> {
    let settings = json!({ "text": text });
    client.inputs().set_settings(SetSettings { input: InputId::Name(input), settings: &settings, overlay: Some(true) }).await
}

/// Cambia el texto de la banda. No cambia de escena: eso lo decide el operador.
fn is_text_kind(kind: &str) -> bool {
    kind.starts_with("text_ft2_source") || kind.starts_with("text_gdiplus")
}

/// Dónde quedó visible el texto al ponerlo.
#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TextShown {
    /// En la escena que ya estaba al aire.
    Current,
    /// La escena al aire no tenía esa fuente: se cambió a una que sí la tiene.
    Switched { scene: String },
    /// Ninguna escena contiene esa fuente: el texto se cambió pero no se ve.
    NotInScene,
}

async fn item_in(client: &Client, scene: &str, source: &str) -> Option<i64> {
    client.scene_items().id(SceneItemLookup { scene: scene.into(), source, search_offset: None }).await.ok()
}

async fn set_item_visible(client: &Client, scene: &str, item_id: i64, enabled: bool) -> obws::error::Result<()> {
    client.scene_items().set_enabled(SetEnabled { scene: scene.into(), item_id, enabled }).await
}

/// Escribe el texto en la fuente elegida (de EmetPro o del usuario) y la hace visible en la emisión.
/// Los créditos van en su propia fuente con el diseño de EmetPro; con fuentes del usuario, en la última línea.
pub async fn show_text(client: &Client, source: &str, text: &str, credit: &str) -> obws::error::Result<TextShown> {
    if source == INPUT_TEXT {
        set_input_text(client, INPUT_TEXT, text).await?;
        set_input_text(client, INPUT_CREDIT, credit).await?;
    } else if credit.is_empty() {
        set_input_text(client, source, text).await?;
    } else {
        set_input_text(client, source, &format!("{text}\n{credit}")).await?;
    }

    let program = client.scenes().current_program_scene().await?.id.name;
    if let Some(item) = item_in(client, &program, source).await {
        set_item_visible(client, &program, item, true).await?;
        return Ok(TextShown::Current);
    }
    for scene in client.scenes().list().await?.scenes {
        let name = scene.id.name;
        if let Some(item) = item_in(client, &name, source).await {
            set_item_visible(client, &name, item, true).await?;
            client.scenes().set_current_program_scene(name.as_str()).await?;
            return Ok(TextShown::Switched { scene: name });
        }
    }
    Ok(TextShown::NotInScene)
}

/// Oculta la fuente de texto en la escena al aire. Con el diseño de EmetPro se vuelve a «Cámara»,
/// para no dejar la banda vacía.
pub async fn hide_text(client: &Client, source: &str) -> obws::error::Result<()> {
    let program = client.scenes().current_program_scene().await?.id.name;
    if source == INPUT_TEXT && program == SCENE_CAMERA_TEXT {
        return client.scenes().set_current_program_scene(SCENE_CAMERA).await;
    }
    match item_in(client, &program, source).await {
        Some(item) => set_item_visible(client, &program, item, false).await,
        None => Ok(()),
    }
}

pub async fn set_scene(client: &Client, scene: &str) -> obws::error::Result<()> {
    client.scenes().set_current_program_scene(scene).await
}

fn is_camera_kind(kind: &str) -> bool {
    CAMERA_KINDS.contains(&kind)
}

/// Las fuentes de tipo cámara que hay en OBS, en el orden de OBS, con la que está al aire en las escenas de EmetPro.
pub async fn cameras(client: &Client) -> obws::error::Result<Vec<Camera>> {
    let inputs = client.inputs().list(None).await?;
    let on_air = camera_on_air(client).await;
    Ok(inputs
        .into_iter()
        .filter(|i| is_camera_kind(&i.kind))
        .map(|i| Camera { on_air: on_air.as_deref() == Some(i.id.name.as_str()), input: i.id.name, kind: i.kind })
        .collect())
}

/// La cámara visible en «EmetPro · Cámara» (la de más arriba si hubiera varias).
async fn camera_on_air(client: &Client) -> Option<String> {
    let items = client.scene_items().list(SCENE_CAMERA.into()).await.ok()?;
    let mut items: Vec<_> = items.into_iter().filter(|i| i.input_kind.as_deref().is_some_and(is_camera_kind)).collect();
    items.sort_by_key(|i| std::cmp::Reverse(i.index));
    for item in items {
        if client.scene_items().enabled(SCENE_CAMERA.into(), item.id).await.unwrap_or(false) {
            return Some(item.source_name);
        }
    }
    None
}

/// Crea una fuente por cada cámara conectada que todavía no tenga una, dentro de las escenas de cámara de EmetPro
/// (ocultas: se ve solo la elegida). Usa la lista de dispositivos de una cámara que ya exista (la de «Preparar OBS»).
pub async fn find_cameras(client: &Client) -> obws::error::Result<CamerasFound> {
    let video = client.config().video_settings().await?;
    let (w, h) = (video.base_width as f32, video.base_height as f32);
    let inputs = client.inputs().list(None).await?;
    let Some(base) = inputs.iter().find(|i| CAPTURE_KINDS.contains(&i.kind.as_str())) else {
        return Ok(CamerasFound { added: 0 });
    };
    let kind = base.kind.clone();
    let property = camera_property(&kind);
    let devices = client.inputs().properties_list_property_items(InputId::Name(&base.id.name), property).await?;

    // Dispositivos que ya usa alguna fuente, y las fuentes sin dispositivo: OBS no elige uno solo (en Linux la
    // cámara queda sin imagen), así que se les da el primero libre antes de crear otras.
    let mut used = Vec::new();
    let mut empty = Vec::new();
    for input in inputs.iter().filter(|i| i.kind == kind) {
        let settings = client.inputs().settings::<Value>(InputId::Name(&input.id.name)).await?.settings;
        match settings[property].as_str() {
            Some(device) if !device.is_empty() => used.push(device.to_string()),
            _ => empty.push(input.id.name.clone()),
        }
    }

    let mut names: Vec<String> = inputs.iter().map(|i| i.id.name.clone()).collect();
    let mut added = 0;
    for device in devices.iter().filter(|d| d.enabled) {
        let Some(id) = device.value.as_str() else { continue };
        if used.iter().any(|u| u == id) {
            continue;
        }
        used.push(id.to_string());
        if !empty.is_empty() {
            let input = empty.remove(0);
            let settings = json!({ property: id });
            client.inputs().set_settings(SetSettings { input: InputId::Name(&input), settings: &settings, overlay: Some(true) }).await?;
            added += 1;
            continue;
        }
        let name = unique_name(&names, &format!("{CAMERA_PREFIX}{}", device.name));
        let created = client
            .inputs()
            .create(CreateInput { scene: SCENE_CAMERA.into(), input: &name, kind: &kind, settings: Some(json!({ property: id })), enabled: Some(false) })
            .await?;
        put_camera(client, SCENE_CAMERA, created.scene_item_id, w, h, false).await?;
        let item = client
            .scene_items()
            .create(CreateSceneItem { scene: SCENE_CAMERA_TEXT.into(), source: SourceId::Name(&name), enabled: Some(false) })
            .await?;
        put_camera(client, SCENE_CAMERA_TEXT, item, w, h, false).await?;
        names.push(name);
        added += 1;
    }
    Ok(CamerasFound { added })
}

/// Un nombre de fuente que no esté en uso: «… (2)», «… (3)»… si ya existe.
fn unique_name(taken: &[String], wanted: &str) -> String {
    if !taken.iter().any(|t| t == wanted) {
        return wanted.to_string();
    }
    (2..).map(|n| format!("{wanted} ({n})")).find(|c| !taken.iter().any(|t| t == c)).unwrap_or_default()
}

/// La cámara a pantalla completa, al fondo de la escena (debajo de la banda y el texto) y visible o no.
async fn put_camera(client: &Client, scene: &str, item_id: i64, w: f32, h: f32, enabled: bool) -> obws::error::Result<()> {
    place(client, scene, item_id, 0.0, 0.0, Some((w, h)), Alignment::TOP | Alignment::LEFT).await?;
    client.scene_items().set_index(SetIndex { scene: scene.into(), item_id, index: 0 }).await?;
    set_item_visible(client, scene, item_id, enabled).await
}

/// Pone esa cámara en las escenas de cámara de EmetPro (solo se ve ella) y, si al aire había otra escena, pasa a
/// «EmetPro · Cámara». Sirve también para una cámara del usuario: se añade a esas escenas la primera vez.
pub async fn set_camera(client: &Client, input: &str) -> obws::error::Result<()> {
    let video = client.config().video_settings().await?;
    let (w, h) = (video.base_width as f32, video.base_height as f32);
    for scene in CAMERA_SCENES {
        let items = client.scene_items().list(scene.into()).await?;
        if !items.iter().any(|i| i.source_name == input) {
            let id = client.scene_items().create(CreateSceneItem { scene: scene.into(), source: SourceId::Name(input), enabled: Some(true) }).await?;
            put_camera(client, scene, id, w, h, true).await?;
        }
        for item in client.scene_items().list(scene.into()).await? {
            if item.input_kind.as_deref().is_some_and(is_camera_kind) {
                set_item_visible(client, scene, item.id, item.source_name == input).await?;
            }
        }
    }
    let program = client.scenes().current_program_scene().await?.id.name;
    if !CAMERA_SCENES.contains(&program.as_str()) {
        client.scenes().set_current_program_scene(SCENE_CAMERA).await?;
    }
    Ok(())
}

/// Lo que ve cada cámara ahora, pequeño, como data URL JPEG (None si OBS no pudo dar su imagen).
pub async fn camera_shots(client: &Client, inputs: &[String]) -> Vec<Option<String>> {
    let mut shots = Vec::with_capacity(inputs.len());
    for input in inputs {
        let shot = TakeScreenshot {
            source: SourceId::Name(input),
            format: "jpg",
            width: Some(CAMERA_SHOT_WIDTH),
            height: None,
            compression_quality: Some(60),
        };
        shots.push(client.sources().take_screenshot(shot).await.ok());
    }
    shots
}

/// Pone la imagen (un archivo que guardó EmetPro) a pantalla completa en «EmetPro · Pantalla», creándola si falta.
/// Con `switch`, además la pone al aire; si no, solo se renueva la imagen (seguir la pantalla del templo).
pub async fn show_screen(client: &Client, file: &str, switch: bool) -> obws::error::Result<()> {
    let video = client.config().video_settings().await?;
    let (w, h) = (video.base_width as f32, video.base_height as f32);
    let scenes: Vec<String> = client.scenes().list().await?.scenes.into_iter().map(|s| s.id.name).collect();
    if !scenes.iter().any(|s| s == SCENE_SCREEN) {
        client.scenes().create(SCENE_SCREEN).await?;
    }
    let inputs: Vec<String> = client.inputs().list(None).await?.into_iter().map(|i| i.id.name).collect();
    let settings = json!({ "file": file, "unload": false });
    let had = inputs.iter().any(|i| i == INPUT_SCREEN);
    let item = ensure_item(client, &inputs, SCENE_SCREEN, INPUT_SCREEN, "image_source", settings.clone()).await?;
    if had {
        client.inputs().set_settings(SetSettings { input: InputId::Name(INPUT_SCREEN), settings: &settings, overlay: Some(true) }).await?;
    }
    place(client, SCENE_SCREEN, item, 0.0, 0.0, Some((w, h)), Alignment::TOP | Alignment::LEFT).await?;
    if switch {
        client.scenes().set_current_program_scene(SCENE_SCREEN).await?;
    }
    Ok(())
}

/// Imagen de lo que está saliendo en la emisión, como data URL JPEG.
pub async fn preview(client: &Client) -> obws::error::Result<Option<String>> {
    let Ok(scene) = client.scenes().current_program_scene().await else { return Ok(None) };
    let shot = TakeScreenshot {
        source: SourceId::Name(&scene.id.name),
        format: "jpg",
        width: Some(PREVIEW_WIDTH),
        height: None,
        compression_quality: Some(70),
    };
    client.sources().take_screenshot(shot).await.map(Some)
}

/// RTMP personalizado. Si la clave llega vacía se conserva la que ya tenía OBS.
pub async fn set_destination(client: &Client, server: &str, key: &str) -> obws::error::Result<()> {
    let current = client.config().stream_service_settings::<Value>().await.ok();
    let key = if key.is_empty() {
        current.as_ref().and_then(|c| c.settings["key"].as_str()).unwrap_or_default().to_string()
    } else {
        key.to_string()
    };
    client.config().set_stream_service_settings("rtmp_custom", &json!({ "server": server, "key": key })).await
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Contra un OBS de verdad, abierto y con el WebSocket activo (se lee su configuración como siempre: usar un
    /// XDG_CONFIG_HOME de prueba). `EMETPRO_OBS_IMAGE` es una imagen para «EmetPro · Pantalla».
    /// cargo test obs_real -- --ignored --nocapture
    #[test]
    #[ignore]
    fn obs_real() {
        tauri::async_runtime::block_on(async {
            let client = connect().await.unwrap_or_else(|_| panic!("sin conexión con OBS"));
            setup(&client, "En breve").await.unwrap();
            let found = find_cameras(&client).await.unwrap();
            let cams = cameras(&client).await.unwrap();
            println!("añadidas: {}; cámaras: {:?}", found.added, cams.iter().map(|c| (&c.input, &c.kind, c.on_air)).collect::<Vec<_>>());
            assert!(!cams.is_empty());
            let last = cams.last().unwrap().input.clone();
            set_camera(&client, &last).await.unwrap();
            let after = cameras(&client).await.unwrap();
            assert_eq!(after.iter().filter(|c| c.on_air).map(|c| c.input.clone()).collect::<Vec<_>>(), vec![last.clone()]);
            // Otra vez: no se duplica nada.
            assert_eq!(find_cameras(&client).await.unwrap().added, 0);
            let names: Vec<String> = after.iter().map(|c| c.input.clone()).collect();
            let shots = camera_shots(&client, &names).await;
            println!("miniaturas: {:?}", shots.iter().map(|s| s.as_ref().map(|x| x.len())).collect::<Vec<_>>());
            if let Ok(image) = std::env::var("EMETPRO_OBS_IMAGE") {
                show_screen(&client, &image, true).await.unwrap();
                assert_eq!(client.scenes().current_program_scene().await.unwrap().id.name, SCENE_SCREEN);
                let shot = preview(&client).await.unwrap().unwrap();
                println!("programa (Pantalla): {} bytes", shot.len());
                std::fs::write(std::env::var("EMETPRO_OBS_SHOT").unwrap_or("/dev/null".into()), shot).unwrap();
                // Elegir una cámara desde «Pantalla» vuelve a «Cámara».
                set_camera(&client, &last).await.unwrap();
                assert_eq!(client.scenes().current_program_scene().await.unwrap().id.name, SCENE_CAMERA);
            }
            // Para seguir probando a mano desde otra escena (EMETPRO_OBS_SCENE="EmetPro · Pantalla").
            if let Ok(scene) = std::env::var("EMETPRO_OBS_SCENE") {
                set_scene(&client, &scene).await.unwrap();
            }
        });
    }

    #[test]
    fn nombres_de_camara_sin_repetir() {
        let taken = vec!["EmetPro · Cámara · USB".to_string(), "EmetPro · Cámara · USB (2)".to_string()];
        assert_eq!(unique_name(&taken, "EmetPro · Cámara · HD"), "EmetPro · Cámara · HD");
        assert_eq!(unique_name(&taken, "EmetPro · Cámara · USB"), "EmetPro · Cámara · USB (3)");
    }

    #[test]
    fn reconoce_el_modo_seguro_en_el_registro() {
        let safe = "22:11:43.508: Crash or unclean shutdown detected\n22:11:55.630: [Safe Mode] Safe mode launch selected, loading third-party plugins is disabled\n22:11:55.640: Safe Mode enabled.\n";
        assert!(log_says_safe_mode(safe));
        let normal = "22:11:43.508: Crash or unclean shutdown detected\n22:11:55.631: Command Line Arguments: --disable-shutdown-check\n";
        assert!(!log_says_safe_mode(normal));
    }
}
