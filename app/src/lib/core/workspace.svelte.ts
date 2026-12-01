// Cómo se reparte la zona de trabajo de la consola. Un panel puede pedir todo el ancho mientras se usa (el editor
// de una canción: se está creando, no presentando, y la vista previa sobra), y la consola lo atiende.
export const workspace = $state({
  /** Un panel ocupa todo el ancho: la columna de vista previa / en pantalla se oculta mientras tanto. */
  focus: false,
});
