use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

use super::domain::{is_web_link, AudioTrack, Issue, Level, MediaSong, Mix, Stems, MAX_PARTS};
use super::separate::mixdown::{self, VoiceCompensation};
use super::separate::audio;
use super::separate::runtime as separator;
use super::{prepare, whisper, AUDIO_DIR};
use sha2::Digest;

use crate::core::assets::allow_media;
use crate::core::db::{with_store, Db};
use crate::core::error::{internal, CommandError};
use crate::core::picker::{self, dialog_extensions};
use crate::features::media::domain::{AUDIO_EXTENSIONS, VIDEO_EXTENSIONS};
use crate::features::media::extract_audio;
use crate::features::plans::files;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveOutcome {
    /// false si hay errores: no se guardó nada.
    pub saved: bool,
    pub issues: Vec<Issue>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedAudio {
    /// La copia en la carpeta de la app.
    pub path: String,
    /// El nombre del archivo elegido.
    pub name: String,
    /// Se eligió un video: la pista es su audio (o el video mismo si no hay con qué sacarlo).
    pub from_video: bool,
}

fn audio_dir(app: &AppHandle) -> Result<PathBuf, CommandError> {
    Ok(app.path().app_data_dir().map_err(internal)?.join(AUDIO_DIR))
}

fn has_extension(path: &Path, list: &[&str]) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| list.contains(&e.to_lowercase().as_str()))
}

fn is_audio(path: &Path) -> bool {
    has_extension(path, AUDIO_EXTENSIONS)
}

/// Lo que puede leer la consola como pista: audio, o un video si no hubo con qué sacarle el audio.
fn is_track(path: &Path) -> bool {
    is_audio(path) || has_extension(path, VIDEO_EXTENSIONS)
}

/// Copia `source` a la carpeta de pistas (por su contenido, como los medios de un plan).
async fn copy_track(dir: PathBuf, source: PathBuf) -> Result<PathBuf, CommandError> {
    let file = source.display().to_string();
    tauri::async_runtime::spawn_blocking(move || files::store_copy(&dir, &source))
        .await
        .map_err(internal)?
        .map_err(|e| CommandError::CopyFailed { file, reason: e.to_string() })
}

/// El audio de un video, en `pistas/video-<huella>/<nombre>.m4a`, en un formato que la app sabe leer (para separar,
/// sacar la letra o la tonalidad). Si ya se sacó antes y se puede leer, se reusa. También para un audio que la app
/// no sabe leer (un .opus).
/// Sin avconvert ni ffmpeg, se copia el video entero y la consola decodifica su audio (más lento y con más memoria).
async fn track_from_video(dir: PathBuf, source: PathBuf) -> Result<PathBuf, CommandError> {
    let file = source.display().to_string();
    let stem = source.file_stem().map(|s| s.to_string_lossy().into_owned()).filter(|s| !s.is_empty()).unwrap_or_else(|| "pista".into());
    let meta = std::fs::metadata(&source).map_err(|_| CommandError::FileMissing { path: file.clone() })?;
    let modified = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs());
    let mut hasher = std::hash::DefaultHasher::new();
    std::hash::Hash::hash(&(&source, meta.len(), modified), &mut hasher);
    let folder = dir.join(format!("video-{:016x}", std::hash::Hasher::finish(&hasher)));
    let target = folder.join(format!("{stem}.m4a"));
    let cached = target.clone();
    if tauri::async_runtime::spawn_blocking(move || cached.is_file() && audio::can_decode(&cached)).await.map_err(internal)? {
        return Ok(target);
    }
    let partial = folder.join(".extrayendo.m4a");
    let (from, to) = (source.clone(), partial.clone());
    let extracted = tauri::async_runtime::spawn_blocking(move || {
        std::fs::create_dir_all(to.parent().unwrap()).map_err(|e| Some(e.to_string()))?;
        extract_audio(&from, &to, &audio::can_decode)
    })
    .await
    .map_err(internal)?;
    match extracted {
        Ok(()) => {
            std::fs::rename(&partial, &target).map_err(|e| CommandError::CopyFailed { file, reason: e.to_string() })?;
            Ok(target)
        }
        Err(None) => copy_track(dir, source).await,
        Err(Some(reason)) => Err(CommandError::ConversionFailed { file, reason }),
    }
}

#[tauri::command]
pub fn studio_list(state: State<'_, Db>) -> Result<Vec<MediaSong>, CommandError> {
    with_store(&state, |store| store.studio_songs())
}

#[tauri::command]
pub fn studio_validate(song: MediaSong) -> Vec<Issue> {
    song.validate()
}

/// Solo guarda si no hay errores; los avisos vuelven igual para mostrarlos.
#[tauri::command]
pub fn studio_save(state: State<'_, Db>, mut song: MediaSong) -> Result<SaveOutcome, CommandError> {
    song.tidy_voices();
    song.tidy_chords();
    song.tidy_beat();
    let issues = song.validate();
    if MediaSong::has_errors(&issues) {
        return Ok(SaveOutcome { saved: false, issues });
    }
    with_store(&state, |store| store.save_studio_song(&song))?;
    Ok(SaveOutcome { saved: true, issues })
}

#[tauri::command]
pub fn studio_delete(state: State<'_, Db>, id: String) -> Result<(), CommandError> {
    with_store(&state, |store| store.delete_studio_song(&id))
}

/// Elige una pista (audio, o un video del que se saca el audio) y la deja en la carpeta de la app (como los
/// medios de un plan, D-019). None si se cancela.
#[tauri::command]
pub async fn studio_pick_audio(app: AppHandle, title: String, filter_name: String) -> Result<Option<PickedAudio>, CommandError> {
    let request = picker::Request {
        title,
        filter: Some((filter_name, dialog_extensions(&[AUDIO_EXTENSIONS, VIDEO_EXTENSIONS]))),
        mode: picker::Mode::File,
    };
    let Some(source) = picker::pick(&app, request).await.map_err(internal)?.and_then(|p| p.into_iter().next()) else {
        return Ok(None);
    };
    let name = source.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let dir = audio_dir(&app)?;
    let from_video = has_extension(&source, VIDEO_EXTENSIONS);
    let unreadable = {
        let source = source.clone();
        tauri::async_runtime::spawn_blocking(move || is_audio(&source) && !audio::can_decode(&source)).await.map_err(internal)?
    };
    let track = if from_video || unreadable {
        track_from_video(dir, source).await?
    } else if is_audio(&source) {
        copy_track(dir, source).await?
    } else {
        return Err(CommandError::InvalidContent);
    };
    Ok(Some(PickedAudio { path: track.to_string_lossy().into_owned(), name, from_video }))
}

/// Lo más grande que puede pesar un fondo generado: las plantillas ocupan unos pocos KB.
const MAX_SVG: usize = 512 * 1024;

/// Guarda un fondo animado generado por la interfaz (studio/svgbg.ts) en `fondos/generados/<huella>.svg` y lo
/// permite para la salida. Mismo SVG, mismo archivo. Se muestra con <img>, donde un SVG no ejecuta scripts.
#[tauri::command]
pub fn studio_save_svg(app: AppHandle, svg: String) -> Result<String, CommandError> {
    let text = svg.trim_start();
    if svg.len() > MAX_SVG || !(text.starts_with("<svg") || text.starts_with("<?xml")) || !svg.contains("</svg>") {
        return Err(CommandError::InvalidContent);
    }
    let dir = app.path().app_data_dir().map_err(internal)?.join("fondos").join("generados");
    let hash = format!("{:x}", sha2::Sha256::digest(svg.as_bytes()));
    let path = dir.join(format!("{}.svg", &hash[..16]));
    if !path.is_file() {
        std::fs::create_dir_all(&dir).map_err(|e| CommandError::CopyFailed { file: path.display().to_string(), reason: e.to_string() })?;
        let partial = path.with_extension("svg.part");
        std::fs::write(&partial, svg.as_bytes())
            .and_then(|_| std::fs::rename(&partial, &path))
            .map_err(|e| CommandError::CopyFailed { file: path.display().to_string(), reason: e.to_string() })?;
    }
    allow_media(&app, &path)?;
    Ok(path.to_string_lossy().into_owned())
}

/// Abre el enlace de referencia de una canción en el navegador. Solo direcciones web.
#[tauri::command]
pub fn studio_open_reference(app: AppHandle, url: String) -> Result<(), CommandError> {
    if !is_web_link(&url) {
        return Err(CommandError::InvalidContent);
    }
    app.opener().open_url(url.trim(), None::<&str>).map_err(internal)
}

/// Una pista de la carpeta de la app (la ruta viene de la interfaz: no puede servir para leer otro archivo).
fn app_track(app: &AppHandle, path: &str) -> Result<PathBuf, CommandError> {
    let missing = || CommandError::FileMissing { path: path.to_string() };
    let root = audio_dir(app)?.canonicalize().map_err(|_| missing())?;
    let file = Path::new(path).canonicalize().map_err(|_| missing())?;
    if !file.starts_with(&root) || !is_track(&file) || !file.is_file() {
        return Err(CommandError::InvalidContent);
    }
    Ok(file)
}

/// Los bytes de una pista, para decodificarla en la consola (Web Audio). Solo pistas de la carpeta de la app:
/// la ruta viene de la interfaz y no puede servir para leer otro archivo del equipo.
#[tauri::command]
pub async fn studio_read_audio(app: AppHandle, path: String) -> Result<Response, CommandError> {
    let missing = || CommandError::FileMissing { path: path.clone() };
    let file = app_track(&app, &path)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || std::fs::read(file))
        .await
        .map_err(internal)?
        .map_err(|_| missing())?;
    Ok(Response::new(bytes))
}

// ---- Sacar la letra de la pista (whisper.rs) ----

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperStatus {
    /// El modelo está descargado.
    pub ready: bool,
    /// Se está descargando o sacando una letra.
    pub busy: bool,
    /// Este procesador puede usarlo (ver `whisper::cpu_supported`).
    pub supported: bool,
    /// Lo que ocupa la descarga, en bytes.
    pub size: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "phase")]
pub enum WhisperProgress {
    Download { done: u64, total: u64 },
    Transcribe { percent: i32 },
}

#[tauri::command]
pub fn studio_whisper_status(app: AppHandle) -> Result<WhisperStatus, CommandError> {
    let data = app.path().app_data_dir().map_err(internal)?;
    Ok(WhisperStatus { ready: whisper::model(&data).is_some(), busy: whisper::busy(), supported: whisper::cpu_supported(), size: whisper::MODEL_SIZE })
}

/// Descarga el reconocedor de voz (solo cuando el usuario lo pide). Avisa del avance con «whisper-progress».
#[tauri::command]
pub async fn studio_whisper_download(app: AppHandle) -> Result<(), CommandError> {
    let data = app.path().app_data_dir().map_err(internal)?;
    let emitter = app.clone();
    whisper::download(&data, move |done| {
        let _ = emitter.emit("whisper-progress", WhisperProgress::Download { done, total: whisper::MODEL_SIZE });
    })
    .await?;
    Ok(())
}

#[tauri::command]
pub fn studio_whisper_cancel() {
    whisper::cancel();
}

#[tauri::command]
pub fn studio_whisper_remove(app: AppHandle) -> Result<(), CommandError> {
    let data = app.path().app_data_dir().map_err(internal)?;
    whisper::remove(&data)?;
    Ok(())
}

/// Saca la letra de una pista. El cuerpo son las muestras (f32 little-endian, mono, 16 kHz, decodificadas en la
/// consola); el idioma y el título (contexto para Whisper) van en las cabeceras «language» y «prompt»
/// (codificado como URL). Avisa del avance con «whisper-progress».
#[tauri::command]
pub async fn studio_transcribe(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<Vec<whisper::Segment>, CommandError> {
    let data = app.path().app_data_dir().map_err(internal)?;
    let model = whisper::model(&data).ok_or(CommandError::WhisperModelMissing)?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err(CommandError::InvalidContent) };
    let samples = whisper::samples_from_bytes(bytes).ok_or(CommandError::InvalidContent)?;
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    let language = whisper::language(&header("language"));
    let prompt: String = percent_decode(&header("prompt")).chars().take(200).collect();
    let emitter = app.clone();
    let segments = tauri::async_runtime::spawn_blocking(move || {
        whisper::transcribe(&model, &samples, language, &prompt, move |percent| {
            let _ = emitter.emit("whisper-progress", WhisperProgress::Transcribe { percent });
        })
    })
    .await
    .map_err(internal)??;
    Ok(segments)
}

/// «%C3%B1» → «ñ». Lo que no se entiende se deja tal cual.
fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = |b: u8| (b as char).to_digit(16);
        if let (b'%', Some(h), Some(l)) = (bytes[i], bytes.get(i + 1).and_then(|b| hex(*b)), bytes.get(i + 2).and_then(|b| hex(*b))) {
            out.push((h * 16 + l) as u8);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod transcribe_tests {
    use super::percent_decode;

    #[test]
    fn titulo_codificado_como_url() {
        assert_eq!(percent_decode("Noche%20de%20paz%2C%20ni%C3%B1o"), "Noche de paz, niño");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("a%zzb"), "a%zzb");
    }
}

// ---- Quitar la voz (separate) ----

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeparatorStatus {
    /// Hay separador para este sistema.
    pub available: bool,
    pub ready: bool,
    pub busy: bool,
    /// Lo que falta descargar (motor y modelo), en bytes.
    pub size: u64,
    /// Está el modelo de 6 partes (también guitarra y piano): se separa con ese.
    pub six: bool,
    /// Lo que falta descargar para el modelo de 6 partes (con el motor, si no está), en bytes.
    pub six_size: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "phase")]
pub enum SeparatorProgress {
    Download { done: u64, total: u64 },
}

#[tauri::command]
pub fn studio_separator_status(app: AppHandle) -> Result<SeparatorStatus, CommandError> {
    let data = app.path().app_data_dir().map_err(internal)?;
    Ok(SeparatorStatus {
        available: separator::available(),
        ready: separator::installed(&data).is_some(),
        busy: separator::busy(),
        size: separator::download_size(&data, separator::Model::Four),
        six: separator::has(&data, separator::Model::Six),
        six_size: separator::download_size(&data, separator::Model::Six),
    })
}

/// Descarga el motor y el modelo para quitar la voz (solo cuando el usuario lo pide); `six`: el de 6 partes.
/// Avance: «separator-progress».
#[tauri::command]
pub async fn studio_separator_download(app: AppHandle, accepted: bool, six: bool) -> Result<(), CommandError> {
    // Los pesos de htdemucs no tienen licencia MIT (su autor los limita a investigación): sin aceptar el aviso no se
    // descargan, aunque la interfaz se equivoque y lo pida.
    if !accepted {
        return Err(CommandError::SeparatorTerms);
    }
    let data = app.path().app_data_dir().map_err(internal)?;
    let emitter = app.clone();
    let model = if six { separator::Model::Six } else { separator::Model::Four };
    let total = separator::download_size(&data, model);
    separator::download(&data, model, move |done| {
        let _ = emitter.emit("separator-progress", SeparatorProgress::Download { done, total });
    })
    .await?;
    Ok(())
}

#[tauri::command]
pub fn studio_separator_cancel() {
    separator::cancel();
}

/// Borra el separador entero o, con `six`, solo el modelo de 6 partes (se vuelve a separar en 4).
#[tauri::command]
pub fn studio_separator_remove(app: AppHandle, six: bool) -> Result<(), CommandError> {
    let data = app.path().app_data_dir().map_err(internal)?;
    if six {
        separator::remove_six(&data)?;
    } else {
        separator::remove(&data)?;
    }
    Ok(())
}

// ---- Preparar con la pista: letra, sincronización y partes de una vez (prepare.rs) ----

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "phase")]
pub enum PrepareProgress {
    Reading,
    Separating { done: usize, total: usize },
    Saving,
    Listening { percent: i32 },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedTrack {
    pub segments: Vec<whisper::Segment>,
    /// Las partes guardadas (si se pidieron).
    pub stems: Option<Stems>,
    /// Se oyó la voz separada (más fiable que la mezcla).
    pub clean_voice: bool,
    /// Dónde arranca a cantar la voz separada (ms), para ajustar las diapositivas; vacío sin separar.
    pub onsets: Vec<u32>,
}

/// Sufijo de cada parte en el nombre del archivo, en el orden de `Stems::tracks` (las dos últimas, solo con el
/// separador de 6 partes).
const STEM_FILES: [&str; 6] = ["voz", "bateria", "bajo", "resto", "guitarra", "piano"];

/// `listen`: oír la letra (para sacarla o sincronizar). `separate`: guardar las partes (voz, batería, bajo, resto y,
/// con el separador de 6 partes, guitarra y piano), con los nombres para mostrar `names` en ese orden (siempre los
/// 6). Avance: «prepare-progress».
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn studio_prepare(
    app: AppHandle,
    path: String,
    names: Vec<String>,
    language: String,
    prompt: String,
    listen: bool,
    separate: bool,
) -> Result<PreparedTrack, CommandError> {
    let data = app.path().app_data_dir().map_err(internal)?;
    let source = app_track(&app, &path)?;
    let model = if listen { Some(whisper::model(&data).ok_or(CommandError::WhisperModelMissing)?) } else { None };
    if separate && separator::installed(&data).is_none() {
        return Err(if separator::available() { CommandError::SeparatorMissing } else { CommandError::SeparatorUnavailable });
    }
    if separate && names.len() != STEM_FILES.len() {
        return Err(CommandError::InvalidContent);
    }
    let targets: Option<[PathBuf; 6]> = separate.then(|| {
        let stem = source.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "pista".into());
        let short = uuid::Uuid::new_v4().simple().to_string()[..8].to_string();
        STEM_FILES.map(|part| source.with_file_name(format!("{stem}-{part}-{short}.flac")))
    });
    let language = whisper::language(&language);
    let prompt: String = prompt.chars().take(200).collect();
    let emitter = app.clone();
    let out = targets.clone();
    let prepared = tauri::async_runtime::spawn_blocking(move || {
        let paths = out.as_ref().map(|t| t.each_ref().map(|p| p.as_path()));
        let request = prepare::Request {
            track: &source,
            stems: paths.as_ref().map(|p| p.as_slice()),
            whisper_model: model.as_deref(),
            language,
            prompt: &prompt,
        };
        prepare::prepare(&data, request, move |step| {
            let progress = match step {
                prepare::Step::Reading => PrepareProgress::Reading,
                prepare::Step::Separating(done, total) => PrepareProgress::Separating { done, total },
                prepare::Step::Saving => PrepareProgress::Saving,
                prepare::Step::Listening(percent) => PrepareProgress::Listening { percent },
            };
            let _ = emitter.emit("prepare-progress", progress);
        })
    })
    .await
    .map_err(internal)?;
    let prepared = match prepared {
        Ok(p) => p,
        Err(e) => {
            for target in targets.iter().flatten() {
                let _ = std::fs::remove_file(target);
            }
            return Err(e.into());
        }
    };
    let stems = targets.zip(prepared.stems).map(|(paths, (duration_ms, compensation, count))| {
        let track = |i: usize| AudioTrack { path: paths[i].to_string_lossy().into_owned(), name: names[i].clone(), duration_ms };
        Stems {
            vocals: track(0),
            drums: track(1),
            bass: track(2),
            other: track(3),
            guitar: (count == 6).then(|| track(4)),
            piano: (count == 6).then(|| track(5)),
            voice_off_db: compensation.off_db,
            voice_low_db: compensation.low_db,
        }
    });
    Ok(PreparedTrack { segments: prepared.segments, stems, clean_voice: prepared.clean_voice, onsets: prepared.onsets })
}

// ---- La mezcla de las partes (separate/mixdown.rs, D-031) ----

/// Las mezclas ya hechas, en la carpeta de pistas para que la consola las lea como cualquier pista.
const MIX_DIR: &str = "mezclas";
/// Las últimas mezclas que se guardan (unos 53 MB cada una por canción de 5 minutos): las de las canciones del
/// domingo, para cambiar en el culto sin esperar.
const MIX_KEEP: usize = 6;
/// Cambia si cambia cómo se mezcla: las mezclas viejas no se vuelven a usar.
const MIX_VERSION: &str = "1";

/// Como mucho tantos tramos con la voz quitada por cantantes en vivo (uno por aparición de sección, de sobra).
const MAX_GAPS: usize = 200;

/// Una parte que la interfaz manda mezclar o medir: la de una pista separada («vocals», «drums»…) o la de una
/// multipista (D-039). `voice`: es la voz principal (se quita donde canta alguien en vivo y su ausencia se compensa).
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MixSource {
    pub id: String,
    pub track: AudioTrack,
    #[serde(default)]
    pub voice: bool,
}

/// Las rutas de las partes, comprobando que son de la app y que no son demasiadas ni se repiten.
fn source_paths(app: &AppHandle, parts: &[MixSource]) -> Result<Vec<PathBuf>, CommandError> {
    let mut seen = std::collections::HashSet::new();
    if parts.is_empty() || parts.len() > MAX_PARTS || parts.iter().any(|p| p.id.is_empty() || p.id.len() > 64 || !seen.insert(p.id.as_str())) {
        return Err(CommandError::InvalidContent);
    }
    parts.iter().map(|p| app_track(app, &p.track.path)).collect()
}

/// La pista con la mezcla elegida (WAV en «pistas/mezclas»): se hace la primera vez y luego se reutiliza. Con todo
/// normal y sin tramos no hace falta: suena la original. `gaps`: tramos [inicio, fin) en ms en que canta alguien en
/// vivo; ahí la voz de la pista se quita (D-033). `voiceOffDb` y `voiceLowDb`: la compensación medida al separar o
/// importar.
#[tauri::command]
pub async fn studio_mix(
    app: AppHandle,
    parts: Vec<MixSource>,
    mix: Mix,
    voice_off_db: f32,
    voice_low_db: f32,
    gaps: Option<Vec<(u32, u32)>>,
) -> Result<String, CommandError> {
    let mut gaps: Vec<(u32, u32)> = gaps.unwrap_or_default().into_iter().filter(|(a, b)| a < b).collect();
    if gaps.len() > MAX_GAPS || !voice_off_db.is_finite() || !voice_low_db.is_finite() {
        return Err(CommandError::InvalidContent);
    }
    gaps.sort_unstable();
    let paths = source_paths(&app, &parts)?;
    let levels: Vec<Level> = parts.iter().map(|p| mix.level(&p.id)).collect();
    let voice = parts.iter().zip(&levels).filter(|(p, _)| p.voice).map(|(_, l)| *l);
    if voice.clone().count() > 0 && voice.clone().all(|l| l == Level::Off) {
        gaps.clear();
    }
    let original = levels.iter().all(|l| *l == Level::Normal);
    if (original && gaps.is_empty()) || levels.iter().all(|l| *l == Level::Off) {
        return Err(CommandError::InvalidContent);
    }
    let dir = audio_dir(&app)?.join(MIX_DIR);
    let mut hash = sha2::Sha256::new();
    hash.update(MIX_VERSION);
    for ((path, level), part) in paths.iter().zip(&levels).zip(&parts) {
        hash.update(path.to_string_lossy().as_bytes());
        hash.update([0, *level as u8, part.voice as u8]);
    }
    hash.update(voice_off_db.to_le_bytes());
    hash.update(voice_low_db.to_le_bytes());
    for (a, b) in &gaps {
        hash.update(a.to_le_bytes());
        hash.update(b.to_le_bytes());
    }
    let key = format!("{:x}", hash.finalize());
    let target = dir.join(format!("{}.wav", &key[..24]));
    let compensation = VoiceCompensation { off_db: voice_off_db.clamp(0.0, 12.0), low_db: voice_low_db.clamp(0.0, 12.0) };
    let out = target.clone();
    let voices: Vec<bool> = parts.iter().map(|p| p.voice).collect();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), CommandError> {
        if out.is_file() {
            // Recién usada: es de las que se quedan.
            if let Ok(file) = std::fs::File::options().append(true).open(&out) {
                let _ = file.set_modified(std::time::SystemTime::now());
            }
            return Ok(());
        }
        std::fs::create_dir_all(&dir).map_err(internal)?;
        let sources: Vec<mixdown::PartMix> =
            paths.iter().zip(&levels).zip(&voices).map(|((path, level), voice)| mixdown::PartMix { path, level: *level, voice: *voice }).collect();
        let audio = mixdown::render(&sources, compensation, &gaps).map_err(internal)?;
        let part = dir.join(format!("{}.part", uuid::Uuid::new_v4().simple()));
        mixdown::write_wav(&part, &audio).map_err(internal)?;
        std::fs::rename(&part, &out).map_err(internal)?;
        prune_mixes(&dir, MIX_KEEP);
        Ok(())
    })
    .await
    .map_err(internal)??;
    Ok(target.to_string_lossy().into_owned())
}

/// Cuándo suena cada parte, por su clave, en tramos [inicio, fin) en ms: para avisar al músico cuándo entra su parte
/// (D-032). Se calcula leyendo las partes (un segundo) y se recuerda mientras la app sigue abierta.
pub type StemActivity = std::collections::BTreeMap<String, Vec<[u32; 2]>>;

static ACTIVITY: std::sync::Mutex<Vec<(String, StemActivity)>> = std::sync::Mutex::new(Vec::new());
/// Las de las canciones de un culto.
const ACTIVITY_KEEP: usize = 16;

#[tauri::command]
pub async fn studio_stem_activity(app: AppHandle, parts: Vec<MixSource>) -> Result<StemActivity, CommandError> {
    let paths = source_paths(&app, &parts)?;
    let ids: Vec<String> = parts.into_iter().map(|p| p.id).collect();
    let key = ids.iter().zip(&paths).map(|(id, p)| format!("{id}={}", p.to_string_lossy())).collect::<Vec<_>>().join("\n");
    if let Some((_, found)) = ACTIVITY.lock().unwrap().iter().find(|(k, _)| *k == key) {
        return Ok(found.clone());
    }
    let activity = tauri::async_runtime::spawn_blocking(move || -> Result<StemActivity, CommandError> {
        let mut out = StemActivity::new();
        for (id, path) in ids.into_iter().zip(&paths) {
            let part = super::separate::audio::decode(path).map_err(internal)?;
            out.insert(id, mixdown::activity(&part));
        }
        Ok(out)
    })
    .await
    .map_err(internal)??;
    let mut cache = ACTIVITY.lock().unwrap();
    cache.retain(|(k, _)| *k != key);
    cache.push((key, activity.clone()));
    if cache.len() > ACTIVITY_KEEP {
        cache.remove(0);
    }
    Ok(activity)
}

/// Deja solo las `keep` mezclas usadas más recientemente.
fn prune_mixes(dir: &Path, keep: usize) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut mixes: Vec<(std::time::SystemTime, PathBuf)> = entries
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "wav"))
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    mixes.sort_by_key(|m| std::cmp::Reverse(m.0));
    for (_, path) in mixes.into_iter().skip(keep) {
        let _ = std::fs::remove_file(path);
    }
}

/// Copia las partes a una carpeta que elige el usuario, como «Título - Voz.flac». Devuelve cuántas copió; None si
/// se canceló.
#[tauri::command]
pub async fn studio_export_stems(app: AppHandle, tracks: Vec<AudioTrack>, title: String, picker_title: String) -> Result<Option<usize>, CommandError> {
    if tracks.is_empty() || tracks.len() > MAX_PARTS + 2 {
        return Err(CommandError::InvalidContent);
    }
    let parts: Vec<(PathBuf, String)> =
        tracks.iter().map(|t| Ok((app_track(&app, &t.path)?, t.name.clone()))).collect::<Result<_, CommandError>>()?;
    let request = picker::Request { title: picker_title, filter: None, mode: picker::Mode::Folder };
    let Some(folder) = picker::pick(&app, request).await.map_err(internal)?.and_then(|p| p.into_iter().next()) else {
        return Ok(None);
    };
    let base = safe_file_name(&title);
    tauri::async_runtime::spawn_blocking(move || -> Result<usize, CommandError> {
        for (source, name) in &parts {
            let target = folder.join(format!("{base} - {}.flac", safe_file_name(name)));
            std::fs::copy(source, &target).map_err(|e| CommandError::CopyFailed { file: target.display().to_string(), reason: e.to_string() })?;
        }
        Ok(parts.len())
    })
    .await
    .map_err(internal)?
    .map(Some)
}

/// Un nombre de archivo que vale en los tres sistemas.
fn safe_file_name(name: &str) -> String {
    let clean: String = name.chars().map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { '_' } else { c }).collect();
    let clean = clean.trim().trim_end_matches('.').to_string();
    if clean.is_empty() { "cancion".into() } else { clean.chars().take(80).collect() }
}

// Multipistas (D-039). Los comandos van aquí y no en multitrack.rs: build.rs solo da permiso a los de commands.rs.

#[tauri::command]
pub async fn studio_multitrack_pick(app: AppHandle, folder: bool, title: String, filter_name: String) -> Result<Option<super::multitrack::MultitrackScan>, CommandError> {
    super::multitrack::pick(app, folder, title, filter_name).await
}

#[tauri::command]
pub async fn studio_multitrack_import(
    app: AppHandle,
    scan: String,
    choices: Vec<super::multitrack::Choice>,
    title: String,
) -> Result<super::multitrack::ImportedMultitrack, CommandError> {
    super::multitrack::import(app, scan, choices, title).await
}

#[tauri::command]
pub fn studio_multitrack_cancel() {
    super::multitrack::cancel()
}
