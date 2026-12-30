// SPDX-License-Identifier: AGPL-3.0-or-later

package generate

import (
	"bytes"
	"testing"

	"github.com/gen2brain/jpegn"
)

func TestTruncatedEntropy(t *testing.T) {
	for _, progressive := range []bool{false, true} {
		b := source(t, pixels(1025, 513), jpegn.EncodeOptions{Progressive: progressive})
		f, err := inspect(b)
		if err != nil || f.stream == progressive {
			t.Fatalf("incorrect fixture decoding path: %+v %v", f, err)
		}
		// Retaining the EOI marker alone cannot prove all MCUs are present.
		bad := append(bytes.Clone(b[:len(b)/2]), 0xff, 0xd9)
		in, out := paths(t, bad)
		if err := Pack(t.Context(), in, out, defaults); err == nil {
			t.Errorf("accepted half the entropy stream, progressive=%v", progressive)
			continue
		}
		assertClean(t, out)
	}
}

func TestUndefinedTables(t *testing.T) {
	b := source(t, pixels(289, 160), jpegn.EncodeOptions{})
	dqt := bytes.Index(b, []byte{255, 0xdb})
	dht := bytes.Index(b, []byte{255, 0xc4})
	sof := bytes.Index(b, []byte{255, 0xc0})
	sos := bytes.Index(b, []byte{255, 0xda})
	if dqt < 0 || dht < 0 || sof < 0 || sos < 0 {
		t.Fatal("missing markers in fixture")
	}
	for _, m := range []struct {
		name  string
		pos   int
		value byte
	}{
		{"bad DC selector", sos + 6, 0x40},
		{"bad AC selector", sos + 6, 0x04},
		{"missing quantization table", dqt + 1, 0xe2},
		{"missing Huffman table", dht + 1, 0xe2},
		{"undefined quantization table", sof + 12, 3},
		{"invalid Huffman tree", dht + 5, 255},
		{"zero quantizer", dqt + 5, 0},
	} {
		bad := bytes.Clone(b)
		bad[m.pos] = m.value
		if _, err := inspect(bad); err == nil {
			t.Errorf("accepted %s", m.name)
		}
	}
}

func TestScanSampling(t *testing.T) {
	for _, sampling := range []jpegn.Subsampling{jpegn.Subsample444, jpegn.Subsample420, jpegn.Subsample422, jpegn.Subsample440, jpegn.SubsampleGray} {
		for _, interval := range []int{0, 1, 7, 128} {
			b := source(t, pixels(295, 173), jpegn.EncodeOptions{Subsampling: sampling, RestartInterval: interval, OptimizeCoding: true})
			if _, err := inspect(b); err != nil {
				t.Fatalf("subsampling=%v restart=%d: %v", sampling, interval, err)
			}
			if interval == 7 {
				convert(t, b)
				rst := bytes.Index(b, []byte{255, 0xd0})
				if rst < 0 {
					t.Fatal("no restart marker in test image")
				}
				b[rst+1] = 0xd2
				if _, err := inspect(b); err == nil {
					t.Error("accepted incorrect restart marker")
				}
			}
		}
	}
}

func TestScanExtents(t *testing.T) {
	b := source(t, pixels(119, 87), jpegn.EncodeOptions{})
	// A complete set of MCUs must end in at most seven bits of byte padding.
	for _, trailer := range [][]byte{{1, 2, 3}, {255, 0xd1}} {
		extra := append(bytes.Clone(b[:len(b)-2]), trailer...)
		if _, err := inspect(append(extra, 255, 0xd9)); err == nil {
			t.Error("accepted trailing entropy")
		}
	}
	// Check the whole-frame fallback before it can allocate oversized coefficient arrays.
	p := source(t, pixels(99, 55), jpegn.EncodeOptions{Progressive: true})
	frame := bytes.Index(p, []byte{0xff, 0xc2})
	copy(p[frame+5:], []byte{0x27, 0x10, 0x4e, 0x20}) // 20,000 × 10,000
	if _, err := inspect(p); err == nil {
		t.Error("accepted implausible expansion ratio")
	}
}
