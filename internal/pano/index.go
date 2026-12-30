// SPDX-License-Identifier: AGPL-3.0-or-later

// Package pano describes the portable v1 panorama archive.
package pano

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"slices"
	"unicode/utf8"
)

const (
	IndexName  = "panorama.json"
	HeaderSize = 30
	MaxIndex   = 4 << 20
	MaxJPEG    = 8 << 20
	MaxPreview = 2048
	MaxTiles   = 65536
)

type Bounds [4]float64 // west, east, south, north in degrees

func (b Bounds) Valid() bool {
	w, e, s, n := b[0], b[1], b[2], b[3]
	return -180 <= w && w < e && e <= 180 && -90 <= s && s < n && n <= 90
}

type Record [3]int64 // offset from end of JSON, byte length, IEEE CRC-32

// The default JSON array decoder silently drops extra elements and fills
// missing elements with zeros. Both would change the wire representation.
func exactArray[T any](data []byte, dst []T) error {
	var a []*T
	if err := json.Unmarshal(data, &a); err != nil || len(a) != len(dst) {
		return fmt.Errorf("expected %d values", len(dst))
	}
	for i, v := range a {
		if v == nil {
			return fmt.Errorf("null array member")
		}
		dst[i] = *v
	}
	return nil
}

func (b *Bounds) UnmarshalJSON(data []byte) error { return exactArray(data, b[:]) }
func (r *Record) UnmarshalJSON(data []byte) error { return exactArray(data, r[:]) }

type Index struct {
	Version  int     `json:"version"`
	Width    int     `json:"width"`
	Height   int     `json:"height"`
	TileSize int     `json:"tileSize"`
	Bounds   Bounds  `json:"bounds"`
	Preview  Preview `json:"preview"`
	Levels   []Level `json:"levels"`
}

type Preview struct {
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Record Record `json:"record"`
}

type Level struct {
	Width  int      `json:"width"`
	Height int      `json:"height"`
	Tiles  []Record `json:"tiles"`
}

func Geometry(w, h, size int) ([]Level, error) {
	if w < 1 || w > 65535 || h < 1 || h > 65535 || (size != 512 && size != 1024) {
		return nil, fmt.Errorf("invalid dimensions %dx%d or tile size %d", w, h, size)
	}
	var levels []Level
	total := 0
	for {
		count := ((w + size - 1) / size) * ((h + size - 1) / size)
		total += count
		if total > MaxTiles {
			return nil, fmt.Errorf("too many tiles")
		}
		levels = append(levels, Level{w, h, make([]Record, count)})
		if count == 1 {
			break
		}
		w, h = (w+1)/2, (h+1)/2
	}
	slices.Reverse(levels)
	return levels, nil
}

type Entry struct {
	Name          string
	Width, Height int
	Record        *Record
}

// Entries follows the physical archive order. Updating a record also updates
// the index, so the writer can fill offsets after measuring each JPEG.
func (x *Index) Entries() []Entry {
	p := &x.Preview
	entries := []Entry{{"preview.jpg", p.Width, p.Height, &p.Record}}
	for z, l := range x.Levels {
		cols := (l.Width + x.TileSize - 1) / x.TileSize
		for i := range l.Tiles {
			col, row := i%cols, i/cols
			entries = append(entries, Entry{fmt.Sprintf("tiles/%d/%d_%d.jpg", z, col, row), min(x.TileSize, l.Width-col*x.TileSize), min(x.TileSize, l.Height-row*x.TileSize), &l.Tiles[i]})
		}
	}
	return entries
}

// Parse checks the geometry before using any counts for coordinate arithmetic.
func Parse(data []byte) (*Index, error) {
	if len(data) == 0 || len(data) > MaxIndex || !utf8.Valid(data) {
		return nil, fmt.Errorf("invalid panorama index")
	}
	var x Index
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if err := d.Decode(&x); err != nil {
		return nil, err
	}
	if err := d.Decode(new(any)); err != io.EOF {
		return nil, fmt.Errorf("data after index")
	}
	if x.Version != 1 || !x.Bounds.Valid() {
		return nil, fmt.Errorf("unsupported version or invalid bounds")
	}
	levels, err := Geometry(x.Width, x.Height, x.TileSize)
	if err != nil {
		return nil, err
	}
	p := x.Preview
	if p.Width < 1 || p.Height < 1 || p.Width > min(MaxPreview, x.Width) || p.Height > min(MaxPreview, x.Height) {
		return nil, fmt.Errorf("invalid preview size")
	}
	if len(levels) != len(x.Levels) {
		return nil, fmt.Errorf("wrong level count")
	}
	for i, want := range levels {
		got := x.Levels[i]
		if got.Width != want.Width || got.Height != want.Height || len(got.Tiles) != len(want.Tiles) {
			return nil, fmt.Errorf("invalid geometry at level %d", i)
		}
	}
	var end int64
	for _, entry := range x.Entries() {
		r := entry.Record
		if r[0] != end+int64(HeaderSize+len(entry.Name)) || r[1] < 1 || r[1] > MaxJPEG || r[2] < 0 || r[2] > math.MaxUint32 {
			return nil, fmt.Errorf("invalid record for %s", entry.Name)
		}
		end = r[0] + r[1]
	}
	return &x, nil
}
