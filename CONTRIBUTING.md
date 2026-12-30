<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Contributing to Pan0

Build from a Git checkout or the unpacked `pan0-source.zip`.
Use a POSIX shell, Go 1.24 or newer, Node.js 24 with npm, Python 3.9 or newer, Make and unzip.
A Git checkout also requires Git. All generator builds and tests use `CGO_ENABLED=0`.

## Development

```sh
make dependencies
(cd player && npx playwright install chromium webkit)
make check
```

On Linux add `--with-deps` to the browser installation to install the required system libraries.
Both browser engines must provide WebGL. Use `make serve PORT=8081` to try the sample on another local port.

| Command | Result |
| --- | --- |
| `make check-go` | Check formatting, vet, Go tests and ZIP test vectors. |
| `make check-player` | Bundle, lint, type-check and run browser tests. |
| `make smoke` | Compare the preview and detail on a static server. Exercise a local file offline. Inspect traces in `bin/ranges-*.json`. |
| `make large-check` | Measure 20K baseline, progressive and asymmetric partial inputs. Use a 64-bit host with several GiB of free RAM. |
| `make dist` | Build a local platform ZIP under `bin/` with the CLI, player, example, notices and matching source. |

The browser bundle includes TWGL. The example runs without a CDN or a separate image service.
Use `make example` to refresh the static files in `dist/`. Publish only from a reviewed, clean checkout.
The source archive includes tracked files and a manifest for rebuilding after extraction.
If you add a file to an extracted source tree, list it in `.pan0-sources` before rebuilding the bundle.

## Changes

Add a focused test first. Keep each independently testable change in one commit with a one-line subject.
Use synthetic or explicitly licensed fixtures. Keep personal panoramas, secrets and build outputs outside version control.
Run `make check` before submitting changes. Keep both readers, the writer and the independent examples in sync with [the format](FORMAT.md).

## Before freezing the format

Run `make check && make large-check` from a fresh checkout.
Exercise a 20K archive on an actual iPhone in Safari and Firefox. Check both the static URL and a local File.
Observe one landing, then interrupt the next one. Pan across the seam and poles and inspect adjacent markings at full zoom.
Rotate, background and resume the page ten times. Watch for reloads, camera jumps, repeated landing and growing resource use.
Record the device, OS, browsers, transferred bytes, range counts, resource peaks and any failures.
Desktop browser automation cannot establish this result.
