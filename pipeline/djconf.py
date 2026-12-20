"""djconf - reads settings.ini, the one file where every folder and key is set.

settings.ini sits beside this file and is written by the Settings button in the
app (or by hand, from settings.example.ini). Anything left out falls back to
the defaults below. Also holds the few things that differ between macOS and Windows.
"""
import collections
import configparser
import os
import subprocess
import sys

IS_WIN = sys.platform.startswith("win")
IS_MAC = sys.platform == "darwin"
# On Windows, keep helper programs from flashing a black console window.
QUIET = {"creationflags": 0x08000000} if IS_WIN else {}

HERE = os.path.dirname(os.path.realpath(__file__))
SETTINGS = os.environ.get("DJTOOLS_SETTINGS") or os.path.join(HERE, "settings.ini")
# What the tools remember (learned genres, skip list, clear-out record) lives here.
DATA = os.path.join(os.path.dirname(os.path.abspath(SETTINGS)), "data")

_cp = configparser.ConfigParser(interpolation=None, delimiters=("=",), comment_prefixes=("#", ";"))
_cp.optionxform = str  # keep genre names as typed
_cp.read(SETTINGS, encoding="utf-8")


def get(section, key, default=""):
    try:
        value = _cp.get(section, key).strip()
    except (configparser.NoSectionError, configparser.NoOptionError):
        return default
    return value if value else default


def folder(section, key, default=""):
    value = get(section, key, default)
    return os.path.abspath(os.path.expanduser(value)) if value else ""


def number(section, key, default):
    try:
        return int(get(section, key, str(default)))
    except ValueError:
        return default


def pairs(section):
    return list(_cp.items(section)) if _cp.has_section(section) else []


# ---- folders ----------------------------------------------------------------
LIBRARY = folder("folders", "library", "~/Music/DJ")                   # the folder openDJ opens
DOWNLOADS = folder("folders", "downloads", "~/Downloads/DJ downloads")   # where downloads land first
BACKUP = folder("folders", "backup", "")                                # second copy; empty = no backup
UNSORTED = get("folders", "unsorted", "Unsorted")       # library subfolder for tracks with no genre
REJECTED = get("folders", "rejected", "_Rejected")      # backup subfolder for cleared-out tracks
# Share addresses to try in order, e.g. smb://user@nas.local/music ; empty = none
BACKUP_CONNECT = [a.strip() for a in get("backup", "connect", "").split(",") if a.strip()]

# ---- openDJ -----------------------------------------------------------------
PROFILE_SET = bool(get("opendj", "profile", ""))
if IS_WIN:
    # Assumed places on Windows; both can be set in Settings if openDJ keeps them elsewhere.
    _profile = os.path.join(os.environ.get("APPDATA") or os.path.expanduser("~"), "openDJ")
    _places = [os.path.join(os.environ.get(var) or "", sub, "openDJ.exe")
               for var in ("LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)")
               for sub in (os.path.join("Programs", "openDJ"), "openDJ") if os.environ.get(var)]
else:
    _profile = "~/Library/Application Support/openDJ"
    _places = ["/Applications/openDJ.app", os.path.expanduser("~/Applications/openDJ.app"),
               os.path.expanduser("~/Downloads/openDJ.app")]
OPENDJ_PROFILE = folder("opendj", "profile", os.environ.get("OPENDJ_CONFIG") or _profile)
_app = folder("opendj", "app", "")


def opendj_cli(app):
    """The openDJ program inside an app path (a .app on macOS, the .exe on Windows), '' if not there."""
    if not app:
        return ""
    inner = os.path.join(app, "Contents", "MacOS", "opendj")
    if os.path.exists(inner):
        return inner
    return app if os.path.isfile(app) and not IS_MAC else ""


OPENDJ_APP = next((a for a in [_app] + _places if opendj_cli(a)), "")
OPENDJ_CLI = opendj_cli(OPENDJ_APP)


def opendj_running():
    """True while the openDJ app itself is open."""
    try:
        if IS_WIN:
            out = subprocess.run(["tasklist", "/FO", "CSV", "/NH"], stdout=subprocess.PIPE, **QUIET,
                                 stderr=subprocess.DEVNULL, timeout=20).stdout.decode("utf-8", "replace").lower()
            return '"opendj.exe"' in out
        done = subprocess.run(["/usr/bin/pgrep", "-fx", r".*/openDJ\.app/Contents/MacOS/opendj"],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20)
        return done.returncode == 0
    except Exception:
        return False


def inside(child, parent):
    """True if child is parent or sits inside it (False for different drives)."""
    try:
        return os.path.commonpath([os.path.normcase(child), os.path.normcase(parent)]) == os.path.normcase(parent)
    except ValueError:
        return False


def tool_path():
    """PATH with the usual places for yt-dlp and ffmpeg added."""
    extra = [] if IS_WIN else ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
    return os.pathsep.join(extra + [os.environ.get("PATH", "")])
MONTH_LISTS = get("opendj", "month_lists", "yes").lower() in ("yes", "true", "1", "on")

# ---- behaviour --------------------------------------------------------------
DISCOGS_TOKEN = get("keys", "discogs_token", "")
PORT = number("app", "port", 8765)
CLEAR_OUT_STARS = max(1, min(4, number("app", "clear_out_stars", 3)))   # this many stars or fewer goes
KEEP_FREE_GB = number("app", "keep_free_gb", 10)
AUTO_FILE = get("app", "file_after_download", "yes").lower() in ("yes", "true", "1", "on")

# ---- genres -----------------------------------------------------------------
# Genre tag (written into the file) -> folder inside the library and the backup.
DEFAULT_GENRES = [
    "House", "Tech House", "Deep House", "Bass House", "Progressive House", "Melodic House & Techno",
    "Afro House", "Organic House", "Nu Disco", "Electro House", "Techno", "Hard Techno", "Trance",
    "Psytrance", "Drum & Bass", "Dubstep", "UK Garage", "Breaks", "Electronica", "Chill Out",
    "Hip Hop", "Pop", "Rock", "Reggae",
]
GENRES = collections.OrderedDict(
    (name.strip(), (where.strip() or name.strip()).strip("/")) for name, where in pairs("genres") if name.strip())
if not GENRES:
    GENRES = collections.OrderedDict((name, name) for name in DEFAULT_GENRES)

# Other names for a genre -> one of the genres above. A line here wins over the built-in ones.
DEFAULT_ALIASES = {
    "dnb": "Drum & Bass", "d and b": "Drum & Bass", "jungle": "Drum & Bass", "drum n bass": "Drum & Bass",
    "jungle drum n bass": "Drum & Bass",
    "garage": "UK Garage", "ukg": "UK Garage", "speed garage": "UK Garage",
    "psy": "Psytrance", "psy trance": "Psytrance", "goa trance": "Psytrance",
    "prog": "Progressive House", "progressive": "Progressive House", "tribal house": "Afro House",
    "melodic techno": "Melodic House & Techno", "melodic house": "Melodic House & Techno",
    "minimal": "Tech House", "minimal house": "Tech House", "minimal tech": "Tech House", "deep tech": "Tech House",
    "minimal techno": "Techno", "hard trance": "Trance", "progressive trance": "Trance",
    "big room": "Electro House", "electro": "Electro House", "disco": "Nu Disco", "disco house": "Nu Disco",
    "breakbeat": "Breaks", "chill": "Chill Out", "chillout": "Chill Out", "downtempo": "Chill Out",
    "ambient": "Chill Out", "hiphop": "Hip Hop", "rap": "Hip Hop", "rnb": "Hip Hop", "hip hop rap": "Hip Hop",
    "r and b soul": "Hip Hop", "dancehall": "Reggae", "alternative": "Rock",
}
USER_ALIASES = dict((name.strip(), target.strip()) for name, target in pairs("aliases") if name.strip())
ALIASES = dict(DEFAULT_ALIASES)
ALIASES.update(USER_ALIASES)

# Labels and YouTube channels that put out one sound -> genre.
DEFAULT_LABELS = {
    "solid grooves": "Tech House", "toolroom": "Tech House", "hot creations": "Tech House",
    "repopulate mars": "Tech House", "cuttin headz": "Tech House", "dirtybird": "Tech House",
    "moon harbour": "Tech House", "defected": "House", "glitterbox": "Nu Disco", "anjunadeep": "Deep House",
    "drumcode": "Techno", "afterlife": "Melodic House & Techno", "diynamic": "Melodic House & Techno",
    "hospital records": "Drum & Bass", "ram records": "Drum & Bass",
}
LABELS = dict(DEFAULT_LABELS)
LABELS.update((name.strip().lower(), target.strip()) for name, target in pairs("labels") if name.strip())


def problems():
    """Things in the settings that will stop the tools working, as plain sentences."""
    found = []
    if not os.path.exists(SETTINGS):
        found.append("Nothing is set up yet. Check the folders below and press Save.")
    if not os.path.isdir(LIBRARY):
        found.append("The library folder %s does not exist." % LIBRARY)
    if BACKUP and (inside(BACKUP, LIBRARY) or inside(LIBRARY, BACKUP)):
        found.append("The backup folder and the library folder must not be inside each other.")
    if inside(DOWNLOADS, LIBRARY):
        found.append("The downloads folder must not be inside the library folder.")
    if not OPENDJ_APP:
        found.append("openDJ was not found: set where it is in Settings.")
    return found
