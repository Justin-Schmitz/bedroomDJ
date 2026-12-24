#!/bin/bash
# Builds the two parts bedroomDJ takes from the AI DJ project
# (https://github.com/ElMoorish/AI-DJ-Software, Apache-2.0; macOS port in the fork below):
#   vendor/mlsidecar/        the analysis engine: tempo, key, energy, beat grid (PyInstaller build)
#   vendor/tools/ffmpeg      a static FFmpeg that depends on nothing but macOS (a Mac only: on
#                            Windows scripts/fetch-tools.sh gets a ready-made one)
#
#   scripts/build-engine.sh             clone AI DJ at the pinned commit and build both (about 20 min)
#   scripts/build-engine.sh <checkout>  use an AI DJ checkout; parts already built there are copied
#
# A build needs Python 3.11 and, on a Mac, Xcode's command line tools and:
#   brew install pkgconf rubberband lame mpg123
# On Windows run it in Git Bash.
set -euo pipefail

AIDJ_REPO="${AIDJ_REPO:-https://github.com/Justin-Schmitz/AI-DJ-Software.git}"
AIDJ_REF="${AIDJ_REF:-d82aa4d4b725b810cd7b04325f558eca22c3a460}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
case "$(uname -s)" in MINGW*|MSYS*) WINDOWS=1; EXE=.exe; BIN=Scripts ;; *) WINDOWS=; EXE=; BIN=bin ;; esac
SRC="${1:-}"
if [ -z "$SRC" ]; then
  SRC="$ROOT/vendor/.ai-dj"
  if [ "$(git -C "$SRC" rev-parse HEAD 2>/dev/null)" != "$AIDJ_REF" ]; then
    rm -rf "$SRC" && mkdir -p "$SRC"
    git -C "$SRC" init -q
    git -C "$SRC" fetch -q --depth 1 "$AIDJ_REPO" "$AIDJ_REF"
    git -C "$SRC" checkout -q FETCH_HEAD
  fi
fi
SRC="$(cd "$SRC" && pwd)"

if [ ! -x "$SRC/ml-sidecar/dist/mlsidecar/mlsidecar$EXE" ]; then
  echo "Building the analysis engine"
  PYTHON="${PYTHON:-$([ -n "$WINDOWS" ] && echo python || echo python3)}"
  "$PYTHON" -m venv "$SRC/ml-sidecar/.build-venv"
  # shellcheck disable=SC1091
  . "$SRC/ml-sidecar/.build-venv/$BIN/activate"
  python -m pip install -q --upgrade pip
  # The processor-only PyTorch: the default Windows one carries gigabytes of graphics card code.
  [ -z "$WINDOWS" ] || pip install -q torch==2.2.2 torchaudio==2.2.2 --index-url https://download.pytorch.org/whl/cpu
  pip install -q -r "$SRC/ml-sidecar/requirements-release.txt"
  pip install -q --no-deps https://github.com/CPJKU/beat_this/archive/main.zip
  python "$SRC/ml-sidecar/prefetch_models.py"
  pyinstaller --noconfirm --distpath "$SRC/ml-sidecar/dist" --workpath "$SRC/ml-sidecar/build" "$SRC/ml-sidecar/mlsidecar.spec"
  deactivate
fi
if [ -z "$WINDOWS" ] && [ ! -x "$SRC/vendor/ffmpeg/darwin-arm64/ffmpeg" ]; then
  echo "Building FFmpeg"
  bash "$SRC/scripts/build-ffmpeg-macos.sh"
fi

rm -rf "$ROOT/vendor/mlsidecar"
mkdir -p "$ROOT/vendor/tools"
cp -R "$SRC/ml-sidecar/dist/mlsidecar" "$ROOT/vendor/mlsidecar"
[ -n "$WINDOWS" ] || cp "$SRC/vendor/ffmpeg/darwin-arm64/ffmpeg" "$SRC/vendor/ffmpeg/darwin-arm64"/FFMPEG-*.txt "$ROOT/vendor/tools/"
echo "Engine ready in vendor/."
