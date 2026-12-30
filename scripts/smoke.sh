#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
set -eu

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp dist/index.html dist/pan-oh.js dist/alpine.pano.zip "$work"
bin/testgrid -width 4096 -height 2048 -output "$work/grid.jpg"
bin/pan0 pack --tile-size 512 "$work/grid.jpg" "$work/grid.pano.zip"
node scripts/smoke.mjs "$work"
