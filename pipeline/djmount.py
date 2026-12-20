#!/usr/bin/env python3
"""djmount - connect the backup folder when it is a network share.

Uses the address (or addresses, tried in order) under [backup] connect in
settings.ini. macOS does the sign-in: it uses the saved password or asks you.
"""
import os
import re
import socket
import subprocess
import sys

HERE = os.path.dirname(os.path.realpath(__file__))
sys.path.insert(0, HERE)

import djconf  # noqa: E402

ADDRESS_RE = re.compile(r"^(smb|afp|nfs)://(?:[A-Za-z0-9._~%+-]+@)?([A-Za-z0-9._-]+)(?::\d+)?/[A-Za-z0-9._~%/ +()-]+$")
PORTS = {"smb": 445, "afp": 548, "nfs": 2049}


def answers(host, port, timeout=8):
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def connect():
    """Returns (ok, message)."""
    if not djconf.BACKUP:
        return False, "No backup folder is set. Add one in Settings."
    if os.path.isdir(djconf.BACKUP):
        return True, "The backup is connected at %s." % djconf.BACKUP
    if not djconf.BACKUP_CONNECT or not djconf.IS_MAC:
        return False, ("Could not find the backup folder %s. Plug the drive in or connect the share%s."
                       % (djconf.BACKUP, ", or set a share address in Settings" if djconf.IS_MAC else ""))
    tried = []
    for address in djconf.BACKUP_CONNECT:
        m = ADDRESS_RE.match(address)
        if not m:
            tried.append("%s: it should look like smb://name@host/share" % address)
            continue
        host = m.group(2)
        if not answers(host, PORTS[m.group(1)]):
            tried.append("%s did not answer" % host)
            continue
        try:
            done = subprocess.run(["/usr/bin/osascript", "-e", 'mount volume "%s"' % address],
                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=180)
            detail = done.stdout.decode("utf-8", "replace").strip()
        except subprocess.TimeoutExpired:
            detail = "no answer to the sign-in window"
        if os.path.isdir(djconf.BACKUP):
            return True, "Connected through %s. The backup is at %s." % (host, djconf.BACKUP)
        tried.append("%s: %s" % (host, detail or "the folder %s did not appear" % djconf.BACKUP))
    return False, "Could not connect the backup.\n- " + "\n- ".join(tried)


def main():
    ok, message = connect()
    print(message)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
