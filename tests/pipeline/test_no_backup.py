"""With no backup folder set, drop and genre change touch the library only and queue nothing."""
import os
import subprocess
import sys
import textwrap
import unittest

PIPELINE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "pipeline")

# Run in a process of its own: the pipeline reads its settings once, at import.
SCRIPT = textwrap.dedent('''
    import os, sys, tempfile
    root = tempfile.mkdtemp(prefix="bdj-nobackup-")
    lib = os.path.join(root, "lib"); os.makedirs(os.path.join(lib, "Dance/HOUSE"))
    open(os.path.join(root, "settings.ini"), "w").write(
        "[folders]\\nlibrary = %s\\nbackup =\\n[backup]\\nconnect = smb://someone@host/share\\n"
        "[opendj]\\nmonth_lists = no\\n[genres]\\nHouse = Dance/HOUSE\\nTechno = Dance/TECHNO\\n" % lib)
    os.environ["DJTOOLS_SETTINGS"] = os.path.join(root, "settings.ini")
    os.environ["BDJ_TRASH"] = os.path.join(root, "trash")
    sys.path.insert(0, sys.argv[1])
    import bdj_ops, djconf, djtag
    from mutagen.id3 import ID3, TCON
    assert djtag.ARCHIVE == "", djtag.ARCHIVE
    def make(name):
        path = os.path.join(lib, "Dance/HOUSE", name)
        open(path, "wb").write(b"\\xff\\xfb\\x90\\x00" * 2000)
        tags = ID3(); tags.add(TCON(encoding=3, text=["House"])); tags.save(path)
        return path
    assert bdj_ops.regenre(make("A - One.mp3"), "Techno")["ok"]
    assert os.path.exists(os.path.join(lib, "Dance/TECHNO/A - One.mp3"))
    two = make("A - Two.mp3")
    assert bdj_ops.drop(two)["ok"] and not os.path.exists(two)
    assert bdj_ops.load_pending() == [], bdj_ops.load_pending()
    assert bdj_ops.flush() == 0
    assert not os.path.exists(os.path.join(djconf.DATA, "backup_pending.json"))
    print("ok")
''')


class NoBackupTest(unittest.TestCase):
    def test_library_only(self):
        done = subprocess.run([sys.executable, "-c", SCRIPT, PIPELINE], capture_output=True, text=True)
        self.assertEqual(done.stdout.strip(), "ok", done.stderr)


if __name__ == "__main__":
    unittest.main()
