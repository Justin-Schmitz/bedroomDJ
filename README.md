# bedroomDJ

[![CI](https://github.com/Justin-Schmitz/bedroomDJ/actions/workflows/ci.yml/badge.svg)](https://github.com/Justin-Schmitz/bedroomDJ/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Justin-Schmitz/bedroomDJ)](https://github.com/Justin-Schmitz/bedroomDJ/releases/latest)
[![Licence](https://img.shields.io/badge/licence-Apache--2.0-blue)](LICENSE)

From a playlist link to an arranged, exported DJ set, on one screen. For DJs who know what they
are doing and want new music in, analysed and ready to mix without the busywork.

1. **Get** – paste a YouTube, YouTube Music or Spotify link and a tag (this month's by default).
   The tracks are downloaded, given a genre, tagged (the tag goes into Grouping and Comment),
   filed into the genre folders of your library and, if you use one, copied to your backup.
2. **Decide** – new tracks land under *New*. Click to hear one (it starts where the beat comes in),
   then keep it (K), drop it (D) or rate it (1–5). A dropped track goes to the Trash and is never
   downloaded again.
3. **Set** – pick a tag: *All tracks* orders everything in tempo groups, *Beat-matched* picks one
   tempo for a set of the length you give. Export as Rekordbox XML (with beat grid and cues), M3U or CSV.

Every track is analysed in the background: tempo, key, energy, beat grid, intro / drop / outro.

## Install

Download the disk image from the [latest release](https://github.com/Justin-Schmitz/bedroomDJ/releases/latest)
(Apple Silicon Macs), open it and drag bedroomDJ to Applications.

The first time, macOS holds the app back because it is not signed with an Apple Developer ID:
open **System Settings → Privacy & Security**, scroll down and press **Open Anyway**.

Nothing else to install. The downloader (yt-dlp), FFmpeg, Python and the analysis engine are all
inside the app, which is why it is about 1.3 GB.

## Good to know

- **First start:** four short screens, of which only the first asks something: where your backup is,
  if you have one. Skip them if you like; they are under **Help** whenever you want them.
- **Spotify links:** only the track names are read from Spotify (the playlist must be public; long
  playlists may be cut off at about 100 tracks). Each track is fetched from YouTube Music and
  skipped if no version of the same length is found.
- **Backup** is optional: a second copy of the library on another disk or a network share.
  Without one the app uses your library and downloads folders only.
- Only download music you have the right to.

## Where it comes from

The analysis engine and the set builder come from [AI DJ](https://github.com/ElMoorish/AI-DJ-Software)
by ElMoorish and contributors (Apache-2.0): bedroomDJ ships AI DJ's analysis engine as it is and
uses its set building, cue and export code, trimmed to this one job. The mixing decks, stems and
everything else AI DJ does are not here: for those, use AI DJ. Thank you to that project.

What else is inside the app, and under which licences: [THIRD_PARTY.md](THIRD_PARTY.md).

## Building it

Needs an Apple Silicon Mac with Node 22, Python 3.11, Xcode's command line tools and, for the
FFmpeg build, `brew install pkgconf rubberband lame mpg123`.

    npm ci
    npm run vendor         # once: fetch yt-dlp, deno and Python; build the engine and FFmpeg (about 20 min)
    npm run electron:dev   # run from source
    npm test               # unit tests (TypeScript and Python)
    npm run test:e2e       # the running app, in throwaway profiles and folders
    npm run typecheck
    npm run app            # build release/bedroomDJ-<version>-mac-arm64.dmg

- `src/` – the screen (React).
- `src-electron/` – the app: library database, analysis queue, set builder, export.
- `pipeline/` – download, tag, file, backup (Python, standard library plus the bundled mutagen).
- `scripts/` – what fetches and builds the parts in `vendor/` (not in the repository).

A release is made by pushing a tag `vX.Y.Z` that matches `version` in `package.json`: the
Release workflow tests, builds, smoke-tests the packed app and publishes the disk image.

The analysis engine listens on a fixed local port, which the AI DJ app also uses: only one of the
two can be open at a time.

## Licence

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
