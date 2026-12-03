// Importar una multipista (D-039): cada instrumento en su propia pista, como las venden MultiTracks.com o Loop
// Community. El usuario elige la carpeta o el zip que descargó; aquí se reconoce qué es cada archivo por su nombre
// (lo corrige el usuario antes de importar), se guarda cada pista en FLAC y se arma la pista completa (la suma de
// todas salvo el clic y la guía), que es la que sirve para la letra, los acordes, la tonalidad y la sincronización.
// En dos pasos: `studio_multitrack_pick` elige y propone; `studio_multitrack_import` importa lo confirmado. Las rutas
// elegidas se quedan aquí: la interfaz solo manda el número de cada archivo.
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use super::domain::{AudioTrack, Multitrack, PartKind, TrackPart, LOW_GAIN, MAX_PARTS};
use super::separate::audio::{self, Stereo};
use super::separate::mixdown;
use super::AUDIO_DIR;
use crate::core::error::{internal, CommandError};
use crate::core::picker;

/// Qué hacer con cada archivo: una parte de la mezcla, el clic, la guía hablada o no importarlo.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Role {
    Part(PartKind),
    Special(Special),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Special {
    Click,
    Guide,
    Skip,
}

/// Los formatos que se pueden leer (symphonia).
const READABLE: &[&str] = &["wav", "mp3", "m4a", "aac", "flac", "ogg"];
/// Audio que se reconoce pero no se puede leer: se avisa en lugar de ignorarlo sin más.
const UNREADABLE: &[&str] = &["aif", "aiff", "caf", "opus", "wma", "alac"];
/// Una pista de más de esto no es de una canción (una de 6 minutos en WAV de 24 bits y 48 kHz pesa unos 100 MB).
const MAX_FILE_BYTES: u64 = 1 << 30;
/// Cuántos archivos de audio se proponen como mucho: las partes, el clic y la guía.
const MAX_FILES: usize = MAX_PARTS + 2;
/// Hasta qué profundidad se buscan pistas dentro de la carpeta elegida.
const MAX_DEPTH: usize = 3;

/// Palabras de cada tipo, en el orden en que se comprueban (gana la primera que aparece como palabra suelta en el
/// nombre). El bajo va antes que el sintetizador («Synth Bass» es bajo) y el sintetizador antes que la voz («Lead
/// Synth» no es voz).
const RULES: &[(Role, &[&str])] = &[
    (Role::Special(Special::Click), &["click", "clk", "metronome", "metronomo", "clic"]),
    (Role::Special(Special::Guide), &["guide", "guides", "cue", "cues", "guia", "talkback"]),
    (Role::Part(PartKind::Bass), &["bass", "bajo", "sub", "subs"]),
    (Role::Part(PartKind::Choir), &["bgv", "bgvs", "bv", "bvs", "choir", "coro", "coros", "backing", "harmony", "harmonies", "alto", "tenor", "soprano"]),
    (Role::Part(PartKind::Synth), &["synth", "synths", "pad", "pads", "arp", "arps", "sint", "sintetizador"]),
    (Role::Part(PartKind::Vocals), &["vocal", "vocals", "vox", "lead", "voz", "voice", "voces"]),
    (Role::Part(PartKind::Percussion), &["perc", "percussion", "percusion", "shaker", "shakers", "tamb", "tambourine", "conga", "congas", "cajon", "loop", "loops"]),
    (Role::Part(PartKind::Drums), &["drum", "drums", "kit", "kick", "snare", "hat", "hats", "hihat", "overhead", "overheads", "oh", "toms", "cymbal", "cymbals", "bateria"]),
    (Role::Part(PartKind::Piano), &["piano", "pno", "grand"]),
    (Role::Part(PartKind::Keys), &["keys", "keyboard", "keyboards", "rhodes", "organ", "b3", "hammond", "wurli", "wurlitzer", "ep", "teclado", "teclados", "organo"]),
    (Role::Part(PartKind::AcousticGuitar), &["ag", "acoustic", "acg", "acgtr", "nylon", "acustica"]),
    (Role::Part(PartKind::ElectricGuitar), &["eg", "electric", "elec", "egtr", "gtr", "gtrs", "guitar", "guitars", "guitarra", "guitarras"]),
    (Role::Part(PartKind::Strings), &["strings", "str", "violin", "violins", "viola", "cello", "celli", "orchestra", "orch", "cuerdas"]),
    (Role::Part(PartKind::Winds), &["horn", "horns", "brass", "sax", "trumpet", "trumpets", "trombone", "flute", "winds", "woodwinds", "vientos", "tpt"]),
];

/// Las palabras de un nombre, en minúsculas, cada una también sin números («EG1» → «eg1» y «eg»; «B3» sigue
/// siendo «b3»).
fn words(name: &str) -> Vec<String> {
    let mut out = Vec::new();
    for word in name.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()) {
        let word = word.to_lowercase();
        let letters: String = word.chars().filter(|c| c.is_alphabetic()).collect();
        if !letters.is_empty() && letters != word {
            out.push(letters);
        }
        out.push(word);
    }
    out
}

/// Qué es una pista por su nombre; «otro» si no se reconoce.
pub fn classify(label: &str) -> Role {
    let words = words(label);
    RULES
        .iter()
        .find(|(_, keys)| words.iter().any(|w| keys.contains(&w.as_str())))
        .map(|(role, _)| *role)
        .unwrap_or(Role::Part(PartKind::Other))
}

/// Los nombres para mostrar: sin extensión y sin lo que todos comparten al principio (el título de la canción,
/// «Way Maker - Drums» → «Drums»). Un nombre que quedaría vacío se deja entero.
pub fn labels(names: &[String]) -> Vec<String> {
    let stems: Vec<&str> = names.iter().map(|n| Path::new(n).file_stem().and_then(|s| s.to_str()).unwrap_or(n)).collect();
    let mut prefix = 0;
    if stems.len() > 1 {
        let first: Vec<char> = stems[0].chars().collect();
        prefix = first.len();
        for other in &stems[1..] {
            prefix = prefix.min(other.chars().zip(&first).take_while(|(a, b)| a == *b).count());
        }
        // Se corta en el último separador del prefijo común, no en medio de una palabra («Bass» y «BGV» comparten «B»).
        let shared: String = first[..prefix].iter().collect();
        prefix = shared.rfind(|c: char| !c.is_alphanumeric()).map_or(0, |i| shared[..=i].chars().count());
    }
    stems
        .iter()
        .map(|stem| {
            let rest: String = stem.chars().skip(prefix).collect();
            let clean = rest.trim_matches(|c: char| !c.is_alphanumeric()).replace('_', " ");
            if clean.is_empty() { stem.trim().to_string() } else { clean }
        })
        .map(|l| l.chars().take(60).collect())
        .collect()
}

/// El lugar de cada tipo en la lista: como en una mesa de mezclas.
fn rank(role: Role) -> usize {
    use PartKind::*;
    const ORDER: [PartKind; 13] =
        [Vocals, Choir, Drums, Percussion, Bass, Piano, Keys, Synth, AcousticGuitar, ElectricGuitar, Strings, Winds, Other];
    match role {
        Role::Part(kind) => ORDER.iter().position(|k| *k == kind).unwrap_or(ORDER.len()),
        Role::Special(Special::Click) => 20,
        Role::Special(Special::Guide) => 21,
        Role::Special(Special::Skip) => 22,
    }
}

/// De dónde se lee cada archivo propuesto.
#[derive(Clone, Debug)]
enum Source {
    File(PathBuf),
    Zip { archive: PathBuf, index: usize },
}

struct Candidate {
    source: Source,
    /// El nombre del archivo (sin carpetas).
    name: String,
    ext: String,
    bytes: u64,
}

struct Pending {
    id: String,
    candidates: Vec<Candidate>,
}

/// Lo último que se eligió, a la espera de que el usuario confirme.
static PENDING: Mutex<Option<Pending>> = Mutex::new(None);
static BUSY: AtomicBool = AtomicBool::new(false);
static CANCEL: AtomicBool = AtomicBool::new(false);

/// Un archivo propuesto, con lo que se cree que es.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedFile {
    pub name: String,
    pub label: String,
    pub role: Role,
    pub bytes: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MultitrackScan {
    pub id: String,
    /// El nombre de la carpeta o del zip: suele ser el título de la canción.
    pub title: String,
    pub files: Vec<ScannedFile>,
    /// Archivos de audio en un formato que no se puede leer (AIFF…), para avisar.
    pub unreadable: Vec<String>,
}

fn extension(name: &str) -> String {
    Path::new(name).extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase()
}

/// Archivos del sistema que no son de la canción (los que añade macOS a un zip, ocultos).
fn is_junk(name: &str) -> bool {
    name.starts_with('.') || name.starts_with("._")
}

fn walk(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut entries: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
    entries.sort();
    for path in entries {
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if is_junk(name) || name == "__MACOSX" {
            continue;
        }
        // Sin seguir enlaces: solo lo que está de verdad en la carpeta elegida.
        let Ok(meta) = std::fs::symlink_metadata(&path) else { continue };
        if meta.is_dir() && depth < MAX_DEPTH {
            walk(&path, depth + 1, out);
        } else if meta.is_file() {
            out.push(path);
        }
    }
}

fn zip_entries(archive: &Path, out: &mut Vec<Candidate>, unreadable: &mut Vec<String>) -> Result<(), CommandError> {
    let file = std::fs::File::open(archive).map_err(|e| CommandError::MultitrackFailed { reason: e.to_string() })?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| CommandError::MultitrackFailed { reason: e.to_string() })?;
    for index in 0..zip.len() {
        let Ok(entry) = zip.by_index(index) else { continue };
        if entry.is_dir() {
            continue;
        }
        let Ok(full) = entry.name().map(|n| n.to_string()) else { continue };
        if full.split('/').any(|p| p == "__MACOSX" || is_junk(p)) {
            continue;
        }
        let name = full.rsplit('/').next().unwrap_or(&full).to_string();
        let ext = extension(&name);
        if UNREADABLE.contains(&ext.as_str()) {
            unreadable.push(name);
        } else if READABLE.contains(&ext.as_str()) {
            out.push(Candidate { source: Source::Zip { archive: archive.to_path_buf(), index }, name, ext, bytes: entry.size() });
        }
    }
    Ok(())
}

fn scan(picked: Vec<PathBuf>, folder: bool) -> Result<MultitrackScan, CommandError> {
    let mut files = Vec::new();
    let mut candidates = Vec::new();
    let mut unreadable = Vec::new();
    let title_from = |p: &Path| p.file_stem().and_then(|s| s.to_str()).unwrap_or("").to_string();
    let mut title = String::new();
    if folder {
        let dir = picked.first().ok_or(CommandError::MultitrackEmpty)?;
        title = dir.file_name().and_then(|s| s.to_str()).unwrap_or("").to_string();
        walk(dir, 0, &mut files);
    } else {
        files = picked;
        if let Some(parent) = files.first().and_then(|f| f.parent()) {
            title = title_from(parent);
        }
    }
    for path in files {
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
        let ext = extension(&name);
        if ext == "zip" {
            title = title_from(&path);
            zip_entries(&path, &mut candidates, &mut unreadable)?;
        } else if UNREADABLE.contains(&ext.as_str()) {
            unreadable.push(name);
        } else if READABLE.contains(&ext.as_str()) {
            let bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            candidates.push(Candidate { source: Source::File(path), name, ext, bytes });
        }
    }
    if candidates.is_empty() {
        return Err(CommandError::MultitrackEmpty);
    }
    if candidates.len() > MAX_FILES {
        return Err(CommandError::MultitrackTooMany { max: MAX_FILES });
    }
    let names: Vec<String> = candidates.iter().map(|c| c.name.clone()).collect();
    let files: Vec<ScannedFile> = labels(&names)
        .into_iter()
        .zip(&candidates)
        .map(|(label, c)| {
            let role = if c.bytes > MAX_FILE_BYTES { Role::Special(Special::Skip) } else { classify(&label) };
            ScannedFile { name: c.name.clone(), label, role, bytes: c.bytes }
        })
        .collect();
    // En el orden de una mesa de mezclas (voz, coros, batería…, y al final el clic y la guía), no en el del zip.
    let mut order: Vec<usize> = (0..files.len()).collect();
    order.sort_by(|&a, &b| (rank(files[a].role), &files[a].label).cmp(&(rank(files[b].role), &files[b].label)));
    let mut files: Vec<Option<ScannedFile>> = files.into_iter().map(Some).collect();
    let mut candidates: Vec<Option<Candidate>> = candidates.into_iter().map(Some).collect();
    let files: Vec<ScannedFile> = order.iter().map(|&i| files[i].take().unwrap()).collect();
    let candidates: Vec<Candidate> = order.iter().map(|&i| candidates[i].take().unwrap()).collect();
    let id = uuid::Uuid::new_v4().simple().to_string();
    *PENDING.lock().unwrap() = Some(Pending { id: id.clone(), candidates });
    Ok(MultitrackScan { id, title: title.chars().take(120).collect(), files, unreadable })
}

/// Abre el selector (una carpeta, o archivos y zips) y propone qué es cada pista. None si se canceló.
#[tauri::command]
pub async fn studio_multitrack_pick(app: AppHandle, folder: bool, title: String, filter_name: String) -> Result<Option<MultitrackScan>, CommandError> {
    let mode = if folder { picker::Mode::Folder } else { picker::Mode::Files };
    let filter = (!folder).then(|| (filter_name, picker::dialog_extensions(&[READABLE, &["zip"]])));
    let request = picker::Request { title, filter, mode };
    let Some(picked) = picker::pick(&app, request).await.map_err(internal)? else { return Ok(None) };
    if picked.is_empty() {
        return Ok(None);
    }
    tauri::async_runtime::spawn_blocking(move || scan(picked, folder)).await.map_err(internal)?.map(Some)
}

/// Lo que el usuario confirmó de cada archivo propuesto (por su número en la lista).
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    pub index: usize,
    pub role: Role,
    pub label: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MultitrackProgress {
    pub done: usize,
    pub total: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedMultitrack {
    /// La pista completa: la suma de las partes.
    pub audio: AudioTrack,
    pub multitrack: Multitrack,
}

fn read(candidate: &Candidate) -> Result<Stereo, String> {
    if candidate.bytes > MAX_FILE_BYTES {
        return Err(format!("{} es demasiado grande", candidate.name));
    }
    let named = |e: String| format!("{}: {e}", candidate.name);
    match &candidate.source {
        Source::File(path) => audio::decode(path).map_err(named),
        Source::Zip { archive, index } => {
            let file = std::fs::File::open(archive).map_err(|e| named(e.to_string()))?;
            let mut zip = zip::ZipArchive::new(file).map_err(|e| named(e.to_string()))?;
            let entry = zip.by_index(*index).map_err(|e| named(e.to_string()))?;
            // El tamaño del zip puede mentir: nunca se lee más del máximo.
            let mut bytes = Vec::new();
            entry.take(MAX_FILE_BYTES + 1).read_to_end(&mut bytes).map_err(|e| named(e.to_string()))?;
            if bytes.len() as u64 > MAX_FILE_BYTES {
                return Err(format!("{} es demasiado grande", candidate.name));
            }
            audio::decode_bytes(bytes, &candidate.ext).map_err(named)
        }
    }
}

/// Suma `part` a `out` (que crece si `part` es más larga).
fn add_into(out: &mut Stereo, part: &Stereo, gain: f32) {
    for (o, p) in out.iter_mut().zip(part) {
        if o.len() < p.len() {
            o.resize(p.len(), 0.0);
        }
        for (a, b) in o.iter_mut().zip(p) {
            *a += gain * b;
        }
    }
}

fn duration_ms(audio: &Stereo) -> u32 {
    (audio[0].len() as u64 * 1000 / audio::RATE as u64) as u32
}

/// Un nombre de archivo que vale en los tres sistemas.
fn file_name(name: &str) -> String {
    let clean: String = name.chars().map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { '_' } else { c }).collect();
    let clean = clean.trim().trim_end_matches('.').to_string();
    if clean.is_empty() { "pista".into() } else { clean.chars().take(60).collect() }
}

/// Cuánto subir la mezcla con la voz principal quitada o baja, como al separar (D-031).
fn compensation(full: &Stereo, voice: &Stereo) -> (f32, f32) {
    let Some(target) = audio::loudness(full) else { return (0.0, 0.0) };
    let measure = |keep: f32| -> f32 {
        let mut rest = full.clone();
        add_into(&mut rest, voice, keep - 1.0);
        audio::loudness(&rest).map_or(0.0, |current| (target - current).clamp(0.0, mixdown::MAX_BOOST_DB) as f32)
    };
    (measure(0.0), measure(LOW_GAIN))
}

struct Job {
    candidates: Vec<Candidate>,
    choices: Vec<Choice>,
    dir: PathBuf,
    title: String,
}

fn run(job: Job, progress: impl Fn(usize, usize)) -> Result<ImportedMultitrack, CommandError> {
    let failed = |reason: String| CommandError::MultitrackFailed { reason };
    std::fs::create_dir_all(&job.dir).map_err(|e| failed(e.to_string()))?;
    let total = job.choices.len();
    let mut full: Stereo = [Vec::new(), Vec::new()];
    let mut voice: Stereo = [Vec::new(), Vec::new()];
    let mut parts = Vec::new();
    let (mut click, mut guide) = (None, None);
    progress(0, total);
    for (n, choice) in job.choices.iter().enumerate() {
        if CANCEL.load(Ordering::SeqCst) {
            return Err(CommandError::MultitrackCanceled);
        }
        let candidate = &job.candidates[choice.index];
        let audio = read(candidate).map_err(failed)?;
        let path = job.dir.join(format!("{:02} {}.flac", n + 1, file_name(&choice.label)));
        audio::write_flac(&path, &audio).map_err(failed)?;
        let track = AudioTrack { path: path.to_string_lossy().into_owned(), name: choice.label.clone(), duration_ms: duration_ms(&audio) };
        match choice.role {
            Role::Special(Special::Click) => click = Some(track),
            Role::Special(Special::Guide) => guide = Some(track),
            Role::Special(Special::Skip) => {}
            Role::Part(kind) => {
                add_into(&mut full, &audio, 1.0);
                if kind == PartKind::Vocals {
                    add_into(&mut voice, &audio, 1.0);
                }
                parts.push(TrackPart { id: format!("p{}", parts.len() + 1), kind, label: choice.label.clone(), track });
            }
        }
        progress(n + 1, total);
    }
    let (voice_off_db, voice_low_db) = if voice[0].is_empty() { (0.0, 0.0) } else { compensation(&full, &voice) };
    drop(voice);
    // Sumadas, las pistas pasan del máximo: la completa se limita como cualquier mezcla (D-031).
    mixdown::limit(&mut full, mixdown::PEAK);
    let path = job.dir.join(format!("{} (multipista).flac", file_name(&job.title)));
    audio::write_flac(&path, &full).map_err(failed)?;
    let audio = AudioTrack { path: path.to_string_lossy().into_owned(), name: format!("{} (multipista)", job.title), duration_ms: duration_ms(&full) };
    Ok(ImportedMultitrack { audio, multitrack: Multitrack { parts, click, guide, voice_off_db, voice_low_db } })
}

/// Importa lo elegido en `studio_multitrack_pick` según lo que confirmó el usuario: cada pista en FLAC en su propia
/// carpeta dentro de «pistas», y la pista completa. Avance: «multitrack-progress». Si falla o se cancela, no queda
/// nada a medias.
#[tauri::command]
pub async fn studio_multitrack_import(app: AppHandle, scan: String, choices: Vec<Choice>, title: String) -> Result<ImportedMultitrack, CommandError> {
    let pending = PENDING.lock().unwrap().take_if(|p| p.id == scan).ok_or(CommandError::InvalidContent)?;
    let candidates = pending.candidates;
    let mut seen = std::collections::HashSet::new();
    let choices: Vec<Choice> = choices.into_iter().filter(|c| c.role != Role::Special(Special::Skip)).collect();
    let count = |special: Special| choices.iter().filter(|c| c.role == Role::Special(special)).count();
    let parts = choices.iter().filter(|c| matches!(c.role, Role::Part(_))).count();
    if parts == 0 || parts > MAX_PARTS || count(Special::Click) > 1 || count(Special::Guide) > 1 {
        return Err(CommandError::InvalidContent);
    }
    if choices.iter().any(|c| c.index >= candidates.len() || !seen.insert(c.index)) {
        return Err(CommandError::InvalidContent);
    }
    let choices: Vec<Choice> = choices
        .into_iter()
        .map(|mut c| {
            let label: String = c.label.trim().chars().filter(|ch| !ch.is_control()).take(60).collect();
            c.label = if label.is_empty() { candidates[c.index].name.clone() } else { label };
            c
        })
        .collect();
    let title: String = title.trim().chars().filter(|c| !c.is_control()).take(120).collect();
    let title = if title.is_empty() { "Multipista".to_string() } else { title };
    if BUSY.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst).is_err() {
        return Err(CommandError::MultitrackBusy);
    }
    CANCEL.store(false, Ordering::SeqCst);
    let root = app.path().app_data_dir().map_err(internal)?.join(AUDIO_DIR);
    let short = &uuid::Uuid::new_v4().simple().to_string()[..8];
    let dir = root.join(format!("{}-{short}", file_name(&title)));
    let cleanup = dir.clone();
    let emitter = app.clone();
    let job = Job { candidates, choices, dir, title };
    let result = tauri::async_runtime::spawn_blocking(move || {
        run(job, |done, total| {
            let _ = emitter.emit("multitrack-progress", MultitrackProgress { done, total });
        })
    })
    .await
    .map_err(internal);
    BUSY.store(false, Ordering::SeqCst);
    let result = result.and_then(|r| r);
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&cleanup);
    }
    result
}

#[tauri::command]
pub fn studio_multitrack_cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kind(label: &str) -> Role {
        classify(label)
    }

    #[test]
    fn reconoce_los_nombres_de_las_tiendas() {
        use PartKind::*;
        let cases: &[(&str, Role)] = &[
            ("Click", Role::Special(Special::Click)),
            ("Click Track", Role::Special(Special::Click)),
            ("Guide", Role::Special(Special::Guide)),
            ("Cues", Role::Special(Special::Guide)),
            ("Drums", Role::Part(Drums)),
            ("Drum Loop", Role::Part(Percussion)),
            ("Perc", Role::Part(Percussion)),
            ("Bass", Role::Part(Bass)),
            ("Synth Bass", Role::Part(Bass)),
            ("Keys", Role::Part(Keys)),
            ("Rhodes", Role::Part(Keys)),
            ("B3", Role::Part(Keys)),
            ("Piano", Role::Part(Piano)),
            ("Synth", Role::Part(Synth)),
            ("Pads", Role::Part(Synth)),
            ("Lead Synth", Role::Part(Synth)),
            ("EG 1", Role::Part(ElectricGuitar)),
            ("EG2", Role::Part(ElectricGuitar)),
            ("Elec Gtr", Role::Part(ElectricGuitar)),
            ("AG", Role::Part(AcousticGuitar)),
            ("Acoustic", Role::Part(AcousticGuitar)),
            ("BGVs", Role::Part(Choir)),
            ("Lead Vox", Role::Part(Vocals)),
            ("Vocals", Role::Part(Vocals)),
            ("Strings", Role::Part(Strings)),
            ("Horns", Role::Part(Winds)),
            ("Bassoon", Role::Part(Other)),
            ("Sweeps", Role::Part(Other)),
        ];
        for (label, expected) in cases {
            assert_eq!(kind(label), *expected, "{label}");
        }
    }

    #[test]
    fn quita_el_titulo_comun_de_los_nombres() {
        let names: Vec<String> =
            ["Way Maker - Drums.wav", "Way Maker - Bass.wav", "Way Maker - BGVs.wav", "Way Maker - EG 1.wav"].map(String::from).to_vec();
        assert_eq!(labels(&names), ["Drums", "Bass", "BGVs", "EG 1"]);
        // «Bass» y «BGV» comparten la «B»: no se corta en medio de una palabra.
        let names: Vec<String> = ["Bass.m4a", "BGV.m4a"].map(String::from).to_vec();
        assert_eq!(labels(&names), ["Bass", "BGV"]);
        let names: Vec<String> = ["Song_Click_E_72bpm.wav", "Song_Keys_E_72bpm.wav"].map(String::from).to_vec();
        assert_eq!(labels(&names), ["Click E 72bpm", "Keys E 72bpm"]);
        assert_eq!(classify("Keys E 72bpm"), Role::Part(PartKind::Keys));
        // Un solo archivo: su nombre sin extensión.
        assert_eq!(labels(&["Drums.wav".to_string()]), ["Drums"]);
    }

    #[test]
    fn los_papeles_se_leen_y_escriben_como_texto() {
        assert_eq!(serde_json::to_string(&Role::Part(PartKind::AcousticGuitar)).unwrap(), r#""acousticGuitar""#);
        assert_eq!(serde_json::to_string(&Role::Special(Special::Click)).unwrap(), r#""click""#);
        assert_eq!(serde_json::from_str::<Role>(r#""guide""#).unwrap(), Role::Special(Special::Guide));
        assert_eq!(serde_json::from_str::<Role>(r#""piano""#).unwrap(), Role::Part(PartKind::Piano));
        assert!(serde_json::from_str::<Role>(r#""kazoo""#).is_err());
    }

    fn tone(freq: f32, amp: f32, seconds: f32) -> Stereo {
        let n = (audio::RATE as f32 * seconds) as usize;
        let wave: Vec<f32> = (0..n).map(|i| (2.0 * std::f32::consts::PI * freq * i as f32 / audio::RATE as f32).sin() * amp).collect();
        [wave.clone(), wave]
    }

    /// Con una multipista de verdad (una carpeta o un zip): EMETPRO_MULTITRACK=<ruta> EMETPRO_OUT=<carpeta>
    /// cargo test --release importa_una_multipista_real -- --ignored --nocapture
    #[test]
    #[ignore]
    fn importa_una_multipista_real() {
        let var = |n: &str| PathBuf::from(std::env::var(n).unwrap());
        let source = var("EMETPRO_MULTITRACK");
        let started = std::time::Instant::now();
        let found = scan(vec![source.clone()], source.is_dir()).unwrap();
        println!("«{}»: {} pistas en {:?}; no se leen: {:?}", found.title, found.files.len(), started.elapsed(), found.unreadable);
        for f in &found.files {
            println!("  {:<40} → {:<18} {:?}", f.name, f.label, f.role);
        }
        let pending = PENDING.lock().unwrap().take().unwrap();
        let choices: Vec<Choice> =
            found.files.iter().enumerate().map(|(index, f)| Choice { index, role: f.role, label: f.label.clone() }).collect();
        let dir = var("EMETPRO_OUT").join(&found.title);
        let started = std::time::Instant::now();
        let job = Job { candidates: pending.candidates, choices, dir, title: found.title.clone() };
        let imported = run(job, |done, total| println!("  {done}/{total} ({:?})", started.elapsed())).unwrap();
        println!("importada en {:?}: {} partes, completa {} ms, voz −{:.1}/−{:.1} dB", started.elapsed(),
            imported.multitrack.parts.len(), imported.audio.duration_ms, imported.multitrack.voice_off_db, imported.multitrack.voice_low_db);
        // Mezclar sin el piano y sin las eléctricas, como lo haría la consola.
        let paths: Vec<PathBuf> = imported.multitrack.parts.iter().map(|p| PathBuf::from(&p.track.path)).collect();
        let sources: Vec<mixdown::PartMix> = imported.multitrack.parts.iter().zip(&paths).map(|(p, path)| mixdown::PartMix {
            path,
            level: if matches!(p.kind, PartKind::Piano | PartKind::Keys | PartKind::ElectricGuitar) { super::super::domain::Level::Off } else { super::super::domain::Level::Normal },
            voice: p.kind == PartKind::Vocals,
        }).collect();
        let started = std::time::Instant::now();
        let mixed = mixdown::render(&sources, mixdown::VoiceCompensation::default(), &[]).unwrap();
        println!("mezcla sin teclados ni eléctricas en {:?} ({} s)", started.elapsed(), mixed[0].len() / audio::RATE as usize);
    }

    #[test]
    fn importa_una_carpeta_y_un_zip() {
        let base = std::env::temp_dir().join(format!("emetpro-multipista-{}", uuid::Uuid::new_v4().simple()));
        let source = base.join("Sublime gracia");
        std::fs::create_dir_all(source.join("__MACOSX")).unwrap();
        let write = |name: &str, freq: f32, seconds: f32| audio::write_flac(&source.join(name), &tone(freq, 0.4, seconds)).unwrap();
        write("Sublime gracia - Drums.flac", 100.0, 2.0);
        write("Sublime gracia - Vocals.flac", 440.0, 2.0);
        write("Sublime gracia - Piano.flac", 262.0, 1.5);
        write("Sublime gracia - Click.flac", 1000.0, 2.0);
        std::fs::write(source.join("Chart.pdf"), b"%PDF").unwrap();
        std::fs::write(source.join("Pads.aif"), b"FORM").unwrap();
        std::fs::write(source.join("__MACOSX").join("._Drums.flac"), b"x").unwrap();

        let found = scan(vec![source.clone()], true).unwrap();
        assert_eq!(found.title, "Sublime gracia");
        assert_eq!(found.unreadable, ["Pads.aif"]);
        let labels: Vec<(&str, Role)> = found.files.iter().map(|f| (f.label.as_str(), f.role)).collect();
        assert_eq!(
            labels,
            [
                ("Vocals", Role::Part(PartKind::Vocals)),
                ("Drums", Role::Part(PartKind::Drums)),
                ("Piano", Role::Part(PartKind::Piano)),
                ("Click", Role::Special(Special::Click)),
            ]
        );
        let pending = PENDING.lock().unwrap().take().unwrap();
        assert_eq!(pending.id, found.id);
        let choices: Vec<Choice> =
            found.files.iter().enumerate().map(|(index, f)| Choice { index, role: f.role, label: f.label.clone() }).collect();
        let dir = base.join("pistas").join("sublime");
        let steps = Mutex::new(Vec::new());
        let job = Job { candidates: pending.candidates, choices, dir: dir.clone(), title: "Sublime gracia".into() };
        let imported = run(job, |done, total| steps.lock().unwrap().push((done, total))).unwrap();
        assert_eq!(steps.into_inner().unwrap().last(), Some(&(4, 4)));
        let multitrack = &imported.multitrack;
        assert_eq!(multitrack.parts.iter().map(|p| (p.id.as_str(), p.kind)).collect::<Vec<_>>(), [
            ("p1", PartKind::Vocals),
            ("p2", PartKind::Drums),
            ("p3", PartKind::Piano)
        ]);
        assert!(multitrack.click.is_some() && multitrack.guide.is_none());
        // La voz es un tercio de la mezcla: sin ella hay que subir algo, y nunca más de 12 dB.
        assert!(multitrack.voice_off_db > 0.5 && multitrack.voice_off_db <= 12.0, "{}", multitrack.voice_off_db);
        assert!(multitrack.voice_low_db < multitrack.voice_off_db);
        // La completa dura lo que la más larga, no lleva el clic y no satura.
        assert!((imported.audio.duration_ms as i64 - 2000).abs() < 100, "{}", imported.audio.duration_ms);
        let full = audio::decode(Path::new(&imported.audio.path)).unwrap();
        let peak = full.iter().flatten().fold(0f32, |m, v| m.max(v.abs()));
        assert!(peak <= mixdown::PEAK + 0.001, "{peak}");
        assert!(full[0].len() >= audio::RATE as usize * 2 - 10);

        // El mismo contenido en un zip, con la basura que añade macOS.
        let archive = base.join("Sublime gracia.zip");
        {
            use std::io::Write;
            let mut zip = zip::ZipWriter::new(std::fs::File::create(&archive).unwrap());
            let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
            for name in ["Sublime gracia - Drums.flac", "Sublime gracia - Click.flac"] {
                zip.start_file(format!("Sublime gracia/{name}"), options).unwrap();
                zip.write_all(&std::fs::read(source.join(name)).unwrap()).unwrap();
            }
            zip.start_file("__MACOSX/Sublime gracia/._Sublime gracia - Drums.flac", options).unwrap();
            zip.write_all(b"x").unwrap();
            zip.finish().unwrap();
        }
        let found = scan(vec![archive], false).unwrap();
        assert_eq!(found.title, "Sublime gracia");
        assert_eq!(found.files.iter().map(|f| f.label.as_str()).collect::<Vec<_>>(), ["Drums", "Click"]);
        let pending = PENDING.lock().unwrap().take().unwrap();
        let drums = read(&pending.candidates[0]).unwrap();
        assert!((duration_ms(&drums) as i64 - 2000).abs() < 100);
        let _ = std::fs::remove_dir_all(&base);
    }
}
