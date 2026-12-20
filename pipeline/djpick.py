#!/usr/bin/env python3
"""djpick - copy tracks from the backup folder into the DJ library.

  djpick netsky iron heart          list the archive tracks whose folder or
                                    file name has all of these words
  djpick netsky iron heart --copy   copy them into the library, into the
                                    same genre folder
  djpick "drum & bass" --copy       a whole genre folder works the same way

Nothing in the backup is changed, and nothing in the library is ever replaced.
"""
import argparse
import os
import shutil
import sys

HERE = os.path.dirname(os.path.realpath(__file__))
sys.path.insert(0, HERE)

import djconf  # noqa: E402
import djtag  # noqa: E402

KEEP_FREE_GB = djconf.KEEP_FREE_GB   # never fill the disk past this
SHOW = 60           # lines listed before "... and N more"


def find(archive, words):
    """(relative path, size) of the archive tracks whose path has every word."""
    wanted = [djtag.norm(w) for w in words]
    hits = []
    for rel in djtag.audio_files(archive):
        if rel.lower().endswith(".lrc") or rel.replace(os.sep, "/").startswith(djconf.REJECTED + "/"):
            continue
        text = djtag.norm(rel)
        if all(w in text for w in wanted):
            try:
                hits.append((rel, os.path.getsize(os.path.join(archive, rel))))
            except OSError:
                pass
    return hits


def main(argv=None):
    ap = argparse.ArgumentParser(prog="djpick", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("words", nargs="+", help="words from the artist, title or folder")
    ap.add_argument("--copy", action="store_true", help="copy the matches into the library")
    ap.add_argument("--library", default=djtag.LIBRARY,
                    help="library folder (default %s)" % djtag.short(djtag.LIBRARY))
    ap.add_argument("--backup", "--nas", dest="nas", default=djtag.ARCHIVE,
                    help="backup folder (default %s)" % (djtag.ARCHIVE or "none"))
    args = ap.parse_args(argv)
    library = os.path.abspath(os.path.expanduser(args.library))
    archive = os.path.abspath(os.path.expanduser(args.nas)) if args.nas else ""
    if not archive:
        print("djpick: no backup folder is set. Add one in Settings.")
        return 2
    if not any(djtag.norm(w) for w in args.words):
        print("djpick: give at least one word to look for.")
        return 2
    if not os.path.isdir(archive):
        print("djpick: the backup folder %s is not there (is the drive or share connected?)." % archive)
        return 2
    if not os.path.isdir(library):
        print("djpick: the library %s is not there." % djtag.short(library))
        return 2

    print("Looking through %s ..." % archive)
    hits = find(archive, args.words)
    if not hits:
        print("No tracks match: %s" % " ".join(args.words))
        return 1
    new = [(rel, size) for rel, size in hits if not os.path.exists(os.path.join(library, rel))]
    new_names = set(rel for rel, _size in new)
    for i, (rel, size) in enumerate(hits[:SHOW], 1):
        print("%-4d %6.1f MB  %s%s" % (i, size / 1e6, rel.replace(os.sep, "/"), "" if rel in new_names else "   (already in the library)"))
    if len(hits) > SHOW:
        print("... and %d more" % (len(hits) - SHOW))
    need = sum(size for _rel, size in new)
    print("\n%d tracks match, %d already in the library, %d to copy (%.2f GB)."
          % (len(hits), len(hits) - len(new), len(new), need / 1e9))
    if not args.copy:
        if new:
            print("Nothing was copied. To copy them, run the same command with --copy at the end.")
        return 0
    if not new:
        return 0
    free = shutil.disk_usage(library).free
    if need + KEEP_FREE_GB * 1e9 > free:
        print("djpick: that needs %.1f GB and the disk has %.1f GB free (%d GB is kept free). Nothing was copied."
              % (need / 1e9, free / 1e9, KEEP_FREE_GB))
        return 2
    copied = problems = 0
    for n, (rel, _size) in enumerate(new, 1):
        src, dest = os.path.join(archive, rel), os.path.join(library, rel)
        result = djtag.copy_checked(src, dest)
        if result == "copied":
            copied += 1
            lrc = os.path.splitext(src)[0] + ".lrc"
            if os.path.exists(lrc):
                djtag.copy_checked(lrc, os.path.splitext(dest)[0] + ".lrc")
            print("copied %d of %d  %s" % (n, len(new), rel))
        elif result != "there":
            problems += 1
            print("Problem: %s could not be copied (%s)." % (rel, result))
    print("\n%d copied into %s%s." % (copied, djtag.short(library), ", %d problems" % problems if problems else ""))
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
