"""Spotify links: read the track list, then fetch each track from YouTube Music.

Spotify's own audio is locked to its apps, so nothing is taken from Spotify but the names:
a public playlist, album or track page lists its tracks without a login. Each one is looked up
as a song on YouTube Music and accepted only if its length matches, so a wrong version is
skipped rather than filed.

Run as a script it is the "downloader" process of the pipeline's download job:
    bdj_spotify.py LIST.json YT-DLP [yt-dlp options...]
It prints the same progress lines as yt-dlp does for a playlist.
"""
import json
import re
import signal
import subprocess
import sys
import urllib.parse
import urllib.request

LINK_RE = re.compile(r"^https?://open\.spotify\.com/(?:intl-[a-z-]+/)?(playlist|album|track)/([A-Za-z0-9]+)")
DATA_RE = re.compile(r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', re.S)
AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15"
# A YouTube Music song this close in length to the Spotify track is taken to be the same version.
LENGTH_SLACK_S = 8
# yt-dlp's lines about the search itself: its item count would be taken for the job's progress.
NOISE_RE = re.compile(r"does not pass filter|^\[youtube:music:search_url\]|Downloading item \d+ of \d+|Downloading playlist:"
                      r"|no playlist thumbnails|Maximum number of downloads|Aborting remaining downloads|Finished downloading playlist"
                      r"|Encountered a video that is already in the archive")


def is_link(url):
    return bool(LINK_RE.match(url or ""))


def parse(html):
    """[{artist, title, seconds}] from a Spotify embed page."""
    m = DATA_RE.search(html)
    if not m:
        raise ValueError("Spotify's page had no track list.")
    try:
        entity = json.loads(m.group(1))["props"]["pageProps"]["state"]["data"]["entity"]
    except (ValueError, KeyError, TypeError):
        raise ValueError("Spotify's page had no track list.")
    rows = entity.get("trackList")
    if rows is None and entity.get("type") == "track":
        rows = [{"title": entity.get("name") or entity.get("title"),
                 "subtitle": ", ".join(a.get("name", "") for a in entity.get("artists") or []),
                 "duration": entity.get("duration")}]
    tracks = []
    for row in rows or []:
        title, artist = (row.get("title") or "").strip(), (row.get("subtitle") or "").replace("\u00a0", " ").strip()
        if title and row.get("entityType", "track") == "track":
            tracks.append({"artist": artist, "title": title, "seconds": int((row.get("duration") or 0) / 1000)})
    return tracks


def tracks_of(url):
    """The tracks a Spotify link lists. Raises ValueError with a sentence for the user."""
    m = LINK_RE.match(url)
    if not m:
        raise ValueError("That is not a Spotify playlist, album or track link.")
    req = urllib.request.Request("https://open.spotify.com/embed/%s/%s" % m.groups(), headers={"User-Agent": AGENT})
    try:
        with urllib.request.urlopen(req, timeout=20) as res:
            html = res.read().decode("utf-8", "replace")
    except OSError as exc:
        raise ValueError("Could not read the Spotify link (is the playlist public?): %s" % exc)
    tracks = parse(html)
    if not tracks:
        raise ValueError("Spotify lists no tracks for that link. A private playlist has to be made public first.")
    return tracks


def search_url(track):
    words = "%s %s" % (track["artist"], track["title"])
    return "https://music.youtube.com/search?q=%s#songs" % urllib.parse.quote(words)


def title_pattern(title):
    """A pattern the YouTube Music title has to contain: the track's own name, without what
    follows it in brackets or after a dash ("(feat. X)", "- Radio Edit"), case ignored."""
    core = re.split(r"\s+[-\u2013(\[]", title, maxsplit=1)[0].strip() or title.strip()
    words = re.findall(r"[^\W_]+", core, re.UNICODE)
    return "(?i)" + r"\W+".join(re.escape(w) for w in words) if words else ""


def match_args(track):
    """yt-dlp options that take the first search result that is this track, and nothing else.

    The length must match and the title must contain the track's name. --break-on-existing:
    once a result is one already downloaded (or dropped), stop, rather than fetch the next
    result, which is often a second upload of the same song.
    """
    tests = []
    if track["seconds"]:
        tests += ["duration>%d" % (track["seconds"] - LENGTH_SLACK_S), "duration<%d" % (track["seconds"] + LENGTH_SLACK_S)]
    pattern = title_pattern(track["title"])
    if pattern:
        tests.append("title~='%s'" % pattern.replace("'", "\\'"))
    args = ["--playlist-items", "1-5", "--max-downloads", "1", "--break-on-existing"]
    return args + (["--match-filter", " & ".join(tests)] if tests else [])


def main(argv):
    with open(argv[1], encoding="utf-8") as fh:
        tracks = json.load(fh)
    base = argv[2:]
    child = [None]

    def stop(_sig, _frame):
        if child[0]:
            child[0].terminate()
        sys.exit(1)
    signal.signal(signal.SIGTERM, stop)

    missed = []
    for n, track in enumerate(tracks, 1):
        name = "%s - %s" % (track["artist"], track["title"])
        print("[download] Downloading item %d of %d" % (n, len(tracks)), flush=True)
        child[0] = subprocess.Popen(base + match_args(track) + ["--", search_url(track)], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        got = have = False
        for raw in child[0].stdout:
            line = raw.decode("utf-8", "replace")
            if "already been recorded in the archive" in line or "already in the archive" in line:
                have = True         # downloaded before, or dropped: not fetched again
                continue
            # Results passed over (wrong length, or already downloaded) are not news.
            if NOISE_RE.search(line):
                continue
            got = got or "[ExtractAudio] Destination:" in line
            sys.stdout.write(line)
            sys.stdout.flush()
        child[0].wait()
        if have and not got:
            print("Already downloaded before: %s" % name, flush=True)
        elif not got:
            missed.append(name)
            print("Not found on YouTube Music: %s" % name, flush=True)
    if missed:
        print("%d of %d not found: %s" % (len(missed), len(tracks), "; ".join(missed)), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
