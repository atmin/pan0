# SPDX-License-Identifier: AGPL-3.0-or-later
"""Independent v1 ZIPs. Only regeneration of the two small vectors needs cjpeg."""

import argparse
import json
from pathlib import Path
import subprocess
from zipfile import ZipFile, ZipInfo
from zlib import crc32

HERE = Path(__file__).parent


def image(w, h, x0, y0, width, height):
    # Four corner colours show the orientation, a white cross locates the centre.
    colours = [b'\xe0\x24\x24', b'\x24\xe0\x24', b'\x24\x24\xe0', b'\xe0\xe0\x24']
    pixels = bytearray(f'P6\n{w} {h}\n255\n'.encode())
    for y in range(y0, y0 + h):
        for x in range(x0, x0 + w):
            if x == width // 2 or y == height // 2:
                pixels.extend(b'\xff\xff\xff')
            else:
                pixels.extend(colours[2 * (y > height // 2) + (x > width // 2)])
    return subprocess.check_output(['cjpeg', '-quality', '85', '-sample', '1x1'], input=pixels)


def build(path, w, h, bounds, solid=None):
    levels = [(w, h)]
    while max(levels[-1]) > 512:
        levels.append(tuple((a + 1) // 2 for a in levels[-1]))
    members = {}
    pos = 0

    def add(name, x, y, width, height):
        nonlocal pos
        data = solid or image(min(512, width - x), min(512, height - y), x, y, width, height)
        members[name] = data
        start = pos + 30 + len(name)
        pos = start + len(data)
        return [start, len(data), crc32(data)]

    pw, ph = levels[-1]
    index = dict(version=1, width=w, height=h, tileSize=512, bounds=bounds,
                 preview=dict(width=pw, height=ph, record=add('preview.jpg', 0, 0, pw, ph)),
                 levels=[])
    for z, (a, b) in enumerate(reversed(levels)):
        tiles = [add(f'tiles/{z}/{x // 512}_{y // 512}.jpg', x, y, a, b)
                 for y in range(0, b, 512) for x in range(0, a, 512)]
        index['levels'].append(dict(width=a, height=b, tiles=tiles))
    with ZipFile(path, 'w') as archive:
        archive.writestr(ZipInfo('panorama.json'), json.dumps(index, separators=(',', ':')))
        for name, data in members.items():
            archive.writestr(ZipInfo(name), data)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    args = parser.add_mutually_exclusive_group()
    args.add_argument('--sparse', type=Path)
    args.add_argument('--wide', type=Path)
    opts = parser.parse_args()
    sphere = [-180, 180, -90, 90]
    if opts.sparse:
        with ZipFile(HERE / 'tiny.pano.zip') as archive:
            jpg = archive.read('preview.jpg')
        # The hole only tests large offsets. This is deliberately not a panorama.
        with opts.sparse.open('w+b') as out:
            out.seek(2**32)
            with ZipFile(out, 'w') as z:
                z.writestr(ZipInfo('preview.jpg'), jpg)
        print(2**32 + 41)
    elif opts.wide:
        with ZipFile(HERE / 'partial.pano.zip') as archive:
            jpg = archive.read('tiles/2/0_0.jpg')
        build(opts.wide, 16384, 16384, sphere, jpg)
    else:
        build(HERE / 'tiny.pano.zip', 13, 9, sphere)
        build(HERE / 'partial.pano.zip', 1025, 513, [-140, 100, -50, 70])


if __name__ == '__main__':
    main()
