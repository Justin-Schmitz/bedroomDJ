#!/usr/bin/env python3
"""bdj_server - the DJ Tools pipeline as bedroomDJ runs it.

The download / tag / file / backup code is DJ Tools' own (djui, djtag, djpick, djmount,
djconf), unchanged but for one line of djui (see README.md). This starts its local server without a browser page, with the token
the app chose, and adds what bedroomDJ does on top: drop and genre change on filed tracks (bdj_ops)
and Spotify links (bdj_spotify).
"""
import os
import sys

HERE = os.path.dirname(os.path.realpath(__file__))
sys.path.insert(0, HERE)
os.environ["DJUI_NO_BROWSER"] = "1"

import djui  # noqa: E402
import bdj_ops  # noqa: E402

if os.environ.get("BDJ_TOOLS"):
    # The app's own yt-dlp, ffmpeg and deno, ahead of any installed on the computer.
    djui.ENV["PATH"] = os.environ["BDJ_TOOLS"] + os.pathsep + djui.ENV["PATH"]
if os.environ.get("BDJ_TOKEN"):
    djui.TOKEN = os.environ["BDJ_TOKEN"]
djui.API.update(drop=bdj_ops.api_drop, drop_start=bdj_ops.api_drop_start, drop_finish=bdj_ops.api_drop_finish,
                job=bdj_ops.api_job, regenre=bdj_ops.api_regenre, flush=bdj_ops.api_flush,
                download=bdj_ops.api_download)

if __name__ == "__main__":
    sys.exit(djui.main())
