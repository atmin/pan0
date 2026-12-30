// SPDX-License-Identifier: AGPL-3.0-or-later

package pano

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"image/jpeg"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func loadFixture(t *testing.T, name string) []byte {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("../../testdata", name+".pano.zip"))
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestGolden(t *testing.T) {
	for _, name := range []string{"tiny", "partial"} {
		t.Run(name, func(t *testing.T) {
			b := loadFixture(t, name)
			idx, err := Validate(bytes.NewReader(b), int64(len(b)))
			if err != nil {
				t.Fatal(err)
			}
			if name == "partial" && (idx.Width != 1025 || idx.Height != 513 || idx.Bounds != (Bounds{-140, 100, -50, 70}) || len(idx.Levels[2].Tiles) != 6) {
				t.Fatalf("bad geometry: %+v", idx)
			}
			zr, err := zip.NewReader(bytes.NewReader(b), int64(len(b)))
			if err != nil {
				t.Fatal(err)
			}
			end := 43 + int(zr.File[0].UncompressedSize64)
			records := []Record{idx.Preview.Record}
			for _, l := range idx.Levels {
				records = append(records, l.Tiles...)
			}
			for i, r := range records {
				f, err := zr.File[i+1].Open()
				if err != nil {
					t.Fatal(err)
				}
				want, err := io.ReadAll(f)
				f.Close()
				if err != nil {
					t.Fatal(err)
				}
				got := b[int64(end)+r[0] : int64(end)+r[0]+r[1]]
				if !bytes.Equal(got, want) || int64(crc32.ChecksumIEEE(got)) != r[2] {
					t.Fatalf("range %d does not match ZIP", i)
				}
				if i == len(records)-1 && name == "partial" {
					img, err := jpeg.Decode(bytes.NewReader(got))
					if err != nil || img.Bounds().Dx() != 1 || img.Bounds().Dy() != 1 {
						t.Fatalf("clipped corner: %v", err)
					}
				}
			}
		})
	}
}

func TestGeometry(t *testing.T) {
	for _, c := range []struct{ w, h, s, levels, tiles int }{{1, 1, 1024, 1, 1}, {1025, 513, 512, 3, 9}, {20000, 10000, 1024, 6, 274}, {20000, 10000, 512, 7, 1074}} {
		levels, err := Geometry(c.w, c.h, c.s)
		if err != nil {
			t.Fatal(err)
		}
		n := 0
		for _, l := range levels {
			n += len(l.Tiles)
		}
		if len(levels) != c.levels || n != c.tiles {
			t.Fatalf("%v => %d levels, %d tiles", c, len(levels), n)
		}
	}
	for _, args := range [][3]int{{0, 1, 512}, {12, 8, 513}, {65536, 1, 1024}} {
		if _, err := Geometry(args[0], args[1], args[2]); err == nil {
			t.Errorf("accepted %v", args)
		}
	}
}

func TestMalformed(t *testing.T) {
	b := loadFixture(t, "tiny")
	start := bytes.Index(b, []byte{0xff, 0xd8})
	cd := bytes.Index(b, []byte("PK\x01\x02"))
	for name, offset := range map[string]int{"name": 30, "unknown version": 54, "compression": 8, "descriptor": 6, "extra": 28, "bad JPEG": start + 13, "directory order": cd + 46, "directory CRC": cd + 16, "relative offset": cd + 42} {
		t.Run(name, func(t *testing.T) {
			bad := bytes.Clone(b)
			bad[offset] ^= 1
			if _, err := Validate(bytes.NewReader(bad), int64(len(bad))); err == nil {
				t.Fatal("accepted corrupt ZIP")
			}
		})
	}
	for _, bad := range [][]byte{b[:30], b[:len(b)-1], append(bytes.Clone(b), 1), append([]byte{0}, b...)} {
		if _, err := Validate(bytes.NewReader(bad), int64(len(bad))); err == nil {
			t.Error("accepted invalid boundary")
		}
	}
}

func TestOffsets(t *testing.T) {
	b := loadFixture(t, "tiny")
	zr, err := zip.NewReader(bytes.NewReader(b), int64(len(b)))
	if err != nil {
		t.Fatal(err)
	}
	raw := b[43 : 43+zr.File[0].UncompressedSize]
	idx, err := Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	for i, change := range []func(*Index){
		func(x *Index) { x.Preview.Record[0]++ },
		func(x *Index) { x.Preview.Record[1] = 0 },
		func(x *Index) { x.Levels[0].Tiles[0][0] = 1 << 56 },
		func(x *Index) { x.Levels[0].Tiles[0][2] = -1 },
		func(x *Index) { x.Levels[0].Tiles = nil },
		func(x *Index) { x.Preview.Height = 0 },
		func(x *Index) { x.Version++ },
		func(x *Index) { x.Bounds[1] = x.Bounds[0] },
	} {
		var modified Index
		if err := json.Unmarshal(raw, &modified); err != nil {
			t.Fatal(err)
		}
		change(&modified)
		d, _ := json.Marshal(modified)
		if _, err := Parse(d); err == nil {
			t.Errorf("mutation %d accepted", i)
		}
	}
	if idx.Preview.Record[0] != 41 {
		t.Fatal(idx)
	}
}

func TestZIP64(t *testing.T) {
	out := filepath.Join(t.TempDir(), "high.zip")
	b, err := exec.Command("python3", "../../testdata/make.py", "--sparse", out).CombinedOutput()
	if err != nil {
		t.Fatalf("sparse ZIP64 fixture: %v: %s", err, b)
	}
	offset, err := strconv.ParseInt(strings.TrimSpace(string(b)), 10, 64)
	if err != nil || offset <= 1<<32 {
		t.Fatalf("offset: %s", b)
	}
	file, err := os.Open(out)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	st, err := file.Stat()
	if err != nil {
		t.Fatal(err)
	}
	zr, err := zip.NewReader(file, st.Size())
	if err != nil {
		t.Fatal(err)
	}
	f := zr.File[len(zr.File)-1]
	if off, err := f.DataOffset(); err != nil || off != offset {
		t.Fatal(off, err)
	}
	if _, err := jpeg.Decode(io.NewSectionReader(file, offset, int64(f.UncompressedSize64))); err != nil {
		t.Fatal(err)
	}
	if _, err := Validate(file, st.Size()); err == nil {
		t.Fatal("accepted sparse placeholder")
	}
}

func TestGoldenWide(t *testing.T) {
	out := filepath.Join(t.TempDir(), "wide.zip")
	if b, err := exec.Command("python3", "../../testdata/make.py", "--wide", out).CombinedOutput(); err != nil {
		t.Fatalf("%v: %s", err, b)
	}
	f, err := os.Open(out)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		t.Fatal(err)
	}
	zr, err := zip.NewReader(f, st.Size())
	if err != nil {
		t.Fatal(err)
	}
	n := zr.File[0].UncompressedSize64
	if n < 16384 {
		t.Fatal(n)
	}
	idx := make([]byte, n)
	if _, err := f.ReadAt(idx, 43); err != nil {
		t.Fatal(err)
	}
	if _, err := Parse(idx); err != nil {
		t.Fatal(fmt.Errorf("wide index: %w", err))
	}
}

func TestMalformedJPEG(t *testing.T) {
	b := loadFixture(t, "tiny")
	jpg := b[288:1087]
	if err := checkJPEG(jpg, 13, 9); err != nil {
		t.Fatal(err)
	}
	for name, data := range map[string][]byte{
		"metadata":    bytes.Replace(jpg, []byte{255, 224}, []byte{255, 225}, 1),
		"thumbnail":   bytes.Replace(jpg, []byte("JFIF"), []byte("JFXX"), 1),
		"truncated":   jpg[:len(jpg)-2],
		"trailing":    append(bytes.Clone(jpg), 0, 255, 217),
		"progressive": bytes.Replace(jpg, []byte{255, 192}, []byte{255, 194}, 1),
	} {
		if err := checkJPEG(data, 13, 9); err == nil {
			t.Errorf("accepted %s", name)
		}
	}
	if err := checkJPEG(jpg, 12, 9); err == nil {
		t.Fatal("ignored dimensions")
	}
}

func TestMalformedDirectoryEnd(t *testing.T) {
	b := loadFixture(t, "tiny")
	for name, pos := range map[string]int{"disk": 4, "start disk": 6, "count on disk": 8, "total count": 10, "size": 12, "offset": 16} {
		t.Run(name, func(t *testing.T) {
			broken := bytes.Clone(b)
			// Mutate only the raw EOCD. The preceding headers and payloads are valid.
			tail := broken[len(broken)-22:]
			if pos == 12 {
				le.PutUint32(tail[pos:], le.Uint32(tail[pos:])-1)
			} else {
				tail[pos]++
			}
			if _, err := Validate(bytes.NewReader(broken), int64(len(broken))); err == nil {
				t.Fatal("accepted inconsistent directory end")
			}
		})
	}
}

func TestMalformedScan(t *testing.T) {
	jpg := loadFixture(t, "tiny")[288:1087]
	sos := bytes.Index(jpg, []byte{0xff, 0xda})
	if sos < 0 || jpg[sos+4] != 3 {
		t.Fatal("missing three-channel scan")
	}
	for name, pos := range map[string]int{"selection start": 11, "selection end": 12, "approximation": 13, "unknown component": 5} {
		bad := bytes.Clone(jpg)
		bad[sos+pos] ^= 4
		if err := checkJPEG(bad, 13, 9); err == nil {
			t.Errorf("accepted %s", name)
		}
	}
	bad := append(bytes.Clone(jpg[:sos+9]), jpg[sos+11:]...)
	bad[sos+3] -= 2
	bad[sos+4]--
	if err := checkJPEG(bad, 13, 9); err == nil {
		t.Error("accepted a missing component")
	}
}
