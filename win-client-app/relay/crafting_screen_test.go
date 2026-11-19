package main

import (
	"image"
	"testing"
)

func TestCraftingOCRImageFitsEngine(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img := image.NewRGBA(image.Rect(0, 0, 3840, 2160))
	// ============================================================================
	// ACT
	// ============================================================================
	result := craftingOCRImage(img)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if result.Bounds().Dx()*result.Bounds().Dy() > 4_000_000 || result.Bounds().Dx() <= 0 || result.Bounds().Dy() <= 0 {
		t.Fatalf("unexpected image bounds: %v", result.Bounds())
	}
}

func TestParseCraftingScreen(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := []skillOCRLine{{text: "CONSTRUCTION"}, {text: "SESSION"}, {text: "RESULTS"}, {text: "Generic Leather Texture Blueprint"}, {text: "132 Success 0.07"}, {text: "129 Near Success 0.03"}, {text: "122 Failed 0.00"}}
	// ============================================================================
	// ACT
	// ============================================================================
	got, err := parseCraftingScreen(lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || got.Blueprint != "Generic Leather Texture Blueprint" || len(got.Results) != 3 {
		t.Fatalf("reading %#v, error %v", got, err)
	}
	outcomes := map[int]string{}
	for _, row := range got.Results {
		outcomes[row.Number] = row.Outcome
	}
	if outcomes[132] != "success" || outcomes[129] != "near success" || outcomes[122] != "failed" {
		t.Fatalf("outcomes %#v", outcomes)
	}
}
func TestParseCraftingScreenRejectsAmbiguity(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := []skillOCRLine{{text: "CONSTRUCTION"}, {text: "SESSION"}, {text: "RESULTS"}, {text: "A Blueprint"}, {text: "B Blueprint"}}
	// ============================================================================
	// ACT
	// ============================================================================
	_, err := parseCraftingScreen(lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatal("ambiguous blueprint accepted")
	}
}

func TestParseCraftingScreenCombinesSeparateColumns(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := []skillOCRLine{{text: "CONSTRUCTION"}, {text: "SESSION"}, {text: "RESULTS"}, {text: "A Blueprint"},
		{text: "12", bounds: skillRect{Left: 10, Top: 100, Right: 20, Bottom: 110}},
		{text: "Near Success", bounds: skillRect{Left: 30, Top: 100, Right: 100, Bottom: 110}},
		{text: "0.03", bounds: skillRect{Left: 110, Top: 100, Right: 140, Bottom: 110}}}
	// ============================================================================
	// ACT
	// ============================================================================
	got, err := parseCraftingScreen(lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || len(got.Results) != 1 || got.Results[0].Number != 12 || got.Results[0].Outcome != "near success" {
		t.Fatalf("reading %#v, error %v", got, err)
	}
}

func TestParseCraftingScreenWrappedBlueprint(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := []skillOCRLine{{text: "CONSTRUCTION"}, {text: "SESSION"}, {text: "RESULTS"},
		{text: "Generic Leather", bounds: skillRect{Left: 300, Top: 400, Right: 440, Bottom: 420}},
		{text: "Texture Blueprint (L)", bounds: skillRect{Left: 300, Top: 422, Right: 490, Bottom: 442}}}
	// ============================================================================
	// ACT
	// ============================================================================
	got, err := parseCraftingScreen(lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || got.Blueprint != "Generic Leather Texture Blueprint (L)" {
		t.Fatalf("reading %#v, error %v", got, err)
	}
}

func TestParseCraftingScreenRejectsAmbiguousWrappedBlueprint(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := []skillOCRLine{{text: "CONSTRUCTION"}, {text: "SESSION"}, {text: "RESULTS"},
		{text: "First", bounds: skillRect{Left: 300, Top: 400, Right: 400, Bottom: 420}},
		{text: "Other", bounds: skillRect{Left: 300, Top: 400, Right: 410, Bottom: 420}},
		{text: "Texture Blueprint", bounds: skillRect{Left: 300, Top: 422, Right: 470, Bottom: 442}}}
	// ============================================================================
	// ACT
	// ============================================================================
	_, err := parseCraftingScreen(lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatal("ambiguous wrapped blueprint accepted")
	}
}

func TestParseCraftingScreenRejectsDistantBlueprintSuffix(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := []skillOCRLine{{text: "CONSTRUCTION"}, {text: "SESSION"}, {text: "RESULTS"},
		{text: "SUCCESSRATE", bounds: skillRect{Left: 200, Top: 400, Right: 330, Bottom: 420}},
		{text: "Blueprint (L)", bounds: skillRect{Left: 800, Top: 400, Right: 950, Bottom: 420}}}
	// ============================================================================
	// ACT
	// ============================================================================
	_, err := parseCraftingScreen(lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatal("unrelated label combined with blueprint suffix")
	}
}

func TestParseCraftingScreenCenteredWrappedBlueprint(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := []skillOCRLine{{text: "CONSTRUCTION"}, {text: "SESSION"}, {text: "RESULTS"},
		{text: "T1 Weapon Economy Enhancer", bounds: skillRect{Left: 700, Top: 380, Right: 1050, Bottom: 402}},
		{text: "Blueprint (L)", bounds: skillRect{Left: 805, Top: 404, Right: 945, Bottom: 426}}}
	// ============================================================================
	// ACT
	// ============================================================================
	got, err := parseCraftingScreen(lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || got.Blueprint != "T1 Weapon Economy Enhancer Blueprint (L)" {
		t.Fatalf("reading %#v, error %v", got, err)
	}
}

func TestParseCraftingScreenRepairsJoinedWordsAndReadsResults(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := []skillOCRLine{{text: "CONSTRUCTION"}, {text: "SESSION"}, {text: "RESULTS"},
		{text: "Simple 3ConductorsBlueprint"}, {text: "15 Failed 0.00"}, {text: "14 NearSuccess 1.24"}}
	// ============================================================================
	// ACT
	// ============================================================================
	got, err := parseCraftingScreen(lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || got.Blueprint != "Simple 3 Conductors Blueprint" || len(got.Results) != 2 || got.Results[0].Outcome != "near success" || got.Results[1].Outcome != "failed" {
		t.Fatalf("reading %#v, error %v", got, err)
	}
}

func TestParseCraftingScreenReadsFailureFromDiagnosticCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	// OCR boxes from the captured construction results image (row 16).
	lines := []skillOCRLine{{text: "CONSTRUCTION"}, {text: "SESSION"}, {text: "RESULTS"}, {text: "T2 Weapon Economy Enhancer Blueprint (L)"},
		{text: "16", bounds: skillRect{Left: -728, Top: -774, Right: -710, Bottom: -757}},
		{text: "Failed", bounds: skillRect{Left: -664, Top: -773, Right: -621, Bottom: -758}},
		{text: "0.00", bounds: skillRect{Left: -554, Top: -776, Right: -519, Bottom: -757}}}
	// ============================================================================
	// ACT
	// ============================================================================
	reading, err := parseCraftingScreen(lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || len(reading.Results) != 1 || reading.Results[0] != (craftingScreenResult{Number: 16, Outcome: "failed", Value: 0}) {
		t.Fatalf("reading %#v, error %v", reading, err)
	}
}

func TestParseCraftingScreenAcceptsSlightlyOverlappingWrappedName(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := []skillOCRLine{{text: "CONSTRUCTION"}, {text: "SESSION"}, {text: "RESULTS"},
		{text: "T3WeaponEconomyEnhancer", bounds: skillRect{Left: -1193, Top: -717, Right: -856, Bottom: -688}},
		{text: "Blueprint (L)", bounds: skillRect{Left: -1097, Top: -689, Right: -955, Bottom: -660}}}
	// ============================================================================
	// ACT
	// ============================================================================
	reading, err := parseCraftingScreen(lines)
	lines[3] = skillOCRLine{text: "T3 Weapon Economy Enhancer", bounds: skillRect{Left: -1192, Top: -714, Right: -857, Bottom: -688}}
	lines[4] = skillOCRLine{text: "Blueprint (L)", bounds: skillRect{Left: -1093, Top: -694, Right: -956, Bottom: -659}}
	tesseract, tesseractErr := parseCraftingScreen(lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || reading.Blueprint != "T3 Weapon Economy Enhancer Blueprint (L)" || tesseractErr != nil || tesseract.Blueprint != reading.Blueprint {
		t.Fatalf("rapid %#v, error %v; tesseract %#v, error %v", reading, err, tesseract, tesseractErr)
	}
}

func TestParseCraftingScreenRejectsSameLineOverlapAsWrappedName(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := []skillOCRLine{{text: "CONSTRUCTION"}, {text: "SESSION"}, {text: "RESULTS"},
		{text: "Unrelated", bounds: skillRect{Left: 300, Top: 400, Right: 410, Bottom: 420}},
		{text: "Blueprint (L)", bounds: skillRect{Left: 320, Top: 402, Right: 440, Bottom: 422}}}
	// ============================================================================
	// ACT
	// ============================================================================
	_, err := parseCraftingScreen(lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatal("same-line boxes must not be combined as a wrapped name")
	}
}
