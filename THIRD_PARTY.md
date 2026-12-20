# What ships inside bedroomDJ

bedroomDJ's own code is under the Apache License 2.0 (`LICENSE`, `NOTICE`). The app bundle also
carries these programs, each under its own licence. They run as separate programs.

| Part | What it does | Licence | Source |
| --- | --- | --- | --- |
| AI DJ `ml-sidecar` | Analysis engine: tempo, key, energy, beat grid | Apache-2.0 | https://github.com/ElMoorish/AI-DJ-Software |
| PyTorch, Beat This!, Demucs, librosa and others | Inside the analysis engine | BSD / MIT / ISC | see the engine's `requirements-release.txt` |
| FFmpeg 7.1 (with Rubber Band, LAME, mpg123) | Audio decoding and MP3 encoding | GPL-2.0-or-later | https://ffmpeg.org/releases/ffmpeg-7.1.tar.xz, built by AI DJ's `scripts/build-ffmpeg-macos.sh` |
| yt-dlp | Downloads | Unlicense (bundles other parts, see its release) | https://github.com/yt-dlp/yt-dlp |
| Deno | JavaScript runtime yt-dlp needs for YouTube | MIT | https://github.com/denoland/deno |
| CPython (python-build-standalone) | Runs the pipeline | PSF-2.0 | https://github.com/astral-sh/python-build-standalone |
| mutagen | Reads and writes tags (`pipeline/lib`) | GPL-2.0-or-later | https://github.com/quodlibet/mutagen |
| Electron, React, better-sqlite3, music-metadata, axios | The app itself | MIT | see `package.json` |

FFmpeg's licence text is in the app at `Contents/Resources/tools/FFMPEG-LICENSE-GPLv2.txt`, with
the exact build in `FFMPEG-BUILD.txt`. The versions of yt-dlp, Deno and Python are pinned, with
their checksums, in `scripts/fetch-tools.sh`.
