// SPDX-License-Identifier: AGPL-3.0-or-later

// Package generate builds portable, indexed, stored JPEG archives.
package generate

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"image"
	"io"
	"os"
	"path/filepath"

	"github.com/atmin/pan0/internal/pano"
	"github.com/gen2brain/jpegn"
)

type Options struct {
	TileSize int
	Bounds   pano.Bounds
}

// Pack stages a complete validated archive beside the destination, then
// publishes it with a hard link. A racing creator can never be overwritten.
func Pack(ctx context.Context, input, output string, opts Options) error {
	if opts.TileSize != 512 && opts.TileSize != 1024 {
		return fmt.Errorf("tile size must be 512 or 1024")
	}
	if !opts.Bounds.Valid() {
		return fmt.Errorf("bounds must increase within [-180,180] and [-90,90]")
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if _, err := os.Lstat(output); err == nil {
		return &os.PathError{Op: "create", Path: output, Err: os.ErrExist}
	} else if !os.IsNotExist(err) {
		return err
	}
	data, err := load(input)
	if err != nil {
		return err
	}
	f, err := inspect(data)
	if err != nil {
		return err
	}
	dir, err := os.MkdirTemp(filepath.Dir(output), ".pan0-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	tmp, err := os.Create(filepath.Join(dir, "tiles"))
	if err != nil {
		return err
	}
	defer tmp.Close()
	idx := &pano.Index{Version: 1, TileSize: opts.TileSize, Bounds: opts.Bounds}
	staged := spool{file: tmp, tileSize: opts.TileSize}
	if err := render(ctx, data, f, idx, &staged); err != nil {
		return fmt.Errorf("render JPEG: %w", err)
	}
	archive, err := os.Create(filepath.Join(dir, "archive"))
	if err != nil {
		return err
	}
	if err := staged.write(ctx, archive, idx); err != nil {
		archive.Close()
		return fmt.Errorf("write archive: %w", err)
	}
	if err := archive.Close(); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := os.Link(archive.Name(), output); err != nil {
		if os.IsExist(err) {
			return &os.PathError{Op: "create", Path: output, Err: os.ErrExist}
		}
		return fmt.Errorf("publish panorama (destination must support hard links): %w", err)
	}
	return nil
}

type spool struct {
	file     *os.File
	tileSize int
	buffer   bytes.Buffer
	size     int64
}

// Encode each JPEG once. A record's first field temporarily holds the
// spool position until all lengths are known.
func (s *spool) encode(img image.Image, record *pano.Record) error {
	s.buffer.Reset()
	if err := jpegn.Encode(&s.buffer, img, &jpegn.EncodeOptions{Quality: 85}); err != nil {
		return err
	}
	data := s.buffer.Bytes()
	if len(data) > pano.MaxJPEG {
		return fmt.Errorf("JPEG exceeds archive entry limit")
	}
	*record = pano.Record{s.size, int64(len(data)), int64(crc32.ChecksumIEEE(data))}
	if _, err := s.file.Write(data); err != nil {
		return err
	}
	s.size += int64(len(data))
	return nil
}

func (s *spool) write(ctx context.Context, dst *os.File, idx *pano.Index) error {
	entries := idx.Entries()
	positions := make([]int64, len(entries))
	var end int64
	for i, e := range entries {
		positions[i] = e.Record[0]
		e.Record[0] = end + int64(pano.HeaderSize+len(e.Name))
		end = e.Record[0] + e.Record[1]
	}
	index, err := json.Marshal(idx)
	if err != nil {
		return err
	}
	z := zip.NewWriter(dst)
	if err := store(z, pano.IndexName, int64(len(index)), crc32.ChecksumIEEE(index), bytes.NewReader(index)); err != nil {
		return err
	}
	for i, e := range entries {
		if err := ctx.Err(); err != nil {
			return err
		}
		r := e.Record
		if err := store(z, e.Name, r[1], uint32(r[2]), io.NewSectionReader(s.file, positions[i], r[1])); err != nil {
			return err
		}
	}
	if err := z.Close(); err != nil {
		return err
	}
	st, err := dst.Stat()
	if err != nil {
		return err
	}
	_, err = pano.Validate(cancelReader{ctx, dst}, st.Size())
	return err
}

func store(z *zip.Writer, name string, n int64, crc uint32, src io.Reader) error {
	w, err := z.CreateRaw(&zip.FileHeader{
		Name: name, Method: zip.Store, CRC32: crc,
		CompressedSize64: uint64(n), UncompressedSize64: uint64(n),
		ReaderVersion: 20, CreatorVersion: 20, ModifiedDate: 33, // 1980-01-01
	})
	if err != nil {
		return err
	}
	_, err = io.CopyN(w, src, n)
	return err
}

type cancelReader struct {
	ctx context.Context
	r   io.ReaderAt
}

func (c cancelReader) ReadAt(p []byte, off int64) (int, error) {
	if err := c.ctx.Err(); err != nil {
		return 0, err
	}
	return c.r.ReadAt(p, off)
}
