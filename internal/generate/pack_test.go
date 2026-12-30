// SPDX-License-Identifier: AGPL-3.0-or-later

package generate

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/atmin/pan0/internal/pano"
	"github.com/gen2brain/jpegn"
)

var defaults = Options{TileSize: 512, Bounds: pano.Bounds{-140, 100, -50, 70}}

func pixels(w, h int) *image.RGBA {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			img.SetRGBA(x, y, color.RGBA{byte(x * 255 / w), byte(y * 255 / h), 32, 255})
		}
	}
	return img
}

func source(t *testing.T, img image.Image, opts jpegn.EncodeOptions) []byte {
	t.Helper()
	var b bytes.Buffer
	opts.Quality = 95
	if err := jpegn.Encode(&b, img, &opts); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func exif(n byte) []byte {
	return []byte{'E', 'x', 'i', 'f', 0, 0, 'I', 'I', 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, n, 0, 0, 0, 0, 0, 0, 0}
}

func paths(t *testing.T, b []byte) (string, string) {
	t.Helper()
	d := t.TempDir()
	input := filepath.Join(d, "source.jpg")
	if err := os.WriteFile(input, b, 0600); err != nil {
		t.Fatal(err)
	}
	return input, filepath.Join(d, "out.pano.zip")
}

func convert(t *testing.T, b []byte) (*pano.Index, []byte) {
	t.Helper()
	input, output := paths(t, b)
	if err := Pack(t.Context(), input, output, defaults); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(output)
	if err != nil {
		t.Fatal(err)
	}
	idx, err := pano.Validate(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		t.Fatal(err)
	}
	return idx, raw
}

func TestPack(t *testing.T) {
	for _, size := range [][2]int{{1, 1}, {5, 1}, {1, 540}, {1025, 513}, {2051, 1001}} {
		w, h := size[0], size[1]
		input := source(t, pixels(w, h), jpegn.EncodeOptions{})
		idx, _ := convert(t, input)
		if idx.Width != w || idx.Height != h || idx.TileSize != 512 || idx.Bounds != defaults.Bounds || idx.Preview.Width != min(w, 2048) {
			t.Fatalf("bad dimensions %+v", idx)
		}
	}
	idx, _ := convert(t, source(t, image.NewGray(image.Rect(0, 0, 797, 422)), jpegn.EncodeOptions{}))
	if idx.Width != 797 || idx.Height != 422 {
		t.Fatal(idx)
	}
}

func TestProgressive(t *testing.T) {
	b := source(t, pixels(1025, 513), jpegn.EncodeOptions{Progressive: true})
	if !bytes.Contains(b, []byte{255, 194}) {
		t.Fatal("fixture is not progressive")
	}
	idx, _ := convert(t, b)
	if idx.Width != 1025 || len(idx.Levels) != 3 {
		t.Fatal(idx)
	}
}

func TestPrivacy(t *testing.T) {
	private := []byte("PRIVATE GPS 123.000")
	b := source(t, pixels(74, 38), jpegn.EncodeOptions{Exif: exif(1), Segments: []jpegn.Segment{{Marker: 0xfe, Data: private}, {Marker: 0xe1, Data: private}}})
	if !bytes.Contains(b, private) {
		t.Fatal("missing source marker")
	}
	_, raw := convert(t, b)
	if bytes.Contains(raw, private) || bytes.Contains(raw, []byte("Exif\x00\x00")) || bytes.Contains(raw, []byte("source.jpg")) {
		t.Fatal("source metadata leaked")
	}
}

func TestOrientation(t *testing.T) {
	// Top left, top right, bottom right, bottom left of the source gradient.
	corners := [8][2]bool{{false, false}, {true, false}, {true, true}, {false, true}, {false, false}, {false, true}, {true, true}, {true, false}}
	for i, corner := range corners {
		b := source(t, pixels(97, 55), jpegn.EncodeOptions{Exif: exif(byte(i + 1))})
		idx, raw := convert(t, b)
		w, h := 97, 55
		if i >= 4 {
			w, h = h, w
		}
		if idx.Width != w || idx.Height != h || idx.Preview.Width != w || idx.Preview.Height != h {
			t.Fatal(i+1, idx)
		}
		z, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
		if err != nil {
			t.Fatal(err)
		}
		for _, f := range z.File[1:] {
			r, err := f.Open()
			if err != nil {
				t.Fatal(err)
			}
			img, err := jpeg.Decode(r)
			r.Close()
			if err != nil {
				t.Fatal(err)
			}
			red, green, _, _ := img.At(3, 3).RGBA()
			if (red > 32767) != corner[0] || (green > 32767) != corner[1] {
				t.Errorf("orientation %d: unexpected corner %d %d", i+1, red, green)
			}
		}
	}
}

func TestPackInvalid(t *testing.T) {
	img := pixels(72, 39)
	for _, b := range [][]byte{source(t, img, jpegn.EncodeOptions{}), source(t, img, jpegn.EncodeOptions{Progressive: true})} {
		for _, bad := range [][]byte{b[:len(b)-2], b[:len(b)/2], {0xff, 0xd8, 0xff, 0xda, 0xff, 0xff, 0xff, 0xd9}, source(t, img, jpegn.EncodeOptions{Exif: exif(9)})} {
			in, out := paths(t, bad)
			if err := Pack(t.Context(), in, out, defaults); err == nil {
				t.Fatal("accepted invalid input")
			}
			assertClean(t, out)
		}
	}
}

func TestPackLimits(t *testing.T) {
	for _, progressive := range []bool{false, true} {
		b := source(t, pixels(133, 83), jpegn.EncodeOptions{Progressive: progressive})
		sof := byte(0xc0)
		if progressive {
			sof = 0xc2
		}
		pos := bytes.Index(b, []byte{0xff, sof})
		binary.BigEndian.PutUint16(b[pos+5:], 65535)
		binary.BigEndian.PutUint16(b[pos+7:], 65535)
		if _, err := inspect(b); err == nil {
			t.Fatal("accepted oversized JPEG")
		}
	}
}

func TestRowBands(t *testing.T) {
	b := source(t, pixels(1025, 513), jpegn.EncodeOptions{})
	info, err := inspect(b)
	if err != nil || !info.stream {
		t.Fatal(info, err)
	}
	_, raw := convert(t, b)
	_, again := convert(t, b)
	if !bytes.Equal(raw, again) {
		t.Fatal("nondeterministic output")
	}
	z, _ := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	r, _ := z.File[len(z.File)-1].Open()
	img, err := jpeg.Decode(r)
	r.Close()
	if err != nil {
		t.Fatal(err)
	}
	red, green, _, _ := img.At(0, 0).RGBA()
	if red < 55000 || green < 55000 {
		t.Fatal("wrong clipped corner", red, green)
	}
}

func assertClean(t *testing.T, out string) {
	t.Helper()
	if _, err := os.Stat(out); !os.IsNotExist(err) {
		t.Fatal("unexpected output", err)
	}
	entries, err := os.ReadDir(filepath.Dir(out))
	if err != nil || len(entries) != 1 {
		t.Fatal(entries, err)
	}
}

func TestNoClobber(t *testing.T) {
	in, out := paths(t, source(t, pixels(63, 35), jpegn.EncodeOptions{}))
	var wg sync.WaitGroup
	errs := make([]error, 2)
	for i := range errs {
		wg.Add(1)
		go func() { defer wg.Done(); errs[i] = Pack(t.Context(), in, out, defaults) }()
	}
	wg.Wait()
	if (errs[0] == nil) == (errs[1] == nil) {
		t.Fatalf("want exactly one winner: %v", errs)
	}
	if err := Pack(t.Context(), in, out, defaults); !errors.Is(err, os.ErrExist) {
		t.Fatal(err)
	}
}

// Cancel at a checkpoint rather than racing a short image-processing job.
type interrupt struct {
	context.Context
	after int
}

func (c *interrupt) Err() error {
	c.after--
	if c.after <= 0 {
		return context.Canceled
	}
	return nil
}
func TestInterrupted(t *testing.T) {
	input, output := paths(t, source(t, pixels(1025, 513), jpegn.EncodeOptions{}))
	for _, at := range []int{1, 5, 12} {
		err := Pack(&interrupt{t.Context(), at}, input, output, defaults)
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("at %d: %v", at, err)
		}
		assertClean(t, output)
	}
}

func TestPackMarkerValidation(t *testing.T) {
	b := source(t, pixels(95, 67), jpegn.EncodeOptions{})
	frame := bytes.Index(b, []byte{0xff, 0xc0})
	scan := bytes.Index(b, []byte{0xff, 0xda})
	if frame < 0 || scan < 0 {
		t.Fatal("expected baseline JPEG")
	}
	for _, m := range []struct {
		name  string
		pos   int
		value byte
	}{
		{"duplicate frame component", frame + 13, b[frame+10]},
		{"duplicate scan component", scan + 7, b[scan+5]},
		{"unknown scan component", scan + 5, 0xfe},
		{"invalid baseline scan", scan + 11, 1},
	} {
		bad := bytes.Clone(b)
		bad[m.pos] = m.value
		if _, err := inspect(bad); err == nil {
			t.Errorf("accepted %s", m.name)
		}
	}
}

func TestInterruptedWriting(t *testing.T) {
	// Cancel once the archive file exists and the spooled JPEGs are being copied.
	in, out := paths(t, source(t, pixels(1099, 598), jpegn.EncodeOptions{}))
	ctx := &cancelDuringWrite{Context: t.Context(), dir: filepath.Dir(out)}
	if err := Pack(ctx, in, out, defaults); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	assertClean(t, out)
}

type cancelDuringWrite struct {
	context.Context
	dir string
}

func (c *cancelDuringWrite) Err() error {
	archives, _ := filepath.Glob(filepath.Join(c.dir, ".pan0-*", "archive"))
	if len(archives) > 0 {
		return context.Canceled
	}
	return c.Context.Err()
}
