// SPDX-License-Identifier: AGPL-3.0-or-later

package generate

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"image/draw"
	"image/jpeg"
	"io"

	"github.com/atmin/pan0/internal/pano"
	"github.com/gen2brain/jpegn"
)

// A strip holds one horizontal row of tiles. Pairs of input rows feed the
// next smaller level immediately, before the strip is reused.
type strip struct {
	level   pano.Level
	pixels  *image.RGBA
	y, tile int
	smaller *strip
	preview *thumbnail
}

type thumbnail struct {
	image *image.RGBA
	sums  [][4]int
}

func render(ctx context.Context, data []byte, f frame, idx *pano.Index, out *spool) error {
	width, height := f.width, f.height
	if f.orientation >= 5 {
		width, height = height, width
	}
	levels, err := pano.Geometry(width, height, idx.TileSize)
	if err != nil {
		return err
	}
	idx.Width, idx.Height, idx.Levels = width, height, levels
	side := max(width, height)
	fit := func(n int) int { return max(1, (n*min(side, pano.MaxPreview)+side/2)/side) }
	pw, ph := fit(width), fit(height)
	idx.Preview = pano.Preview{Width: pw, Height: ph}
	thumb := thumbnail{image.NewRGBA(image.Rect(0, 0, pw, ph)), make([][4]int, pw)}
	var top *strip
	assigned := false
	for _, l := range levels {
		top = &strip{level: l, smaller: top, pixels: image.NewRGBA(image.Rect(0, 0, l.Width, min(l.Height, idx.TileSize)))}
		if !assigned && l.Width >= pw && l.Height >= ph {
			top.preview = &thumb
			assigned = true
		}
	}
	if err := decode(ctx, data, f, func(row []byte) error {
		dst := top.row()
		if len(row) == width {
			for i, v := range row {
				p := dst[4*i:]
				p[0], p[1], p[2], p[3] = v, v, v, 255
			}
		} else if len(row) == len(dst) {
			copy(dst, row)
		} else {
			return fmt.Errorf("invalid decoded row size")
		}
		return top.advance(ctx, out)
	}); err != nil {
		return err
	}
	if top.y != height {
		return fmt.Errorf("missing rows")
	}
	return out.encode(thumb.image, &idx.Preview.Record)
}

func decode(ctx context.Context, data []byte, f frame, emit func([]byte) error) error {
	if !f.stream {
		// Multi-scan input needs full-frame storage anyway. Use the
		// standard decoder for strict progressive entropy validation.
		decoded, err := jpeg.Decode(bytes.NewReader(data))
		if err != nil {
			return err
		}
		img := jpegn.Orient(decoded, f.orientation)
		row := image.NewRGBA(image.Rect(0, 0, img.Bounds().Dx(), 1))
		for y := range img.Bounds().Dy() {
			if err := ctx.Err(); err != nil {
				return err
			}
			draw.Draw(row, row.Bounds(), img, image.Pt(0, y), draw.Src)
			if err := emit(row.Pix); err != nil {
				return err
			}
		}
		return nil
	}
	reader, err := jpegn.NewRowReader(data)
	if err != nil {
		return err
	}
	defer reader.Close()
	if reader.Width() != f.width || reader.Height() != f.height {
		return fmt.Errorf("JPEG dimensions changed")
	}
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		band, n, err := reader.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		stride := reader.RowBytes()
		for i := range n {
			if err := emit(band[i*stride : (i+1)*stride]); err != nil {
				return err
			}
		}
	}
}

func (s *strip) row() []byte {
	stride := s.pixels.Stride
	start := s.y % s.pixels.Rect.Dy() * stride
	return s.pixels.Pix[start : start+stride]
}

func (s *strip) advance(ctx context.Context, out *spool) error {
	row := s.row()
	if s.preview != nil {
		s.preview.add(row, s.y, s.level.Height)
	}
	s.y++
	last := s.y == s.level.Height
	if s.smaller != nil && (s.y%2 == 0 || last) {
		first := row
		if s.y%2 == 0 {
			stride := s.pixels.Stride
			start := (s.y - 2) % s.pixels.Rect.Dy() * stride
			first = s.pixels.Pix[start : start+stride]
		}
		halve(s.smaller.row(), first, row)
		if err := s.smaller.advance(ctx, out); err != nil {
			return err
		}
	}
	used := (s.y-1)%s.pixels.Rect.Dy() + 1
	if used == s.pixels.Rect.Dy() || last {
		for x := 0; x < s.level.Width; x += out.tileSize {
			if err := ctx.Err(); err != nil {
				return err
			}
			tile := s.pixels.SubImage(image.Rect(x, 0, x+out.tileSize, used))
			if err := out.encode(tile, &s.level.Tiles[s.tile]); err != nil {
				return err
			}
			s.tile++
		}
	}
	return nil
}

func halve(dst, a, b []byte) {
	for x := 0; x < len(dst); x += 4 {
		i := x * 2
		j := min(i+4, len(a)-4)
		for c := range 3 {
			dst[x+c] = byte((int(a[i+c]) + int(a[j+c]) + int(b[i+c]) + int(b[j+c]) + 2) / 4)
		}
		dst[x+3] = 255
	}
}

// Average rows from the smallest level that covers the preview. At most
// one output scanline of sums is live, even when the preview spans tiles.
func (t *thumbnail) add(row []byte, y, h int) {
	w := len(row) / 4
	pw, ph := t.image.Rect.Dx(), t.image.Rect.Dy()
	dy := y * ph / h
	for x := range w {
		s := &t.sums[x*pw/w]
		for c := range 3 {
			s[c] += int(row[4*x+c])
		}
		s[3]++
	}
	if (y+1)*ph/h == dy {
		return
	}
	out := t.image.Pix[dy*t.image.Stride:]
	for x, s := range t.sums {
		for c := range 3 {
			out[4*x+c] = byte((s[c] + s[3]/2) / s[3])
		}
		out[4*x+3] = 255
	}
	clear(t.sums)
}
