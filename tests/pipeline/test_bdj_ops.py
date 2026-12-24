"""Drop and genre change on filed tracks, against a throwaway library, backup and Trash."""
import json
import os
import sys
import tempfile
import unittest

ROOT = tempfile.mkdtemp(prefix="bdj-test-")
LIB, BACKUP, TRASH = (os.path.join(ROOT, n) for n in ("lib", "backup", "trash"))
for folder in (LIB, BACKUP, TRASH):
    os.makedirs(folder)
with open(os.path.join(ROOT, "settings.ini"), "w", encoding="utf-8") as fh:
    fh.write("[folders]\nlibrary = %s\nbackup = %s\n[opendj]\nmonth_lists = no\n"
             "[genres]\nHouse = Dance/HOUSE\nTechno = Dance/TECHNO\n" % (LIB, BACKUP))
os.environ["DJTOOLS_SETTINGS"] = os.path.join(ROOT, "settings.ini")
os.environ["BDJ_TRASH"] = TRASH
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "pipeline"))

import bdj_ops  # noqa: E402
import djconf  # noqa: E402
import djtag  # noqa: E402
from mutagen.id3 import ID3, TCON, TIT2, TPE1, TXXX  # noqa: E402


def make_track(rel, genre="House", video="abcdefghijk", backup=True):
    """A tagged file in the library, and the same file in the backup."""
    made = []
    for root in [LIB] + ([BACKUP] if backup else []):
        path = os.path.join(root, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as fh:
            fh.write(b"\xff\xfb\x90\x00" * 2000)
        tags = ID3()
        tags.add(TPE1(encoding=3, text=["Some Artist"]))
        tags.add(TIT2(encoding=3, text=["Some Title"]))
        tags.add(TCON(encoding=3, text=[genre]))
        tags.add(TXXX(encoding=3, desc="purl", text=["https://www.youtube.com/watch?v=" + video]))
        tags.add(TXXX(encoding=3, desc="DJTAG", text=["names from Some Channel"]))
        tags.save(path)
        made.append(path)
    return made[0]


def read(name):
    with open(os.path.join(djconf.DATA, name), encoding="utf-8") as fh:
        return fh.read()


class DropTest(unittest.TestCase):
    def test_drop_trashes_file_moves_backup_copy_and_blocks_redownload(self):
        path = make_track("Dance/HOUSE/Some Artist - Drop Me.mp3", video="DROPME_0001")
        reply = bdj_ops.drop(path, 2, "Some Artist", "Drop Me")
        self.assertTrue(reply["ok"], reply)
        self.assertFalse(os.path.exists(path))
        self.assertFalse(os.path.exists(os.path.join(BACKUP, "Dance/HOUSE/Some Artist - Drop Me.mp3")))
        self.assertTrue(os.path.exists(os.path.join(BACKUP, "_Rejected/Dance/HOUSE/Some Artist - Drop Me.mp3")))
        trashed = [os.path.join(d, f) for d, _s, fs in os.walk(TRASH) for f in fs if f == "Some Artist - Drop Me.mp3"]
        self.assertEqual(len(trashed), 1)
        self.assertIn("youtube DROPME_0001", read("downloaded.txt").split("\n"))
        self.assertIn("Some Artist\tDrop Me\t" + os.path.normpath("Dance/HOUSE/Some Artist - Drop Me.mp3"), read("rejected.tsv"))

    def test_drop_in_two_steps_leaves_the_file_to_the_app(self):
        path = make_track("Dance/HOUSE/Some Artist - Bin Me.mp3", video="BINME__0001")
        lrc = os.path.splitext(path)[0] + ".lrc"
        with open(lrc, "w", encoding="utf-8") as fh:
            fh.write("la")
        copy = os.path.join(BACKUP, "Dance/HOUSE/Some Artist - Bin Me.mp3")
        started = bdj_ops.drop_start(path, 1, "Some Artist", "Bin Me")
        self.assertEqual(started["files"], [os.path.abspath(path), os.path.abspath(lrc)])
        self.assertTrue(os.path.exists(path) and os.path.exists(copy))       # nothing has moved yet
        self.assertIn("youtube BINME__0001", read("downloaded.txt").split("\n"))
        for name in started["files"]:
            os.remove(name)                                                 # what the Recycle Bin does
        self.assertTrue(bdj_ops.drop_finish(started["rel"])["ok"])
        self.assertFalse(os.path.exists(copy))
        self.assertTrue(os.path.exists(os.path.join(BACKUP, "_Rejected/Dance/HOUSE/Some Artist - Bin Me.mp3")))

    def test_drop_refuses_a_file_outside_the_library(self):
        outside = os.path.join(ROOT, "elsewhere.mp3")
        with open(outside, "wb") as fh:
            fh.write(b"x")
        self.assertFalse(bdj_ops.drop(outside)["ok"])
        self.assertTrue(os.path.exists(outside))
        self.assertFalse(bdj_ops.drop(os.path.join(LIB, "missing.mp3"))["ok"])

    def test_backup_work_waits_until_the_backup_is_connected(self):
        path = make_track("Dance/HOUSE/Some Artist - Later.mp3", video="LATER__0001")
        away = BACKUP + "-away"
        os.rename(BACKUP, away)
        try:
            self.assertTrue(bdj_ops.drop(path)["ok"])
            self.assertEqual(bdj_ops.load_pending(), [{"op": "reject", "rel": os.path.normpath("Dance/HOUSE/Some Artist - Later.mp3")}])
            self.assertEqual(bdj_ops.flush(), 0)
        finally:
            os.rename(away, BACKUP)
        self.assertEqual(bdj_ops.flush(), 1)
        self.assertEqual(bdj_ops.load_pending(), [])
        self.assertTrue(os.path.exists(os.path.join(BACKUP, "_Rejected/Dance/HOUSE/Some Artist - Later.mp3")))


class RegenreTest(unittest.TestCase):
    def test_regenre_retags_and_moves_in_library_and_backup(self):
        path = make_track("Dance/HOUSE/Some Artist - Move Me.mp3")
        reply = bdj_ops.regenre(path, "techno")
        self.assertTrue(reply["ok"], reply)
        new = os.path.join(LIB, "Dance", "TECHNO", "Some Artist - Move Me.mp3")   # the exact path, as the app lists it
        self.assertEqual(reply["path"], new)
        self.assertEqual(reply["genre"], "Techno")
        self.assertFalse(os.path.exists(path))
        self.assertEqual(str(ID3(new)["TCON"].text[0]), "Techno")
        in_backup = os.path.join(BACKUP, "Dance/TECHNO/Some Artist - Move Me.mp3")
        self.assertEqual(str(ID3(in_backup)["TCON"].text[0]), "Techno")
        self.assertFalse(os.path.exists(os.path.join(BACKUP, "Dance/HOUSE/Some Artist - Move Me.mp3")))
        self.assertEqual(os.path.getsize(new), os.path.getsize(in_backup))
        with open(djtag.LEARNED, encoding="utf-8") as fh:
            self.assertEqual(json.load(fh)["artist"]["some artist"], {"Techno": 1})

    def test_regenre_refuses_unknown_genre_and_never_overwrites(self):
        path = make_track("Dance/HOUSE/Some Artist - Stay.mp3", backup=False)
        self.assertFalse(bdj_ops.regenre(path, "polka")["ok"])
        taken = make_track("Dance/TECHNO/Some Artist - Stay.mp3", genre="Techno", backup=False)
        before = os.path.getsize(taken)
        self.assertFalse(bdj_ops.regenre(path, "Techno")["ok"])
        self.assertTrue(os.path.exists(path))
        self.assertEqual(os.path.getsize(taken), before)
        self.assertEqual(str(ID3(path)["TCON"].text[0]), "House")


if __name__ == "__main__":
    unittest.main()
