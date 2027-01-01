package main

import (
	"fmt"
	"net/url"
	"os"
	"strings"
)

func readableFile(path string) bool {
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() {
		return false
	}
	file, err := os.Open(path)
	if err != nil {
		return false
	}
	return file.Close() == nil
}

// windowsFileURL accepts drive-letter paths, including extracted folders with
// spaces or non-ASCII names. It does not treat path characters as URL syntax.
func windowsFileURL(path string) (string, error) {
	path = strings.ReplaceAll(path, `\`, "/")
	if len(path) < 4 || !strings.ContainsRune("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz", rune(path[0])) || path[1:3] != ":/" {
		return "", fmt.Errorf("extract the game to a local drive (for example, your Downloads folder)")
	}
	return (&url.URL{Scheme: "file", Path: "/" + path}).String(), nil
}
