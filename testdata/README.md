<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Independent examples

The Python generator uses the standard ZIP writer. The two checked-in files contain only synthetic colour fields.
Each has red at the top left, green at the top right, blue at the bottom left and yellow at the bottom right.
A white cross marks the centre. JPEG compression may change exact samples.

| File | Dimensions | Details |
| --- | --- | --- |
| `tiny.pano.zip` | 13 × 9 | One full sphere tile, identical preview and tile payloads. The centre is (6, 4). |
| `partial.pano.zip` | 1025 × 513 | Bounds [−140, 100, −50, 70]. Nine tiles over three levels. The last tile contains only (1024, 512). |

Use `unzip -p testdata/partial.pano.zip panorama.json` to see every record. Its 257 × 129 preview record is [41, 3238, 1950451352].
The final tile record is [38798, 631, 3618286604]. The offsets count from the end of the JSON.
A reader must reject changed CRCs, data descriptors, missing tiles and geometry mismatches.

To regenerate the two small files, use Python 3.9 or later and libjpeg-turbo's `cjpeg` (3.1.4.1 for these examples).
Run `python3 testdata/make.py`. Encoder changes can alter the lengths and CRCs.
Normal tests use the checked-in JPEGs and require only Python's standard library for additional vectors.

- `python3 testdata/make.py --wide /tmp/wide.zip` generates a 16,384-pixel square and an index larger than 16 KiB.
- `python3 testdata/make.py --sparse /tmp/high.zip` places a JPEG above 4 GiB and prints its absolute offset.
  Use a sparse filesystem. The high-offset ZIP intentionally lacks an index and must fail panorama validation.
