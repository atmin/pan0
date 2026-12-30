#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
set -eu

grep -Fq 'GNU AFFERO GENERAL PUBLIC LICENSE' LICENSE
grep -Fq 'Version 3, 19 November 2007' LICENSE
grep -Fq 'END OF TERMS AND CONDITIONS' LICENSE
grep -Fq 'AGPL-3.0-or-later' README.md
grep -Fq 'Gregg Tavares' THIRD_PARTY_NOTICES.md
grep -Fq 'Milan Nikolic' THIRD_PARTY_NOTICES.md
grep -Fq 'Go Authors' THIRD_PARTY_NOTICES.md

if git ls-files | grep -E '(^|/)(\.env($|\.)|\.DS_Store$|node_modules/|dist/|test-results/|playwright-report/|.*\.(key|pem)$)'; then
    echo 'Remove private or generated files from the index.' >&2
    exit 1
fi
