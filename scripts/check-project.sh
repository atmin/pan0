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

if test -f .pan0-sources; then
    files=$(cat .pan0-sources)
else
    files=$(git ls-files)
fi
if printf '%s\n' "$files" | grep -E '(^|/)(\.env($|\.)|\.DS_Store$|node_modules/|dist/|test-results/|playwright-report/|.*\.(key|pem)$)'; then
    echo 'Remove private or generated files from the index.' >&2
    exit 1
fi

printf '%s\n' "$files" | while IFS= read -r path; do
    case "$path" in
        *.go|*.ts|*.glsl|*.js|*.mjs|*.py|*.sh|*.yml|*.html)
            grep -Fq 'SPDX-License-Identifier: AGPL-3.0-or-later' "$path" || {
                echo "Missing license identifier in $path" >&2
                exit 1
            }
            ;;
    esac
done
