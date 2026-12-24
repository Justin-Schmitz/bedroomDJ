# pipeline

The download, tagging, filing and backup code, run by the app as a local server.

- `djui.py`, `djtag.py`, `djpick.py`, `djmount.py`, `djconf.py`: DJ Tools' own code, unchanged
  but for one line in `djui.py`: on Windows it leaves restarting after a settings change to the app.
- `bdj_server.py`: starts that server for the app (no browser page) and adds `bdj_ops`.
- `bdj_ops.py`: drop a track, change a filed track's genre, start a Spotify download.
- `bdj_spotify.py`: read a Spotify link's track list and fetch each track from YouTube Music.
- `lib/`: the mutagen tag library the scripts use.

The settings file and the remembered data (`learned.json`, `downloaded.txt`, `rejected.tsv`)
live in the app's data folder, not here.

In the app this runs with the Python, yt-dlp, FFmpeg and deno the app ships (`vendor/`, see
`scripts/fetch-tools.sh`); run from source without them, it uses the computer's own.
