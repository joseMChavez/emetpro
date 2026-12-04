// La pista separada en partes (voz, batería, bajo y resto) y su mezcla (D-031). Al separar se guardan las cuatro
// partes en FLAC; al elegir cómo suena cada una, aquí se suman en una sola pista que la consola reproduce como
// cualquier otra. Mezclar aquí y no en el navegador: cuatro partes decodificadas en Web Audio son más de 400 MB por
// canción de 5 minutos; la suma se hace en un momento y la consola sigue con un solo buffer y su fundido cruzado.
use std::path::Path;

use super::audio::{self, Stereo};
use super::demucs::{self, Stems};
use crate::features::studio::domain::{Level, LOW_GAIN};

/// Como mucho se sube esto al quitar o bajar la voz (como `audio::match_loudness`).
pub const MAX_BOOST_DB: f64 = 12.0;
/// Nunca más que esto del máximo: la mezcla no satura.
pub const PEAK: f32 = 0.97;

/// Cuánto subir la mezcla (dB) con la voz quitada y con la voz baja, para que suene tan fuerte como la original.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct VoiceCompensation {
    pub off_db: f32,
    pub low_db: f32,
}

impl VoiceCompensation {
    pub fn db(&self, voice: Level) -> f32 {
        match voice {
            Level::Normal => 0.0,
            Level::Low => self.low_db,
            Level::Off => self.off_db,
        }
    }
}

/// Mide la compensación con las partes recién separadas.
pub fn compensation(stems: &Stems, mix: &Stereo) -> VoiceCompensation {
    let Some(target) = audio::loudness(mix) else { return VoiceCompensation::default() };
    let measure = |voice: f32| -> f32 {
        let rest = stems.instrumental();
        let with_voice: Stereo = std::array::from_fn(|c| rest[c].iter().zip(&stems.vocals()[c]).map(|(r, v)| r + voice * v).collect());
        audio::loudness(&with_voice).map_or(0.0, |current| (target - current).clamp(0.0, MAX_BOOST_DB) as f32)
    };
    VoiceCompensation { off_db: measure(0.0), low_db: measure(LOW_GAIN) }
}

/// En qué orden se guardan las partes: voz, batería, bajo y resto; con htdemucs_6s, también guitarra y piano.
pub const SAVE_ORDER: [usize; 6] = [demucs::VOCALS, demucs::DRUMS, demucs::BASS, demucs::OTHER, demucs::GUITAR, demucs::PIANO];

/// Guarda cada parte en FLAC, en el orden de `SAVE_ORDER`: las 4 o 6 primeras de `targets`, según el modelo.
/// Devuelve cuántas guardó.
pub fn save(targets: &[&Path], stems: &Stems) -> Result<usize, String> {
    let count = stems.sources.len();
    if targets.len() < count {
        return Err(format!("faltan archivos para {count} partes"));
    }
    for (target, source) in targets.iter().zip(&SAVE_ORDER[..count]) {
        audio::write_flac(target, &stems.sources[*source])?;
    }
    Ok(count)
}

/// Un tramo [inicio, fin) en ms en que canta alguien en vivo: ahí la voz de la pista se quita (D-033).
pub type Gap = (u32, u32);
/// Cuánto tarda la voz de la pista en irse o volver en el borde de un tramo: sin cortes bruscos.
const GAP_RAMP_MS: u64 = 150;

/// Una parte que entra en la mezcla: su archivo, cómo suena y si es la voz principal (la que se quita donde canta
/// alguien en vivo y cuya ausencia se compensa).
#[derive(Clone, Copy, Debug)]
pub struct PartMix<'a> {
    pub path: &'a Path,
    pub level: Level,
    pub voice: bool,
}

/// Las partes de una pista separada (voz, batería, bajo, resto y quizá guitarra y piano) con su nivel.
#[cfg(test)]
pub fn stem_parts<'a, const N: usize>(paths: [&'a Path; N], levels: [Level; N]) -> Vec<PartMix<'a>> {
    paths.into_iter().zip(levels).enumerate().map(|(i, (path, level))| PartMix { path, level, voice: i == 0 }).collect()
}

/// Cómo suena la voz principal: la más fuerte de sus partes (una multipista puede traer varias); normal si no hay.
pub fn voice_level(parts: &[PartMix]) -> Level {
    let rank = |l: Level| match l {
        Level::Off => 0,
        Level::Low => 1,
        Level::Normal => 2,
    };
    parts.iter().filter(|p| p.voice).map(|p| p.level).max_by_key(|l| rank(*l)).unwrap_or(Level::Normal)
}

/// Suma las partes con su nivel, sube lo que haga falta si la voz está quitada o baja, y limita los picos por debajo
/// del máximo. Las partes calladas ni se leen, y se lee una a la vez (una multipista trae hasta 48). En los tramos
/// de `gaps` (alguien canta en vivo) la voz de la pista se quita y se compensa como si estuviera quitada; fuera de
/// ellos suena con su nivel.
pub fn render(parts: &[PartMix], compensation: VoiceCompensation, gaps: &[Gap]) -> Result<Stereo, String> {
    let voice = voice_level(parts);
    let gaps: &[Gap] = if voice == Level::Off { &[] } else { gaps };
    let mut out: Stereo = [Vec::new(), Vec::new()];
    let mut shape: Option<Vec<f32>> = None;
    for part_mix in parts {
        let gain = part_mix.level.gain();
        if gain == 0.0 {
            continue;
        }
        let part = audio::decode(part_mix.path)?;
        if part_mix.voice && !gaps.is_empty() {
            let env = shape.take().unwrap_or_else(|| envelope(gaps, part[0].len().max(part[1].len())));
            add_shaped(&mut out, &part, gain, &env);
            shape = Some(env);
        } else {
            add(&mut out, &part, gain);
        }
    }
    if out[0].is_empty() {
        return Err("todas las partes están quitadas".into());
    }
    let boost = 10f32.powf(compensation.db(voice) / 20.0);
    match shape {
        // Más fuerte donde la voz se quitó, como una mezcla sin voz; con su nivel en lo demás.
        Some(env) => {
            let gap_boost = 10f32.powf(compensation.off_db / 20.0);
            for channel in out.iter_mut() {
                for (n, v) in channel.iter_mut().enumerate() {
                    let e = env.get(n).copied().unwrap_or(0.0);
                    *v *= boost + (gap_boost - boost) * e;
                }
            }
        }
        None if boost != 1.0 => {
            for v in out.iter_mut().flatten() {
                *v *= boost;
            }
        }
        None => {}
    }
    limit(&mut out, PEAK);
    Ok(out)
}

/// 1 dentro de los tramos, 0 fuera, con rampas de GAP_RAMP_MS por fuera de cada borde.
fn envelope(gaps: &[Gap], frames: usize) -> Vec<f32> {
    let rate = audio::RATE as u64;
    let at = |ms: u32| ((ms as u64 * rate / 1000) as usize).min(frames);
    let ramp = (rate * GAP_RAMP_MS / 1000) as usize;
    let mut env = vec![0f32; frames];
    for &(start, end) in gaps {
        let (a, b) = (at(start), at(end));
        if a >= b {
            continue;
        }
        env[a..b].fill(1.0);
        for k in 1..=ramp {
            let value = 1.0 - k as f32 / (ramp + 1) as f32;
            if let Some(n) = a.checked_sub(k) {
                env[n] = env[n].max(value);
            }
            if let Some(slot) = env.get_mut(b + k - 1) {
                *slot = slot.max(value);
            }
        }
    }
    env
}

/// Como `add`, con la ganancia multiplicada por (1 − env) en cada instante.
fn add_shaped(out: &mut Stereo, part: &Stereo, gain: f32, env: &[f32]) {
    for (o, p) in out.iter_mut().zip(part) {
        if o.len() < p.len() {
            o.resize(p.len(), 0.0);
        }
        for (n, (a, b)) in o.iter_mut().zip(p).enumerate() {
            *a += gain * (1.0 - env.get(n).copied().unwrap_or(0.0)) * b;
        }
    }
}

/// Anticipación del limitador: baja la ganancia 5 ms antes de cada pico, sin chasquidos.
const LOOKAHEAD: usize = audio::RATE as usize / 200;
/// Cuánto recupera por muestra después de un pico (de 0 a 1 en unos 80 ms).
const RELEASE: f32 = 1.0 / (audio::RATE as f32 * 0.08);

/// Limitador con anticipación: solo baja lo que pasaría de `ceiling`, alrededor de cada pico, y vuelve poco a poco.
/// Bajar toda la canción por un solo golpe la dejaba varios dB más baja (medido: 3,5 dB menos en una pista muy
/// masterizada). Garantiza el techo: en cada pico la ganancia es la mínima de una ventana que lo contiene.
pub fn limit(audio: &mut Stereo, ceiling: f32) {
    let frames = audio[0].len().min(audio[1].len());
    if frames == 0 {
        return;
    }
    // La ganancia que necesita cada instante (1 si no pasa del techo).
    let need: Vec<f32> = (0..frames)
        .map(|i| {
            let peak = audio[0][i].abs().max(audio[1][i].abs());
            if peak > ceiling { ceiling / peak } else { 1.0 }
        })
        .collect();
    if need.iter().all(|g| *g == 1.0) {
        return;
    }
    // Mínimo de cada ventana [i, i + LOOKAHEAD] (cola monótona): baja antes de que llegue el pico.
    let mut ahead = vec![1f32; frames];
    let mut queue = std::collections::VecDeque::<usize>::new();
    for j in (0..frames).rev() {
        while queue.back().is_some_and(|&k| need[k] >= need[j]) {
            queue.pop_back();
        }
        queue.push_back(j);
        while queue.front().is_some_and(|&k| k > j + LOOKAHEAD) {
            queue.pop_front();
        }
        ahead[j] = need[*queue.front().unwrap()];
    }
    // Media de las últimas LOOKAHEAD ventanas: una rampa suave que, en cada pico, no pasa de lo que necesita (todas
    // esas ventanas lo contienen). Y la recuperación, lenta.
    let mut sum = 0f64;
    let mut gain = 1f32;
    for i in 0..frames {
        sum += ahead[i] as f64;
        if i >= LOOKAHEAD {
            sum -= ahead[i - LOOKAHEAD] as f64;
        }
        let ramp = (sum / (i + 1).min(LOOKAHEAD) as f64) as f32;
        // Antes de completar la primera ventana la media no garantiza el techo: se usa el mínimo.
        let ramp = if i < LOOKAHEAD { ahead[i] } else { ramp };
        gain = ramp.min(gain + RELEASE);
        audio[0][i] *= gain;
        audio[1][i] *= gain;
    }
}

/// `out += gain · part`. Las partes pueden diferir en unas muestras (el relleno del último bloque FLAC).
fn add(out: &mut Stereo, part: &Stereo, gain: f32) {
    for (o, p) in out.iter_mut().zip(part) {
        if o.len() < p.len() {
            o.resize(p.len(), 0.0);
        }
        for (a, b) in o.iter_mut().zip(p) {
            *a += gain * b;
        }
    }
}

/// Tramos de cada 100 ms para saber cuándo suena una parte.
const FRAME_MS: usize = 100;
/// Suena si pasa de esto por debajo de su propio volumen fuerte (el percentil 95): lo que el separador deja colarse
/// de otras partes queda mucho más bajo.
const ACTIVE_BELOW_LOUD_DB: f64 = 24.0;
/// Y nunca si es casi silencio.
const ACTIVE_FLOOR_DB: f64 = -50.0;
/// Silencios más cortos que esto no cuentan (una respiración, un compás de pausa).
const MIN_GAP_MS: u32 = 1500;
/// Ni tramos más cortos que esto (un golpe suelto).
const MIN_RUN_MS: u32 = 1000;

/// Cuándo suena una parte, en tramos [inicio, fin) en ms: para avisar al músico cuándo entra (D-032).
pub fn activity(part: &Stereo) -> Vec<[u32; 2]> {
    let hop = audio::RATE as usize * FRAME_MS / 1000;
    let frames = part[0].len().min(part[1].len()) / hop;
    if frames == 0 {
        return Vec::new();
    }
    let levels: Vec<f64> = (0..frames)
        .map(|i| {
            let range = i * hop..(i + 1) * hop;
            let power = part.iter().flat_map(|c| &c[range.clone()]).map(|v| (*v as f64).powi(2)).sum::<f64>() / (2 * hop) as f64;
            10.0 * power.max(1e-12).log10()
        })
        .collect();
    let mut sorted = levels.clone();
    sorted.sort_by(f64::total_cmp);
    let loud = sorted[(sorted.len() * 95 / 100).min(sorted.len() - 1)];
    let threshold = (loud - ACTIVE_BELOW_LOUD_DB).max(ACTIVE_FLOOR_DB);
    let mut runs: Vec<[u32; 2]> = Vec::new();
    let mut start = None;
    for (i, level) in levels.iter().enumerate() {
        let on = *level > threshold;
        match (on, start) {
            (true, None) => start = Some(i),
            (false, Some(s)) => {
                runs.push([(s * FRAME_MS) as u32, (i * FRAME_MS) as u32]);
                start = None;
            }
            _ => {}
        }
    }
    if let Some(s) = start {
        runs.push([(s * FRAME_MS) as u32, (frames * FRAME_MS) as u32]);
    }
    // Se juntan los tramos separados por silencios cortos, y se quitan los golpes sueltos.
    let mut merged: Vec<[u32; 2]> = Vec::new();
    for run in runs {
        match merged.last_mut() {
            Some(last) if run[0] - last[1] < MIN_GAP_MS => last[1] = run[1],
            _ => merged.push(run),
        }
    }
    merged.retain(|r| r[1] - r[0] >= MIN_RUN_MS);
    merged
}

/// WAV estéreo de 16 bits a 44,1 kHz: se escribe enseguida (el FLAC tarda segundos) y la mezcla es desechable.
pub fn write_wav(path: &Path, audio: &Stereo) -> Result<(), String> {
    use std::io::Write;
    let frames = audio[0].len().min(audio[1].len());
    let data = (frames * 4) as u32;
    let mut bytes = Vec::with_capacity(44 + data as usize);
    bytes.extend_from_slice(b"RIFF");
    bytes.extend_from_slice(&(36 + data).to_le_bytes());
    bytes.extend_from_slice(b"WAVEfmt ");
    bytes.extend_from_slice(&16u32.to_le_bytes());
    bytes.extend_from_slice(&1u16.to_le_bytes()); // PCM
    bytes.extend_from_slice(&2u16.to_le_bytes());
    bytes.extend_from_slice(&audio::RATE.to_le_bytes());
    bytes.extend_from_slice(&(audio::RATE * 4).to_le_bytes());
    bytes.extend_from_slice(&4u16.to_le_bytes());
    bytes.extend_from_slice(&16u16.to_le_bytes());
    bytes.extend_from_slice(b"data");
    bytes.extend_from_slice(&data.to_le_bytes());
    for i in 0..frames {
        for channel in audio {
            let v = (channel[i].clamp(-1.0, 1.0) * 32767.0).round() as i16;
            bytes.extend_from_slice(&v.to_le_bytes());
        }
    }
    let mut file = std::fs::File::create(path).map_err(|e| e.to_string())?;
    file.write_all(&bytes).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(freq: f32, amp: f32, seconds: f32) -> Stereo {
        let n = (audio::RATE as f32 * seconds) as usize;
        let wave: Vec<f32> = (0..n).map(|i| (2.0 * std::f32::consts::PI * freq * i as f32 / audio::RATE as f32).sin() * amp).collect();
        [wave.clone(), wave]
    }

    fn dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("emetpro-mezcla-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn rms(audio: &Stereo) -> f32 {
        (audio[0].iter().map(|v| v * v).sum::<f32>() / audio[0].len() as f32).sqrt()
    }

    #[test]
    fn suma_las_partes_con_su_nivel() {
        let dir = dir("suma");
        let parts: Vec<_> = [(220.0, 0.2), (330.0, 0.2), (440.0, 0.2), (550.0, 0.2)]
            .iter()
            .enumerate()
            .map(|(i, (f, a))| {
                let path = dir.join(format!("p{i}.flac"));
                audio::write_flac(&path, &tone(*f, *a, 1.0)).unwrap();
                path
            })
            .collect();
        let paths = [parts[0].as_path(), parts[1].as_path(), parts[2].as_path(), parts[3].as_path()];
        let all = render(&stem_parts(paths, [Level::Normal; 4]), VoiceCompensation::default(), &[]).unwrap();
        let no_drums = render(&stem_parts(paths, [Level::Normal, Level::Off, Level::Normal, Level::Normal]), VoiceCompensation::default(), &[]).unwrap();
        // Cuatro tonos iguales sin correlación: quitar uno deja 3/4 de la energía.
        let ratio = (rms(&no_drums) / rms(&all)).powi(2);
        assert!((ratio - 0.75).abs() < 0.02, "energía {ratio}");
        // Bajo es −9 dB de esa parte.
        let low = render(&stem_parts(paths, [Level::Off, Level::Low, Level::Off, Level::Off]), VoiceCompensation::default(), &[]).unwrap();
        let only = render(&stem_parts(paths, [Level::Off, Level::Normal, Level::Off, Level::Off]), VoiceCompensation::default(), &[]).unwrap();
        assert!((20.0 * (rms(&low) / rms(&only)).log10() + 9.0).abs() < 0.1);
        // Todo quitado no es una mezcla.
        assert!(render(&stem_parts(paths, [Level::Off; 4]), VoiceCompensation::default(), &[]).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn sube_sin_voz_pero_no_satura() {
        let dir = dir("sube");
        let loud = dir.join("fuerte.flac");
        audio::write_flac(&loud, &tone(440.0, 0.6, 1.0)).unwrap();
        let quiet = dir.join("suave.flac");
        audio::write_flac(&quiet, &tone(330.0, 0.1, 1.0)).unwrap();
        let paths = [loud.as_path(), quiet.as_path(), quiet.as_path(), quiet.as_path()];
        let boost = VoiceCompensation { off_db: 6.0, low_db: 3.0 };
        let plain = render(&stem_parts(paths, [Level::Off, Level::Normal, Level::Off, Level::Off]), VoiceCompensation::default(), &[]).unwrap();
        let boosted = render(&stem_parts(paths, [Level::Off, Level::Normal, Level::Off, Level::Off]), boost, &[]).unwrap();
        assert!((20.0 * (rms(&boosted) / rms(&plain)).log10() - 6.0).abs() < 0.1);
        // Con +12 dB la suma pasaría del máximo: se queda en el 97 %.
        let capped = render(&stem_parts(paths, [Level::Off, Level::Normal, Level::Normal, Level::Normal]), VoiceCompensation { off_db: 12.0, low_db: 0.0 }, &[]).unwrap();
        let peak = capped.iter().flatten().fold(0f32, |m, v| m.max(v.abs()));
        assert!(peak <= PEAK + 1e-4 && peak > 0.9, "pico {peak}");
        // Con voz normal no se compensa nada.
        let voice = render(&stem_parts(paths, [Level::Normal, Level::Off, Level::Off, Level::Off]), boost, &[]).unwrap();
        assert!((rms(&voice) - 0.6 / 2f32.sqrt()).abs() < 0.01);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn la_voz_se_quita_solo_donde_canta_alguien() {
        let dir = dir("tramos");
        let voice = dir.join("voz.flac");
        audio::write_flac(&voice, &tone(440.0, 0.4, 3.0)).unwrap();
        let rest = dir.join("resto.flac");
        audio::write_flac(&rest, &tone(220.0, 0.1, 3.0)).unwrap();
        let paths = [voice.as_path(), rest.as_path(), rest.as_path(), rest.as_path()];
        let levels = [Level::Normal, Level::Off, Level::Off, Level::Normal];
        let boost = VoiceCompensation { off_db: 6.0, low_db: 3.0 };
        let mixed = render(&stem_parts(paths, levels), boost, &[(1000, 2000)]).unwrap();
        let rms_in = |from: f32, to: f32| {
            let (a, b) = ((from * audio::RATE as f32) as usize, (to * audio::RATE as f32) as usize);
            (mixed[0][a..b].iter().map(|v| v * v).sum::<f32>() / (b - a) as f32).sqrt()
        };
        let only_rest = 0.1 / 2f32.sqrt();
        // Antes y después: la voz con todo, sin compensar.
        assert!(rms_in(0.0, 0.8) > 0.25, "antes {}", rms_in(0.0, 0.8));
        assert!(rms_in(2.2, 3.0) > 0.25, "después {}", rms_in(2.2, 3.0));
        // Dentro: solo el resto, subido como sin voz (+6 dB).
        let inside = rms_in(1.05, 1.95);
        assert!((20.0 * (inside / only_rest).log10() - 6.0).abs() < 0.2, "dentro {inside}");
        // Con la voz ya quitada, los tramos no cambian nada.
        let off = render(&stem_parts(paths, [Level::Off, Level::Off, Level::Off, Level::Normal]), boost, &[(1000, 2000)]).unwrap();
        let plain = render(&stem_parts(paths, [Level::Off, Level::Off, Level::Off, Level::Normal]), boost, &[]).unwrap();
        assert_eq!(off, plain);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// De verdad, como la app: separa en partes, las guarda y mezcla varias combinaciones (deja los WAV para oírlos):
    /// EMETPRO_DATA=<con «separador»> EMETPRO_TRACK=… EMETPRO_OUT=<carpeta>
    /// cargo test --release separa_y_mezcla_de_verdad -- --ignored --nocapture
    #[test]
    #[ignore]
    fn separa_y_mezcla_de_verdad() {
        use crate::features::studio::domain::{Mix, STEM_IDS};
        use crate::features::studio::prepare;
        let var = |n: &str| std::path::PathBuf::from(std::env::var(n).unwrap());
        let out = var("EMETPRO_OUT");
        std::fs::create_dir_all(&out).unwrap();
        const FILES: [&str; 6] = ["voz", "bateria", "bajo", "resto", "guitarra", "piano"];
        let names = FILES.map(|n| out.join(format!("{n}.flac")));
        let started = std::time::Instant::now();
        let targets = names.each_ref().map(|n| n.as_path());
        let request = prepare::Request {
            track: &var("EMETPRO_TRACK"),
            stems: Some(targets.as_slice()),
            whisper_model: None,
            language: None,
            prompt: "",
        };
        let compensation = if names[0].is_file() {
            // Ya separada antes: se miden las mezclas con las mismas partes.
            let read: Vec<Stereo> = names.iter().filter(|n| n.is_file()).map(|n| audio::decode(n).unwrap()).collect();
            let mut sources = vec![Default::default(); read.len()];
            for (part, source) in read.into_iter().zip(SAVE_ORDER) {
                sources[source] = part;
            }
            compensation(&Stems { sources }, &audio::decode(&var("EMETPRO_TRACK")).unwrap())
        } else {
            let prepared = prepare::prepare(&var("EMETPRO_DATA"), request, |_| {}).unwrap_or_else(|_| panic!("separar"));
            let (ms, compensation, _) = prepared.stems.unwrap();
            println!("{ms} ms separados y guardados en {:?}", started.elapsed());
            compensation
        };
        println!("compensación {compensation:?}");
        let count = names.iter().filter(|n| n.is_file()).count();
        for (name, path) in FILES.iter().zip(&names).take(count) {
            let t = std::time::Instant::now();
            let runs = activity(&audio::decode(path).unwrap());
            let text: Vec<String> = runs.iter().map(|r| format!("{:.1}–{:.1}", r[0] as f32 / 1000.0, r[1] as f32 / 1000.0)).collect();
            println!("{name} suena ({:?}): {}", t.elapsed(), text.join(", "));
        }
        let mixes = [
            ("sin-voz", Mix([("vocals".to_string(), Level::Off)].into())),
            ("voz-suave", Mix([("vocals".to_string(), Level::Low)].into())),
            ("sin-bateria", Mix([("drums".to_string(), Level::Off)].into())),
            ("sin-bajo", Mix([("bass".to_string(), Level::Off)].into())),
            ("sin-resto", Mix([("other".to_string(), Level::Off)].into())),
            ("sin-guitarra", Mix([("guitar".to_string(), Level::Off)].into())),
            ("sin-piano", Mix([("piano".to_string(), Level::Off)].into())),
        ];
        let original = audio::decode(&var("EMETPRO_TRACK")).unwrap();
        let reference = audio::loudness(&original).unwrap();
        for (name, mix) in mixes.into_iter().take(count + 1) {
            let t = std::time::Instant::now();
            let parts: Vec<PartMix> = names[..count]
                .iter()
                .enumerate()
                .map(|(i, n)| PartMix { path: n.as_path(), level: mix.level(STEM_IDS[i]), voice: i == 0 })
                .collect();
            let audio = render(&parts, compensation, &[]).unwrap();
            let render_time = t.elapsed();
            let target = out.join(format!("{name}.wav"));
            write_wav(&target, &audio).unwrap();
            let peak = audio.iter().flatten().fold(0f32, |m, v| m.max(v.abs()));
            println!(
                "{name}: mezclada en {render_time:?} (+ WAV {:?}), {:.1} LUFS (original {reference:.1}), pico {peak:.2}",
                t.elapsed() - render_time,
                audio::loudness(&audio).unwrap()
            );
        }
    }

    #[test]
    fn el_limitador_solo_toca_los_picos() {
        // Un tono suave con un golpe fuerte en medio: bajar toda la canción por el golpe la dejaría a la mitad.
        let mut audio = tone(440.0, 0.4, 2.0);
        let middle = audio[0].len() / 2;
        for channel in audio.iter_mut() {
            for v in &mut channel[middle..middle + 200] {
                *v *= 4.0;
            }
        }
        let before = rms(&audio);
        limit(&mut audio, PEAK);
        let peak = audio.iter().flatten().fold(0f32, |m, v| m.max(v.abs()));
        assert!(peak <= PEAK + 1e-6, "pico {peak}");
        // Lejos del golpe, intacto; en total casi el mismo volumen.
        assert!((audio[0][1000] - tone(440.0, 0.4, 2.0)[0][1000]).abs() < 1e-6);
        assert!(rms(&audio) > before * 0.9, "{} frente a {before}", rms(&audio));
    }

    #[test]
    fn cuando_suena_cada_parte() {
        // 2 s de tono, 3 s casi en silencio (lo que se cuela de otra parte), 0,4 s de tono (un pausa corta), 0,8 s
        // de silencio y 2 s de tono; al final un golpe suelto de 0,3 s.
        let rate = audio::RATE as usize;
        let mut wave = Vec::new();
        let mut push = |seconds: f32, amp: f32| {
            let n = (seconds * rate as f32) as usize;
            wave.extend((0..n).map(|i| (2.0 * std::f32::consts::PI * 220.0 * i as f32 / rate as f32).sin() * amp));
        };
        push(2.0, 0.5);
        push(3.0, 0.002);
        push(0.4, 0.5);
        push(0.8, 0.0);
        push(2.0, 0.5);
        push(3.0, 0.0);
        push(0.3, 0.5);
        push(1.0, 0.0);
        let part = [wave.clone(), wave];
        let runs = activity(&part);
        assert_eq!(runs, vec![[0, 2000], [5000, 8200]], "{runs:?}");
        assert!(activity(&[vec![0.0; 100], vec![0.0; 100]]).is_empty());
    }

    #[test]
    fn el_wav_se_lee_igual() {
        let dir = dir("wav");
        let path = dir.join("mezcla.wav");
        let original = tone(440.0, 0.5, 0.5);
        write_wav(&path, &original).unwrap();
        let back = audio::decode(&path).unwrap();
        assert_eq!(back[0].len(), original[0].len());
        let worst = original[0].iter().zip(&back[0]).map(|(a, b)| (a - b).abs()).fold(0f32, f32::max);
        assert!(worst < 1e-3, "diferencia {worst}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
