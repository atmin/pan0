#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
set -eu

work=$(mktemp -d dist/.pack.XXXXXX)
trap 'rm -rf "$work"' EXIT
bin/pan0 pack examples/landscape.jpg "$work/alpine.pano.zip"
mv "$work/alpine.pano.zip" dist/
python3 scripts/source.py
