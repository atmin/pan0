#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Measure the CLI separately from the synthetic input generator."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import zipfile


def check(directory, name, width, height, *, progressive=False, partial=False):
    image = directory / (name + ".jpg")
    archive = directory / (name + ".pano.zip")
    subprocess.run(
        ["bin/testgrid", "-width", str(width), "-height", str(height),
         "-output", image, *(["-progressive"] if progressive else [])], check=True)
    flags = ["--bounds=-110,65,-40,72"] if partial else []
    start = time.monotonic()
    with subprocess.Popen(["bin/pan0", "pack", *flags, image, archive]) as process:
        _, status, usage = os.wait4(process.pid, 0)
        process.returncode = os.waitstatus_to_exitcode(status)
        if process.returncode:
            raise RuntimeError(f"pack failed for {name} with status {process.returncode}")
    elapsed = time.monotonic() - start
    rss = usage.ru_maxrss / (1024**2 if sys.platform == "darwin" else 1024)
    with zipfile.ZipFile(archive) as z:
        data = z.read("panorama.json")
        index = json.loads(data)
        assert (index["width"], index["height"]) == (width, height)
        assert index["bounds"] == ([-110, 65, -40, 72] if partial else [-180, 180, -90, 90])
        tiles = sum(len(level["tiles"]) for level in index["levels"])
        assert len(z.infolist()) == tiles + 2 and z.testzip() is None
        if width == 20000:
            assert tiles == 274
    print(f"{name}: {width}×{height}, {elapsed:.2f} s, peak RSS {rss:.1f} MiB, "
          f"{archive.stat().st_size:,} bytes, index {len(data):,} bytes, {tiles} tiles", flush=True)


with tempfile.TemporaryDirectory() as work:
    check(Path(work), "baseline", 20000, 10000)
    check(Path(work), "progressive", 20000, 10000, progressive=True)
    check(Path(work), "partial", 7183, 3129, partial=True)
