//go:build unix

// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"bytes"
	"errors"
	"image"
	"image/jpeg"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

// Run main in a child so the test observes process exit and disk cleanup.
func TestInterruptedSIGTERM(t *testing.T) {
	if dir := os.Getenv("PAN0_TEST_SIGNAL_DIR"); dir != "" {
		os.Args = []string{"pan0", "pack", filepath.Join(dir, "input.jpg"), filepath.Join(dir, "output.pano.zip")}
		main()
		return
	}
	dir := t.TempDir()
	input, err := os.Create(filepath.Join(dir, "input.jpg"))
	if err != nil {
		t.Fatal(err)
	}
	if err := jpeg.Encode(input, image.NewGray(image.Rect(0, 0, 4096, 3072)), nil); err != nil {
		t.Fatal(err)
	}
	if err := input.Close(); err != nil {
		t.Fatal(err)
	}
	cmd := exec.CommandContext(t.Context(), os.Args[0], "-test.run=^TestInterruptedSIGTERM$")
	cmd.Env = append(os.Environ(), "PAN0_TEST_SIGNAL_DIR="+dir)
	var log bytes.Buffer
	cmd.Stderr = &log
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(10 * time.Second)
	for {
		spools, _ := filepath.Glob(filepath.Join(dir, ".pan0-*", "tiles"))
		if len(spools) == 1 {
			if st, err := os.Stat(spools[0]); err == nil && st.Size() > 0 {
				break
			}
		}
		if time.Now().After(deadline) {
			cmd.Process.Kill()
			cmd.Wait()
			t.Fatalf("no in-progress spool: %s", log.String())
		}
		time.Sleep(time.Millisecond)
	}
	if err := cmd.Process.Signal(syscall.SIGTERM); err != nil {
		cmd.Wait()
		t.Fatal(err)
	}
	var status *exec.ExitError
	if err := cmd.Wait(); !errors.As(err, &status) || status.ExitCode() != 1 || !strings.Contains(log.String(), "context canceled") {
		t.Fatalf("expected a clean cancellation, got %v: %s", err, log.String())
	}
	if entries, err := os.ReadDir(dir); err != nil || len(entries) != 1 || entries[0].Name() != "input.jpg" {
		t.Fatalf("unexpected files after cancellation: %v, %v", entries, err)
	}
}
