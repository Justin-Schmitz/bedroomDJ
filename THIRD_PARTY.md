# What ships inside bedroomDJ

bedroomDJ's own code is under the Apache License 2.0 (`LICENSE`, `NOTICE`). The app bundle also
carries these programs, each under its own licence. They run as separate programs. The Mac and the
Windows app carry the same parts; only FFmpeg comes from a different place.

| Part | What it does | Licence | Source |
| --- | --- | --- | --- |
| AI DJ `ml-sidecar` | Analysis engine: tempo, key, energy, beat grid | Apache-2.0 | https://github.com/ElMoorish/AI-DJ-Software |
| PyTorch, Beat This!, Demucs, librosa and others | Inside the analysis engine | BSD / MIT / ISC | see the engine's `requirements-release.txt` |
| FFmpeg 7.1 (with Rubber Band, LAME, mpg123), Mac | Audio decoding and MP3 encoding | GPL-2.0-or-later | https://ffmpeg.org/releases/ffmpeg-7.1.tar.xz, built by AI DJ's `scripts/build-ffmpeg-macos.sh` |
| FFmpeg 7.1 "essentials" build by gyan.dev, Windows | The same | GPL-3.0 | https://github.com/GyanD/codexffmpeg/releases/tag/7.1, one of the Windows builds https://ffmpeg.org/download.html points to; source: https://ffmpeg.org/releases/ffmpeg-7.1.tar.xz |
| yt-dlp | Downloads | Unlicense (bundles other parts, see its release) | https://github.com/yt-dlp/yt-dlp |
| Deno | JavaScript runtime yt-dlp needs for YouTube | MIT | https://github.com/denoland/deno |
| CPython (python-build-standalone) | Runs the pipeline | PSF-2.0 | https://github.com/astral-sh/python-build-standalone |
| mutagen | Reads and writes tags (`pipeline/lib`) | GPL-2.0-or-later | https://github.com/quodlibet/mutagen |
| Electron, React, better-sqlite3, music-metadata, axios | The app itself | MIT | see `package.json` |

FFmpeg's licence text is in the app at `Contents/Resources/tools/FFMPEG-LICENSE-GPLv2.txt` on a Mac and
`resources\tools\FFMPEG-LICENSE-GPLv3.txt` on Windows, with the exact build, and on Windows every
library in it, in `FFMPEG-BUILD.txt` beside it. All of these licences allow passing the programs on
unchanged. The versions of yt-dlp, Deno, Python and the Windows FFmpeg are pinned, with their
checksums, in `scripts/fetch-tools.sh`; each file comes from its project's own release page.
