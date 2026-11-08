package main

import (
	"image"
	"image/color"
	"image/png"
	"os"
	"testing"
)

func TestSkillNameAreaIsBlank(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	blank := image.NewRGBA(image.Rect(0, 0, 20, 10))
	for y := 0; y < 10; y++ {
		blank.Set(19, y, color.RGBA{80, 80, 80, 255})
	}
	ink := image.NewRGBA(image.Rect(0, 0, 20, 10))
	ink.Set(7, 4, color.RGBA{120, 120, 120, 255})
	// ============================================================================
	// ACT
	// ============================================================================
	blankResult, inkResult := skillNameAreaIsBlank(blank), skillNameAreaIsBlank(ink)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !blankResult || inkResult {
		t.Fatalf("blank=%t ink=%t", blankResult, inkResult)
	}
}

func TestSkillNameAreaSavedBlank(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/skill-name-blank.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	blank := skillNameAreaIsBlank(img)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !blank {
		t.Fatal("saved blank row was not recognized as blank")
	}
}

func TestSkillNameAreaLineAndFaintText(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/skill-name-line.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	capture, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	text := image.NewRGBA(image.Rect(0, 0, 215, 25))
	for x := 80; x < 200; x++ {
		text.Set(x, 1, color.RGBA{100, 100, 100, 255})
	}
	text.Set(40, 10, color.RGBA{66, 66, 66, 255})
	// ============================================================================
	// ACT
	// ============================================================================
	blank, containsText := skillNameAreaIsBlank(capture), !skillNameAreaIsBlank(text)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !blank || !containsText {
		t.Fatalf("captured blank=%t, faint text detected=%t", blank, containsText)
	}
}
