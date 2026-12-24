#!/usr/bin/env python3
"""djui - DJ Tools for openDJ: one page in your browser to download, tag, file and clear out.

Runs only on this computer (127.0.0.1) and does nothing the commands do not do.
"""
import csv
import json
import os
import re
import secrets
import signal
import socket
import subprocess
import sys
import threading
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.realpath(__file__))
sys.path.insert(0, HERE)
import djconf  # noqa: E402
import djtag  # noqa: E402
import djmount  # noqa: E402

PORT = int(os.environ.get("DJUI_PORT") or djconf.PORT)
TOKEN = secrets.token_urlsafe(24)
PY = sys.executable or "/usr/bin/python3"
ENV = dict(os.environ, PATH=djconf.tool_path(),
           PYTHONIOENCODING="utf-8")
if djconf.PROFILE_SET:
    ENV["OPENDJ_CONFIG"] = djconf.OPENDJ_PROFILE  # openDJ's own commands then use the same profile


def run(args, timeout=3600):
    try:
        done = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=ENV, timeout=timeout,
                              **djconf.QUIET)
        return done.returncode, done.stdout.decode("utf-8", "replace")
    except subprocess.TimeoutExpired:
        return 1, "That took too long and was stopped."


def clean_folder(text):
    folder = os.path.abspath(os.path.expanduser((text or "").strip()))
    return folder if os.path.isdir(folder) else None


def read_plan(folder):
    path = os.path.join(folder, djtag.PLAN_NAME)
    if not os.path.exists(path):
        return []
    with open(path, newline="", encoding="utf-8-sig") as fh:
        return list(csv.DictReader(fh, delimiter="\t"))


def write_plan_genres(folder, genres):
    rows = read_plan(folder)
    for row in rows:
        if row.get("file") in genres and (row.get("genre") or "") != genres[row["file"]]:
            row["genre"] = genres[row["file"]]
            row["why"] = "you chose it" if genres[row["file"]] else ""
    with open(os.path.join(folder, djtag.PLAN_NAME), "w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh, delimiter="\t", lineterminator="\n")
        writer.writerow(djtag.PLAN_COLUMNS)
        for row in rows:
            writer.writerow([row.get(col, "") for col in djtag.PLAN_COLUMNS])


def month_args(body):
    month = (body.get("month") or "").strip()
    return ["--month", month] if month else []


def api_preview(body):
    folder = clean_folder(body.get("folder"))
    if not folder:
        return {"ok": False, "output": "That folder does not exist."}
    args = [PY, os.path.join(HERE, "djtag.py"), folder] + month_args(body)
    if body.get("lookup") is False:
        args.append("--no-lookup")
    code, out = run(args)
    return {"ok": code == 0, "output": out, "rows": read_plan(folder) if code == 0 else [], "folder": folder}


def api_apply(body):
    folder = clean_folder(body.get("folder"))
    if not folder:
        return {"ok": False, "output": "That folder does not exist."}
    genres = body.get("genres") or {}
    for name, genre in genres.items():
        if genre and not djtag.canon_genre(genre):
            return {"ok": False, "output": "\"%s\" is not one of the collection's genres." % genre}
    if not read_plan(folder):
        return {"ok": False, "output": "Press Preview first."}
    write_plan_genres(folder, genres)
    args = [PY, os.path.join(HERE, "djtag.py"), folder, "--no-lookup"] + month_args(body)
    args.append("--file" if body.get("action") == "file" else "--write")
    if body.get("action") == "file" and body.get("no_archive"):
        args.append("--no-archive")
    if body.get("action") != "file" and body.get("keep_names"):
        args.append("--no-rename")
    code, out = run(args)
    if body.get("action") == "file":
        out += month_list((body.get("month") or "").strip() or djtag.datetime.date.today().strftime("%B_%Y").lower())
    return {"ok": code == 0, "output": out}


def month_list(month):
    """Make sure openDJ has a smart list for this month tag. Returns a line for the output."""
    exe = djconf.OPENDJ_CLI if djconf.MONTH_LISTS else ""
    if not exe or not re.match(r"^[a-z]+_\d{4}$", month):
        return ""
    name = month.replace("_", " ").title()
    code, lists = run([exe, "lists"], timeout=30)
    if code != 0 or ("  %s (smart)" % name) in lists:
        return ""
    code, _made = run([exe, "list", "create", name, "--smart", "grouping:" + month, "--in", "Smart Lists"], timeout=30)
    return "\nMade the openDJ smart list \"%s\".\n" % name if code == 0 else ""


def api_pick(body):
    words = (body.get("words") or "").split()
    if not words:
        return {"ok": False, "output": "Type some words from the artist, title or folder."}
    args = [PY, os.path.join(HERE, "djpick.py")] + words + (["--copy"] if body.get("copy") else [])
    code, out = run(args)
    return {"ok": code == 0, "output": out}


def api_archive(_body):
    code, out = run([PY, os.path.join(HERE, "djtag.py"), "--archive"])
    return {"ok": code == 0, "output": out}


def api_cull(body):
    args = [PY, os.path.join(HERE, "djcull.py"), "--json"] + (["--go"] if body.get("go") else [])
    code, out = run(args)
    try:
        data = json.loads(out)
    except ValueError:
        return {"ok": False, "output": out or "The clear-out did not run.", "tracks": []}
    data["output"] = "\n".join(data.pop("lines", []))
    return data


PROMPTS = {"downloads": "Folder of downloaded tracks", "library": "The music folder openDJ opens",
           "backup": "Backup folder (a drive or network share)", "app": "Where openDJ is"}


def api_choose(body):
    what = body.get("what") if body.get("what") in PROMPTS else "downloads"
    kind = "file" if what == "app" else "folder"
    if djconf.IS_MAC:
        code, out = run(["/usr/bin/osascript", "-e",
                         'POSIX path of (choose %s with prompt "%s")' % (kind, PROMPTS[what])], timeout=600)
        return {"ok": code == 0, "folder": out.strip().rstrip("/") if code == 0 else ""}
    # Elsewhere: Python's own file dialog, in a process of its own so it cannot hang this one.
    ask = "askopenfilename" if kind == "file" else "askdirectory"
    script = ("import sys, tkinter, tkinter.filedialog as f; r = tkinter.Tk(); r.withdraw(); "
              "r.attributes('-topmost', True); sys.stdout.write(f.%s(title=sys.argv[1]) or '')" % ask)
    code, out = run([PY, "-c", script, PROMPTS[what]], timeout=600)
    picked = out.strip() if code == 0 else ""
    return {"ok": bool(picked), "folder": os.path.normpath(picked) if picked else ""}


def lines_of(items):
    return "\n".join("%s = %s" % (name, value) for name, value in items)


def api_settings_get(_body):
    """Everything the Settings panel shows. The Discogs token itself is never sent to the page."""
    return {"ok": True, "file": djtag.short(djconf.SETTINGS), "exists": os.path.exists(djconf.SETTINGS),
            "library": djtag.short(djconf.LIBRARY), "downloads": djtag.short(djconf.DOWNLOADS),
            "backup": djtag.short(djconf.BACKUP) if djconf.BACKUP else "",
            "connect": ", ".join(djconf.BACKUP_CONNECT), "unsorted": djconf.UNSORTED, "rejected": djconf.REJECTED,
            "opendj_app": djconf.get("opendj", "app", ""), "opendj_found": djtag.short(djconf.OPENDJ_APP),
            "opendj_profile": djconf.get("opendj", "profile", ""),
            "month_lists": djconf.MONTH_LISTS, "token_set": bool(djconf.DISCOGS_TOKEN),
            "port": djconf.PORT, "stars": djconf.CLEAR_OUT_STARS, "keep_free_gb": djconf.KEEP_FREE_GB,
            "auto_file": djconf.AUTO_FILE, "genres": lines_of(djconf.GENRES.items()),
            "aliases": lines_of(djconf.pairs("aliases")), "labels": lines_of(djconf.pairs("labels")),
            "problems": djconf.problems(), "mac": djconf.IS_MAC}


def parse_lines(text, what):
    """'name = value' lines -> list of pairs. Raises ValueError with a plain sentence."""
    found = []
    for raw in (text or "").replace("\r", "").split("\n"):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        name, sep, value = line.partition("=")
        name, value = name.strip(), value.strip()
        if not name or name[0] in "[#;" or "\t" in line:
            raise ValueError("%s: this line is not \"name = value\": %s" % (what, line[:60]))
        if what == "Genres":
            value = (value or name).strip("/")
            if value.startswith(("~", ".")) or ".." in value.split("/") or "\\" in value or ":" in value:
                raise ValueError("Genres: the folder for %s must be a plain folder name inside the library." % name)
        elif not sep or not value:
            raise ValueError("%s: this line needs \"name = genre\": %s" % (what, line[:60]))
        found.append((name, value))
    return found


def api_settings_save(body):
    """Check the Settings panel's values, write settings.ini, and start again with them."""
    if not JOB["done"]:
        return {"ok": False, "output": "A download is running. Save the settings when it has finished."}

    def text(key, default=""):
        return str(body.get(key) if body.get(key) is not None else default).strip().replace("\n", " ")

    def full(path):
        return os.path.abspath(os.path.expanduser(path))

    library, downloads, backup = text("library"), text("downloads"), text("backup")
    if not library or not downloads:
        return {"ok": False, "output": "Set the library folder and the downloads folder."}
    lib, down, back = full(library), full(downloads), (full(backup) if backup else "")
    if djconf.inside(down, lib):
        return {"ok": False, "output": "The downloads folder must not be inside the library folder."}
    if back and (djconf.inside(back, lib) or djconf.inside(lib, back)):
        return {"ok": False, "output": "The backup folder and the library folder must not be inside each other."}
    connect = [a.strip() for a in text("connect").split(",") if a.strip()]
    for address in connect:
        if not djmount.ADDRESS_RE.match(address):
            return {"ok": False, "output": "The share address should look like smb://name@host/share"}
    try:
        port = int(text("port", djconf.PORT))
        stars = int(text("stars", djconf.CLEAR_OUT_STARS))
        keep = int(text("keep_free_gb", djconf.KEEP_FREE_GB))
        genres = parse_lines(body.get("genres"), "Genres")
        aliases = parse_lines(body.get("aliases"), "Other names")
        labels = parse_lines(body.get("labels"), "Labels")
    except ValueError as exc:
        message = str(exc)
        return {"ok": False, "output": message if ":" in message else "Port, stars and free space must be whole numbers."}
    if not 1024 <= port <= 65535 or not 1 <= stars <= 4 or keep < 0:
        return {"ok": False, "output": "Port must be 1024 to 65535, stars 1 to 4."}
    if not genres:
        return {"ok": False, "output": "Give at least one genre."}
    if len(set(djtag.norm(name) for name, _folder in genres)) != len(genres):
        return {"ok": False, "output": "Two genres have the same name."}
    app = text("opendj_app")
    if app and not djconf.opendj_cli(full(app)):
        return {"ok": False, "output": "openDJ was not found at %s." % app}
    token = "".join(text("token").split()) or djconf.DISCOGS_TOKEN
    if body.get("clear_token"):
        token = ""
    try:
        os.makedirs(lib, exist_ok=True)
        os.makedirs(down, exist_ok=True)
    except OSError as exc:
        return {"ok": False, "output": "Could not make the folder: %s" % exc}

    def yes(key, default):
        return "yes" if body.get(key, default) else "no"
    out = ["# DJ Tools settings. Change them with the Settings button in the app.", "",
           "[folders]", "library = " + library, "downloads = " + downloads, "backup = " + backup,
           "unsorted = " + (text("unsorted") or "Unsorted"), "rejected = " + (text("rejected") or "_Rejected"), "",
           "[backup]", "connect = " + ", ".join(connect), "",
           "[opendj]", "app = " + app, "profile = " + text("opendj_profile"),
           "month_lists = " + yes("month_lists", True), "",
           "[keys]", "discogs_token = " + token, "",
           "[app]", "port = %d" % port, "clear_out_stars = %d" % stars, "keep_free_gb = %d" % keep,
           "file_after_download = " + yes("auto_file", True), "",
           "[genres]"] + ["%s = %s" % pair for pair in genres] + ["", "[aliases]"] + \
          ["%s = %s" % pair for pair in aliases] + ["", "[labels]"] + ["%s = %s" % pair for pair in labels] + [""]
    try:
        os.makedirs(os.path.dirname(os.path.abspath(djconf.SETTINGS)), exist_ok=True)
        part = djconf.SETTINGS + ".part"
        with open(os.open(part, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as fh:
            fh.write("\n".join(out))
        os.replace(part, djconf.SETTINGS)
    except OSError as exc:
        return {"ok": False, "output": "Could not save the settings: %s" % exc}

    def again():
        os.environ["DJUI_NO_BROWSER"] = "1"
        if djconf.IS_WIN:
            # Windows cannot swap the program in place: free the port, start a new copy, leave.
            if os.environ.get("DJUI_RESTART_EXIT"):
                # An app that runs this as its helper starts the new copy itself, so it can stop it too.
                # Before the port is closed: that ends the main thread, which would leave with another code.
                os._exit(int(os.environ["DJUI_RESTART_EXIT"]))
            if SERVER:
                SERVER[0].server_close()
            subprocess.Popen([sys.executable] + [a for a in sys.argv if a != "--window"], env=os.environ)
            os._exit(0)
        os.execv(sys.executable, [sys.executable, "-u"] + sys.argv)
    threading.Timer(0.4, again).start()
    return {"ok": True, "output": "Settings saved.", "port_changed": port != PORT, "port": port}


def open_path(path):
    """Open a folder or start an app the way a double-click would. Returns (code, message)."""
    if djconf.IS_WIN:
        try:
            os.startfile(path)  # noqa: only on Windows
            return 0, ""
        except OSError as exc:
            return 1, "Could not open %s: %s" % (path, exc)
    return run(["/usr/bin/open" if djconf.IS_MAC else "xdg-open", path], timeout=60)


def api_open(body):
    if body.get("which") == "folder":
        code, out = open_path(djtag.LIBRARY)
        return {"ok": code == 0, "output": out or "Opened %s." % djtag.short(djtag.LIBRARY)}
    if not djconf.OPENDJ_APP:
        return {"ok": False, "output": "Could not find openDJ. Set where it is in Settings."}
    code, out = open_path(djconf.OPENDJ_APP)
    return {"ok": code == 0, "output": out or "Opening openDJ."}


JOB = {"lines": [], "done": True, "ok": True, "proc": None, "item": 1, "total": 1, "pct": 0.0,
       "title": "", "saved": 0, "started": False}
ITEM_RE = re.compile(r"Downloading item (\d+) of (\d+)")
PCT_RE = re.compile(r"^\[download\]\s+([\d.]+)%")
DEST_RE = re.compile(r"^\[download\] Destination: (.*)$")
SAVED_RE = re.compile(r"^\[ExtractAudio\] Destination: .*\.mp3$")
JOB_LOCK = threading.Lock()
SERVER = []  # the running web server, once started


def find_ytdlp():
    return djtag.find_tool("yt-dlp")


def download_worker(args, folder=None, month=None, no_archive=False):
    try:
        proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=ENV, **djconf.QUIET)
        JOB["proc"] = proc
        for raw in proc.stdout:
            for line in raw.decode("utf-8", "replace").replace("\r", "\n").split("\n"):
                line = line.rstrip()
                if not line:
                    continue
                m = ITEM_RE.search(line)
                if m:
                    JOB.update(item=int(m.group(1)), total=int(m.group(2)), pct=0.0)
                m = PCT_RE.match(line)
                if m:
                    JOB["pct"] = float(m.group(1))
                m = DEST_RE.match(line)
                if m:
                    JOB["title"] = re.sub(r"\s*\[[\w-]{11}\]\.\w+$", "", os.path.basename(m.group(1)))
                if SAVED_RE.match(line):
                    JOB["saved"] += 1
                with JOB_LOCK:
                    last = JOB["lines"][-1] if JOB["lines"] else ""
                    if line.startswith("[download]") and "%" in line and last.startswith("[download]") and "%" in last:
                        JOB["lines"][-1] = line
                    else:
                        JOB["lines"].append(line)
        JOB["ok"] = proc.wait() == 0
        if folder and djconf.AUTO_FILE and JOB["saved"] and not JOB.get("stopped"):
            # Straight into the library: find genres, tag, move, back up.
            JOB["phase"] = "Finding genres…"
            base = [PY, os.path.join(HERE, "djtag.py"), folder] + (["--month", month] if month else [])
            run(base)
            JOB["phase"] = "Filing into your library…"
            code, out = run(base + ["--file", "--no-lookup"] + (["--no-archive"] if no_archive else []))
            out += month_list(month or djtag.datetime.date.today().strftime("%B_%Y").lower())
            if djconf.opendj_running():
                out += "\nopenDJ is open: quit and reopen it to see the new tracks.\n"
            JOB["summary"], JOB["filed_ok"] = out, code == 0
            with JOB_LOCK:
                JOB["lines"].extend(line for line in out.split("\n") if line.strip())
    except Exception as exc:
        JOB["lines"].append("Could not run the downloader: %s" % exc)
        JOB["ok"] = False
    JOB["proc"] = None
    JOB["done"] = True


def api_download(body):
    url = (body.get("url") or "").strip()
    if not (url.startswith("https://") or url.startswith("http://")) or any(c.isspace() for c in url):
        return {"ok": False, "output": "Paste a web address that starts with https://"}
    folder = os.path.abspath(os.path.expanduser((body.get("folder") or "").strip() or djconf.DOWNLOADS))
    ytdlp = find_ytdlp()
    if not ytdlp:
        return {"ok": False, "output": "yt-dlp is not installed (brew install yt-dlp)."}
    if not JOB["done"]:
        return {"ok": False, "output": "A download is already running."}
    try:
        os.makedirs(folder, exist_ok=True)
        os.makedirs(djconf.DATA, exist_ok=True)
    except OSError as exc:
        return {"ok": False, "output": "Could not make the folder: %s" % exc}
    args = [ytdlp, "--no-colors", "--newline", "--ignore-errors", "--no-overwrites", "--yes-playlist",
            "-f", "bestaudio/best", "-x", "--audio-format", "mp3", "--audio-quality", "0",
            "--parse-metadata", "%(tags)s:%(meta_keywords)s", "--embed-metadata", "--embed-thumbnail", "--convert-thumbnails", "jpg",
            "--download-archive", os.path.join(djconf.DATA, "downloaded.txt"), "-P", folder, "-o", "%(title)s [%(id)s].%(ext)s", "--", url]
    JOB.update(lines=["Downloading into %s" % djtag.short(folder)], done=False, ok=True,
               item=1, total=1, pct=0.0, title="", saved=0, started=True, phase="", summary="", filed_ok=True,
               stopped=False)
    threading.Thread(target=download_worker, args=(args, folder, (body.get("month") or "").strip(),
                                                   bool(body.get("no_archive"))), daemon=True).start()
    return {"ok": True, "output": "Started.", "folder": folder}


def api_job(body):
    if body.get("stop") and JOB.get("proc"):
        JOB["stopped"] = True
        try:
            JOB["proc"].terminate()
        except Exception:
            pass
    with JOB_LOCK:
        lines = JOB["lines"][-40:]
    return {"ok": JOB["ok"], "done": JOB["done"], "output": "\n".join(lines), "item": JOB["item"],
            "total": JOB["total"], "pct": JOB["pct"], "title": JOB["title"], "saved": JOB["saved"],
            "started": JOB["started"], "phase": JOB.get("phase", ""), "summary": JOB.get("summary", ""),
            "filed_ok": JOB.get("filed_ok", True)}


def api_connect(_body):
    ok, message = djmount.connect()
    return {"ok": ok, "output": message}


def api_status(_body):
    count = sum(1 for rel in djtag.audio_files(djtag.LIBRARY) if not rel.lower().endswith(".lrc")) \
        if os.path.isdir(djtag.LIBRARY) else 0
    return {"ok": True, "library": djtag.short(djtag.LIBRARY), "tracks": count,
            "archive": djtag.ARCHIVE, "nas": bool(djtag.ARCHIVE) and os.path.isdir(djtag.ARCHIVE),
            "backup_set": bool(djtag.ARCHIVE), "can_connect": bool(djconf.BACKUP_CONNECT) and djconf.IS_MAC,
            "mac": djconf.IS_MAC,
            "downloads": djtag.short(djconf.DOWNLOADS), "stars": djconf.CLEAR_OUT_STARS,
            "auto_file": djconf.AUTO_FILE, "problems": djconf.problems(),
            "genres": list(djtag.GENRES), "month": djtag.datetime.date.today().strftime("%B_%Y").lower()}


API = {"preview": api_preview, "apply": api_apply, "pick": api_pick, "archive": api_archive,
       "choose": api_choose, "open": api_open, "status": api_status, "connect": api_connect,
       "download": api_download, "job": api_job, "cull": api_cull,
       "settings_get": api_settings_get, "settings_save": api_settings_save}

def page():
    with open(os.path.join(HERE, "djui_page.html"), encoding="utf-8") as fh:
        return fh.read().replace("__TOKEN__", TOKEN)


def cover_of(folder, name):
    """(mime, bytes) of an MP3's embedded cover, or None."""
    folder = clean_folder(folder)
    if not folder or os.path.basename(name) != name or not name.lower().endswith(".mp3"):
        return None
    path = os.path.join(folder, name)
    if not os.path.isfile(path):
        return None
    try:
        cover = djtag.Track(path).cover
    except Exception:
        return None
    if cover is None:
        return None
    mime = cover.mime if cover.mime in ("image/jpeg", "image/png") else "image/jpeg"
    return mime, bytes(cover.data)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        path = os.environ.get("DJUI_LOG")  # set this to a file path to record every request
        if path:
            with open(path, "a", encoding="utf-8") as fh:
                fh.write("%s %s\n" % (self.headers.get("User-Agent", "-")[:60], fmt % args))

    def local(self):
        host = (self.headers.get("Host") or "").split(":")[0]
        return host in ("127.0.0.1", "localhost")

    def send(self, code, body, kind):
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        route, _, query = self.path.partition("?")
        if self.local() and route == "/cover":
            args = urllib.parse.parse_qs(query)
            got = None
            if secrets.compare_digest((args.get("t") or [""])[0], TOKEN):
                got = cover_of((args.get("folder") or [""])[0], (args.get("file") or [""])[0])
            return self.send(200, got[1], got[0]) if got else self.send(404, b"no cover", "text/plain")
        if not self.local() or route != "/":
            return self.send(404, b"not found", "text/plain")
        self.send(200, page().encode("utf-8"), "text/html; charset=utf-8")

    def do_POST(self):
        name = self.path[len("/api/"):] if self.path.startswith("/api/") else ""
        if not self.local() or name not in API or \
                not secrets.compare_digest(self.headers.get("X-DJ-Token") or "", TOKEN):
            return self.send(403, b'{"ok":false,"output":"Reload the page."}', "application/json")
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
            result = API[name](body if isinstance(body, dict) else {})
        except Exception as exc:
            result = {"ok": False, "output": "Something went wrong: %s" % exc}
        self.send(200, json.dumps(result).encode("utf-8"), "application/json")


def own_window(url):
    """Show the page in a window of its own with Microsoft Edge's app mode (Windows). None if it cannot."""
    places = [os.path.join(os.environ.get(var) or "", "Microsoft", "Edge", "Application", "msedge.exe")
              for var in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA") if os.environ.get(var)]
    edge = next((p for p in places if os.path.exists(p)), None)
    if not edge:
        return None
    profile = os.path.join(djconf.DATA, "window")  # its own profile, so the window is its own process
    try:
        os.makedirs(profile, exist_ok=True)
        return subprocess.Popen([edge, "--app=" + url, "--user-data-dir=" + profile, "--no-first-run",
                                 "--window-size=1320,940"])
    except OSError:
        return None


def main():
    if sys.stdout is None:  # started without a console (pythonw on Windows)
        sys.stdout = sys.stderr = open(os.devnull, "w")
    url = "http://127.0.0.1:%d/" % PORT
    try:
        server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    except OSError:
        with socket.socket() as probe:
            probe.settimeout(1)
            running = probe.connect_ex(("127.0.0.1", PORT)) == 0
        if running:
            print("DJ Tools is already running. Opening %s" % url, flush=True)
            if not os.environ.get("DJUI_NO_BROWSER"):
                webbrowser.open(url)
            return 0
        print("djui: port %d is not available." % PORT)
        return 1
    SERVER.append(server)

    def stop(_signum=None, _frame=None):
        # Closing the app window ends here: stop a running download too.
        proc = JOB.get("proc")
        if proc:
            try:
                proc.terminate()
            except Exception:
                pass
        os._exit(0)
    signal.signal(signal.SIGTERM, stop)
    print("DJ Tools is at %s  (Ctrl-C here to stop it)" % url, flush=True)
    window = own_window(url) if "--window" in sys.argv else None
    if window:
        # The page has a window of its own: DJ Tools stops when that window is closed.
        threading.Thread(target=lambda: (window.wait(), stop()), daemon=True).start()
    elif not os.environ.get("DJUI_NO_BROWSER"):
        threading.Timer(0.4, webbrowser.open, [url]).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
