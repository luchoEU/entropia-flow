package main

import (
	"context"
	"errors"
	"image"
	"image/color"
	"testing"
)

func TestCraftingAnchorAllowsSmallChangesButRejectsObstruction(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	reference := image.NewRGBA(image.Rect(0, 0, 100, 20))
	for y := 0; y < 20; y++ {
		for x := 0; x < 100; x++ {
			reference.SetRGBA(x, y, color.RGBA{40, 40, 40, 255})
		}
	}
	changed := image.NewRGBA(reference.Bounds())
	copy(changed.Pix, reference.Pix)
	changed.SetRGBA(10, 10, color.RGBA{45, 45, 45, 255})
	obscured := image.NewRGBA(reference.Bounds())
	// ============================================================================
	// ACT
	// ============================================================================
	minorMatches := craftingAnchorMatches(reference, changed)
	obscuredMatches := craftingAnchorMatches(reference, obscured)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !minorMatches || obscuredMatches {
		t.Fatalf("minor: %v, obscured: %v", minorMatches, obscuredMatches)
	}
}

func TestCraftingCalibrationUsesBoundedCachedReads(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	screen := image.Rect(0, 0, 1000, 800)
	var captures []image.Rectangle
	ocrCalls := 0
	lines := []skillOCRLine{
		{text: "CONSTRUCTION", bounds: skillRect{Left: 100, Top: 30, Right: 220, Bottom: 50}},
		{text: "SESSION", bounds: skillRect{Left: 250, Top: 80, Right: 330, Bottom: 100}},
		{text: "RESULTS", bounds: skillRect{Left: 600, Top: 220, Right: 680, Bottom: 240}},
		{text: "VALUE", bounds: skillRect{Left: 780, Top: 220, Right: 830, Bottom: 240}},
		{text: "Generic Leather", bounds: skillRect{Left: 300, Top: 400, Right: 440, Bottom: 420}},
		{text: "Texture Blueprint", bounds: skillRect{Left: 300, Top: 422, Right: 470, Bottom: 442}},
	}
	service := &skillService{craftingLocate: func() (*skillWindow, error) { return nil, nil }, craftingVerify: func(*skillWindow) error { return nil }, miningDisplays: func() []image.Rectangle { return []image.Rectangle{screen} }, miningCapture: func(r image.Rectangle) (image.Image, error) {
		captures = append(captures, r)
		return image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy())), nil
	}, genericOCR: func(_ context.Context, img image.Image, origin skillPoint) ([]skillOCRLine, error) {
		ocrCalls++
		if img.Bounds().Dx() == screen.Dx() {
			return lines, nil
		}
		if origin.Y > 300 {
			return []skillOCRLine{{text: "Generic Leather", bounds: skillRect{Left: 300, Top: 400, Right: 440, Bottom: 420}}, {text: "Texture Blueprint", bounds: skillRect{Left: 300, Top: 422, Right: 470, Bottom: 442}}, {text: "1", bounds: skillRect{Left: 550, Top: 500, Right: 560, Bottom: 510}}, {text: "Success", bounds: skillRect{Left: 600, Top: 500, Right: 670, Bottom: 510}}, {text: "0.10", bounds: skillRect{Left: 780, Top: 500, Right: 820, Bottom: 510}}}, nil
		}
		return []skillOCRLine{{text: "RESULTS"}, {text: "1", bounds: skillRect{Left: 550, Top: 500, Right: 560, Bottom: 510}}, {text: "Success", bounds: skillRect{Left: 600, Top: 500, Right: 670, Bottom: 510}}, {text: "0.10", bounds: skillRect{Left: 780, Top: 500, Right: 820, Bottom: 510}}}, nil
	}}
	owner := &directPeer{}
	// ============================================================================
	// ACT
	// ============================================================================
	_, _, detectErr := service.calibrateCrafting(context.Background(), owner)
	before := len(captures)
	first, _, firstErr := service.readCalibratedCrafting(context.Background(), owner)
	callsAfterFirst := ocrCalls
	second, _, secondErr := service.readCalibratedCrafting(context.Background(), owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if detectErr != nil || firstErr != nil || secondErr != nil {
		t.Fatalf("detect %v, first %v, second %v", detectErr, firstErr, secondErr)
	}
	if first.Blueprint != "Generic Leather Texture Blueprint" || len(first.Results) != 1 || second.Blueprint != first.Blueprint {
		t.Fatalf("first %#v, second %#v", first, second)
	}
	if ocrCalls != callsAfterFirst {
		t.Fatalf("unchanged frames reran OCR: %d -> %d", callsAfterFirst, ocrCalls)
	}
	for _, r := range captures[before:] {
		if r == screen || !r.In(screen) {
			t.Fatalf("unbounded capture: %v", r)
		}
	}
}

func TestCraftingReadRejectsMovedGameWindow(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	owner := &directPeer{}
	captures := 0
	service := &skillService{crafting: map[*directPeer]*craftingCalibration{owner: {}}, craftingVerify: func(*skillWindow) error { return errors.New("game window moved") }, miningCapture: func(image.Rectangle) (image.Image, error) { captures++; return nil, nil }}
	// ============================================================================
	// ACT
	// ============================================================================
	_, report, err := service.readCalibratedCrafting(context.Background(), owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || report.Outcome != "failure" || captures != 0 {
		t.Fatalf("report %#v error %v captures %d", report, err, captures)
	}
}

func TestCraftingDetectionCapturesOnlyWindowIntersections(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	window := &skillWindow{Bounds: skillRect{Left: 80, Top: 10, Right: 130, Bottom: 80}}
	var captures []image.Rectangle
	service := &skillService{miningDisplays: func() []image.Rectangle {
		return []image.Rectangle{image.Rect(0, 0, 100, 100), image.Rect(100, 0, 200, 100), image.Rect(200, 0, 300, 100)}
	}, miningCapture: func(r image.Rectangle) (image.Image, error) {
		captures = append(captures, r)
		return image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy())), nil
	}, genericOCR: func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error) { return nil, nil }}
	// ============================================================================
	// ACT
	// ============================================================================
	_, _, _ = service.readCraftingScreenInWindow(context.Background(), window)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if len(captures) != 2 || captures[0] != image.Rect(80, 10, 100, 80) || captures[1] != image.Rect(100, 10, 130, 80) {
		t.Fatalf("unexpected captures: %v", captures)
	}
}

func TestCraftingCalibrationIncludesWrappedBlueprint(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	reading := craftingScreenReading{Blueprint: "Generic Leather Texture Blueprint"}
	lines := []craftingDiagnosticLine{
		{Text: "CONSTRUCTION", Bounds: skillRect{Left: 100, Top: 30, Right: 220, Bottom: 50}},
		{Text: "RESULTS", Bounds: skillRect{Left: 600, Top: 220, Right: 680, Bottom: 240}},
		{Text: "VALUE", Bounds: skillRect{Left: 780, Top: 220, Right: 830, Bottom: 240}},
		{Text: "Generic Leather", Bounds: skillRect{Left: 300, Top: 400, Right: 440, Bottom: 420}},
		{Text: "Texture Blueprint", Bounds: skillRect{Left: 300, Top: 422, Right: 470, Bottom: 442}},
	}
	display := craftingDiagnosticDisplay{Bounds: image.Rect(0, 0, 1000, 800), OCRSize: image.Pt(1000, 800), Attempts: []craftingDiagnosticAttempt{{Reading: &reading, Lines: lines}}}
	// ============================================================================
	// ACT
	// ============================================================================
	cal, err := craftingRegions(display, reading)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !image.Rect(300, 400, 470, 442).In(cal.blueprint) {
		t.Fatalf("calibration %#v, error %v", cal, err)
	}
}

func TestCraftingCalibrationAllowsNameToWrapAfterSelectionChange(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	reading := craftingScreenReading{Blueprint: "Widget Blueprint"}
	lines := []craftingDiagnosticLine{
		{Text: "CONSTRUCTION", Bounds: skillRect{Left: 100, Top: 30, Right: 220, Bottom: 50}},
		{Text: "RESULTS", Bounds: skillRect{Left: 600, Top: 220, Right: 680, Bottom: 240}},
		{Text: "VALUE", Bounds: skillRect{Left: 780, Top: 220, Right: 830, Bottom: 240}},
		{Text: "Widget Blueprint", Bounds: skillRect{Left: 300, Top: 400, Right: 470, Bottom: 420}},
	}
	display := craftingDiagnosticDisplay{Bounds: image.Rect(0, 0, 1000, 800), OCRSize: image.Pt(1000, 800), Attempts: []craftingDiagnosticAttempt{{Reading: &reading, Lines: lines}}}
	// ============================================================================
	// ACT
	// ============================================================================
	cal, err := craftingRegions(display, reading)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !image.Rect(300, 370, 470, 450).In(cal.blueprint) {
		t.Fatalf("calibration %#v, error %v", cal, err)
	}
}

func TestCraftingCalibrationIncludesResultNumbers(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	reading := craftingScreenReading{Blueprint: "Widget Blueprint"}
	lines := []craftingDiagnosticLine{
		{Text: "CONSTRUCTION", Bounds: skillRect{Left: 100, Top: 30, Right: 220, Bottom: 50}},
		{Text: "RESULTS", Bounds: skillRect{Left: 600, Top: 220, Right: 658, Bottom: 240}},
		{Text: "VALUE", Bounds: skillRect{Left: 780, Top: 220, Right: 830, Bottom: 240}},
		{Text: "Widget Blueprint", Bounds: skillRect{Left: 300, Top: 400, Right: 470, Bottom: 420}},
	}
	display := craftingDiagnosticDisplay{Bounds: image.Rect(0, 0, 1000, 800), OCRSize: image.Pt(1000, 800), Attempts: []craftingDiagnosticAttempt{{Reading: &reading, Lines: lines}}}
	// ============================================================================
	// ACT
	// ============================================================================
	cal, err := craftingRegions(display, reading)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !image.Rect(545, 260, 560, 280).In(cal.results) {
		t.Fatalf("calibration %#v, error %v", cal, err)
	}
}

func TestCraftingReadExpandsClippedBlueprint(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	owner := &directPeer{}
	anchor := image.Rect(10, 10, 30, 20)
	initial := image.Rect(300, 300, 640, 500)
	wide := image.Rect(0, 300, 1000, 500)
	cal := &craftingCalibration{display: image.Rect(0, 0, 1000, 800), anchor: anchor, blueprint: initial, results: image.Rect(700, 200, 900, 500), anchorImage: image.NewRGBA(image.Rect(0, 0, 20, 10))}
	cal.anchorHash = craftingImageHash(cal.anchorImage)
	var captures []image.Rectangle
	service := &skillService{crafting: map[*directPeer]*craftingCalibration{owner: cal}, craftingVerify: func(*skillWindow) error { return nil }, miningCapture: func(r image.Rectangle) (image.Image, error) {
		captures = append(captures, r)
		return image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy())), nil
	}, genericOCR: func(_ context.Context, img image.Image, origin skillPoint) ([]skillOCRLine, error) {
		if origin.X == 300 {
			return []skillOCRLine{{text: "evel 1 Finder Amplifier Light (L", bounds: skillRect{Left: 301, Top: 350, Right: 639, Bottom: 373}}, {text: "Blueprint", bounds: skillRect{Left: 420, Top: 377, Right: 520, Bottom: 400}}}, nil
		}
		if origin.X == 0 {
			return []skillOCRLine{{text: "Level 1 Finder Amplifier Light (L)", bounds: skillRect{Left: 280, Top: 350, Right: 660, Bottom: 373}}, {text: "Blueprint", bounds: skillRect{Left: 420, Top: 377, Right: 520, Bottom: 400}}}, nil
		}
		return []skillOCRLine{{text: "RESULTS"}}, nil
	}}
	// ============================================================================
	// ACT
	// ============================================================================
	reading, _, err := service.readCalibratedCrafting(context.Background(), owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || reading.Blueprint != "Level 1 Finder Amplifier Light (L) Blueprint" || cal.blueprint != wide {
		t.Fatalf("reading %#v, region %v, error %v, captures %v", reading, cal.blueprint, err, captures)
	}
}

func TestCraftingFocusedNumberOCRRecoversFailedRow(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	region := image.Rect(-788, -818, -457, -90)
	img := image.NewRGBA(image.Rect(0, 0, region.Dx(), region.Dy()))
	lines := []skillOCRLine{
		{text: "RESULTS", bounds: skillRect{Left: -662, Top: -808, Right: -604, Bottom: -794}},
		{text: "Failed", bounds: skillRect{Left: -649, Top: -528, Right: -607, Bottom: -512}},
		{text: "0.00", bounds: skillRect{Left: -541, Top: -530, Right: -505, Bottom: -511}},
	}
	ocr := func(_ context.Context, _ image.Image, _ skillPoint) ([]skillOCRLine, error) {
		return []skillOCRLine{{text: "2", bounds: skillRect{Left: 216, Top: 870, Right: 246, Bottom: 918}}}, nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	numbers, err := craftingFocusedNumbers(context.Background(), img, region, lines, ocr)
	reading, parseErr := parseCraftingScreen(append([]skillOCRLine{{text: "CONSTRUCTION"}, {text: "SESSION"}, {text: "Basic Sensor Blueprint"}}, append(lines, numbers...)...))
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || parseErr != nil || len(reading.Results) != 1 || reading.Results[0] != (craftingScreenResult{2, "failed", 0}) {
		t.Fatalf("numbers %#v reading %#v errors %v %v", numbers, reading, err, parseErr)
	}
}

func TestCraftingFocusedNumbersRejectMisalignedRow(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	region := image.Rect(0, 0, 300, 400)
	img := image.NewRGBA(region)
	lines := []skillOCRLine{{text: "RESULTS", bounds: skillRect{Left: 100, Top: 5, Right: 170, Bottom: 20}}, {text: "Failed", bounds: skillRect{Left: 110, Top: 100, Right: 160, Bottom: 116}}, {text: "0.00", bounds: skillRect{Left: 210, Top: 100, Right: 250, Bottom: 116}}}
	ocr := func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error) {
		return []skillOCRLine{{text: "2", bounds: skillRect{Left: 90, Top: 210, Right: 120, Bottom: 258}}}, nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	numbers, err := craftingFocusedNumbers(context.Background(), img, region, lines, ocr)
	reading, parseErr := parseCraftingScreen(append([]skillOCRLine{{text: "CONSTRUCTION"}, {text: "SESSION"}, {text: "Basic Sensor Blueprint"}}, append(lines, numbers...)...))
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || parseErr != nil || len(reading.Results) != 0 {
		t.Fatalf("reading %#v errors %v %v", reading, err, parseErr)
	}
}
