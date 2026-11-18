//go:build !windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
)

func platformSkillTesseractCheck() error {
	if runtime.GOOS == "darwin" {
		executable, err := os.Executable()
		if err != nil {
			return fmt.Errorf("cannot locate packaged Tesseract runtime: %w", err)
		}
		if filepath.Base(executable) == "EntropiaFlowClient-relay" {
			if _, _, ok := packagedTesseract(executable); !ok {
				return fmt.Errorf("packaged Tesseract runtime or English model is missing; rebuild or reinstall the Mac client")
			}
		}
	}
	return nil
}

func packagedTesseract(executable string) (string, string, bool) {
	root := filepath.Join(filepath.Dir(executable), "tesseract")
	binary, data := filepath.Join(root, "bin", "tesseract"), filepath.Join(root, "tessdata")
	info, err := os.Stat(binary)
	if err != nil || !info.Mode().IsRegular() {
		return "", "", false
	}
	model, err := os.Stat(filepath.Join(data, "eng.traineddata"))
	if err != nil || !model.Mode().IsRegular() {
		return "", "", false
	}
	return binary, data, true
}

func platformTesseractPath() string {
	if runtime.GOOS == "darwin" {
		if executable, err := os.Executable(); err == nil {
			if binary, _, ok := packagedTesseract(executable); ok {
				return binary
			}
		}
	}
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
	if runtime.GOOS == "darwin" {
		if executable, err := os.Executable(); err == nil {
			if _, data, ok := packagedTesseract(executable); ok {
				return data
			}
		}
	}
	if configured := os.Getenv("TESSDATA_PREFIX"); configured != "" {
		return configured
	}
	return filepath.Clean(filepath.Join(filepath.Dir(platformTesseractPath()), "..", "share", "tessdata"))
}
