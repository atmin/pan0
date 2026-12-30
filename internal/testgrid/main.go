// SPDX-License-Identifier: AGPL-3.0-or-later

// Command testgrid draws labelled panorama tiles with fine vertical lines.
// The one-pixel lines disappear at half scale and reveal the selected level.
package main

import (
	"flag"
	"image"
	"log"
	"os"
	"strconv"

	"github.com/gen2brain/jpegn"
)

func main() {
	width := flag.Int("width", 20000, "pixel width")
	height := flag.Int("height", 10000, "pixel height")
	output := flag.String("output", "", "new output JPEG")
	progressive := flag.Bool("progressive", false, "encode a progressive JPEG")
	flag.Parse()
	if *width < 1 || *height < 1 || *width > 65535 || *height > 65535 || int64(*width)*int64(*height) > 1<<28 {
		log.Fatal("invalid grid dimensions")
	}
	out, err := os.OpenFile(*output, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644)
	if err != nil {
		log.Fatal(err)
	}
	options := &jpegn.EncodeOptions{Quality: 94, Progressive: *progressive}
	if err := jpegn.Encode(out, grid(*width, *height), options); err != nil {
		log.Fatal(err)
	}
	if err := out.Close(); err != nil {
		log.Fatal(err)
	}
}

func grid(w, h int) *image.YCbCr {
	img := image.NewYCbCr(image.Rect(0, 0, w, h), image.YCbCrSubsampleRatio420)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			luma := byte(140)
			switch {
			case x%512 < 3 || y%512 < 3:
				luma = 245
			case x%512 >= 384 || y%512 >= 384 || (x >= w/2-160 && x < w/2+160 && y >= h/2-160 && y < h/2+160):
				luma = byte(36 + 180*(x%2))
			case x%64 < 2 || y%64 < 2:
				luma = 75
			}
			img.Y[img.YOffset(x, y)] = luma
			if (x|y)&1 == 0 {
				i := img.COffset(x, y)
				img.Cb[i] = byte(72 + x*112/w)
				img.Cr[i] = byte(72 + y*112/h)
			}
		}
	}
	for y := 0; y < h; y += 512 {
		for x := 0; x < w; x += 512 {
			label(img, x+32, y+32, x/512)
			label(img, x+32, y+128, y/512)
		}
	}
	return img
}

var digits = [...]string{
	"111101101101111", "010110010010111", "111001111100111", "111001111001111", "101101111001001",
	"111100111001111", "111100111101111", "111001001001001", "111101111101111", "111101111001111",
}

func label(img *image.YCbCr, x, y, n int) {
	for _, digit := range strconv.Itoa(n) {
		for i, bit := range digits[digit-'0'] {
			if bit == '0' {
				continue
			}
			left, top := x+i%3*12, y+i/3*12
			cell := image.Rect(left, top, left+12, top+12).Intersect(img.Rect)
			for py := cell.Min.Y; py < cell.Max.Y; py++ {
				for px := cell.Min.X; px < cell.Max.X; px++ {
					img.Y[img.YOffset(px, py)] = 16
				}
			}
		}
		x += 48
	}
}
