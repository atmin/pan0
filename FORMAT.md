<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Pan0 archive format · v1 draft

A `.pano.zip` file holds an equirectangular panorama as ordinary JPEGs.
A ZIP reader can extract them. A player can fetch the front index and request exact JPEG byte ranges.
All bytes, including every pixel outside a viewer crop, are visible to anyone with archive access.

## File layout

Use a single-disk [ZIP](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT) with entries in this physical order.

| Member | Purpose |
| --- | --- |
| `panorama.json` | UTF-8 JSON index, up to 4 MiB |
| `preview.jpg` | Whole view, at most 2048 pixels per side, no upscaling |
| `tiles/{level}/{x}_{y}.jpg` | Tiles in increasing level, y and x order, x varying fastest |

Use zero-based decimal indices without leading zeros. Omit directory entries.
Use storage method 0, flags 0, DOS timestamp 1980-01-01 00:00:00 and ASCII filenames.
Every local file header has 30 fixed bytes, its filename and the payload. Populate the CRC and both sizes before writing.
Omit extras, data descriptors, padding, encryption, comments and additional files.
Write the standard central directory in the same order. Only add ZIP64 fields for offsets or directory values that require them.
A JPEG occupies 1 to 8,388,608 bytes, including its markers. Use single-scan, 8-bit baseline JPEG with one or three components.
Use SOI, DQT, SOF0, DHT, SOS, entropy data and EOI. Only the default JFIF marker may precede the coding tables.
Its APP0 payload is `4a 46 49 46 00 01 01 00 00 01 00 01 00 00`. Exclude comments, EXIF, ICC, originals and auxiliary encoder files.
Interpret colour as sRGB. Rotate pixels to their displayed orientation before deriving the geometry.

## Index

This complete example comes from [the tiny vector](testdata/tiny.pano.zip). Its JSON occupies 204 bytes without a trailing newline.

```json
{"version":1,"width":13,"height":9,"tileSize":512,"bounds":[-180,180,-90,90],"preview":{"width":13,"height":9,"record":[41,799,160764265]},"levels":[{"width":13,"height":9,"tiles":[[885,799,160764265]]}]}
```

Writers must include every field with exactly the spelling shown, once each, without extensions.
Readers may rely on their JSON decoder for key matching. They need not detect duplicate keys or case differences.
Use unsigned integers for pixel counts, record fields and the version. Angles may be fractional. Array lengths must match the geometry.
A reader must reject unsupported versions and out-of-range values before requesting JPEGs.

- `version` is 1. `width` and `height` range from 1 through 65,535 and describe the finest level.
- `tileSize` is 512 or 1024. The preview has positive pixel dimensions and covers the same view as the finest level.
- `bounds` gives west, east, south and north in degrees. Require −180 ≤ west < east ≤ 180 and −90 ≤ south < north ≤ 90.
- `levels` runs from the smallest single-tile level to the finest level. Each level gives its dimensions and its flat `tiles` array.
- Each `record` or tile is `[offset, length, crc32]`. Use the IEEE ZIP CRC-32 of the payload, from 0 through 4,294,967,295.

### Pixels and angles

Starting at the finest dimensions, repeatedly halve each side, rounding up, until both fit in one tile. Reverse this sequence.
Compute columns and rows by dividing the level dimensions by the tile size and rounding up.
A level contains exactly `columns × rows` records. Limit all levels combined to 65,536 tiles.
A pixel at column u and row v belongs to tile `(floor(u/tileSize), floor(v/tileSize))`. The top left pixel is (0, 0).
Tile (x, y) occupies position `y × columns + x`. Clip the right and bottom tiles to their true size without padding or overlap.

Map longitude and latitude to horizontal and vertical fractions respectively.
Use `(east − longitude) / (east − west)` and `(north − latitude) / (north − south)`.
The top left corresponds to maximum longitude and latitude. Longitude decreases toward the right.
Wrap the horizontal seam only for full 360° coverage. Clamp the remaining edges to their final pixel.
Embed the camera independently of this file. At zoom 2 the reference viewer centres on longitude `90° − yaw` and latitude `−pitch`.

### Byte ranges

Read the first 16,384 bytes or the shorter file. Verify the local signature `50 4b 03 04`, fixed fields and name.
The little-endian lengths at offsets 18 and 22 must agree. Check the name length at 26 and extra length at 28.
Read exactly that payload length starting at byte 43 (30 + 13). Check its CRC-32 against the little-endian value at byte 14.

Every JPEG offset counts from the end of the JSON to the first JPEG byte. Thus changing the JSON length leaves all offsets stable.
Start with a cursor of 0. For each member after the index, add 30 and the filename length.
The result must equal its recorded offset. Add its JPEG length before processing the next member.
Reject gaps, overlaps, unsafe arithmetic and positions outside the file. Use exact integers up to 2⁵³ − 1 and avoid 32-bit offset truncation.

Compute `start = 43 + indexLength + offset`. Read `[start, start + length)`.
In the example, `preview.jpg` starts at 43 + 204 + 41 = 288.
Its HTTP header is `Range: bytes=288-1086` and its file slice is `slice(288, 1087)`.
The tile starts at 1,132. Verify the length, CRC, JPEG profile and expected dimensions before decoding.
The CRC detects accidental mismatches. It cannot authenticate the file.

Use a stable, immutable URL with identity encoding. Require an exact HTTP 206 response with a matching Content-Range and total.
Cancel a full response to a range request. Cap body reads even when no Content-Length arrives.
A cross-origin host must allow the viewer origin and expose Content-Range, ETag and Content-Encoding.
See the [independent vectors](testdata/README.md) for additional examples and edge cases.
