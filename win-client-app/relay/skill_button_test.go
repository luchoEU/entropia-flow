package main

import (
	"image"
	"image/color"
	"image/png"
	"os"
	"testing"
)

func TestExtractButtonStateUsesSavedCaptures(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	read := func(path string) image.Image {
		f, err := os.Open(path)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		img, err := png.Decode(f)
		if err != nil {
			t.Fatal(err)
		}
		return img
	}
	enabled := read("testdata/skill-extract-enabled.png")
	disabled := read("testdata/skill-extract-disabled.png")
	reference := skillButtonPixels(enabled)
	unknown := image.NewRGBA(enabled.Bounds())
	intermediate := image.NewRGBA(enabled.Bounds())
	for y := 0; y < unknown.Bounds().Dy(); y++ {
		for x := 0; x < unknown.Bounds().Dx(); x++ {
			unknown.Set(x, y, color.RGBA{80, 80, 80, 255})
			r, g, b, _ := enabled.At(x, y).RGBA()
			intermediate.Set(x, y, color.RGBA{uint8((r >> 8) * 77 / 100), uint8((g >> 8) * 77 / 100), uint8((b >> 8) * 77 / 100), 255})
		}
	}
	// ============================================================================
	// ACT
	// ============================================================================
	on, onErr := classifySkillButton(enabled, reference)
	off, offErr := classifySkillButton(disabled, reference)
	_, unknownErr := classifySkillButton(unknown, reference)
	_, intermediateErr := classifySkillButton(intermediate, reference)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if onErr != nil || !on || offErr != nil || off || unknownErr == nil || intermediateErr == nil {
		t.Fatalf("on=%t %v off=%t %v unknown=%v intermediate=%v", on, onErr, off, offErr, unknownErr, intermediateErr)
	}
}
