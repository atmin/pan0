// SPDX-License-Identifier: AGPL-3.0-or-later

package generate

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"os"
)

// jpegn v0.7.2 limits an image to min(2^28, MaxInt/64) pixels. Its
// non-streaming paths also keep whole image planes and possibly coefficients.
const (
	maxPixels      = min(1<<28, math.MaxInt>>6)
	maxWholePixels = min(210_000_000, maxPixels)
	maxCompressed  = 512 << 20
)

type frame struct {
	width, height, orientation int
	stream                     bool
}

func load(path string) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if !st.Mode().IsRegular() || st.Size() < 4 || st.Size() > maxCompressed {
		return nil, fmt.Errorf("expected a JPEG file up to %d MiB", maxCompressed>>20)
	}
	data := make([]byte, int(st.Size()))
	if _, err := f.ReadAt(data, 0); err != nil {
		return nil, err
	}
	return data, nil
}

var be = binary.BigEndian
var errJPEG = errors.New("invalid or truncated JPEG")

// inspect checks the complete marker stream before handing compressed data
// to the permissive decoder. In particular, never treat a missing EOI as success.
func inspect(data []byte) (frame, error) {
	var f frame
	if len(data) < 4 || data[0] != 255 || data[1] != 0xd8 {
		return f, errJPEG
	}
	components, scans, unitHeight, unitWidth, restart := 0, 0, 0, 0, 0
	baseline := false
	var t tables
	ids := make(map[byte]component)
	var covered [256]bool
	for i := 2; i < len(data); {
		if data[i] != 255 {
			return f, errJPEG
		}
		for i < len(data) && data[i] == 255 {
			i++
		}
		if i == len(data) {
			return f, errJPEG
		}
		marker := data[i]
		i++
		if marker == 0xd9 {
			for id := range ids {
				if !covered[id] {
					return f, errJPEG
				}
			}
			if scans == 0 || i != len(data) {
				return f, errJPEG
			}
			if f.orientation == 0 {
				f.orientation = 1
			}
			f.stream = f.stream && scans == 1 && f.orientation == 1 && f.height > unitHeight*3
			limit := maxWholePixels
			if f.stream {
				limit = maxPixels
			}
			if int64(f.width)*int64(f.height) > int64(limit) {
				return f, fmt.Errorf("JPEG exceeds the %d pixel limit for this decoding path", limit)
			}
			return f, nil
		}
		if i+2 > len(data) {
			return f, errJPEG
		}
		length := int(be.Uint16(data[i:]))
		if length < 2 || i+length > len(data) {
			return f, errJPEG
		}
		body := data[i+2 : i+length]
		i += length
		switch marker {
		case 0xc0, 0xc2:
			if components != 0 || len(body) < 6 || body[0] != 8 {
				return f, errJPEG
			}
			components = int(body[5])
			if components != 1 && components != 3 {
				return f, errors.New("expected grayscale or three-component JPEG")
			}
			if len(body) != 6+components*3 {
				return f, errJPEG
			}
			f.height = int(be.Uint16(body[1:]))
			f.width = int(be.Uint16(body[3:]))
			// Apply jpegn's corrupt-dimension guard to the standard decoder too.
			pixels := int64(f.width) * int64(f.height)
			if pixels == 0 || pixels > int64(len(data))*1024 {
				return f, errJPEG
			}
			for k := range components {
				id := body[6+3*k]
				if _, exists := ids[id]; exists {
					return f, errJPEG
				}
				sampling := body[7+3*k]
				if sampling>>4 < 1 || sampling>>4 > 4 || sampling&15 < 1 || sampling&15 > 4 {
					return f, errJPEG
				}
				c := component{int(sampling >> 4), int(sampling & 15), body[8+3*k]}
				ids[id] = c
				unitHeight = max(unitHeight, 8*c.v)
				unitWidth = max(unitWidth, 8*c.h)
			}
			if components == 1 {
				unitWidth, unitHeight = 8, 8
			}
			baseline = marker == 0xc0
		case 0xdb:
			if err := t.quantizers(body); err != nil {
				return f, err
			}
		case 0xc4:
			if err := t.huffman(body); err != nil {
				return f, err
			}
		case 0xdd:
			if len(body) != 2 {
				return f, errJPEG
			}
			restart = int(be.Uint16(body))
		case 0xe1:
			if bytes.HasPrefix(body, []byte("Exif\x00\x00")) {
				n, err := orientation(body[6:])
				if err != nil {
					return f, err
				}
				if n != 0 {
					if f.orientation != 0 {
						return f, errors.New("duplicate EXIF orientation")
					}
					f.orientation = n
				}
			}
		case 0xda:
			if components == 0 || len(body) < 6 || int(body[0]) > components || len(body) != 4+2*int(body[0]) {
				return f, errJPEG
			}
			blocks, err := t.scan(body, ids, baseline)
			if err != nil {
				return f, err
			}
			for k := range int(body[0]) {
				id := body[1+k*2]
				if baseline && covered[id] {
					return f, errJPEG
				}
				covered[id] = true
			}
			scans++
			f.stream = baseline && int(body[0]) == components
			// Entropy data escapes 0xff and may contain standalone restart markers.
			start := i
			for {
				j := bytes.IndexByte(data[i:], 255)
				if j < 0 || i+j+1 >= len(data) {
					return f, errJPEG
				}
				i += j
				if next := data[i+1]; next != 0 && (next < 0xd0 || next > 0xd7) {
					break
				}
				i += 2
			}
			if start == i {
				return f, errJPEG
			}
			if f.stream {
				units := ((f.width + unitWidth - 1) / unitWidth) * ((f.height + unitHeight - 1) / unitHeight)
				if err := t.checkBaseline(data[start:i], blocks, units, restart); err != nil {
					return f, err
				}
			}
		default:
			if marker != 0xfe && (marker < 0xe0 || marker > 0xef) {
				return f, fmt.Errorf("unsupported JPEG marker 0x%02x", marker)
			}
		}
	}
	return f, errJPEG
}

// Read only IFD0's SHORT orientation. Invalid orientation metadata must
// never silently turn a rotated image into a differently shaped panorama.
func orientation(tiff []byte) (int, error) {
	invalid := errors.New("invalid EXIF orientation or TIFF header")
	if len(tiff) < 8 {
		return 0, invalid
	}
	var order binary.ByteOrder
	switch string(tiff[:2]) {
	case "II":
		order = binary.LittleEndian
	case "MM":
		order = binary.BigEndian
	default:
		return 0, invalid
	}
	pos := int64(order.Uint32(tiff[4:]))
	if order.Uint16(tiff[2:]) != 42 || pos < 8 || pos+2 > int64(len(tiff)) {
		return 0, invalid
	}
	count := int(order.Uint16(tiff[pos:]))
	entries := tiff[pos+2:]
	if count > len(entries)/12 {
		return 0, invalid
	}
	n := 0
	for i := range count {
		e := entries[i*12:]
		if order.Uint16(e) != 0x112 {
			continue
		}
		v := int(order.Uint16(e[8:]))
		if n != 0 || order.Uint16(e[2:]) != 3 || order.Uint32(e[4:]) != 1 || v < 1 || v > 8 {
			return 0, invalid
		}
		n = v
	}
	return n, nil
}
