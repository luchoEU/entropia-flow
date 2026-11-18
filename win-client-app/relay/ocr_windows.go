package main

import (
	"os"
	"path/filepath"
)

func platformSkillTesseractCheck() error { return nil }

func platformTesseractPath() string {
	executable, err := os.Executable()
	if err != nil {
		return "tesseract.exe"
	}
	return filepath.Join(filepath.Dir(executable), "tesseract.exe")
}
func platformTessDataPath() string {
	executable, err := os.Executable()
	if err != nil {
		return "tessdata"
	}
	return filepath.Join(filepath.Dir(executable), "tessdata")
}
