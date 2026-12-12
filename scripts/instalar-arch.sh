#!/usr/bin/env bash
# Instala o actualiza EmetPro en Arch Linux compilándolo desde este repositorio.
#
#   scripts/instalar-arch.sh               # git pull + compilar + instalar con pacman
#   scripts/instalar-arch.sh --sin-pull    # compila lo que ya hay, sin traer cambios
#   scripts/instalar-arch.sh --desinstalar # quita el paquete (los datos del usuario no se tocan)
#
# Queda instalado como el paquete `emetpro` de pacman: /usr/bin/emetpro y el acceso en el menú.
# La compilación se hace en ~/.cache/emetpro-build, fuera del repositorio; la primera vez tarda
# varios minutos (whisper.cpp se compila dentro de la app).

set -euo pipefail

info()  { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
error() { printf '\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }
tiene() { command -v "$1" >/dev/null 2>&1; }

hacer_pull=1
desinstalar=0
for opcion in "$@"; do
  case "$opcion" in
    --sin-pull)    hacer_pull=0 ;;
    --desinstalar) desinstalar=1 ;;
    -h|--help)     sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *)             error "opción desconocida: $opcion (usa --help)" ;;
  esac
done

[ "$(id -u)" -ne 0 ] || error "no lo ejecutes como root: makepkg no lo permite. Pide la contraseña cuando la necesita."
{ tiene pacman && tiene makepkg; } || error "este script es para Arch Linux (pacman y makepkg)."
[ "$(uname -m)" = "x86_64" ] || error "el paquete es solo para x86_64."

if [ "$desinstalar" -eq 1 ]; then
  if pacman -Q emetpro >/dev/null 2>&1; then
    sudo pacman -R --noconfirm emetpro
    info "EmetPro desinstalado. Tus Biblias, letras, planes y ajustes siguen en tu carpeta de datos."
  else
    info "EmetPro no estaba instalado con pacman."
  fi
  exit 0
fi

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[ -f "$REPO/packaging/arch/PKGBUILD" ] || error "no encuentro packaging/arch/PKGBUILD en $REPO."

# ---------------------------------------------------------------- traer cambios

if [ "$hacer_pull" -eq 1 ]; then
  info "Actualizando el repositorio (git pull)…"
  git -C "$REPO" pull --ff-only \
    || error "git pull no pudo avanzar (¿cambios locales o ramas separadas?). Resuélvelo o usa --sin-pull."
fi
if [ -n "$(git -C "$REPO" status --porcelain --untracked-files=no)" ]; then
  printf '\033[1;33mAviso:\033[0m hay cambios sin commit; se compila el último commit sin ellos.\n' >&2
fi

# ---------------------------------------------------------------- dependencias

# Node.js puede venir de mise, nvm…: solo se instala el de pacman si no hay ninguno en el PATH.
extra=()
tiene npm || extra=(nodejs npm)
# Rust: si ya hay cargo (paquete rust o rustup), no se toca.
tiene cargo || extra+=(rust)

info "Instalando dependencias con pacman (pide tu contraseña si falta algo)…"
sudo pacman -S --needed --noconfirm base-devel git cmake clang \
  webkit2gtk-4.1 gtk3 openssl gst-plugins-base gst-plugins-good gst-libav hicolor-icon-theme \
  "${extra[@]}"

# ---------------------------------------------------------------- compilar e instalar

export BUILDDIR="${XDG_CACHE_HOME:-$HOME/.cache}/emetpro-build"
export PKGDEST="$BUILDDIR/paquetes"
mkdir -p "$PKGDEST"

info "Compilando EmetPro (la primera vez tarda varios minutos)…"
cd "$REPO/packaging/arch"
# --nodeps: las dependencias ya están arriba, y así makepkg acepta el cargo de rustup y el node de mise.
makepkg --cleanbuild --force --nodeps

paquete="$(makepkg --packagelist | head -n1)"
info "Instalando $(basename "$paquete")…"
sudo pacman -U --noconfirm "$paquete"

# Los archivos de compilación ocupan varios GB; el paquete se guarda por si hace falta reinstalarlo.
rm -rf "${BUILDDIR:?}/emetpro"

info "EmetPro $(pacman -Q emetpro | cut -d' ' -f2) instalado. Ábrelo desde el menú o con: emetpro"
info "Para desinstalarlo: scripts/instalar-arch.sh --desinstalar  (o sudo pacman -R emetpro)"
