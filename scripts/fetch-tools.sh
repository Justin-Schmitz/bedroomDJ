#!/bin/bash
# Downloads the tools the app ships with, so it needs nothing installed on the computer:
#   vendor/tools/yt-dlp      the downloader (its own macOS / Windows build)
#   vendor/tools/deno        the JavaScript runtime yt-dlp needs for YouTube
#   vendor/tools/ffmpeg.exe  Windows only (on a Mac scripts/build-engine.sh builds FFmpeg)
#   vendor/python/           Python 3 for the pipeline (python-build-standalone)
# Runs on an Apple Silicon Mac, and in Git Bash on 64-bit Windows; it fetches that system's files.
# Each file is pinned to a version and used only if its SHA-256 matches.
# To move to a newer version, change the version and both hashes here together.
set -euo pipefail

YTDLP_VERSION=2026.12.12
DENO_VERSION=v2.9.9
PYTHON_RELEASE=20261215
PYTHON_VERSION=3.12.16

case "$(uname -sm)" in
  "Darwin arm64")
    WINDOWS=
    YTDLP_FILE=yt-dlp_macos.zip
    YTDLP_SHA256=29148ce37b511c90c7df1972b0c42746b20eef22dfc307224a1364ca3b5e1991
    DENO_FILE=deno-aarch64-apple-darwin.zip
    DENO_SHA256=09a92f9c78ae8f6215631156dd5585f038aa81f9e20d185d6f8a7dcfe925e17f
    PYTHON_FILE=aarch64-apple-darwin
    PYTHON_SHA256=608715a9847420a9928bdf8d2fb8138b85fdd688880a5f957c25513160597255
    ;;
  MINGW64*x86_64|MSYS*x86_64)
    WINDOWS=1
    YTDLP_FILE=yt-dlp_win.zip
    YTDLP_SHA256=838224680e56894d2873fad6441c29a6f52641d96f7ecfd03dd3c799be53a9d7
    DENO_FILE=deno-x86_64-pc-windows-msvc.zip
    DENO_SHA256=efdeb5d780faba02b4af2dddaaae6b360c188f97f0e43774df56e0240b7aeade
    PYTHON_FILE=x86_64-pc-windows-msvc
    PYTHON_SHA256=51ce1061f62891598a63d3adefd55d4e6381ac82f2d2dbc7fe352511789831da
    # FFmpeg publishes source only; its download page points to these builds for Windows.
    # The same FFmpeg version as the Mac build.
    FFMPEG_VERSION=7.1
    FFMPEG_SHA256=fa7d4d7e795db0e2503f49f105f46ed5852386f0cfdd819899be3b65ebde24fc
    ;;
  *) echo "This fetches the tools for macOS (Apple Silicon) or Windows (x64)." >&2; exit 2 ;;
esac

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/bdj-tools.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

# Git Bash, as GitHub runs it, has no unzip and no shasum, and its "find" and "tar" may be the
# Windows programs of the same name. So on Windows the unpacking is left to Python, which a build
# needs anyway (PYTHON=... to name another than "python").
HOST_PYTHON="${PYTHON:-python}"
missing=
for tool in curl awk $([ -n "$WINDOWS" ] && echo "$HOST_PYTHON" || echo unzip tar find); do
  command -v "$tool" > /dev/null || missing="$missing $tool"
done
command -v sha256sum > /dev/null || command -v shasum > /dev/null || missing="$missing sha256sum"
[ -z "$missing" ] || { echo "Not found on this computer:$missing" >&2; exit 2; }

unpack() {  # unpack ARCHIVE FOLDER
  if [ -n "$WINDOWS" ]; then
    case "$1" in *.zip) "$HOST_PYTHON" -m zipfile -e "$1" "$2" ;; *) "$HOST_PYTHON" -m tarfile -e "$1" "$2" ;; esac
  else
    case "$1" in *.zip) unzip -q "$1" -d "$2" ;; *) tar -xzf "$1" -C "$2" ;; esac
  fi
}

# An older macOS has shasum only.
sha256() { if command -v sha256sum > /dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | awk '{print $1}'; }

fetch() {  # fetch URL SHA256 FILE
  curl -fsSL --retry 3 -o "$3" "$1"
  local got; got="$(sha256 "$3")"
  [ "$got" = "$2" ] || { echo "SHA-256 mismatch for $1: got $got" >&2; exit 1; }
}

TOOLS="$ROOT/vendor/tools"
mkdir -p "$TOOLS"

if [ "$(cat "$TOOLS/yt-dlp.version" 2>/dev/null)" != "$YTDLP_VERSION" ]; then
  echo "yt-dlp $YTDLP_VERSION"
  fetch "https://github.com/yt-dlp/yt-dlp/releases/download/$YTDLP_VERSION/$YTDLP_FILE" "$YTDLP_SHA256" "$WORK/yt-dlp.zip"
  if [ -n "$WINDOWS" ]; then
    rm -rf "$TOOLS/_internal" "$TOOLS/yt-dlp.exe"
    unpack "$WORK/yt-dlp.zip" "$TOOLS"               # yt-dlp.exe and its _internal folder
    # Its messages in UTF-8, as the pipeline reads them, not in the computer's own code page.
    echo "--encoding utf-8" > "$TOOLS/yt-dlp.conf"
  else
    rm -rf "$TOOLS/yt-dlp_macos" "$TOOLS/yt-dlp"
    mkdir "$TOOLS/yt-dlp_macos"
    unpack "$WORK/yt-dlp.zip" "$TOOLS/yt-dlp_macos"
    # The pipeline looks for a program called "yt-dlp".
    printf '#!/bin/sh\nexec "$(dirname "$0")/yt-dlp_macos/yt-dlp_macos" "$@"\n' > "$TOOLS/yt-dlp"
    chmod +x "$TOOLS/yt-dlp" "$TOOLS/yt-dlp_macos/yt-dlp_macos"
  fi
  echo "$YTDLP_VERSION" > "$TOOLS/yt-dlp.version"
fi

if [ "$(cat "$TOOLS/deno.version" 2>/dev/null)" != "$DENO_VERSION" ]; then
  echo "deno $DENO_VERSION"
  fetch "https://github.com/denoland/deno/releases/download/$DENO_VERSION/$DENO_FILE" "$DENO_SHA256" "$WORK/deno.zip"
  rm -f "$TOOLS/deno" "$TOOLS/deno.exe"
  unpack "$WORK/deno.zip" "$TOOLS"
  [ -n "$WINDOWS" ] || chmod +x "$TOOLS/deno"
  echo "$DENO_VERSION" > "$TOOLS/deno.version"
fi

if [ -n "$WINDOWS" ] && [ "$(cat "$TOOLS/ffmpeg.version" 2>/dev/null)" != "$FFMPEG_VERSION" ]; then
  echo "FFmpeg $FFMPEG_VERSION"
  name="ffmpeg-$FFMPEG_VERSION-essentials_build"
  url="https://github.com/GyanD/codexffmpeg/releases/download/$FFMPEG_VERSION/$name.zip"
  fetch "$url" "$FFMPEG_SHA256" "$WORK/ffmpeg.zip"
  unpack "$WORK/ffmpeg.zip" "$WORK"
  mv "$WORK/$name/bin/ffmpeg.exe" "$TOOLS/ffmpeg.exe"
  mv "$WORK/$name/LICENSE" "$TOOLS/FFMPEG-LICENSE-GPLv3.txt"
  # What it was built from and with, including the version of every library inside it.
  { printf 'FFmpeg %s for Windows, built by gyan.dev, unchanged from\n%s\n(SHA-256 %s).\nLicence: GPL v3 (FFMPEG-LICENSE-GPLv3.txt).\nFFmpeg source: https://ffmpeg.org/releases/ffmpeg-%s.tar.xz\n\nThe build'"'"'s own notes:\n\n' \
      "$FFMPEG_VERSION" "$url" "$FFMPEG_SHA256" "$FFMPEG_VERSION"; cat "$WORK/$name/README.txt"; } > "$TOOLS/FFMPEG-BUILD.txt"
  echo "$FFMPEG_VERSION" > "$TOOLS/ffmpeg.version"
fi

PY="$ROOT/vendor/python"
if [ "$(cat "$PY/bdj.version" 2>/dev/null)" != "$PYTHON_VERSION+$PYTHON_RELEASE" ]; then
  echo "Python $PYTHON_VERSION"
  fetch "https://github.com/astral-sh/python-build-standalone/releases/download/$PYTHON_RELEASE/cpython-$PYTHON_VERSION+$PYTHON_RELEASE-$PYTHON_FILE-install_only_stripped.tar.gz" "$PYTHON_SHA256" "$WORK/python.tgz"
  rm -rf "$PY"
  unpack "$WORK/python.tgz" "$ROOT/vendor"          # unpacks to vendor/python
  # The pipeline uses the standard library only: leave out what it never loads.
  if [ -n "$WINDOWS" ]; then
    LIB="$PY/Lib"; OWN="$PY/python.exe"
    rm -rf "$PY"/{tcl,include,libs,Scripts} "$PY"/DLLs/{_tkinter,_test*,_ctypes_test}.pyd "$PY"/DLLs/{tcl,tk}*.dll
    rm -rf "$LIB"/{test,idlelib,tkinter,turtledemo,ensurepip,lib2to3} "$LIB"/site-packages/pip*
  else
    LIB="$PY/lib"; OWN="$PY/bin/python3"
    rm -rf "$PY"/lib/python3.*/{test,idlelib,tkinter,turtledemo,ensurepip,lib2to3} "$PY"/lib/python3.*/site-packages/pip* \
           "$PY"/lib/{tcl,tk,itcl,thread}* "$PY"/lib/libtcl* "$PY"/lib/libtk* "$PY/include" "$PY/share"
  fi
  # Compiled once here and never checked against the sources again: at run time Python must not
  # write into the app, which would break its signature on a Mac.
  if [ -n "$WINDOWS" ]; then
    "$HOST_PYTHON" -c "import pathlib, shutil, sys; [shutil.rmtree(p) for p in sorted(pathlib.Path(sys.argv[1]).rglob('__pycache__'), reverse=True)]" "$PY"
  else
    find "$PY" -name __pycache__ -type d -prune -exec rm -rf {} +
  fi
  "$OWN" -m compileall -q --invalidation-mode unchecked-hash "$LIB" > /dev/null || true
  echo "$PYTHON_VERSION+$PYTHON_RELEASE" > "$PY/bdj.version"
fi
echo "Tools ready in vendor/."
