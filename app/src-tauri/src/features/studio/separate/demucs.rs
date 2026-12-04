// La canción entera por trozos de 7,8 s que se solapan un 25 %, como `apply_model` de Demucs (split=True,
// overlap=0.25, shifts=0): cada trozo pasa por la red y se suma con un peso en triángulo, máximo en su centro.
use std::sync::atomic::{AtomicBool, Ordering};

use super::dsp::{Stft, FRAMES, FREQS, SEGMENT};

/// Fuentes de htdemucs, en su orden: batería, bajo, otros, voz; htdemucs_6s añade guitarra y piano detrás.
pub const DRUMS: usize = 0;
pub const BASS: usize = 1;
pub const OTHER: usize = 2;
pub const VOCALS: usize = 3;
pub const GUITAR: usize = 4;
pub const PIANO: usize = 5;
/// Cuántas fuentes da cada modelo.
pub const FOUR: usize = 4;
pub const SIX: usize = 6;
const CHANNELS: usize = 2;

/// Lo que da la red para un trozo: espectrograma de cada fuente [fuentes][CHANNELS*2][FREQS][FRAMES] y onda de cada
/// fuente [fuentes][CHANNELS][SEGMENT], aplanados.
pub struct ModelOutput {
    pub spec: Vec<f32>,
    pub wave: Vec<f32>,
}

/// Cada fuente en el orden de htdemucs (`DRUMS`, `BASS`, `OTHER`, `VOCALS` y, con htdemucs_6s, `GUITAR` y
/// `PIANO`), [CHANNELS][muestras]. Una canción de 5 minutos ocupa unos 105 MB por fuente así: se guardan y se
/// sueltan enseguida.
pub struct Stems {
    pub sources: Vec<[Vec<f32>; CHANNELS]>,
}

impl Stems {
    /// La voz sola (para que Whisper la oiga sin la banda).
    pub fn vocals(&self) -> &[Vec<f32>; CHANNELS] {
        &self.sources[VOCALS]
    }

    /// Todo menos la voz sumado (la versión sin voz).
    pub fn instrumental(&self) -> [Vec<f32>; CHANNELS] {
        std::array::from_fn(|c| {
            let mut out = self.sources[DRUMS][c].clone();
            for source in (BASS..self.sources.len()).filter(|s| *s != VOCALS) {
                for (o, x) in out.iter_mut().zip(&self.sources[source][c]) {
                    *o += x;
                }
            }
            out
        })
    }
}

pub enum SeparateError {
    Canceled,
    Model(String),
}

/// Un trozo como lo prepara `TensorChunk.padded`: si es el último y más corto, se completa con la música de
/// alrededor (y ceros fuera de la canción), centrado.
fn chunk(mix: &[Vec<f32>; CHANNELS], offset: usize) -> (Vec<f32>, usize, usize) {
    let length = mix[0].len();
    let chunk_length = (length - offset).min(SEGMENT);
    let delta = SEGMENT - chunk_length;
    let start = offset as isize - (delta / 2) as isize;
    let mut input = vec![0f32; CHANNELS * SEGMENT];
    for (c, channel) in mix.iter().enumerate() {
        for i in 0..SEGMENT {
            let j = start + i as isize;
            if j >= 0 && (j as usize) < length {
                input[c * SEGMENT + i] = channel[j as usize];
            }
        }
    }
    (input, chunk_length, delta / 2)
}

/// Espectrograma del trozo para la red: [CHANNELS*2][FREQS][FRAMES] (real e imaginaria de cada canal).
pub fn magnitude(stft: &Stft, input: &[f32]) -> Vec<f32> {
    let mut mag = Vec::with_capacity(CHANNELS * 2 * FREQS * FRAMES);
    for c in 0..CHANNELS {
        let (re, im) = stft.spec(&input[c * SEGMENT..(c + 1) * SEGMENT]);
        mag.extend(re);
        mag.extend(im);
    }
    mag
}

/// Onda de una fuente y un canal a partir de lo que da la red (sin recortar: SEGMENT muestras).
pub fn source_wave(stft: &Stft, out: &ModelOutput, source: usize, channel: usize) -> Vec<f32> {
    let plane = FREQS * FRAMES;
    let base = (source * CHANNELS * 2 + channel * 2) * plane;
    let mut wave = stft.ispec(&out.spec[base..base + plane], &out.spec[base + plane..base + 2 * plane]);
    let t = (source * CHANNELS + channel) * SEGMENT;
    for (w, x) in wave.iter_mut().zip(&out.wave[t..t + SEGMENT]) {
        *w += x;
    }
    wave
}

/// Separa la pista en las fuentes del modelo (4 o 6: se ve en lo que devuelve). `model` recibe la onda del trozo
/// [CHANNELS][SEGMENT] y su espectrograma.
pub fn separate(
    mix: &[Vec<f32>; CHANNELS],
    mut model: impl FnMut(&[f32], &[f32]) -> Result<ModelOutput, String>,
    mut progress: impl FnMut(usize, usize),
    cancel: &AtomicBool,
) -> Result<Stems, SeparateError> {
    let length = mix[0].len();
    let stride = SEGMENT * 3 / 4;
    let half = SEGMENT / 2;
    // torch: cat(arange(1, half + 1), arange(SEGMENT - half, 0, -1)) / máximo.
    let weight: Vec<f32> = (0..SEGMENT).map(|i| if i < half { (i + 1) as f32 } else { (SEGMENT - i) as f32 } / half as f32).collect();
    let stft = Stft::default();
    let mut sources: Vec<[Vec<f32>; CHANNELS]> = Vec::new();
    let mut total = vec![0f32; length];
    let offsets: Vec<usize> = (0..length).step_by(stride).collect();
    for (k, &offset) in offsets.iter().enumerate() {
        if cancel.load(Ordering::SeqCst) {
            return Err(SeparateError::Canceled);
        }
        progress(k, offsets.len());
        let (input, chunk_length, trim) = chunk(mix, offset);
        let mag = magnitude(&stft, &input);
        let out = model(&input, &mag).map_err(SeparateError::Model)?;
        let count = out.wave.len() / (CHANNELS * SEGMENT);
        if !matches!(count, FOUR | SIX) || out.wave.len() != count * CHANNELS * SEGMENT || out.spec.len() != count * CHANNELS * 2 * FREQS * FRAMES {
            return Err(SeparateError::Model(format!("el modelo dio {} muestras, no 4 ni 6 fuentes", out.wave.len())));
        }
        if sources.is_empty() {
            sources = (0..count).map(|_| [vec![0f32; length], vec![0f32; length]]).collect();
        } else if sources.len() != count {
            return Err(SeparateError::Model("el modelo cambió de fuentes a mitad".into()));
        }
        for (source, targets) in sources.iter_mut().enumerate() {
            for (channel, target) in targets.iter_mut().enumerate() {
                let wave = source_wave(&stft, &out, source, channel);
                for i in 0..chunk_length {
                    target[offset + i] += weight[i] * wave[trim + i];
                }
            }
        }
        for i in 0..chunk_length {
            total[offset + i] += weight[i];
        }
    }
    progress(offsets.len(), offsets.len());
    if sources.is_empty() {
        // Sin muestras la red no llega a correr.
        sources = (0..FOUR).map(|_| [Vec::new(), Vec::new()]).collect();
    }
    for channel in sources.iter_mut().flatten() {
        for (x, w) in channel.iter_mut().zip(&total) {
            *x /= w;
        }
    }
    Ok(Stems { sources })
}
