#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
set -eu

bundle=$1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
unzip -tq "$bundle"
unzip -qq "$bundle" -d "$work"
cmp bin/pan0 "$work/pan0"
for asset in pan-oh.js alpine.pano.zip pan0-source.zip LICENSE THIRD_PARTY_NOTICES.md index.html; do
    cmp "dist/$asset" "$work/$asset"
done
for doc in README.md CONTRIBUTING.md FORMAT.md testdata/README.md testdata/make.py testdata/*.pano.zip; do
    cmp "$doc" "$work/$doc"
done
grep -Fq 'AGPL-3.0-or-later' "$work/pan-oh.js"
grep -Fq 'href="./pan0-source.zip"' "$work/index.html"
unzip -qq "$work/pan0-source.zip" -d "$work/source"
src="$work/source/pan0"
test -x "$src/scripts/check-project.sh"
for path in Makefile go.mod go.sum cmd/pan0/main.go scripts/bundle.py scripts/check-dist.sh \
    player/package-lock.json player/src/index.ts examples/index.html FORMAT.md; do
    cmp "$path" "$src/$path"
done
(
    cd "$src"
    make check-project
    mkdir dist
    python3 scripts/source.py
)
cmp "$work/pan0-source.zip" "$src/dist/pan0-source.zip"
mkdir "$work/empty"
cp "$src/examples/landscape.jpg" "$work/empty/mountains.jpg"
(
    cd "$work/empty"
    PATH=/nonexistent ../pan0 pack mountains.jpg mountains.pano.zip
    unzip -tq mountains.pano.zip
)
cmp "$work/alpine.pano.zip" "$work/empty/mountains.pano.zip"
