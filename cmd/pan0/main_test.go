// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"archive/zip"
	"io"
	"os"
	"path/filepath"
	"testing"
)

func TestNoExternalTools(t *testing.T) {
	z, err := zip.OpenReader("../../testdata/tiny.pano.zip")
	if err != nil {
		t.Fatal(err)
	}
	defer z.Close()
	r, err := z.File[1].Open()
	if err != nil {
		t.Fatal(err)
	}
	b, err := io.ReadAll(r)
	r.Close()
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	in, out := filepath.Join(dir, "input.jpg"), filepath.Join(dir, "output.pano.zip")
	if err := os.WriteFile(in, b, 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", "")
	if err := run(t.Context(), []string{"pack", "--tile-size", "512", "--bounds=-90,90,-45,45", in, out}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(out); err != nil {
		t.Fatal(err)
	}
}

func TestPackArguments(t *testing.T) {
	for _, args := range [][]string{nil, {"x"}, {"pack"}, {"pack", "--tile-size", "256", "a", "b"}, {"pack", "--bounds=0,0,0,0", "a", "b"}, {"pack", "--bounds=1,2,3", "a", "b"}, {"pack", "--bounds=0,NaN,0,90", "a", "b"}} {
		if err := run(t.Context(), args); err == nil {
			t.Errorf("accepted %v", args)
		}
	}
}
