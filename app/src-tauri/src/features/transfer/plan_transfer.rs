// Reglas para exportar e importar un plan (D-028), sin archivos ni base de datos.
use std::collections::HashMap;
use std::path::{Path, PathBuf};

use crate::features::media::domain::{media_kind, MediaKind};
use crate::features::plans::domain::{ItemContent, PlanItem};
use crate::features::studio::domain::{MediaSong, SongMode};

use super::formats::plan::{file_ref, parse_ref};

/// Los elementos de la sección `section_id` (ella incluida, hasta la siguiente sección), o todos.
pub fn select(items: &[PlanItem], section_id: Option<&str>) -> Vec<PlanItem> {
    let Some(id) = section_id else { return items.to_vec() };
    let Some(start) = items.iter().position(|i| i.id == id) else { return Vec::new() };
    let end = items[start + 1..]
        .iter()
        .position(|i| matches!(i.content, ItemContent::Section { .. }))
        .map_or(items.len(), |p| start + 1 + p);
    items[start..end].to_vec()
}

/// Lo que va en el archivo.
#[derive(Debug, Default)]
pub struct Packed {
    pub items: Vec<PlanItem>,
    /// (nombre, ruta en este equipo), en el orden de las referencias «@n».
    pub files: Vec<(String, PathBuf)>,
    /// Ids de las letras que usan los elementos, sin repetir y en orden.
    pub songs: Vec<String>,
    /// Ids de las canciones de Media Studio (D-029), sin repetir y en orden.
    pub studio_songs: Vec<String>,
    /// Videos que no van (solo su nombre queda en el plan).
    pub omitted: usize,
}

fn file_name(path: &str) -> String {
    Path::new(path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.to_string())
}

/// Cambia las rutas por referencias a los archivos que viajan. Un archivo que ya no está, que no es un medio o un
/// video que no se incluye viaja solo con su nombre: nunca se mete en el archivo algo que no sea imagen, video, PDF
/// o presentación (un plan importado con una ruta inventada no puede sacar otros archivos del equipo, D-028).
pub fn pack(items: &[PlanItem], include_videos: bool, exists: impl Fn(&Path) -> bool) -> Packed {
    let mut out = Packed::default();
    let mut index: HashMap<String, usize> = HashMap::new();
    let mut add = |path: &str, out: &mut Packed| -> String {
        if let Some(&i) = index.get(path) {
            return file_ref(i);
        }
        if !exists(Path::new(path)) || media_kind(Path::new(path)).is_none() {
            return file_name(path);
        }
        out.files.push((file_name(path), PathBuf::from(path)));
        index.insert(path.to_string(), out.files.len() - 1);
        file_ref(out.files.len() - 1)
    };
    for item in items {
        let mut item = item.clone();
        match &mut item.content {
            ItemContent::Media { path, media } => {
                if *media == MediaKind::Video && !include_videos {
                    *path = file_name(path);
                    out.omitted += 1;
                } else {
                    *path = add(path, &mut out);
                }
            }
            ItemContent::Pause { background: Some(path), .. } => *path = add(path, &mut out),
            ItemContent::Song { song_id, .. } if !out.songs.contains(song_id) => out.songs.push(song_id.clone()),
            ItemContent::StudioSong { studio_song_id } if !out.studio_songs.contains(studio_song_id) => {
                out.studio_songs.push(studio_song_id.clone())
            }
            _ => {}
        }
        out.items.push(item);
    }
    out
}

/// Elementos leídos del archivo, listos para un plan de este equipo: ids nuevos, rutas a los archivos ya guardados
/// (`stored`, por índice) y letras con su id en la biblioteca (`songs`, por el id que traía el archivo). Una letra
/// que no se importó se quita; un elemento que esta versión no entiende, también.
pub fn unpack(
    values: &[serde_json::Value],
    stored: &HashMap<usize, String>,
    songs: &HashMap<String, String>,
    studio: &HashMap<String, String>,
    mut new_id: impl FnMut() -> String,
) -> (Vec<PlanItem>, usize) {
    let mut skipped = 0;
    let mut out = Vec::new();
    // Solo un «@n» guardado se vuelve una ruta de este equipo. Cualquier otra cosa queda en su nombre: una ruta
    // escrita en el archivo («/Users/ana/.ssh/id_rsa») no apunta a nada de este equipo.
    let resolve = |path: &mut String| match parse_ref(path).and_then(|i| stored.get(&i)) {
        Some(stored) => *path = stored.clone(),
        None => *path = file_name(path),
    };
    for value in values {
        let Ok(mut item) = serde_json::from_value::<PlanItem>(value.clone()) else {
            skipped += 1;
            continue;
        };
        item.id = new_id();
        match &mut item.content {
            ItemContent::Media { path, .. } => resolve(path),
            ItemContent::Pause { background: Some(path), .. } => resolve(path),
            ItemContent::Song { song_id, .. } => match songs.get(song_id) {
                Some(id) => *song_id = id.clone(),
                None => {
                    skipped += 1;
                    continue;
                }
            },
            ItemContent::StudioSong { studio_song_id } => match studio.get(studio_song_id) {
                Some(id) => *studio_song_id = id.clone(),
                None => {
                    skipped += 1;
                    continue;
                }
            },
            _ => {}
        }
        out.push(item);
    }
    (out, skipped)
}

/// Una canción de Media Studio para el archivo: su pista (`add(ruta, true)`) y sus fondos (`add(ruta, false)`)
/// pasan a «@n»; lo que `add` no deja viajar se quita (D-028: solo audio, imagen o video que existan).
pub fn pack_studio(song: &MediaSong, mut add: impl FnMut(&str, bool) -> Option<usize>) -> MediaSong {
    let mut song = song.clone();
    let audio = song.audio.take().and_then(|mut audio| {
        audio.path = file_ref(add(&audio.path, true)?);
        Some(audio)
    });
    song.audio = audio;
    let instrumental = song.instrumental.take().and_then(|mut track| {
        track.path = file_ref(add(&track.path, true)?);
        Some(track)
    });
    song.instrumental = instrumental;
    if song.instrumental.is_none() {
        song.voiceless = false;
    }
    // Las partes viajan enteras o no viajan: con una sola que falte no se podría mezclar.
    if let Some(stems) = &mut song.stems {
        let mut all = true;
        for track in stems.tracks_mut() {
            match add(&track.path, true) {
                Some(n) => track.path = file_ref(n),
                None => all = false,
            }
        }
        if !all {
            song.stems = None;
        }
    }
    // La multipista (D-039), igual: entera (partes, clic y guía) o nada.
    if let Some(multitrack) = &mut song.multitrack {
        let mut all = true;
        for track in multitrack.tracks_mut() {
            match add(&track.path, true) {
                Some(n) => track.path = file_ref(n),
                None => all = false,
            }
        }
        if !all {
            song.multitrack = None;
        }
    }
    if song.part_ids().is_empty() {
        song.mix = None;
    }
    song.background = song.background.as_deref().and_then(|p| add(p, false)).map(file_ref);
    for section in &mut song.sections {
        section.background = section.background.as_deref().and_then(|p| add(p, false)).map(file_ref);
    }
    song
}

/// Una canción de Media Studio leída del archivo, con las rutas de este equipo: solo un «@n» guardado (en
/// `tracks` la pista, en `backgrounds` los fondos) se vuelve una ruta; cualquier otra cosa se quita. Sin pista,
/// queda para interpretar en directo.
pub fn unpack_studio(mut song: MediaSong, tracks: &HashMap<usize, String>, backgrounds: &HashMap<usize, String>) -> MediaSong {
    let get = |map: &HashMap<usize, String>, path: &str| parse_ref(path).and_then(|i| map.get(&i)).cloned();
    let audio = song.audio.take().and_then(|mut audio| {
        audio.path = get(tracks, &audio.path)?;
        Some(audio)
    });
    song.audio = audio;
    if song.audio.is_none() {
        song.mode = SongMode::Live;
    }
    let instrumental = song.instrumental.take().and_then(|mut track| {
        track.path = get(tracks, &track.path)?;
        Some(track)
    });
    song.instrumental = instrumental;
    if song.instrumental.is_none() {
        song.voiceless = false;
    }
    if let Some(stems) = &mut song.stems {
        let mut all = true;
        for track in stems.tracks_mut() {
            match get(tracks, &track.path) {
                Some(path) => track.path = path,
                None => all = false,
            }
        }
        if !all {
            song.stems = None;
        }
    }
    if let Some(multitrack) = &mut song.multitrack {
        let mut all = true;
        for track in multitrack.tracks_mut() {
            match get(tracks, &track.path) {
                Some(path) => track.path = path,
                None => all = false,
            }
        }
        if !all {
            song.multitrack = None;
        }
    }
    if song.part_ids().is_empty() {
        song.mix = None;
    }
    song.background = song.background.as_deref().and_then(|p| get(backgrounds, p));
    for section in &mut song.sections {
        section.background = section.background.as_deref().and_then(|p| get(backgrounds, p));
    }
    song
}

/// La misma canción, sin mirar dónde están sus archivos en cada equipo (para no duplicarla al reimportarla).
pub fn same_studio_song(a: &MediaSong, b: &MediaSong) -> bool {
    let strip = |song: &MediaSong| {
        let mut song = song.clone();
        if let Some(audio) = &mut song.audio {
            audio.path.clear();
        }
        if let Some(track) = &mut song.instrumental {
            track.path.clear();
        }
        if let Some(stems) = &mut song.stems {
            for track in stems.tracks_mut() {
                track.path.clear();
            }
        }
        if let Some(multitrack) = &mut song.multitrack {
            for track in multitrack.tracks_mut() {
                track.path.clear();
            }
        }
        song.background = None;
        for section in &mut song.sections {
            section.background = None;
        }
        song
    };
    strip(a) == strip(b)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::output::domain::Marks;

    fn item(id: &str, content: ItemContent) -> PlanItem {
        PlanItem { id: id.into(), content }
    }

    fn sample() -> Vec<PlanItem> {
        vec![
            item("s1", ItemContent::Section { title: "Alabanza".into(), animate: None }),
            item("a", ItemContent::Song { song_id: "admirable".into(), marks: Marks::new() }),
            item("s2", ItemContent::Section { title: "Predicación".into(), animate: Some(false) }),
            item("v", ItemContent::Media { path: "/x/IMG_0001.MOV".into(), media: MediaKind::Video }),
            item("i", ItemContent::Media { path: "/x/anuncio.png".into(), media: MediaKind::Image }),
            item("p", ItemContent::Pause { title: "Receso".into(), duration_ms: 1000, background: Some("/x/anuncio.png".into()) }),
            item("t", ItemContent::Text { title: "Sermón".into(), slides: vec![], marks: Marks::new() }),
            item("s3", ItemContent::Section { title: "Final".into(), animate: None }),
            item("b", ItemContent::Song { song_id: "admirable".into(), marks: Marks::new() }),
        ]
    }

    #[test]
    fn una_seccion_va_hasta_la_siguiente() {
        let items = sample();
        let ids: Vec<_> = select(&items, Some("s2")).into_iter().map(|i| i.id).collect();
        assert_eq!(ids, ["s2", "v", "i", "p", "t"]);
        assert_eq!(select(&items, Some("s3")).len(), 2);
        assert_eq!(select(&items, None).len(), items.len());
        assert!(select(&items, Some("no")).is_empty());
    }

    #[test]
    fn empaca_sin_repetir_archivos_y_sin_videos_si_no_se_quieren() {
        let items = sample();
        let packed = pack(&items, false, |_| true);
        assert_eq!(packed.files, [("anuncio.png".to_string(), PathBuf::from("/x/anuncio.png"))]);
        assert_eq!(packed.omitted, 1);
        assert_eq!(packed.songs, ["admirable"]);
        assert!(matches!(&packed.items[3].content, ItemContent::Media { path, .. } if path == "IMG_0001.MOV"));
        assert!(matches!(&packed.items[4].content, ItemContent::Media { path, .. } if path == "@0"));
        assert!(matches!(&packed.items[5].content, ItemContent::Pause { background: Some(p), .. } if p == "@0"));

        let with_videos = pack(&items, true, |_| true);
        assert_eq!(with_videos.files.len(), 2);
        assert_eq!(with_videos.omitted, 0);
        // Un archivo que ya no está viaja solo con su nombre.
        let missing = pack(&items, true, |p| !p.ends_with("anuncio.png"));
        assert_eq!(missing.files.len(), 1);
        // Algo que no es un medio no viaja nunca, aunque exista.
        let secret = vec![item("k", ItemContent::Media { path: "/home/ana/.ssh/id_rsa".into(), media: MediaKind::Image })];
        let packed = pack(&secret, true, |_| true);
        assert!(packed.files.is_empty());
        assert!(matches!(&packed.items[0].content, ItemContent::Media { path, .. } if path == "id_rsa"));
    }

    #[test]
    fn desempaca_con_ids_nuevos_y_rutas_de_este_equipo() {
        let packed = pack(&sample(), false, |_| true);
        let values: Vec<_> = packed.items.iter().map(|i| serde_json::to_value(i).unwrap()).collect();
        let mut values = values;
        values.push(serde_json::json!({"id":"z","kind":"holograma"}));
        let stored = HashMap::from([(0, "/medios/ab/anuncio.png".to_string())]);
        let songs = HashMap::from([("admirable".to_string(), "lib-1".to_string())]);
        let mut n = 0;
        let (items, skipped) = unpack(&values, &stored, &songs, &HashMap::new(), || {
            n += 1;
            format!("n{n}")
        });
        assert_eq!(skipped, 1, "el elemento desconocido se salta");
        assert_eq!(items.len(), 9);
        assert_eq!(items[0].id, "n1");
        assert!(matches!(&items[1].content, ItemContent::Song { song_id, .. } if song_id == "lib-1"));
        assert!(matches!(&items[3].content, ItemContent::Media { path, .. } if path == "IMG_0001.MOV"));
        assert!(matches!(&items[4].content, ItemContent::Media { path, .. } if path == "/medios/ab/anuncio.png"));

        // Una ruta escrita en el archivo (no «@n») o un «@n» que no se guardó quedan solo con su nombre.
        let forged = vec![
            serde_json::json!({"id":"f","kind":"media","path":"/home/ana/.ssh/id_rsa","media":"image"}),
            serde_json::json!({"id":"g","kind":"pause","title":"R","durationMs":1000,"background":"C:\\Users\\ana\\secreto.png"}),
            serde_json::json!({"id":"h","kind":"media","path":"@9","media":"image"}),
        ];
        let (items, _) = unpack(&forged, &stored, &songs, &HashMap::new(), || "x".into());
        assert!(matches!(&items[0].content, ItemContent::Media { path, .. } if path == "id_rsa"));
        assert!(matches!(&items[1].content, ItemContent::Pause { background: Some(p), .. } if !p.contains('/') && p.ends_with("secreto.png")));
        assert!(matches!(&items[2].content, ItemContent::Media { path, .. } if path == "@9"));

        // Sin la letra en la biblioteca, el elemento no entra.
        let (items, skipped) = unpack(&values, &stored, &HashMap::new(), &HashMap::new(), || "x".into());
        assert_eq!(items.len(), 7);
        assert_eq!(skipped, 3);
    }

    fn studio_song() -> MediaSong {
        serde_json::from_value(serde_json::json!({
            "id": "ms1", "title": "Sublime gracia", "mode": "track",
            "audio": {"path": "/casa/pistas/ag.mp3", "name": "ag.mp3", "durationMs": 1000},
            "instrumental": {"path": "/casa/pistas/ag-sin-voz.flac", "name": "ag.mp3 (sin voz)", "durationMs": 1000},
            "voiceless": true,
            "background": "/casa/fondos/aurora.svg",
            "sections": [{"id": "c", "kind": "chorus", "slides": [{"id": "a", "lines": ["Gloria"]}], "background": "/casa/fondos/luces.svg"}],
            "order": [{"id": "e", "section": "c", "timing": {"startMs": 0, "slides": [{"slide": "a", "startMs": 0}]}}]
        }))
        .unwrap()
    }

    #[test]
    fn la_multipista_viaja_entera_o_no_viaja() {
        let mut song = studio_song();
        song.instrumental = None;
        song.voiceless = false;
        song.multitrack = Some(serde_json::from_value(serde_json::json!({
            "parts": [
                {"id": "p1", "kind": "piano", "label": "Piano", "track": {"path": "/casa/pistas/piano.flac", "name": "Piano", "durationMs": 1000}},
                {"id": "p2", "kind": "drums", "label": "Drums", "track": {"path": "/casa/pistas/drums.flac", "name": "Drums", "durationMs": 1000}}
            ],
            "click": {"path": "/casa/pistas/click.flac", "name": "Click", "durationMs": 1000},
            "voiceOffDb": 2.0
        })).unwrap());
        song.mix = Some(serde_json::from_value(serde_json::json!({"p1": "off"})).unwrap());
        let mut files = Vec::new();
        let packed = pack_studio(&song, |path, _| {
            files.push(path.to_string());
            Some(files.len() - 1)
        });
        let multitrack = packed.multitrack.as_ref().unwrap();
        assert_eq!(multitrack.tracks().map(|t| t.path.as_str()).collect::<Vec<_>>(), ["@1", "@2", "@3"]);
        assert!(packed.mix.is_some());
        let tracks: HashMap<usize, String> = (0..4).map(|i| (i, format!("/iglesia/pistas/{i}.flac"))).collect();
        let back = unpack_studio(packed.clone(), &tracks, &HashMap::new());
        assert_eq!(back.multitrack.as_ref().unwrap().click.as_ref().unwrap().path, "/iglesia/pistas/3.flac");
        assert!(same_studio_song(&song, &back));
        // Sin el clic no viaja nada de la multipista, ni la mezcla: suena la pista completa.
        let partial = pack_studio(&song, |path, _| (!path.contains("click")).then_some(0));
        assert!(partial.multitrack.is_none() && partial.mix.is_none());
        let mut lost = tracks.clone();
        lost.remove(&2);
        let back = unpack_studio(packed, &lost, &HashMap::new());
        assert!(back.multitrack.is_none() && back.mix.is_none());
    }

    #[test]
    fn las_partes_viajan_todas_o_ninguna() {
        let mut song = studio_song();
        song.stems = Some(serde_json::from_value(serde_json::json!({
            "vocals": {"path": "/casa/pistas/ag-voz.flac", "name": "Voz", "durationMs": 1000},
            "drums": {"path": "/casa/pistas/ag-bateria.flac", "name": "Batería", "durationMs": 1000},
            "bass": {"path": "/casa/pistas/ag-bajo.flac", "name": "Bajo", "durationMs": 1000},
            "other": {"path": "/casa/pistas/ag-resto.flac", "name": "Resto", "durationMs": 1000},
            "voiceOffDb": 4.5, "voiceLowDb": 1.0
        })).unwrap());
        song.mix = Some(serde_json::from_value(serde_json::json!({"drums": "off"})).unwrap());
        let mut files = Vec::new();
        let packed = pack_studio(&song, |path, _| {
            files.push(path.to_string());
            Some(files.len() - 1)
        });
        let stems = packed.stems.as_ref().unwrap();
        assert_eq!(stems.tracks().map(|t| t.path.as_str()).collect::<Vec<_>>(), ["@2", "@3", "@4", "@5"]);
        assert_eq!(stems.voice_off_db, 4.5);
        assert!(packed.mix.is_some());
        let tracks: HashMap<usize, String> = (0..6).map(|i| (i, format!("/iglesia/pistas/{i}.flac"))).collect();
        let back = unpack_studio(packed.clone(), &tracks, &HashMap::new());
        assert_eq!(back.stems.as_ref().unwrap().drums.path, "/iglesia/pistas/3.flac");
        assert!(same_studio_song(&song, &back));
        // Una parte que no viaja (o no llega): sin partes y sin mezcla, suena la original.
        let partial = pack_studio(&song, |path, _| (!path.contains("bajo")).then_some(0));
        assert!(partial.stems.is_none() && partial.mix.is_none());
        let mut lost = tracks.clone();
        lost.remove(&4);
        let back = unpack_studio(packed, &lost, &HashMap::new());
        assert!(back.stems.is_none() && back.mix.is_none());
    }

    #[test]
    fn una_cancion_de_media_studio_viaja_con_su_pista_y_sus_fondos() {
        let items = vec![
            item("x", ItemContent::StudioSong { studio_song_id: "ms1".into() }),
            item("y", ItemContent::StudioSong { studio_song_id: "ms1".into() }),
        ];
        assert_eq!(pack(&items, true, |_| true).studio_songs, ["ms1"]);

        let mut files = Vec::new();
        let packed = pack_studio(&studio_song(), |path, _| {
            files.push(path.to_string());
            Some(files.len() - 1)
        });
        assert_eq!(files, ["/casa/pistas/ag.mp3", "/casa/pistas/ag-sin-voz.flac", "/casa/fondos/aurora.svg", "/casa/fondos/luces.svg"]);
        assert_eq!(packed.audio.as_ref().unwrap().path, "@0");
        assert_eq!(packed.instrumental.as_ref().unwrap().path, "@1");
        assert_eq!(packed.background.as_deref(), Some("@2"));
        assert_eq!(packed.sections[0].background.as_deref(), Some("@3"));
        // Los tiempos viajan tal cual.
        assert_eq!(packed.order, studio_song().order);

        // En la iglesia: las rutas de este equipo.
        let tracks = HashMap::from([(0, "/iglesia/pistas/ab/ag.mp3".to_string()), (1, "/iglesia/pistas/ab/ag-sin-voz.flac".to_string())]);
        let backgrounds = HashMap::from([(2, "/iglesia/fondos/aurora.svg".to_string()), (3, "/iglesia/fondos/luces.svg".to_string())]);
        let song = unpack_studio(packed.clone(), &tracks, &backgrounds);
        assert_eq!(song.audio.as_ref().unwrap().path, "/iglesia/pistas/ab/ag.mp3");
        assert_eq!(song.instrumental.as_ref().unwrap().path, "/iglesia/pistas/ab/ag-sin-voz.flac");
        assert!(song.voiceless);
        assert_eq!(song.mode, SongMode::Track);
        assert_eq!(song.sections[0].background.as_deref(), Some("/iglesia/fondos/luces.svg"));
        assert!(same_studio_song(&song, &studio_song()));
    }

    #[test]
    fn una_cancion_sin_su_pista_queda_en_directo_y_las_rutas_inventadas_no_entran() {
        // Lo que no deja viajar `add` (no existe, no es audio) se quita.
        let packed = pack_studio(&studio_song(), |_, _| None);
        assert!(packed.audio.is_none() && packed.background.is_none());

        let mut forged = studio_song();
        forged.audio.as_mut().unwrap().path = "/home/ana/.ssh/id_rsa".into();
        forged.background = Some("@7".into());
        let song = unpack_studio(forged, &HashMap::new(), &HashMap::new());
        assert!(song.audio.is_none());
        assert_eq!(song.mode, SongMode::Live);
        // Sin su pista sin voz, ya no se puede elegir sonar sin voz.
        assert!(song.instrumental.is_none() && !song.voiceless);
        assert!(song.background.is_none() && song.sections[0].background.is_none());

        // Un elemento de una canción que no se importó no entra en el plan.
        let values = vec![serde_json::json!({"id": "x", "kind": "studioSong", "studioSongId": "otra"})];
        let (items, skipped) = unpack(&values, &HashMap::new(), &HashMap::new(), &HashMap::from([("ms1".into(), "ms1".into())]), || "n".into());
        assert!(items.is_empty());
        assert_eq!(skipped, 1);
    }
}