# SPDX-License-Identifier: AGPL-3.0-or-later
export CGO_ENABLED := 0

.PHONY: check check-project check-go cli dependencies player check-player \
        example testhost testgrid smoke large-check serve dist check-dist

check: check-project check-go check-player smoke check-dist

check-project:
	./scripts/check-project.sh

check-go: cli
	@test -z "$$(gofmt -l cmd internal)" || { gofmt -l cmd internal; exit 1; }
	go vet ./...
	go test ./...
	unzip -tq testdata/tiny.pano.zip
	unzip -tq testdata/partial.pano.zip

cli:
	go build -buildvcs=false -trimpath -o bin/pan0 ./cmd/pan0

dependencies: player/node_modules/.pan0-install

player/node_modules/.pan0-install: player/package.json player/package-lock.json
	cd player && npm ci --no-fund --no-audit
	touch $@

player: dependencies
	cd player && npm run build

check-player: player
	cd player && npm run lint && npm run typecheck && npm run playwright

example: cli player
	mkdir -p dist
	cp examples/index.html player/dist/pan-oh.js LICENSE THIRD_PARTY_NOTICES.md dist/
	./scripts/example.sh

testhost:
	go build -o bin/testhost ./internal/testhost

testgrid:
	go build -o bin/testgrid ./internal/testgrid

smoke: example testhost testgrid
	./scripts/smoke.sh

large-check: cli testgrid
	python3 scripts/large-check.py

PORT ?= 8080
serve: example testhost
	bin/testhost -port $(PORT)

BUNDLE = bin/pan0-$(shell go env GOOS)-$(shell go env GOARCH).zip
dist: example
	python3 scripts/bundle.py "$(BUNDLE)"

check-dist: dist
	./scripts/check-dist.sh "$(BUNDLE)"
