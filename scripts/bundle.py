# SPDX-License-Identifier: AGPL-3.0-or-later
"""Build a downloadable CLI and viewer bundle alongside the static site."""
from pathlib import Path
import sys
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

paths = [
    "bin/pan0", "README.md", "FORMAT.md", "LICENSE", "THIRD_PARTY_NOTICES.md",
    "CONTRIBUTING.md", "testdata/README.md", "testdata/make.py",
    "testdata/tiny.pano.zip", "testdata/partial.pano.zip",
    "dist/pan-oh.js", "dist/alpine.pano.zip", "dist/index.html", "dist/pan0-source.zip",
]
with ZipFile(sys.argv[1], "w") as archive:
    for source in paths:
        path = Path(source)
        item = ZipInfo(source if source.startswith("testdata/") else path.name)
        item.create_system = 3
        item.external_attr = (0o100755 if path.name == "pan0" else 0o100644) << 16
        archive.writestr(item, path.read_bytes(), ZIP_DEFLATED)
