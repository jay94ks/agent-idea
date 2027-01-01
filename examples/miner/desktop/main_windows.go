package main

import (
	_ "embed"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

var (
	knownFolderPath = syscall.NewLazyDLL("shell32.dll").NewProc("SHGetKnownFolderPath")
	free            = syscall.NewLazyDLL("ole32.dll").NewProc("CoTaskMemFree")
	messageBox      = syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW")
)

func programFiles(id syscall.GUID) string {
	var path *uint16
	status, _, _ := knownFolderPath.Call(uintptr(unsafe.Pointer(&id)), 0, 0, uintptr(unsafe.Pointer(&path)))
	if path == nil {
		return ""
	}
	defer free.Call(uintptr(unsafe.Pointer(path)))
	if status != 0 {
		return ""
	}
	n := 0
	for *(*uint16)(unsafe.Add(unsafe.Pointer(path), n*2)) != 0 {
		n++
	}
	return syscall.UTF16ToString(unsafe.Slice(path, n))
}

func findEdge() string {
	// FOLDERID_ProgramFilesX86, FOLDERID_ProgramFiles, in that order.
	for _, id := range []syscall.GUID{
		{Data1: 0x7C5A40EF, Data2: 0xA0FB, Data3: 0x4BFC, Data4: [8]byte{0x87, 0x4A, 0xC0, 0xF2, 0xE0, 0xB9, 0xFA, 0x8E}},
		{Data1: 0x905E63B6, Data2: 0xC1BF, Data3: 0x494E, Data4: [8]byte{0xB2, 0x9C, 0x65, 0xB7, 0x32, 0xD3, 0xD2, 0x1A}},
	} {
		root := programFiles(id)
		if !filepath.IsAbs(root) {
			continue
		}
		path := filepath.Join(root, "Microsoft", "Edge", "Application", "msedge.exe")
		if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() {
			return path
		}
	}
	return ""
}

//go:embed assets.txt
var assetList string

func launch() error {
	exe, err := os.Executable()
	if err != nil {
		return fmt.Errorf("cannot locate the game folder: %w", err)
	}
	dir := filepath.Dir(exe)
	for _, name := range strings.Fields(assetList) {
		if !readableFile(filepath.Join(dir, name)) {
			return fmt.Errorf("missing or unreadable game file: %s. Extract the entire ZIP and keep its files together", name)
		}
	}
	entry, err := windowsFileURL(filepath.Join(dir, "index.html"))
	if err != nil {
		return err
	}
	edge := findEdge()
	if edge == "" {
		return fmt.Errorf("Microsoft Edge was not found in Program Files. Install desktop Microsoft Edge (not just WebView2), or open index.html in an installed modern browser")
	}
	cmd := exec.Command(edge, "--app="+entry)
	cmd.Dir = filepath.Dir(edge)
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("unable to start Microsoft Edge: %w. Try opening index.html directly", err)
	}
	return cmd.Process.Release()
}

func main() {
	if err := launch(); err != nil {
		caption, _ := syscall.UTF16PtrFromString("Starlight Minesweeper")
		text, _ := syscall.UTF16PtrFromString(err.Error())
		messageBox.Call(0, uintptr(unsafe.Pointer(text)), uintptr(unsafe.Pointer(caption)), 0x10) // MB_ICONERROR
		os.Exit(1)
	}
}
