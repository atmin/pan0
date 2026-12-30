# SPDX-License-Identifier: AGPL-3.0-or-later

export CGO_ENABLED := 0

.PHONY: check check-project
check: check-project

check-project:
	./scripts/check-project.sh
