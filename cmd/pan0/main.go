// SPDX-License-Identifier: AGPL-3.0-or-later

// Command pan0 converts an equirectangular JPEG into a portable panorama.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"

	"github.com/atmin/pan0/internal/generate"
	"github.com/atmin/pan0/internal/pano"
)

const usage = `Usage: pan0 pack [options] INPUT.jpg OUTPUT.pano.zip
  --tile-size 1024           JPEG tile width and height in pixels (512 or 1024)
  --bounds=-180,180,-90,90   West, east, south and north in degrees

The input must be an equirectangular JPEG. The output filesystem must support hard links.
An existing output is never replaced.`

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	err := run(ctx, os.Args[1:])
	stop()
	if errors.Is(err, flag.ErrHelp) {
		fmt.Println(usage)
		return
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "pan0:", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string) error {
	if len(args) > 0 && (args[0] == "--help" || args[0] == "-h" || args[0] == "help") {
		return flag.ErrHelp
	}
	if len(args) == 0 || args[0] != "pack" {
		return errors.New(usage)
	}
	f := flag.NewFlagSet("pack", flag.ContinueOnError)
	f.SetOutput(io.Discard)
	opts := generate.Options{Bounds: pano.Bounds{-180, 180, -90, 90}}
	f.IntVar(&opts.TileSize, "tile-size", 1024, "")
	f.Func("bounds", "", func(s string) error {
		values := strings.Split(s, ",")
		if len(values) != 4 {
			return errors.New("expected west,east,south,north")
		}
		for i, v := range values {
			n, err := strconv.ParseFloat(strings.TrimSpace(v), 64)
			if err != nil {
				return err
			}
			opts.Bounds[i] = n
		}
		return nil
	})
	if err := f.Parse(args[1:]); err != nil {
		return err
	}
	if f.NArg() != 2 {
		return errors.New(usage)
	}
	return generate.Pack(ctx, f.Arg(0), f.Arg(1), opts)
}
