package main

import "testing"

// Positions from a scan where an overlay and a vehicle tooltip sat beside the window.
func craftingOverlayBesideWindow() []skillOCRLine {
	line := func(text string, left, top, right, bottom int) skillOCRLine {
		return skillOCRLine{text: text, bounds: skillRect{Left: left, Top: top, Right: right, Bottom: bottom}}
	}
	return []skillOCRLine{
		line("CONSTRUCTION", 48, 39, 146, 52), line("SESSION", 411, 81, 458, 92), line("AUTOMATIC", 635, 80, 696, 91),
		line("RESULTS", 808, 146, 861, 161), line("REQUIRED", 897, 148, 954, 160), line("RESULTS", 740, 187, 780, 198),
		line("VALUE", 820, 188, 847, 198), line("SYMBOLS", 926, 188, 965, 198),
		line("T2 Weapon Economy Enhancer", 397, 257, 620, 275), line("Blueprint (L)", 462, 276, 555, 294),
		line("Heavy Porcupine HMAP-52 (L)", 1098, 230, 1325, 248), line("GenericLeatherTextureBlueprint", 1116, 265, 1279, 277),
	}
}

func TestParseCraftingScreenIgnoresTextOutsideConstructionWindow(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := craftingOverlayBesideWindow()
	// ============================================================================
	// ACT
	// ============================================================================
	reading, err := parseCraftingScreen(lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || reading.Blueprint != "T2 Weapon Economy Enhancer Blueprint (L)" {
		t.Fatalf("reading %#v, error %v", reading, err)
	}
}

func TestParseCraftingScreenKeepsSecondNameInsideWindowAmbiguous(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := append(craftingOverlayBesideWindow(), skillOCRLine{text: "Basic Sensor Blueprint", bounds: skillRect{Left: 420, Top: 450, Right: 600, Bottom: 465}})
	// ============================================================================
	// ACT
	// ============================================================================
	_, err := parseCraftingScreen(lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatal("two names inside the window accepted")
	}
}
