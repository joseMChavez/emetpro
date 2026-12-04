# Pendientes

Ideas acordadas que todavía no se hacen. Cuando una se decide, pasa a [DECISIONS.md](DECISIONS.md) y sale de aquí.

## En discusión

### Media Studio (D-029), ideas tomadas de StemKit

[StemKit](https://github.com/danielravina/stemkit) (MIT) separa una canción en pistas por instrumento y la reproduce como una mesa de mezclas. Ya se tomaron el cambio de tono (0.11.1), la detección de la tonalidad, sacar la letra con Whisper, quitar la voz con htdemucs (sus pesos no son MIT: se descarga bajo la responsabilidad del usuario, D-029) y la sincronización automática («Preparar con la pista», ver D-029). Falta, en este orden sugerido:

1. **Palabra activa automática**: los tiempos de cada palabra ya están; falta escribirlos en las líneas para que la palabra que se canta se resalte sola.
2. **Voz guía**: guardar también la voz separada y subirla o bajarla en vivo (hoy solo se elige con voz o sin voz).
3. ~~**Separar también batería, bajo y piano**~~: hecho en la 0.13.10 (D-031, separador de 6 partes opcional). Falta medir la guitarra y el piano con una multipista real como respuesta conocida.
4. **Limpiar pistas que ninguna canción usa** (la original al cambiarla, las versiones sin voz borradas), como ya se hace con los medios de los planes.

No se toma de StemKit: la descarga desde YouTube (sus condiciones lo prohíben; YouTube queda solo como enlace de referencia) ni el envío de datos de uso.

### Otros de Media Studio

- **El pulso desde el clic de la multipista** (D-039): el clic importado da cada tiempo exacto; usarlo en lugar del detector (D-037) para el clic y la cuenta del teléfono del músico. Más adelante, mandar la guía hablada al teléfono.
- **Probar la importación con una multipista comprada de verdad** (MultiTracks.com o Loop Community) antes de publicar la 0.13.9.
- **Fondos Lottie**, si alguien los pide (hoy: imagen, video o SVG animado).
- **Acordes** de las canciones, dentro del mismo formato con manifiesto que ya llevan letras, planes y Media Studio (D-028, D-029).

## Descartado

- **Importar LRC** en Media Studio: el autor no lo necesita y sería tedioso para el fin que se busca.
