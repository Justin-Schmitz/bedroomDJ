"""Tagging and filing a downloaded track, and the paths behind it, on temp folders (no network)."""
import os
import subprocess
import sys
import tempfile
import unittest

PIPELINE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "pipeline")
sys.path.insert(0, PIPELINE)
sys.path.insert(0, os.path.join(PIPELINE, "lib"))
from mutagen.id3 import ID3, TCON, TIT2, TPE1  # noqa: E402


def folders(**settings):
    root = os.path.realpath(tempfile.mkdtemp(prefix="bdj-filing-"))
    made = dict((name, os.path.join(root, name)) for name in ("lib", "down", "backup"))
    for path in made.values():
        os.makedirs(path)
    with open(os.path.join(root, "settings.ini"), "w", encoding="utf-8") as fh:
        fh.write("[folders]\nlibrary = %(lib)s\ndownloads = %(down)s\nbackup = %(backup)s\n[opendj]\nmonth_lists = no\n"
                 "[genres]\nHouse = Dance/HOUSE\nTechno = Dance/TECHNO\n" % made)
    return dict(made, settings=os.path.join(root, "settings.ini"))


def run(where, *args):
    env = dict(os.environ, DJTOOLS_SETTINGS=where["settings"], PYTHONIOENCODING="utf-8")
    done = subprocess.run([sys.executable] + list(args), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env)
    return done.returncode, done.stdout.decode("utf-8", "replace")


class FilingTest(unittest.TestCase):
    def test_a_download_is_tagged_filed_and_backed_up(self):
        where = folders()
        track = os.path.join(where["down"], "Sébastien – Été [abcdefghijk].mp3")
        with open(track, "wb") as fh:
            fh.write(b"\xff\xfb\x90\x00" * 2000)
        tags = ID3()
        for frame in (TPE1(encoding=3, text=["Sébastien"]), TIT2(encoding=3, text=["Été: What?"]), TCON(encoding=3, text=["Techno"])):
            tags.add(frame)
        tags.save(track)
        code, out = run(where, os.path.join(PIPELINE, "djtag.py"), where["down"], "--month", "summer_party", "--file", "--no-lookup")
        self.assertEqual(code, 0, out)
        name = os.path.join("Dance", "TECHNO", "Sébastien - Été - What.mp3")      # no : or ? in a file name
        for root in (where["lib"], where["backup"]):
            self.assertTrue(os.path.isfile(os.path.join(root, name)), out)
        self.assertFalse(os.path.exists(track))
        self.assertEqual(str(ID3(os.path.join(where["lib"], name))["TIT1"].text[0]), "summer_party")

    def test_backup_run_copies_what_is_missing_and_replaces_nothing(self):
        where = folders()
        for rel, data in (("Dance/HOUSE/a.mp3", b"a" * 10), ("Dance/HOUSE/b.mp3", b"b" * 10)):
            path = os.path.join(where["lib"], rel)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "wb") as fh:
                fh.write(data)
        os.makedirs(os.path.join(where["backup"], "Dance/HOUSE"))
        with open(os.path.join(where["backup"], "Dance/HOUSE/b.mp3"), "wb") as fh:
            fh.write(b"older")
        code, out = run(where, os.path.join(PIPELINE, "djtag.py"), "--archive")
        self.assertEqual(code, 1, out)          # b differs: reported, left alone
        with open(os.path.join(where["backup"], "Dance/HOUSE/b.mp3"), "rb") as fh:
            self.assertEqual(fh.read(), b"older")
        self.assertTrue(os.path.exists(os.path.join(where["backup"], "Dance/HOUSE/a.mp3")))


class PathTest(unittest.TestCase):
    def test_inside_and_home_paths(self):
        code, out = run(folders(), "-c", (
            "import sys, os; sys.path.insert(0, %r); import djconf, djtag\n"
            "home = os.path.expanduser('~'); j = os.path.join\n"
            "assert djconf.inside(j(home, 'Music', 'DJ'), j(home, 'Music'))\n"
            "assert not djconf.inside(j(home, 'Music2'), j(home, 'Music'))\n"
            "assert djtag.short(j(home, 'Music', 'DJ')) == j('~', 'Music', 'DJ')\n"
            "assert os.path.abspath(os.path.expanduser(j('~', 'Music', 'DJ'))) == j(home, 'Music', 'DJ')\n"
            "if djconf.IS_WIN:\n"
            "    assert djconf.inside('c:\\\\Music\\\\dj', 'C:\\\\MUSIC')\n"
            "    assert not djconf.inside('D:\\\\Music', 'C:\\\\Music')\n"
            "    assert not djconf.inside('\\\\\\\\nas\\\\music', 'C:\\\\Music')\n"
            "print('ok')") % PIPELINE)
        self.assertEqual((code, out.strip()), (0, "ok"))


if __name__ == "__main__":
    unittest.main()
