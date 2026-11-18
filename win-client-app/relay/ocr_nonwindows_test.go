//go:build !windows

package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestPackagedTesseractRequiresExecutableAndEnglishModel(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	root := t.TempDir()
	relay := filepath.Join(root, "relay")
	binary := filepath.Join(root, "tesseract", "bin", "tesseract")
	data := filepath.Join(root, "tesseract", "tessdata")
	if err := os.MkdirAll(filepath.Dir(binary), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(data, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(binary, []byte("runtime"), 0755); err != nil {
		t.Fatal(err)
	}

	// ============================================================================
	// ACT
	// ============================================================================
	_, _, withoutModel := packagedTesseract(relay)
	if err := os.WriteFile(filepath.Join(data, "eng.traineddata"), []byte("model"), 0644); err != nil {
		t.Fatal(err)
	}
	gotBinary, gotData, withModel := packagedTesseract(relay)

	// ============================================================================
	// ASSERT
	// ============================================================================
	if withoutModel || !withModel || gotBinary != binary || gotData != data {
		t.Fatalf("unexpected runtime selection: missing=%v found=%v binary=%q data=%q", withoutModel, withModel, gotBinary, gotData)
	}
}
