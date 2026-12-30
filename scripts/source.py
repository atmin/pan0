# SPDX-License-Identifier: AGPL-3.0-or-later
"""Package tracked local sources, or reproduce an extracted source distribution."""
from pathlib import Path
import subprocess
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

manifest = Path(".pan0-sources")
if manifest.is_file():
    files = manifest.read_text().splitlines()
else:
    files = subprocess.check_output(["git", "ls-files", "-z"]).decode().split("\0")[:-1]


def add(archive, name, data, executable=False):
    # ZipInfo uses a fixed date. Preserve script permissions across extraction.
    member = ZipInfo("pan0/" + name)
    member.create_system = 3
    member.external_attr = (0o100755 if executable else 0o100644) << 16
    archive.writestr(member, data, ZIP_DEFLATED)


with ZipFile("dist/pan0-source.zip", "w") as archive:
    for name in sorted(files):
        path = Path(name)
        if path.is_absolute() or path.resolve() != Path.cwd() / path or not path.is_file():
            raise ValueError(f"Invalid source path {path}")
        add(archive, name, path.read_bytes(), path.stat().st_mode & 0o111)
    add(archive, manifest.name, ("\n".join(sorted(files)) + "\n").encode())
