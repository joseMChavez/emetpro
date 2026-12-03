// Separar una pista en voz, batería, bajo y resto (Media Studio, D-029 y D-031) con htdemucs (Meta; los pesos no son MIT, D-029) en ONNX
// Runtime, y mezclarlas. El modelo y el motor no van en el instalador: se descargan solo si el usuario lo pide.
pub mod audio;
pub mod demucs;
pub mod dsp;
pub mod mixdown;
pub mod runtime;

#[cfg(test)]
mod tests;
