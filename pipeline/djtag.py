#!/usr/bin/env python3
"""djtag - tag a folder of downloaded MP3s with a genre and a month, tidy the
YouTube leftovers, and (optionally) file the tracks into the DJ library.

  djtag FOLDER                       show what would change, write nothing
  djtag FOLDER --genre "tech house"  same, with one genre for every track
  djtag FOLDER --write               write the tags and rename the files
  djtag FOLDER --file                write, then move into the library by genre
                                     and copy to the backup folder
  djtag --archive                    copy anything in the library that the backup
                                     does not have yet

Per-track genres: the first run saves FOLDER/djtag_plan.tsv. Edit its "genre"
column, then run again with --write.
"""
import argparse
import collections
import csv
import datetime
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.realpath(__file__))
sys.path.insert(0, HERE)
import djconf  # noqa: E402

# The tag library sits in ./lib (install.sh puts it there) or beside the settings file.
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(djconf.SETTINGS)), "lib"))
sys.path.insert(0, os.path.join(HERE, "lib"))

from mutagen.id3 import ID3, ID3NoHeaderError, APIC, COMM, TCON, TDRC, TIT1, TIT2, TPE1, TPUB, TXXX  # noqa: E402

# Every folder, key and genre comes from settings.ini (see djconf.py).
LIBRARY = os.environ.get("DJTAG_LIBRARY") or djconf.LIBRARY     # the folder openDJ opens
ARCHIVE = os.environ.get("DJTAG_ARCHIVE") or djconf.BACKUP      # the backup copy; "" = none
AUDIO_EXT = (".mp3", ".m4a", ".flac", ".wav", ".aiff", ".aif", ".opus", ".ogg", ".wma")
GENRES = djconf.GENRES
ALIASES = djconf.ALIASES

UNSORTED = djconf.UNSORTED  # where a track with no genre is filed
PLAN_NAME = "djtag_plan.tsv"
PLAN_COLUMNS = ["file", "artist", "title", "genre", "why"]
JUNK_TXXX = ("description", "synopsis", "comment", "keywords")
LEARNED = os.path.join(djconf.DATA, "learned.json")
URL_RE = re.compile(r"^\s*https?://\S+\s*$")


def norm(text):
    return re.sub(r"[^a-z0-9]+", " ", text.lower().replace("&", " and ")).strip()


_BY_NORM = {}
for _name, _folder in GENRES.items():
    _BY_NORM[norm(_name)] = _name
    _BY_NORM.setdefault(norm(_folder.split("/")[-1]), _name)
# Your own aliases first, then the built-in ones; an alias may point at another alias.
_todo = [(a, n) for a, n in djconf.USER_ALIASES.items()] + \
        [(a, n) for a, n in djconf.DEFAULT_ALIASES.items() if a not in djconf.USER_ALIASES]
for _round in range(4):
    for _alias, _name in _todo:
        _target = _BY_NORM.get(norm(_name))
        if _target and norm(_alias) not in _BY_NORM:
            _BY_NORM[norm(_alias)] = _target


def canon_genre(text):
    """The collection's spelling of a genre, or None if it is not one of ours."""
    return _BY_NORM.get(norm(text or ""))


def image_size(data):
    """(width, height) of a JPEG or PNG, or None."""
    if data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) >= 24:
        return struct.unpack(">II", data[16:24])
    if data[:2] != b"\xff\xd8":
        return None
    i = 2
    while i + 9 <= len(data):
        if data[i] != 0xFF:
            i += 1
            continue
        marker = data[i + 1]
        if marker == 0xFF:
            i += 1
            continue
        if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:
            i += 2
            continue
        seglen = struct.unpack(">H", data[i + 2:i + 4])[0]
        if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
            height, width = struct.unpack(">HH", data[i + 5:i + 9])
            return width, height
        i += 2 + seglen
    return None


# ---- working out the genre ------------------------------------------------
# Words that name a genre outright, wherever YouTube shows them (video title,
# channel name, the uploader's tags and #hashtags).
_WORDS = [
    "tech house", "deep tech", "minimal house", "minimal tech", "bass house", "minimal",
    "melodic techno", "melodic house", "afro house", "progressive house", "organic house", "tribal house",
    "deep house", "drum and bass", "drum n bass", "dnb", "jungle", "uk garage", "ukg", "speed garage",
    "nu disco", "disco house", "psytrance", "psy trance", "goa trance", "hard trance", "trance",
    "hard techno", "techno", "dubstep", "breakbeat", "electro house", "big room", "electronica",
    "hip hop", "reggae", "dancehall", "electro swing", "hard house", "eurodance",
]
# (words, genre) for every phrase the settings give a genre for; longest first.
SPECIFIC = sorted(((w, canon_genre(w)) for w in _WORDS if canon_genre(w)), key=lambda pair: -len(pair[0]))
GENERIC = [(w, canon_genre(w)) for w in ("house", "disco") if canon_genre(w)]
# Labels and channels that put out one sound. What you choose yourself is
# remembered in data/learned.json and always wins over this list.
KNOWN_LABELS = dict((label, canon_genre(genre)) for label, genre in djconf.LABELS.items() if canon_genre(genre))


def outside_genre(name):
    """One of our genres for a genre name from iTunes or Discogs, or None."""
    return canon_genre(name)


YT_JUNK = re.compile(r"\s*[\(\[]\s*(?:official\s+)?(?:music\s+|lyrics?\s+)?"
                     r"(?:audio|video|visuali[sz]er|lyrics?|hd|hq|4k)\s*[\)\]]", re.I)


def words_in(text, pairs):
    """Count the genre words in a piece of text: Counter of genre, and the word that hit."""
    text = " %s " % norm(text)
    found, hit = collections.Counter(), {}
    for phrase, genre in pairs:
        for form in set((phrase, phrase.replace(" ", ""))):
            n = text.count(" %s " % form)
            if n:
                found[genre] += n
                hit.setdefault(genre, phrase)
                text = text.replace(" %s " % form, "  ")
    return found, hit


def first_artist(artist):
    return norm(re.split(r",|&| feat\.? | ft\.? | x | vs\.? ", artist, flags=re.I)[0])


def load_learned():
    try:
        with open(LEARNED, encoding="utf-8") as fh:
            data = json.load(fh)
    except Exception:
        data = {}
    data.setdefault("artist", {})
    data.setdefault("label", {})
    return data


def learn(learned, tr):
    """Remember the genre this track was given, by artist and by label or channel."""
    keys = [("artist", first_artist(tr.artist))]
    keys += [("label", norm(name)) for name in (tr.channel, tr.label or tr.desc_label) if name]
    for kind, key in keys:
        if key and not (kind == "label" and key == first_artist(tr.artist)):
            counts = learned[kind].setdefault(key, {})
            counts[tr.genre_new] = counts.get(tr.genre_new, 0) + 1


def learned_genre(learned, kind, key):
    counts = learned[kind].get(key) or {}
    best = max(counts, key=counts.get) if counts else None
    return best if best in GENRES else None


def guess_genre(tr, learned):
    """(genre, why) from what is already known, without going online. (None, '') if nothing."""
    genre = learned_genre(learned, "artist", first_artist(tr.artist))
    if genre:
        return genre, "you filed %s as %s before" % (clip(tr.artist, 24), genre)
    found, hit = words_in(tr.strong, SPECIFIC)
    if found:
        genre = found.most_common(1)[0][0]
        return genre, "YouTube says \"%s\"" % hit[genre]
    for name in (tr.channel, tr.label or tr.desc_label):
        genre = name and learned_genre(learned, "label", norm(name))
        if genre:
            return genre, "you filed %s as %s before" % (clip(name, 24), genre)
    for name in (tr.channel, tr.label or tr.desc_label):
        for label, genre in KNOWN_LABELS.items():
            if name and (" %s " % label) in (" %s " % norm(name)):
                return genre, "label %s" % clip(name, 28)
    found, hit = words_in(tr.desc, SPECIFIC)
    if found:
        genre = found.most_common(1)[0][0]
        return genre, "description says \"%s\"" % hit[genre]
    return None, ""


def youtube_words(url):
    """(tags and hashtags, description) for a YouTube address, ('', '') if it cannot be read."""
    exe = find_tool("yt-dlp")
    if not exe:
        return "", ""
    try:
        out = subprocess.run([exe, "--skip-download", "--no-warnings", "--no-playlist", "-J", "--", url],
                             stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=90, **djconf.QUIET).stdout
        info = json.loads(out.decode("utf-8", "replace"))
    except Exception:
        return "", ""
    desc = info.get("description") or ""
    return " | ".join(info.get("tags") or []), desc


def split_youtube(channel, title):
    """A plain YouTube upload has the channel as artist and 'Artist - Title' as title.
    Returns (artist, title, label)."""
    label = ""
    text = YT_JUNK.sub("", title.split(" | ")[0])
    m = re.search(r"\s*\[([^\]]+)\]\s*$", text)
    if m:
        if not re.search(r"\d", m.group(1)):
            label = m.group(1).strip()
        text = text[:m.start()]
    text = re.sub(r"\s+", " ", text).strip()
    artist = None
    m = re.match(r"^(.+?)\s+[“\"](.+?)[”\"]\s*(.*)$", text)
    if m:
        artist, text = m.group(1), ("%s %s" % (m.group(2), m.group(3))).strip()
    else:
        parts = re.split(r"\s+[-–—]\s+", text, maxsplit=1)
        if len(parts) == 2 and parts[0] and parts[1]:
            left, right = parts
            first = (norm(channel).split() or [""])[0]
            bare = norm(re.sub(r"\(.*?\)|\[.*?\]", " ", right)).split()  # a remixer in brackets is not the artist
            if first and first in bare and first not in norm(left).split():
                left, right = right, left  # "Title - Artist", the artist being the channel
            artist, text = left, right
        else:
            m = re.match(r"^([^:]{2,40}):\s+(.+)$", text)
            if m and norm(m.group(1)) and norm(m.group(1)) in norm(channel):
                artist, text = m.group(1), m.group(2)
    return (artist or channel).strip(), text.strip() or title, label


def parse_description(desc):
    """(label, year) from YouTube's auto-generated description, '' if absent."""
    label = year = ""
    m = re.search(r"^\s*℗\s*(.+?)\s*$", desc, re.M)
    if m:
        label = re.sub(r"^\d{4}\s+", "", m.group(1))
        label = re.split(r"\s+under\s+(?:exclusive\s+)?licen[sc]e", label, flags=re.I)[0]
        label = re.split(r",?\s+a division of\s+", label, flags=re.I)[0].strip(" .,")
    m = re.search(r"Released on:\s*(\d{4})-\d\d-\d\d", desc)
    if m:
        year = m.group(1)
    return label, year


def safe_filename(text):
    text = text.replace("/", "-").replace(":", " -")
    text = re.sub(r'[\\?*"<>|\x00-\x1f]', "", text)
    text = re.sub(r"\s+", " ", text).strip(" .")
    while len(text.encode("utf-8")) > 200:
        text = text[:-1]
    return text


def find_tool(name):
    for cand in (shutil.which(name), "/opt/homebrew/bin/" + name, "/usr/local/bin/" + name):
        if cand and os.path.exists(cand):
            return cand
    return None


def find_ffmpeg():
    return find_tool("ffmpeg")


def crop_square(data, ffmpeg):
    """Centre square of a wide picture, as JPEG bytes. None if it cannot be done."""
    if not ffmpeg:
        return None
    with tempfile.TemporaryDirectory() as tmp:
        src, dst = os.path.join(tmp, "in.img"), os.path.join(tmp, "out.jpg")
        with open(src, "wb") as fh:
            fh.write(data)
        run = subprocess.run([ffmpeg, "-v", "error", "-y", "-i", src, "-vf", "crop=ih:ih",
                              "-frames:v", "1", "-q:v", "2", dst],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if run.returncode != 0 or not os.path.exists(dst):
            return None
        with open(dst, "rb") as fh:
            out = fh.read()
    size = image_size(out)
    return out if size and size[0] == size[1] else None


def text_of(tags, frame_id):
    frame = tags.get(frame_id)
    return str(frame.text[0]).strip() if frame is not None and frame.text else ""


class Track(object):
    def __init__(self, path):
        self.path = path
        self.name = os.path.basename(path)
        try:
            self.tags = ID3(path)
        except ID3NoHeaderError:
            self.tags = ID3()
        self.version = 3 if self.tags.version[1] == 3 else 4
        t = self.tags
        self.artist = text_of(t, "TPE1")
        self.title = text_of(t, "TIT2")
        if not self.title:
            self.title = re.sub(r"\s*\[[\w-]{11}\]$", "", os.path.splitext(self.name)[0])
        self.genre = text_of(t, "TCON")
        self.grouping = text_of(t, "TIT1")
        comm = t.get("COMM::eng") or next((f for f in t.getall("COMM") if not f.desc), None)
        self.comment = str(comm.text[0]).strip() if comm is not None and comm.text else ""
        self.label = text_of(t, "TPUB")
        self.year = text_of(t, "TDRC")[:4]
        desc = ""
        for frame in t.getall("TXXX"):
            if frame.desc.lower() in ("description", "synopsis") and frame.text:
                desc = max(desc, str(frame.text[0]), key=len)
        self.desc_label, self.desc_year = parse_description(desc)
        purl = next((str(f.text[0]) for f in t.getall("TXXX") if f.desc.lower() == "purl" and f.text), "")
        self.from_youtube = "youtu" in purl or "youtu" in self.comment
        self.url = purl if "youtu" in purl else (self.comment if URL_RE.match(self.comment) else "")
        keywords = next((str(f.text[0]) for f in t.getall("TXXX") if f.desc.lower() == "keywords" and f.text), "")
        self.desc = desc
        self.has_words = bool(keywords or desc)
        self.channel = ""
        self.old_names = None
        marked = any(f.desc == "DJTAG" for f in t.getall("TXXX"))
        if self.from_youtube and not text_of(t, "TALB") and not marked and self.artist and text_of(t, "TIT2"):
            # A plain YouTube upload: the "artist" is the channel and the title holds both names.
            artist, title, label = split_youtube(self.artist, self.title)
            self.channel = self.artist
            if (artist, title) != (self.artist, self.title):
                self.old_names = (self.artist, self.title)
            if label and not self.label and not self.desc_label:
                self.desc_label = label
            self.strong = " | ".join([self.artist, self.title, keywords] + re.findall(r"#\w+", desc))
            self.artist, self.title = artist, title
        else:
            self.strong = " | ".join([keywords] + re.findall(r"#\w+", desc))
        self.cover = next((f for f in t.getall("APIC") if int(f.type) == 3), None) or \
            next(iter(t.getall("APIC")), None)
        self.cover_size = image_size(self.cover.data) if self.cover is not None else None
        self.genre_new = None
        self.why = ""

    def wide_cover(self):
        if not self.cover_size:
            return False
        width, height = self.cover_size
        return height > 0 and abs(width / float(height) - 16 / 9.0) < 0.02

    def new_name(self):
        if not self.artist or not self.title:
            return self.name
        artists = self.artist.split(", ")
        # YouTube sometimes lists every writer; keep the file name readable.
        artist = artists[0] if len(artists) > 3 else self.artist
        return safe_filename("%s - %s" % (artist, self.title)) + ".mp3"

    def new_comment(self, month):
        old = self.comment
        if not old or URL_RE.match(old) or old == month:
            return month
        if old.startswith(month + " | "):
            return old
        return "%s | %s" % (month, old)


def itunes_genre(artist, title):
    """What the iTunes catalogue calls this track's genre ('' if not found)."""
    first = re.split(r",|&| feat\.? | x ", artist)[0].strip()
    base = re.sub(r"\(.*?\)|\[.*?\]", "", title).strip()
    query = urllib.parse.urlencode({"term": "%s %s" % (first, base), "entity": "song", "limit": 10})
    try:
        with urllib.request.urlopen("https://itunes.apple.com/search?" + query, timeout=20) as resp:
            results = json.load(resp).get("results", [])
    except Exception:
        return ""
    found = collections.Counter()
    for item in results:
        if norm(first) in norm(item.get("artistName", "")) and \
                norm(item.get("trackName", "")).startswith(norm(base)[:12]):
            if item.get("primaryGenreName"):
                found[item["primaryGenreName"]] += 1
    return found.most_common(1)[0][0] if found else ""


def find_genres(todo, learned, online):
    """Fill in genre and why for tracks that have neither. Goes online only if allowed."""
    for tr in todo:
        tr.genre_new, tr.why = guess_genre(tr, learned)
    if not online:
        return
    need = [tr for tr in todo if not tr.genre_new and tr.url and not tr.has_words]
    if need:
        print("Reading the YouTube tags of %d tracks..." % len(need))
        import concurrent.futures
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            for tr, (tags, desc) in zip(need, pool.map(lambda t: youtube_words(t.url), need)):
                tr.strong += " | " + " | ".join([tags] + re.findall(r"#\w+", desc))
                tr.desc = desc
                tr.genre_new, tr.why = guess_genre(tr, learned)
    need = [tr for tr in todo if not tr.genre_new]
    if need:
        print("Asking iTunes about %d tracks (about %d s)..." % (len(need), len(need) * 3))
    token = discogs_token()
    if token and need:
        print("Asking Discogs about %d tracks..." % len(need))
        for tr in need:
            tr.genre_new, tr.why = discogs_genre(token, tr.artist, tr.title)
        need = [tr for tr in need if not tr.genre_new]
    for i, tr in enumerate(need):
        if i:
            time.sleep(3.1)
        said = "" if remixer_of(tr.title) else itunes_genre(tr.artist, tr.title)
        genre = outside_genre(said)
        if genre:
            tr.genre_new, tr.why = genre, "iTunes says %s" % said
            continue
        found, _hit = words_in(tr.strong, GENERIC)
        if found:
            tr.genre_new, tr.why = found.most_common(1)[0][0], "YouTube says \"%s\"" % _hit[found.most_common(1)[0][0]]
        else:
            tr.why = "iTunes only says %s" % said if said else "nothing found online"


def remixer_of(title):
    m = re.search(r"[\(\[]([^()\[\]]+?)\s+(?:remix|edit|rework|bootleg|flip|mix)[\)\]]", title, re.I)
    name = m.group(1).strip() if m else ""
    plain = ("extended", "original", "radio", "club", "dub", "vocal", "instrumental", "heat", "big")
    return "" if not name or norm(name).split()[-1] in plain else name


def discogs_token():
    return "".join(djconf.DISCOGS_TOKEN.split())


def discogs_search(token, **params):
    params.update(type="release", per_page=50)
    req = urllib.request.Request("https://api.discogs.com/database/search?" + urllib.parse.urlencode(params),
                                 headers={"User-Agent": "djtag/1.0", "Authorization": "Discogs token=" + token})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.load(resp).get("results", [])
    except Exception:
        return []
    finally:
        time.sleep(1.1)  # Discogs allows 60 questions a minute


def discogs_genre(token, artist, title):
    """(genre, why) from Discogs: this release if it is listed, else the artist's other releases."""
    names = [n.strip() for n in re.split(r",|&| feat\.? | ft\.? | x | vs\.? ", artist, flags=re.I) if n.strip()]
    first = norm(names[0]) if names else ""
    base = re.sub(r"\(.*?\)|\[.*?\]| ft\.? .*| feat\.? .*", "", title, flags=re.I).strip()
    if not first:
        return None, ""

    def tally(results, fine_only=False):
        found = collections.Counter()
        for item in results:
            who = norm(re.sub(r"\(\d+\)", "", item.get("title", "").split(" - ")[0]))
            if first not in who:
                continue
            words = list(item.get("style") or []) + ([] if fine_only else list(item.get("genre") or []))
            for word in words:
                genre = outside_genre(word)
                if genre:
                    found[genre] += 1
        if not found:
            return None
        top = found.most_common(2)
        # "House" is on almost every dance release; a narrower style that is nearly as common says more.
        if top[0][0] == "House" and len(top) > 1 and top[1][1] * 2 >= top[0][1]:
            return top[1][0]
        return top[0][0]

    remixer = remixer_of(title)
    if remixer:
        # A remix sounds like the remixer, not like the original release.
        names, first = [remixer], norm(remixer)
    else:
        genre = tally(discogs_search(token, q="%s %s" % (names[0], base)))
        if genre:
            return genre, "Discogs lists this release as %s" % genre
    genre = tally(discogs_search(token, artist=names[0]), fine_only=True)
    if genre:
        return genre, "Discogs: %s mostly makes %s" % (clip(names[0], 18), genre)
    return None, ""


def load_plan(folder):
    path = os.path.join(folder, PLAN_NAME)
    rows = {}
    if os.path.exists(path):
        with open(path, newline="", encoding="utf-8-sig") as fh:
            for row in csv.DictReader(fh, delimiter="\t"):
                if row.get("file"):
                    rows[row["file"]] = row
    return rows


def save_plan(folder, tracks, names=None):
    path = os.path.join(folder, PLAN_NAME)
    with open(path, "w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh, delimiter="\t", lineterminator="\n")
        writer.writerow(PLAN_COLUMNS)
        for tr in tracks:
            name = (names or {}).get(tr.name, tr.name)
            writer.writerow([name, tr.artist, tr.title, tr.genre_new or "", tr.why])


def clip(text, width):
    return text if len(text) <= width else text[:width - 1] + "…"


def apply_tags(tr, month, ffmpeg, log):
    """Write the planned tags into one file. Returns a list of short notes."""
    t, notes, before = tr.tags, [], len(log)

    def change(field, old, new):
        if old != new:
            log.append((tr.name, field, old, new))
            return True
        return False

    if tr.old_names:
        change("artist", tr.old_names[0], tr.artist)
        change("title", tr.old_names[1], tr.title)
        t.setall("TPE1", [TPE1(encoding=3, text=[tr.artist])])
        t.setall("TIT2", [TIT2(encoding=3, text=[tr.title])])
    if tr.channel and not any(f.desc == "DJTAG" for f in t.getall("TXXX")):
        # Marks the names as sorted out, so a title with a dash is never split twice.
        log.append((tr.name, "names checked", "", tr.channel))
        t.add(TXXX(encoding=3, desc="DJTAG", text=["names from " + tr.channel]))
    if tr.genre_new and change("genre", tr.genre, tr.genre_new):
        t.setall("TCON", [TCON(encoding=3, text=[tr.genre_new])])
    if change("grouping", tr.grouping, month):
        t.setall("TIT1", [TIT1(encoding=3, text=[month])])
    comment = tr.new_comment(month)
    extra_comments = [f for f in t.getall("COMM") if f.desc]
    if change("comment", tr.comment, comment) or extra_comments:
        if extra_comments and tr.comment == comment:
            log.append((tr.name, "removed extra comment", clip(str(extra_comments[0].text[0]), 80), ""))
        t.delall("COMM")
        t.add(COMM(encoding=3, lang="eng", desc="", text=[comment]))
    if not tr.label and tr.desc_label and change("label", "", tr.desc_label):
        t.setall("TPUB", [TPUB(encoding=3, text=[tr.desc_label])])
    if tr.desc_year and change("year", tr.year, tr.desc_year):
        t.setall("TDRC", [TDRC(encoding=3, text=[tr.desc_year])])
    if not text_of(t, "TIT2") and tr.title:
        log.append((tr.name, "title", "", tr.title))
        t.setall("TIT2", [TIT2(encoding=3, text=[tr.title])])
    for frame in list(t.getall("TXXX")):
        if frame.desc.lower() in JUNK_TXXX:
            log.append((tr.name, "removed " + frame.desc, clip(str(frame.text[0]).replace("\n", " "), 80), ""))
            t.delall("TXXX:" + frame.desc)
    if tr.from_youtube and tr.wide_cover():
        square = crop_square(tr.cover.data, ffmpeg)
        if square:
            size = image_size(square)
            log.append((tr.name, "cover", "%dx%d" % tr.cover_size, "%dx%d" % size))
            t.delall("APIC")
            t.add(APIC(encoding=0, mime="image/jpeg", type=3, desc="", data=square))
        else:
            notes.append("cover left wide (ffmpeg could not crop it)")
    if len(log) > before:
        t.save(tr.path, v2_version=tr.version)
    return notes


def rename_track(tr, log):
    """Rename to 'Artist - Title.mp3' (and any .lrc beside it). Returns the path in use."""
    new = tr.new_name()
    if new == tr.name:
        return tr.path
    folder = os.path.dirname(tr.path)
    target = os.path.join(folder, new)
    if os.path.exists(target) and not os.path.samefile(target, tr.path):
        log.append((tr.name, "rename skipped", "", "a file called %s is already there" % new))
        return tr.path
    os.rename(tr.path, target)
    log.append((tr.name, "renamed", tr.name, new))
    old_lrc = os.path.splitext(tr.path)[0] + ".lrc"
    new_lrc = os.path.splitext(target)[0] + ".lrc"
    if os.path.exists(old_lrc) and not os.path.exists(new_lrc):
        os.rename(old_lrc, new_lrc)
    return target


def short(path):
    """A path with the home folder written as ~."""
    home = os.path.expanduser("~")
    return "~" + path[len(home):] if path.startswith(home + os.sep) else path


def copy_checked(src, dest):
    """Copy src to dest, never replacing a file that is already there.

    Returns 'copied', 'there' (same size already there), 'differs' (a different
    file of that name is there, left alone) or 'failed'.
    """
    if os.path.exists(dest):
        return "there" if os.path.getsize(dest) == os.path.getsize(src) else "differs"
    part = dest + ".djtag-part"
    try:
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        shutil.copyfile(src, part)
        good = os.path.getsize(part) == os.path.getsize(src)
    except OSError:
        good = False
    if not good:
        try:
            os.remove(part)
        except OSError:
            pass
        return "failed"
    os.rename(part, dest)
    try:
        shutil.copystat(src, dest)
    except OSError:
        pass
    return "copied"


def audio_files(root):
    """Paths, relative to root, of the tracks (and their .lrc lyrics) under root."""
    found = []
    for folder, dirs, names in os.walk(root):
        dirs[:] = sorted(d for d in dirs if not d.startswith("."))
        for name in sorted(names):
            if not name.startswith(".") and name.lower().endswith(AUDIO_EXT + (".lrc",)):
                found.append(os.path.relpath(os.path.join(folder, name), root))
    return found


def archive_library(library, archive):
    """Copy every track in the library that the archive lacks. Returns an exit code."""
    if not os.path.isdir(library):
        print("djtag: the library %s is not there. Nothing was copied." % short(library))
        return 2
    if not archive or not os.path.isdir(archive):
        print("djtag: %s Nothing was copied." % ("the backup folder %s is not there (is the drive or share connected?)."
                                                  % archive if archive else "no backup folder is set (add one in Settings)."))
        return 2
    counts = collections.Counter()
    for rel in audio_files(library):
        result = copy_checked(os.path.join(library, rel), os.path.join(archive, rel))
        counts[result] += 1
        if result == "copied":
            print("copied   %s" % rel)
        elif result == "differs":
            print("Problem: %s is in the backup with a different size; left alone." % rel)
        elif result == "failed":
            print("Problem: %s could not be copied." % rel)
    print("\n%d copied to %s, %d were already there%s." % (
        counts["copied"], archive, counts["there"],
        ", %d problems" % (counts["differs"] + counts["failed"]) if counts["differs"] + counts["failed"] else ""))
    return 1 if counts["differs"] + counts["failed"] else 0


def file_track(path, genre, library, log):
    """Copy into the library's folder for this genre, check it, then remove the original.

    Returns the track's path in the library, or None if it was not filed.
    """
    name = os.path.basename(path)
    dest_dir = os.path.join(library, GENRES.get(genre, UNSORTED))
    dest = os.path.join(dest_dir, name)
    if os.path.exists(dest):
        log.append((name, "not filed", "", "already in %s" % dest_dir))
        return None
    os.makedirs(dest_dir, exist_ok=True)
    part = dest + ".djtag-part"
    shutil.copy2(path, part)
    if os.path.getsize(part) != os.path.getsize(path):
        os.remove(part)
        log.append((name, "not filed", "", "copy did not match, original kept"))
        return None
    os.rename(part, dest)
    os.remove(path)
    lrc = os.path.splitext(path)[0] + ".lrc"
    if os.path.exists(lrc) and not os.path.exists(os.path.splitext(dest)[0] + ".lrc"):
        shutil.move(lrc, os.path.splitext(dest)[0] + ".lrc")
    log.append((name, "filed", path, dest))
    return dest


def archive_track(dest, genre, archive, log):
    """Copy a filed track (and its .lrc) to the same genre folder in the archive."""
    name = os.path.basename(dest)
    target = os.path.join(archive, GENRES.get(genre, UNSORTED), name)
    result = copy_checked(dest, target)
    if result == "copied":
        log.append((name, "archived", dest, target))
        lrc = os.path.splitext(dest)[0] + ".lrc"
        if os.path.exists(lrc):
            copy_checked(lrc, os.path.splitext(target)[0] + ".lrc")
    elif result == "there":
        log.append((name, "already archived", "", target))
    elif result == "differs":
        log.append((name, "not archived", "", "a different file of that name is in %s" % os.path.dirname(target)))
    else:
        log.append((name, "not archived", "", "the copy to %s failed" % os.path.dirname(target)))
    return result in ("copied", "there")


def main(argv=None):
    ap = argparse.ArgumentParser(prog="djtag", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("folder", nargs="?", help="folder of downloaded MP3s")
    ap.add_argument("--genre", help="genre for every track that has none in the plan file")
    ap.add_argument("--month", help="month tag, default this month (for example december_2026)")
    ap.add_argument("--write", action="store_true", help="write the tags and rename the files")
    ap.add_argument("--file", action="store_true",
                    help="write, then move each track into the library by genre and copy it to the backup folder")
    ap.add_argument("--library", default=LIBRARY, help="library folder (default %s)" % short(LIBRARY))
    ap.add_argument("--backup", "--nas", dest="nas", default=ARCHIVE,
                    help="backup folder (default %s)" % (ARCHIVE or "none"))
    ap.add_argument("--no-archive", action="store_true", help="with --file: do not copy to the backup")
    ap.add_argument("--archive", action="store_true",
                    help="copy every track in the library that the backup does not have yet, then stop")
    ap.add_argument("--no-rename", action="store_true", help="keep the file names as they are")
    ap.add_argument("--no-lookup", action="store_true", help="do not go online to find a genre")
    ap.add_argument("--genres", action="store_true", help="list the genres and their folders, then stop")
    args = ap.parse_args(argv)

    if args.genres:
        for name, folder in GENRES.items():
            print("%-22s %s" % (name, folder))
        return 0
    args.library = os.path.abspath(os.path.expanduser(args.library))
    args.nas = os.path.abspath(os.path.expanduser(args.nas)) if args.nas else ""
    if args.archive:
        if args.folder:
            ap.error("--archive takes no folder: it copies the whole library to the backup")
        return archive_library(args.library, args.nas)
    if not args.folder:
        ap.error("give the folder to tag")
    folder = os.path.abspath(os.path.expanduser(args.folder))
    if not os.path.isdir(folder):
        print("djtag: %s is not a folder" % folder)
        return 2
    month = re.sub(r"\s+", "_", (args.month or datetime.date.today().strftime("%B_%Y")).strip().lower())
    if args.genre and not canon_genre(args.genre):
        print("djtag: \"%s\" is not one of the collection's genres. Use one of:\n  %s"
              % (args.genre, ", ".join(GENRES)))
        return 2
    write = args.write or args.file

    names = sorted(n for n in os.listdir(folder) if not n.startswith("."))
    mp3s = [n for n in names if n.lower().endswith(".mp3")]
    other = [n for n in names if n.lower().endswith((".m4a", ".flac", ".wav", ".aiff", ".aif", ".opus", ".ogg", ".webm"))]
    if not mp3s:
        print("djtag: no MP3 files in %s" % folder)
        return 2

    plan = load_plan(folder)
    tracks, bad = [], []
    for name in mp3s:
        try:
            tr = Track(os.path.join(folder, name))
        except Exception as exc:  # unreadable file: report it, carry on with the rest
            bad.append("%s (%s)" % (name, exc))
            continue
        row = plan.get(name, {})
        wanted = (row.get("genre") or "").strip() or (args.genre or "")
        if wanted:
            tr.genre_new = canon_genre(wanted)
            if not tr.genre_new:
                print("djtag: \"%s\" (for %s) is not one of the collection's genres. Use one of:\n  %s"
                      % (wanted, name, ", ".join(GENRES)))
                return 2
        else:
            tr.genre_new = canon_genre(tr.genre)  # already tagged on an earlier run
        tr.why = (row.get("why") or row.get("itunes_says") or "").strip()
        tracks.append(tr)

    learned = load_learned()
    if not write:
        find_genres([tr for tr in tracks if not tr.genre_new and (tr.why in ("", "-") or tr.why.startswith(("iTunes only", "nothing found")))], learned, not args.no_lookup)

    print("\n%s   month tag: %s" % (folder, month))
    print("%-3s %-52s %-21s %-30s %s" % ("#", "Artist - Title", "Genre", "Why", "Also"))
    for i, tr in enumerate(tracks, 1):
        also = []
        if tr.from_youtube and tr.wide_cover():
            also.append("square cover")
        if not tr.label and tr.desc_label:
            also.append("label " + clip(tr.desc_label, 22))
        if tr.desc_year and tr.desc_year != tr.year:
            also.append("year %s" % tr.desc_year)
        if not args.no_rename and tr.new_name() != tr.name:
            also.append("rename")
        if tr.old_names:
            also.append("names fixed")
        print("%-3d %-52s %-21s %-30s %s" % (i, clip("%s - %s" % (tr.artist or "?", tr.title), 52),
                                             tr.genre_new or "(none)", clip(tr.why or "", 30), ", ".join(also)))
    missing = [tr for tr in tracks if not tr.genre_new]
    print("\n%d tracks, %d without a genre." % (len(tracks), len(missing)))
    for line in bad:
        print("Could not read: %s" % line)
    if other:
        print("Skipped %d files that are not MP3 (djtag only tags MP3): %s" % (len(other), ", ".join(other[:5])))

    if not write:
        save_plan(folder, tracks)
        print("\nNothing was changed. To set genres per track, edit the genre column in\n  %s\n"
              "then run:  djtag \"%s\" --write" % (os.path.join(folder, PLAN_NAME), args.folder))
        return 0

    if args.file:
        if not os.path.isdir(args.library):
            print("\ndjtag: the library %s is not there. Nothing was changed." % short(args.library))
            return 2
    to_nas = bool(args.file and not args.no_archive and args.nas and os.path.isdir(args.nas))
    ffmpeg = find_ffmpeg()
    log, renamed, filed, archived, touched, problems = [], {}, 0, 0, 0, []
    quiet = ("rename skipped", "not filed", "not archived", "already archived")
    for tr in tracks:
        start = len(log)
        try:
            for note in apply_tags(tr, month, ffmpeg, log):
                problems.append("%s: %s" % (tr.name, note))
            if tr.genre_new:
                learn(learned, tr)
            path = tr.path if args.no_rename else rename_track(tr, log)
            renamed[tr.name] = os.path.basename(path)
            if args.file:
                dest = file_track(path, tr.genre_new, args.library, log)
                if dest:
                    filed += 1
                    if to_nas and archive_track(dest, tr.genre_new, args.nas, log):
                        archived += 1
        except Exception as exc:
            problems.append("%s: %s" % (tr.name, exc))
        if any(row[1] not in quiet for row in log[start:]):
            touched += 1
    save_plan(folder, tracks, renamed)
    try:
        os.makedirs(djconf.DATA, exist_ok=True)
        with open(LEARNED, "w", encoding="utf-8") as fh:
            json.dump(learned, fh, ensure_ascii=False, indent=1, sort_keys=True)
    except OSError:
        pass
    log_path = None
    if log:
        stamp, n = datetime.datetime.now().strftime("%Y%m%d_%H%M%S"), 1
        log_path = os.path.join(folder, "djtag_log_%s.tsv" % stamp)
        while os.path.exists(log_path):
            n += 1
            log_path = os.path.join(folder, "djtag_log_%s_%d.tsv" % (stamp, n))
        with open(log_path, "w", newline="", encoding="utf-8") as fh:
            writer = csv.writer(fh, delimiter="\t", lineterminator="\n")
            writer.writerow(["file", "what", "old", "new"])
            writer.writerows(log)
    for name, what, _old, new in log:
        if what in ("rename skipped", "not filed", "not archived"):
            problems.append("%s: %s, %s" % (name, what, new))
    print("\n%d of %d tracks changed (month tag %s)%s." % (
        touched, len(tracks), month, ", %d filed into %s" % (filed, short(args.library)) if args.file else ""))
    if to_nas:
        print("%d of those %d are now in the backup %s." % (archived, filed, args.nas))
    elif args.file and filed and not args.no_archive and args.nas:
        print("The backup %s is not connected, so nothing was copied there.\n"
              "When it is, run:  djtag --archive" % args.nas)
    if missing:
        print("%d tracks have no genre%s." % (len(missing), ": they are in the %s folder" % UNSORTED
                                               if args.file else " yet"))
    for line in problems:
        print("Problem: %s" % line)
    if log_path:
        print("Every change is listed in %s" % log_path)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
