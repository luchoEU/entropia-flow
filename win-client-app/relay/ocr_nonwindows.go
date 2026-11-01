//go:build !windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
)

func platformTesseractPath() string {
	if executable, err := exec.LookPath("tesseract"); err == nil {
		return executable
	}
	for _, executable := range []string{"/opt/homebrew/bin/tesseract", "/usr/local/bin/tesseract"} {
		if info, err := os.Stat(executable); err == nil && !info.IsDir() {
			return executable
		}
	}
	return "tesseract"
}
func platformTessDataPath() string {
	if configured := os.Getenv("TESSDATA_PREFIX"); configured != "" {
		return configured
	}
	return filepath.Clean(filepath.Join(filepath.Dir(platformTesseractPath()), "..", "share", "tessdata"))
}
