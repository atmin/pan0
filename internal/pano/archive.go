// SPDX-License-Identifier: AGPL-3.0-or-later

package pano

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"fmt"
	"hash/crc32"
	"image/jpeg"
	"io"
	"math"
)

var le = binary.LittleEndian

// readEntry checks the fixed local header rather than trusting offsets from
// the central directory. The caller limits allocation before reading.
func readEntry(r io.ReaderAt, pos int64, name string, limit int) ([]byte, error) {
	h := make([]byte, HeaderSize+len(name))
	if _, err := r.ReadAt(h, pos); err != nil {
		return nil, err
	}
	n := le.Uint32(h[18:])
	if string(h[:4]) != "PK\x03\x04" || le.Uint32(h[6:]) != 0 || n == 0 || n > uint32(limit) || le.Uint32(h[22:]) != n ||
		le.Uint32(h[26:]) != uint32(len(name)) || string(h[30:]) != name || le.Uint32(h[10:]) != 0x00210000 {
		return nil, fmt.Errorf("noncanonical local header for %s", name)
	}
	data := make([]byte, n)
	if _, err := r.ReadAt(data, pos+int64(len(h))); err != nil {
		return nil, err
	}
	if crc32.ChecksumIEEE(data) != le.Uint32(h[14:]) {
		return nil, fmt.Errorf("CRC mismatch for %s", name)
	}
	return data, nil
}

// Validate checks a complete file before publication. Clients can instead
// fetch the index and verify individual JPEG records as needed.
func Validate(r io.ReaderAt, size int64) (*Index, error) {
	data, err := readEntry(r, 0, IndexName, MaxIndex)
	if err != nil {
		return nil, err
	}
	idx, err := Parse(data)
	if err != nil {
		return nil, err
	}
	entries := idx.Entries()
	zr, err := zip.NewReader(r, size)
	if err != nil {
		return nil, err
	}
	if len(zr.File) != len(entries)+1 || zr.Comment != "" {
		return nil, fmt.Errorf("unexpected ZIP directory")
	}
	var pos, dirSize int64
	for i, file := range zr.File {
		name := IndexName
		if i > 0 {
			e := entries[i-1]
			name = e.Name
			data, err = readEntry(r, pos, name, MaxJPEG)
			if err != nil {
				return nil, err
			}
			if int64(len(data)) != e.Record[1] || int64(file.CRC32) != e.Record[2] {
				return nil, fmt.Errorf("record mismatch for %s", name)
			}
			if err := checkJPEG(data, e.Width, e.Height); err != nil {
				return nil, fmt.Errorf("%s: %w", name, err)
			}
		}
		off, err := file.DataOffset()
		if err != nil {
			return nil, err
		}
		if file.Name != name || file.Comment != "" || file.Flags != 0 || file.Method != zip.Store || file.ModifiedDate != 33 || file.ModifiedTime != 0 ||
			off != pos+int64(HeaderSize+len(name)) || file.CompressedSize64 != uint64(len(data)) || file.UncompressedSize64 != uint64(len(data)) || file.CRC32 != crc32.ChecksumIEEE(data) {
			return nil, fmt.Errorf("directory mismatch for %s", name)
		}
		if pos < math.MaxUint32 {
			if len(file.Extra) != 0 {
				return nil, fmt.Errorf("unexpected extra fields")
			}
		} else if len(file.Extra) != 12 || le.Uint32(file.Extra) != 0x00080001 || le.Uint64(file.Extra[4:]) != uint64(pos) {
			return nil, fmt.Errorf("invalid ZIP64 offset")
		}
		dirSize += int64(46 + len(name) + len(file.Extra))
		pos = off + int64(len(data))
	}
	if err := directoryEnd(r, size, pos, dirSize, int64(len(zr.File))); err != nil {
		return nil, err
	}
	return idx, nil
}

// archive/zip accepts some inconsistent end records. Check the original
// fields against the entries actually seen, including ZIP64 when required.
func directoryEnd(r io.ReaderAt, size, offset, length, count int64) error {
	bad := fmt.Errorf("invalid end of ZIP directory")
	pos := offset + length
	large := offset >= math.MaxUint32 || length >= math.MaxUint32 || count >= math.MaxUint16
	if large {
		var b [76]byte
		if _, err := r.ReadAt(b[:], pos); err != nil {
			return err
		}
		if string(b[:4]) != "PK\x06\x06" || le.Uint64(b[4:]) != 44 || le.Uint64(b[16:]) != 0 ||
			le.Uint64(b[24:]) != uint64(count) || le.Uint64(b[32:]) != uint64(count) ||
			le.Uint64(b[40:]) != uint64(length) || le.Uint64(b[48:]) != uint64(offset) ||
			string(b[56:60]) != "PK\x06\x07" || le.Uint32(b[60:]) != 0 ||
			le.Uint64(b[64:]) != uint64(pos) || le.Uint32(b[72:]) != 1 {
			return bad
		}
		pos += 76
	}
	var b [22]byte
	if pos+int64(len(b)) != size {
		return bad
	}
	if _, err := r.ReadAt(b[:], pos); err != nil {
		return err
	}
	matches := func(field, value, limit int64) bool { return field == value || (large && field == limit) }
	if string(b[:4]) != "PK\x05\x06" || le.Uint32(b[4:]) != 0 || le.Uint16(b[20:]) != 0 ||
		!matches(int64(le.Uint16(b[8:])), count, math.MaxUint16) ||
		!matches(int64(le.Uint16(b[10:])), count, math.MaxUint16) ||
		!matches(int64(le.Uint32(b[12:])), length, math.MaxUint32) ||
		!matches(int64(le.Uint32(b[16:])), offset, math.MaxUint32) {
		return bad
	}
	return nil
}

// One baseline scan. Only the default JFIF marker is allowed as metadata.
// Check dimensions before Decode so a small record cannot allocate a giant image.
func checkJPEG(data []byte, w, h int) error {
	bad := fmt.Errorf("invalid or unstripped baseline JPEG")
	if len(data) < 4 || data[0] != 255 || data[1] != 0xd8 {
		return bad
	}
	components := 0
	for i := 2; i+4 <= len(data); {
		marker := data[i+1]
		n := int(binary.BigEndian.Uint16(data[i+2:]))
		if data[i] != 255 || n < 2 || i+2+n > len(data) {
			return bad
		}
		seg := data[i+4 : i+2+n]
		i += n + 2
		switch marker {
		case 0xe0:
			if i != 20 || string(seg) != "JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00" {
				return bad
			}
		case 0xdb, 0xc4: // quantization and Huffman tables
		case 0xc0:
			if components != 0 || len(seg) < 6 || seg[0] != 8 || (seg[5] != 1 && seg[5] != 3) || int(binary.BigEndian.Uint16(seg[1:])) != h || int(binary.BigEndian.Uint16(seg[3:])) != w {
				return bad
			}
			components = int(seg[5])
		case 0xda:
			// Decode checks uniqueness and membership of scan selectors.
			// Requiring the frame count then guarantees complete coverage.
			if components == 0 || len(seg) != 4+2*components || int(seg[0]) != components ||
				!bytes.Equal(seg[len(seg)-3:], []byte{0, 63, 0}) || !bytes.HasSuffix(data[i:], []byte{0xff, 0xd9}) {
				return bad
			}
			for i < len(data)-2 {
				j := bytes.IndexByte(data[i:len(data)-2], 255)
				if j < 0 {
					break
				}
				if data[i+j+1] != 0 {
					return bad
				}
				i += j + 2
			}
			_, err := jpeg.Decode(bytes.NewReader(data))
			return err
		default:
			return bad
		}
	}
	return bad
}
