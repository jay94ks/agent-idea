package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestWindowsFileURL(t *testing.T) {
	got, err := windowsFileURL(`C:\별빛 game #1 & 100%\index.html`)
	want := "file:///C:/%EB%B3%84%EB%B9%9B%20game%20%231%20&%20100%25/index.html"
	if err != nil || got != want {
		t.Fatalf("got %q, %v; want %q", got, err, want)
	}
	for _, path := range []string{`index.html`, `C:index.html`, `\\server\share\index.html`} {
		if _, err := windowsFileURL(path); err == nil {
			t.Errorf("unexpectedly accepted %q", path)
		}
	}
}

func TestReadableFile(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "별빛 game #1 & 100%.html")
	if readableFile(dir) || readableFile(file) {
		t.Fatal("directory or missing file passed the launcher preflight")
	}
	if err := os.WriteFile(file, []byte("<!doctype html>"), 0600); err != nil {
		t.Fatal(err)
	}
	if !readableFile(file) {
		t.Fatal("readable local game file did not pass the launcher preflight")
	}
}
