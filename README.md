<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Pan0

Pack an equirectangular JPEG into one file. Share it on any static host that serves byte ranges.
The viewer opens with a small preview and requests only the tiles needed for the current view.

The [format](FORMAT.md), the Go generator and the browser player share this repository.
The archive is an ordinary ZIP. You can inspect its index and open every JPEG with standard tools.

## Try it locally

From the repository root, run `make serve` and open [localhost:8080](http://127.0.0.1:8080/).
Drag to look around. Scroll or pinch to zoom. With the panorama focused, use the arrow keys and `+` or `-`.
Drop a `.pano.zip` file onto the page or choose **Open file**. The browser reads the local file without uploading it.

Building the sample requires Go 1.24 or newer, Node.js 24 with npm, Python 3.9 or newer and Make.
For the generator alone, use Go.

```sh
CGO_ENABLED=0 go build -buildvcs=false -trimpath -o pan0 ./cmd/pan0
./pan0 pack mountains.jpg mountains.pano.zip
```

With a prebuilt bundle, extract it and run just the second command beside your JPEG.
To try the bundled example, serve the extracted directory over HTTP on a host that supports byte ranges.
For the local development commands, extract `pan0-source.zip` into a separate directory and work from its `pan0/` folder.

The binary uses [jpegn](https://github.com/gen2brain/jpegn) to stream baseline scans and encode every output JPEG.
A separate check validates each baseline scan before streaming it.
Multi-scan, progressive and rotated inputs use the Go standard library's full-image decoder.
The CLI needs no external image tools.

## Embed a panorama

Run `make example` to produce the static site in `dist/`. The player is the single module `pan-oh.js`.
Put the module, your archive and the following HTML on the same host.

```html
<script type="module" src="./pan-oh.js"></script>
<pan-oh src="./mountains.pano.zip" style="display:block;width:100%;height:70vh"></pan-oh>
```

Keep the notices and corresponding source available to viewers. The sample links directly to the source ZIP.
Use HTTP even during development. Opening the HTML directly from a filesystem can block module imports and fetches.

### Generate a partial panorama

```sh
./pan0 pack --tile-size 512 --bounds=-110,65,-40,72 ridge.jpg ridge.pano.zip
```

Place flags before the two paths. The destination directory must exist and support hard links.
The generator stages the archive beside the destination and refuses to replace an existing file.

| Option | Default | Meaning |
| --- | --- | --- |
| `--tile-size` | `1024` | Tile edge in pixels. Use 512 or 1024. |
| `--bounds` | `-180,180,-90,90` | West, east, south and north in degrees. Pairs must increase. |

Supply an 8-bit grayscale or three-component JPEG. Convert to sRGB first if your photo has a different colour profile.
The generator applies EXIF orientation, stores a preview up to 2048 pixels wide or tall and encodes JPEGs at quality 85.
It omits original files and camera metadata. **Every pixel in the archive remains accessible, even outside a display crop.**

The CLI accepts up to 512 MiB of compressed input and up to 65,535 pixels per side.
On 64-bit systems the streaming baseline path accepts up to 268,435,456 pixels.
Progressive, rotated and other full-decode cases accept up to 210,000,000 pixels and may require several GiB of RAM.
On 32-bit systems both paths stop at 33,554,431 pixels. These limits apply to the CLI.

### Viewer API

The component recognises `.pano.zip` in the URL path, including URLs with queries.
For a URL or local filename without the extension, set `format="pano"`. Remove that attribute before switching to an ordinary image.
A plain JPEG or browser-supported AVIF loads as one texture. Use an archive for large panoramas.

| Setting | Behaviour |
| --- | --- |
| `src` | An HTTP URL. Replacing the source cancels superseded work. |
| `landing` | Optional introductory camera movement. Input interrupts it. Reduced motion disables it. |
| `yaw`, `pitch`, `zoom` | Set the pose as attributes or numeric properties. The initial pose centres the bounds at zoom 2. A full sphere starts at yaw 90° and pitch 0°. |
| `lon-min`, `lon-max`, `lat-min`, `lat-max` | Override the archive bounds in degrees. |
| `crop-left`, `crop-right`, `crop-top`, `crop-bottom` | Display limits from 0 to 1. |

The player preserves detail inside the crop. Beyond the crop or panorama bounds, it extends the edge colours with progressively stronger blur.

```js
const view = document.querySelector('pan-oh')
view.addEventListener('loadError', event => console.error(event.detail.error))
view.addEventListener('rendered', () => console.log('First frame'))
view.zoom = 3
// Wire an existing file input to the player.
document.querySelector('input[type=file]').addEventListener('change', async event => {
  const file = event.target.files[0]
  if (file) await view.open(file)
})
```

`loadingState` is `idle`, `loading`, `loaded` or `error`. The element emits `textureLoaded` on the first usable texture.
The `rendered` event marks its first frame. An uninterrupted landing emits `landingEnd`. Detail tiles refine the view without restarting it.
A failed tile leaves the preview visible. A failed index or preview emits `loadError`.
`tileLoaded` reports a tile's `x`, `y` and level `z`. Use `await view.captureScreenshot()` for a JPEG Blob.

Each archive viewer allows four concurrent reads and two decodes. It reserves up to 16 MiB for compressed JPEGs and temporary copies.
Its tile atlas uses at most 64 MiB in addition to the preview, framebuffer, decoded pixels and browser overhead.
A GPU with insufficient fragment precision can still display the preview.

### Configure the file host

Give each archive revision an immutable URL. Serve its stored bytes without gzip, Brotli or other transformations.
Check the deployed URL with a bounded GET.

```sh
curl -sS -D - -o /dev/null -H 'Range: bytes=0-16383' http://127.0.0.1:8080/alpine.pano.zip
```

For the example, expect `206 Partial Content` and a `Content-Range` starting with `bytes 0-16383/`.
If the server returns the whole file with `200`, the player cancels the response and reports an error.
For a separate asset origin, allow the page origin and expose the range headers on partial responses.

```http
Access-Control-Allow-Origin: https://viewer.example
Access-Control-Expose-Headers: Content-Range, ETag, Content-Encoding
```

Read the [archive specification](FORMAT.md) to implement your own writer.
For a working example without the CLI, install libjpeg-turbo's `cjpeg` and run `python3 testdata/make.py` from the project root.
The [independent Python writer](testdata/README.md) generates a tiny panorama and an uneven partial panorama using standard ZIP tooling.

## License and source

Copyright © Atanas Minev and contributors.
Pan0, its format specification and the original synthetic Alpine Lake scene are available under the
[GNU Affero General Public License](LICENSE), version 3 or later (`AGPL-3.0-or-later`).
See the [third-party notices](THIRD_PARTY_NOTICES.md) for bundled components.
For redistribution, keep the license, notices and matching source with your build.
See [Contributing](CONTRIBUTING.md) for build and verification instructions.
