#!/bin/bash
# Downloads the tools the app ships with, so it needs nothing installed on the Mac:
#   vendor/tools/yt-dlp      the downloader (its own macOS build)
#   vendor/tools/deno        the JavaScript runtime yt-dlp needs for YouTube
#   vendor/python/           Python 3 for the pipeline (python-build-standalone)
# Each file is pinned to a version and used only if its SHA-256 matches.
# To move to a newer version, change the version and hash here together.
set -euo pipefail

YTDLP_VERSION=2026.12.12
YTDLP_SHA256=29148ce37b511c90c7df1972b0c42746b20eef22dfc307224a1364ca3b5e1991
DENO_VERSION=v2.9.9
DENO_SHA256=09a92f9c78ae8f6215631156dd5585f038aa81f9e20d185d6f8a7dcfe925e17f
PYTHON_RELEASE=20261215
PYTHON_VERSION=3.12.16
PYTHON_SHA256=608715a9847420a9928bdf8d2fb8138b85fdd688880a5f957c25513160597255

[ "$(uname -sm)" = "Darwin arm64" ] || { echo "This fetches the macOS (Apple Silicon) tools." >&2; exit 2; }
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d -t bdj-tools)"
trap 'rm -rf "$WORK"' EXIT

fetch() {  # fetch URL SHA256 FILE
  curl -fsSL --retry 3 -o "$3" "$1"
  local got; got="$(shasum -a 256 "$3" | awk '{print $1}')"
  [ "$got" = "$2" ] || { echo "SHA-256 mismatch for $1: got $got" >&2; exit 1; }
}

TOOLS="$ROOT/vendor/tools"
mkdir -p "$TOOLS"

if [ "$(cat "$TOOLS/yt-dlp.version" 2>/dev/null)" != "$YTDLP_VERSION" ]; then
  echo "yt-dlp $YTDLP_VERSION"
  fetch "https://github.com/yt-dlp/yt-dlp/releases/download/$YTDLP_VERSION/yt-dlp_macos.zip" "$YTDLP_SHA256" "$WORK/yt-dlp.zip"
  rm -rf "$TOOLS/yt-dlp_macos" "$TOOLS/yt-dlp"
  mkdir "$TOOLS/yt-dlp_macos"
  unzip -q "$WORK/yt-dlp.zip" -d "$TOOLS/yt-dlp_macos"
  # The pipeline looks for a program called "yt-dlp".
  printf '#!/bin/sh\nexec "$(dirname "$0")/yt-dlp_macos/yt-dlp_macos" "$@"\n' > "$TOOLS/yt-dlp"
  chmod +x "$TOOLS/yt-dlp" "$TOOLS/yt-dlp_macos/yt-dlp_macos"
  echo "$YTDLP_VERSION" > "$TOOLS/yt-dlp.version"
fi

if [ "$(cat "$TOOLS/deno.version" 2>/dev/null)" != "$DENO_VERSION" ]; then
  echo "deno $DENO_VERSION"
  fetch "https://github.com/denoland/deno/releases/download/$DENO_VERSION/deno-aarch64-apple-darwin.zip" "$DENO_SHA256" "$WORK/deno.zip"
  rm -f "$TOOLS/deno"
  unzip -q "$WORK/deno.zip" -d "$TOOLS"
  chmod +x "$TOOLS/deno"
  echo "$DENO_VERSION" > "$TOOLS/deno.version"
fi

PY="$ROOT/vendor/python"
if [ "$(cat "$PY/bdj.version" 2>/dev/null)" != "$PYTHON_VERSION+$PYTHON_RELEASE" ]; then
  echo "Python $PYTHON_VERSION"
  fetch "https://github.com/astral-sh/python-build-standalone/releases/download/$PYTHON_RELEASE/cpython-$PYTHON_VERSION+$PYTHON_RELEASE-aarch64-apple-darwin-install_only_stripped.tar.gz" "$PYTHON_SHA256" "$WORK/python.tgz"
  rm -rf "$PY"
  tar -xzf "$WORK/python.tgz" -C "$ROOT/vendor"     # unpacks to vendor/python
  # The pipeline uses the standard library only: leave out what it never loads.
  rm -rf "$PY"/lib/python3.*/{test,idlelib,tkinter,turtledemo,ensurepip,lib2to3} "$PY"/lib/python3.*/site-packages/pip* \
         "$PY"/lib/{tcl,tk,itcl,thread}* "$PY"/lib/libtcl* "$PY"/lib/libtk* "$PY/include" "$PY/share"
  # Compiled once here and never checked against the sources again: at run time Python must not
  # write into the app, which would break its signature.
  find "$PY" -name __pycache__ -type d -prune -exec rm -rf {} +
  "$PY/bin/python3" -m compileall -q --invalidation-mode unchecked-hash "$PY/lib" > /dev/null || true
  echo "$PYTHON_VERSION+$PYTHON_RELEASE" > "$PY/bdj.version"
fi
echo "Tools ready in vendor/."
