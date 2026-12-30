// SPDX-License-Identifier: AGPL-3.0-or-later

package generate

// jpegn tolerates missing tables and truncated scans. Check that the input
// defines every referenced table and that each baseline MCU is present.
// No coefficients or pixels are materialized by this pass.
type tables struct {
	quant [4]bool
	huff  [2][4][]byte
}

func (t *tables) quantizers(b []byte) error {
	if len(b) == 0 {
		return errJPEG
	}
	for len(b) > 0 {
		id, precision := b[0]&15, b[0]>>4
		b = b[1:]
		if id > 3 || precision > 1 || len(b) < 64<<precision {
			return errJPEG
		}
		for range 64 {
			if b[0] == 0 && (precision == 0 || b[1] == 0) {
				return errJPEG
			}
			b = b[1<<precision:]
		}
		t.quant[id] = true
	}
	return nil
}

func (t *tables) huffman(b []byte) error {
	if len(b) == 0 {
		return errJPEG
	}
	for len(b) > 0 {
		if len(b) < 17 {
			return errJPEG
		}
		class, id := b[0]>>4, b[0]&15
		n, free := 0, 1
		for _, count := range b[1:17] {
			n += int(count)
			free = free*2 - int(count)
			// JPEG never assigns a code consisting entirely of ones.
			if free <= 0 {
				return errJPEG
			}
		}
		if class > 1 || id > 3 || n == 0 || n > 256 || len(b) < 17+n {
			return errJPEG
		}
		t.huff[class][id] = b[1 : 17+n]
		b = b[17+n:]
	}
	return nil
}

type component struct {
	h, v int
	q    byte
}

type blockTables struct{ dc, ac byte }

func (t *tables) scan(header []byte, components map[byte]component, baseline bool) ([]blockTables, error) {
	n := int(header[0])
	spectral := header[len(header)-3:]
	if baseline && (spectral[0] != 0 || spectral[1] != 63 || spectral[2] != 0) {
		return nil, errJPEG
	}
	var selected [256]bool
	var blocks []blockTables
	for k := range n {
		id, s := header[1+2*k], header[2+2*k]
		c, ok := components[id]
		if !ok || selected[id] || c.q > 3 || !t.quant[c.q] {
			return nil, errJPEG
		}
		selected[id] = true
		dc, ac := s>>4, s&15
		if dc > 3 || ac > 3 || baseline && (dc > 1 || ac > 1) {
			return nil, errJPEG
		}
		if spectral[0] == 0 && spectral[2]>>4 == 0 && t.huff[0][dc] == nil {
			return nil, errJPEG
		}
		if spectral[1] != 0 && t.huff[1][ac] == nil {
			return nil, errJPEG
		}
		count := c.h * c.v
		if n == 1 {
			count = 1
		}
		for range count {
			blocks = append(blocks, blockTables{dc, ac})
		}
	}
	if len(blocks) > 10 {
		return nil, errJPEG
	}
	return blocks, nil
}

// Each 16-bit lookahead maps to its symbol and the number of bits to
// consume, including the magnitude. A zero width denotes an invalid code.
type symbol struct{ value, width byte }
type lookup [1 << 16]symbol

func expand(header []byte, dc bool) (*lookup, error) {
	table := new(lookup)
	next, values := 0, header[16:]
	for i, count := range header[:16] {
		for range int(count) {
			v := values[0]
			values = values[1:]
			if dc && v > 11 || !dc && (v&15 > 10 || v&15 == 0 && v != 0 && v != 0xf0) {
				return nil, errJPEG
			}
			code := symbol{v, byte(i+1) + (v & 15)}
			end := next + (1 << (15 - i))
			for next < end {
				table[next] = code
				next++
			}
		}
	}
	return table, nil
}

type entropy struct {
	data []byte
	bits uint64
	n    byte
}

func (s *entropy) next(table *lookup) (byte, bool) {
	// A code can consume up to 16 Huffman bits and 11 magnitude bits.
	for s.n < 27 && len(s.data) > 0 {
		b := s.data[0]
		if b == 255 {
			if len(s.data) < 2 || s.data[1] != 0 {
				break
			}
			s.data = s.data[1:]
		}
		s.data = s.data[1:]
		s.bits |= uint64(b) << (56 - s.n)
		s.n += 8
	}
	v := table[s.bits>>48]
	if v.width == 0 || s.n < v.width {
		return 0, false
	}
	s.bits <<= v.width
	s.n -= v.width
	return v.value, true
}

func (t *tables) checkBaseline(data []byte, blocks []blockTables, units, restart int) error {
	var dc, ac [2]*lookup
	var err error
	for _, b := range blocks {
		if dc[b.dc] == nil {
			dc[b.dc], err = expand(t.huff[0][b.dc], true)
			if err != nil {
				return err
			}
		}
		if ac[b.ac] == nil {
			ac[b.ac], err = expand(t.huff[1][b.ac], false)
			if err != nil {
				return err
			}
		}
	}
	s := entropy{data: data}
	for unit := range units {
		if restart > 0 && unit != 0 && unit%restart == 0 {
			if s.n > 7 || len(s.data) < 2 || s.data[0] != 255 || s.data[1] != byte(0xd0+(unit/restart-1)%8) {
				return errJPEG
			}
			s = entropy{data: s.data[2:]}
		}
		for _, b := range blocks {
			if _, ok := s.next(dc[b.dc]); !ok {
				return errJPEG
			}
			for k := 1; k < 64; {
				v, ok := s.next(ac[b.ac])
				if !ok {
					return errJPEG
				}
				if v == 0 {
					break
				}
				k += int(v>>4) + 1
				if k > 64 {
					return errJPEG
				}
			}
		}
	}
	if s.n > 7 || len(s.data) != 0 {
		return errJPEG
	}
	return nil
}
