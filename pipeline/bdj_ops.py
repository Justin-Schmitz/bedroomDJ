"""bdj_ops - what bedroomDJ does to a track that is already in the library.

  drop      the file goes to the Trash (on Windows the app itself moves it to the Recycle Bin,
            between drop_start and drop_finish), its backup copy moves into the backup's rejected
            folder, and it is remembered so a later playlist download skips it
  regenre   the genre tag is rewritten and the file moves to that genre's folder, in the
            library and in the backup

When the backup is not connected, its part of the work is written to
data/backup_pending.json and done by flush() the next time it is.
"""
import datetime
import json
import os
import re
import shutil
import subprocess

import djconf
import djtag
from mutagen.id3 import TCON

PENDING = os.path.join(djconf.DATA, "backup_pending.json")
REJECT_LOG = os.path.join(djconf.DATA, "rejected.tsv")
DOWNLOADED = os.path.join(djconf.DATA, "downloaded.txt")
ID_RE = re.compile(r"(?:v=|youtu\.be/|shorts/)([\w-]{11})")


def trash_root():
    return os.environ.get("BDJ_TRASH") or os.path.expanduser("~/.Trash")


def free_name(path):
    """path, or path with (2), (3)... before the extension if something is already there."""
    if not os.path.lexists(path):
        return path
    stem, ext = os.path.splitext(path)
    n = 2
    while os.path.lexists("%s (%d)%s" % (stem, n, ext)):
        n += 1
    return "%s (%d)%s" % (stem, n, ext)


def move(src, dest):
    """Move src to dest without ever replacing a file. Returns where it went."""
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    dest = free_name(dest)
    try:
        os.rename(src, dest)
    except OSError:
        shutil.move(src, dest)
    return dest


def with_lrc(path):
    return os.path.splitext(path)[0] + ".lrc"


def backup_connected():
    return bool(djtag.ARCHIVE) and os.path.isdir(djtag.ARCHIVE)


def load_pending():
    try:
        with open(PENDING, encoding="utf-8") as fh:
            return [item for item in json.load(fh) if isinstance(item, dict)]
    except Exception:
        return []


def save_pending(items):
    os.makedirs(djconf.DATA, exist_ok=True)
    if items:
        with open(PENDING, "w", encoding="utf-8") as fh:
            json.dump(items, fh, ensure_ascii=False, indent=1)
    elif os.path.exists(PENDING):
        os.remove(PENDING)


def library_rel(path):
    """The path relative to the library, or None if it is not a file inside it."""
    path = os.path.abspath(path or "")
    if not os.path.isfile(path) or not djconf.inside(path, djtag.LIBRARY) or path == djtag.LIBRARY:
        return None
    return os.path.relpath(path, djtag.LIBRARY)


def set_genre(path, genre):
    tags = djtag.Track(path)
    tags.tags.setall("TCON", [TCON(encoding=3, text=[genre])])
    tags.tags.save(path, v2_version=tags.version)


def backup_do(item):
    """Do one piece of backup work. 'done', 'absent' (nothing there to do) or an error text."""
    archive = djtag.ARCHIVE
    src = os.path.join(archive, item["rel"])
    if not os.path.exists(src):
        return "absent"
    try:
        if item["op"] == "reject":
            move(src, os.path.join(archive, djconf.REJECTED, item["rel"]))
            if os.path.exists(with_lrc(src)):
                move(with_lrc(src), os.path.join(archive, djconf.REJECTED, with_lrc(item["rel"])))
        else:
            dest = os.path.join(archive, item["to"])
            if os.path.exists(dest):
                return "a file of that name is already in %s" % os.path.dirname(dest)
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            os.rename(src, dest)
            if os.path.exists(with_lrc(src)) and not os.path.exists(with_lrc(dest)):
                os.rename(with_lrc(src), with_lrc(dest))
            set_genre(dest, item["genre"])
        return "done"
    except OSError as exc:
        return str(exc)


def backup_step(item, problems):
    """Do the backup work now if it is connected, else leave it for flush()."""
    if not djtag.ARCHIVE:
        return
    if not backup_connected():
        save_pending(load_pending() + [item])
        return
    result = backup_do(item)
    if result not in ("done", "absent"):
        problems.append("Backup: %s" % result)
        save_pending(load_pending() + [item])


def flush():
    """Do the backup work left over from when it was not connected. Returns how many were done."""
    if not backup_connected():
        return 0
    done, still = 0, []
    for item in load_pending():
        result = backup_do(item)
        if result == "done":
            done += 1
        elif result != "absent":
            still.append(item)
    save_pending(still)
    return done


def remember(path, rel, stars, artist, title):
    """Note the track so the downloader skips it from now on, and log the drop."""
    os.makedirs(djconf.DATA, exist_ok=True)
    url = ""
    try:
        url = djtag.Track(path).url
    except Exception:
        pass
    found = ID_RE.search(url or "")
    if found:
        line = "youtube %s" % found.group(1)
        have = ""
        if os.path.exists(DOWNLOADED):
            with open(DOWNLOADED, encoding="utf-8") as fh:
                have = fh.read()
        if line not in have.split("\n"):
            with open(DOWNLOADED, "a", encoding="utf-8") as fh:
                fh.write(("" if not have or have.endswith("\n") else "\n") + line + "\n")
    new = not os.path.exists(REJECT_LOG)
    with open(REJECT_LOG, "a", encoding="utf-8") as fh:
        if new:
            fh.write("date\tstars\tartist\ttitle\tfile\taddress\n")
        fh.write("\t".join([datetime.date.today().isoformat(), str(stars), artist, title, rel, url]).replace("\n", " ") + "\n")


def drop_start(path, stars=0, artist="", title=""):
    """Remember the drop; returns the files that now have to go: the track, then its lyrics if any."""
    rel = library_rel(path)
    if rel is None:
        return {"ok": False, "output": "That file is not in the library."}
    path = os.path.abspath(path)
    remember(path, rel, stars, artist, title)
    return {"ok": True, "rel": rel, "files": [p for p in (path, with_lrc(path)) if os.path.exists(p)]}


def drop_finish(rel):
    """The track has left the library: take it out of the backup too."""
    problems = []
    backup_step({"op": "reject", "rel": rel}, problems)
    return {"ok": not problems, "output": "\n".join(problems) or "Dropped."}


def drop(path, stars=0, artist="", title=""):
    started = drop_start(path, stars, artist, title)
    if not started["ok"]:
        return started
    rel = started["rel"]
    folder = os.path.join(trash_root(), "bedroomDJ dropped %s" % datetime.date.today().isoformat())
    for src, name in zip(started["files"], (rel, with_lrc(rel))):
        move(src, os.path.join(folder, name))
    return drop_finish(rel)


def regenre(path, genre):
    rel = library_rel(path)
    if rel is None:
        return {"ok": False, "output": "That file is not in the library."}
    genre = djtag.canon_genre(genre)
    if not genre:
        return {"ok": False, "output": "That is not one of the collection's genres."}
    path = os.path.abspath(path)
    # normpath: a genre folder is written "Dance/HOUSE", and the app knows files by their exact path.
    dest = os.path.normpath(os.path.join(djtag.LIBRARY, djtag.GENRES[genre], os.path.basename(path)))
    moving = os.path.normcase(dest) != os.path.normcase(path)
    if moving and os.path.exists(dest):
        return {"ok": False, "output": "A file of that name is already in %s." % djtag.short(os.path.dirname(dest))}
    set_genre(path, genre)
    track = djtag.Track(path)
    track.genre_new = genre
    learned = djtag.load_learned()
    djtag.learn(learned, track)
    os.makedirs(djconf.DATA, exist_ok=True)
    with open(djtag.LEARNED, "w", encoding="utf-8") as fh:
        json.dump(learned, fh, ensure_ascii=False, indent=1, sort_keys=True)
    problems = []
    if moving:
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        os.rename(path, dest)
        if os.path.exists(with_lrc(path)) and not os.path.exists(with_lrc(dest)):
            os.rename(with_lrc(path), with_lrc(dest))
    # The backup copy still has the old tag: move it (if the folder changed) and tag it the same.
    backup_step({"op": "move", "rel": rel, "to": os.path.relpath(dest, djtag.LIBRARY), "genre": genre}, problems)
    return {"ok": True, "path": dest, "genre": genre, "output": "\n".join(problems)}


def dropped(body):
    return body.get("path"), int(body.get("stars") or 0), str(body.get("artist") or ""), str(body.get("title") or "")


def api_drop(body):
    return drop(*dropped(body))


def api_drop_start(body):
    return drop_start(*dropped(body))


def api_drop_finish(body):
    return drop_finish(str(body.get("rel") or ""))


def api_job(body):
    """The pipeline's job report. Stopping on Windows also stops what the downloader started:
    there a stopped program's children run on."""
    import djui
    proc = djui.JOB.get("proc")
    if djconf.IS_WIN and body.get("stop") and proc:
        djui.JOB["stopped"] = True
        subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, **djconf.QUIET)
    return djui.api_job(body)


def api_regenre(body):
    return regenre(body.get("path"), body.get("genre") or "")


def api_flush(_body):
    return {"ok": True, "done": flush(), "waiting": len(load_pending())}


def api_download(body):
    """The pipeline's download, plus Spotify links: those go track by track through bdj_spotify."""
    import threading
    import bdj_spotify
    import djui
    url = (body.get("url") or "").strip()
    if not bdj_spotify.is_link(url):
        return djui.api_download(body)
    ytdlp = djui.find_ytdlp()
    if not ytdlp:
        return {"ok": False, "output": "yt-dlp is not installed (brew install yt-dlp)."}
    if not djui.JOB["done"]:
        return {"ok": False, "output": "A download is already running."}
    try:
        tracks = bdj_spotify.tracks_of(url)
    except ValueError as exc:
        return {"ok": False, "output": str(exc)}
    folder = os.path.abspath(os.path.expanduser(djconf.DOWNLOADS))
    try:
        os.makedirs(folder, exist_ok=True)
        os.makedirs(djconf.DATA, exist_ok=True)
        listing = os.path.join(djconf.DATA, "spotify_job.json")
        with open(listing, "w", encoding="utf-8") as fh:
            json.dump(tracks, fh)
    except OSError as exc:
        return {"ok": False, "output": "Could not make the folder: %s" % exc}
    # The same yt-dlp options as the pipeline's own download, one YouTube Music search per track.
    args = [djui.PY, os.path.join(os.path.dirname(os.path.abspath(__file__)), "bdj_spotify.py"), listing,
            ytdlp, "--no-colors", "--newline", "--ignore-errors", "--no-overwrites", "--no-warnings",
            "-f", "bestaudio/best", "-x", "--audio-format", "mp3", "--audio-quality", "0",
            "--parse-metadata", "%(tags)s:%(meta_keywords)s", "--embed-metadata", "--embed-thumbnail", "--convert-thumbnails", "jpg",
            "--download-archive", os.path.join(djconf.DATA, "downloaded.txt"), "-P", folder, "-o", "%(title)s [%(id)s].%(ext)s"]
    djui.JOB.update(lines=["Spotify lists %d. Fetching each from YouTube Music." % len(tracks)], done=False, ok=True,
                    item=1, total=len(tracks), pct=0.0, title="", saved=0, started=True, phase="", summary="", filed_ok=True,
                    stopped=False)
    threading.Thread(target=djui.download_worker, args=(args, folder, (body.get("month") or "").strip(), False), daemon=True).start()
    return {"ok": True, "output": "Started.", "folder": folder}
