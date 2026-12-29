package main

import (
	"context"
	"image"
	"testing"
)

// From a scan where the Crafting overlay was drawn over the construction window.
func craftingOverlayOverWindow(gameName bool) []skillOCRLine {
	line := func(text string, left, top, right, bottom int) skillOCRLine {
		return skillOCRLine{text: text, bounds: skillRect{Left: left, Top: top, Right: right, Bottom: bottom}}
	}
	lines := []skillOCRLine{
		line("CONSTRUCTION", 240, 36, 338, 50), line("SESSION", 600, 80, 648, 92),
		line("REQUIRED", 1090, 148, 1147, 160), line("RESULTS", 933, 184, 973, 195), line("VALUE", 1010, 184, 1041, 196),
		line("GenericLeatherTextureBlueprint", 1071, 298, 1210, 310),
	}
	if gameName {
		lines = append(lines, line("T2 Weapon Economy Enhancer Blueprint (L)", 560, 260, 800, 276))
	}
	return lines
}

func scanCraftingWithOverlay(lines []skillOCRLine, overlay image.Rectangle) (craftingScreenReading, error) {
	screen := image.Rect(0, 0, 1400, 800)
	service := &skillService{miningDisplays: func() []image.Rectangle { return []image.Rectangle{screen} },
		craftingOwnWindows: func() []image.Rectangle { return []image.Rectangle{overlay} },
		miningCapture: func(r image.Rectangle) (image.Image, error) {
			return image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy())), nil
		},
		genericOCR: func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error) { return lines, nil }}
	reading, _, err := service.readCraftingScreenInWindow(context.Background(), nil)
	return reading, err
}

func TestCraftingScanIgnoresTextInOwnWindows(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := craftingOverlayOverWindow(true)
	overlay := image.Rect(1060, 260, 1360, 350)
	// ============================================================================
	// ACT
	// ============================================================================
	reading, err := scanCraftingWithOverlay(lines, overlay)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || reading.Blueprint != "T2 Weapon Economy Enhancer Blueprint (L)" {
		t.Fatalf("reading %#v, error %v", reading, err)
	}
}

func TestCraftingScanAsksToMoveOverlayHidingNameOrResults(t *testing.T) {
	for name, scan := range map[string]struct {
		gameName bool
		overlay  image.Rectangle
	}{
		"name":    {false, image.Rect(1060, 260, 1360, 350)},
		"results": {true, image.Rect(960, 260, 1360, 350)},
	} {
		t.Run(name, func(t *testing.T) {
			// ============================================================================
			// ARRANGE
			// ============================================================================
			lines := craftingOverlayOverWindow(scan.gameName)
			// ============================================================================
			// ACT
			// ============================================================================
			_, err := scanCraftingWithOverlay(lines, scan.overlay)
			// ============================================================================
			// ASSERT
			// ============================================================================
			if err == nil || err.Error() != craftingOverlayMessage {
				t.Fatalf("error %v", err)
			}
		})
	}
}

func TestCalibratedCraftingAsksToMoveOverlay(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	owner := &directPeer{}
	cal := &craftingCalibration{display: image.Rect(0, 0, 1400, 800), anchor: image.Rect(232, 30, 346, 55), blueprint: image.Rect(909, 258, 1225, 350), results: image.Rect(850, 176, 1081, 696)}
	anchor := image.NewRGBA(image.Rect(0, 0, cal.anchor.Dx(), cal.anchor.Dy()))
	cal.anchorImage, cal.anchorHash = anchor, craftingImageHash(anchor)
	service := &skillService{crafting: map[*directPeer]*craftingCalibration{owner: cal}, craftingVerify: func(*skillWindow) error { return nil },
		craftingOwnWindows: func() []image.Rectangle { return []image.Rectangle{image.Rect(1060, 260, 1360, 350)} },
		miningCapture: func(r image.Rectangle) (image.Image, error) {
			return image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy())), nil
		},
		genericOCR: func(_ context.Context, _ image.Image, origin skillPoint) ([]skillOCRLine, error) {
			if origin.X == cal.blueprint.Min.X {
				return []skillOCRLine{{text: "GenericLeatherTextureBluepri", bounds: skillRect{Left: 1071, Top: 298, Right: 1224, Bottom: 310}}}, nil
			}
			return []skillOCRLine{{text: "RESULTS", bounds: skillRect{Left: 933, Top: 184, Right: 973, Bottom: 195}}, {text: "VALUE", bounds: skillRect{Left: 1010, Top: 184, Right: 1041, Bottom: 196}}}, nil
		}}
	// ============================================================================
	// ACT
	// ============================================================================
	_, _, err := service.readCalibratedCrafting(context.Background(), owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || err.Error() != craftingOverlayMessage {
		t.Fatalf("error %v", err)
	}
}
