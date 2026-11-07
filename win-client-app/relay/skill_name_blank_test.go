package main

import (
	"image"
	"image/color"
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
