package main

import (
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"os"
	"strings"
	"testing"
)

func panelFixture(scale int, origin skillPoint) (*image.RGBA, []skillOCRLine, skillCalibrationAnchors) {
	img := image.NewRGBA(image.Rect(0, 0, 900*scale, 700*scale))
	fill := func(x1, y1, x2, y2 int, c color.RGBA) {
		draw.Draw(img, image.Rect(x1*scale, y1*scale, x2*scale, y2*scale), &image.Uniform{C: c}, image.Point{}, draw.Src)
	}
	physical := func(x1, y1, x2, y2 int) skillRect {
		return skillRect{origin.X + x1*scale, origin.Y + y1*scale, origin.X + x2*scale, origin.Y + y2*scale}
	}
	frame := color.RGBA{R: 90, G: 90, B: 90, A: 255}
	fill(515, 310, 518, 650, frame)
	fill(875, 310, 878, 650, frame)
	fill(515, 647, 878, 650, frame)
	fill(440, 390, 460, 410, color.RGBA{R: 200, G: 140, B: 190, A: 255})
	fill(490, 390, 510, 410, color.RGBA{R: 200, G: 140, B: 190, A: 255})
	fill(615, 510, 622, 524, color.RGBA{R: 100, G: 230, B: 50, A: 255})
	fill(648, 510, 655, 524, color.RGBA{R: 100, G: 230, B: 50, A: 255})
	arrow := func(left int) {
		white := color.RGBA{R: 240, G: 240, B: 240, A: 255}
		for y, spans := range [][][2]int{{{4, 7}}, {{3, 8}}, {{2, 9}}, {{1, 3}, {8, 10}}, {{0, 2}, {9, 11}}, {{0, 1}, {10, 11}}} {
			for _, span := range spans {
				fill(left+span[0], 490+y, left+span[1], 491+y, white)
			}
		}
	}
	arrow(613)
	arrow(646)
	anchors := skillCalibrationAnchors{PointsHeader: physical(440, 100, 480, 110), PanelTitle: physical(520, 330, 850, 350), Confirm: physical(780, 600, 850, 615)}
	lines := []skillOCRLine{{text: "16", bounds: physical(615, 510, 655, 524)}}
	return img, lines, anchors
}

func TestFindCurrentLeftmostIncrementWithFourDigits(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, _, _ := panelFixture(1, skillPoint{})
	for _, offset := range []int{-66, -33} {
		draw.Draw(img, image.Rect(615+offset, 510, 622+offset, 524), img, image.Pt(615, 510), draw.Src)
		draw.Draw(img, image.Rect(613+offset, 490, 624+offset, 496), img, image.Pt(613, 490), draw.Src)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	point, value, err := findCurrentSkillIncrement(img, skillPoint{}, skillRect{530, 480, 700, 530}, skillRect{530, 506, 700, 530})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || point.X != 552 || value.Left > 549 || value.Right < 655 {
		t.Fatalf("point=%+v value=%+v err=%v", point, value, err)
	}
}

func TestCurrentIncrementRetriesDimDigitsAndRejectsMissingDigit(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, _, _ := panelFixture(1, skillPoint{})
	dim := &image.Uniform{C: color.RGBA{110, 110, 110, 255}}
	for _, x := range []int{615, 648} {
		draw.Draw(img, image.Rect(x, 510, x+7, 524), dim, image.Point{}, draw.Src)
	}
	search := skillRect{530, 480, 700, 530}
	digits := skillRect{530, 506, 700, 530}
	// ============================================================================
	// ACT
	// ============================================================================
	point, _, err := findCurrentSkillIncrement(img, skillPoint{}, search, digits)
	draw.Draw(img, image.Rect(648, 510, 655, 524), image.Black, image.Point{}, draw.Src)
	_, _, missing := findCurrentSkillIncrement(img, skillPoint{}, search, digits)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || point.X != 618 || missing == nil {
		t.Fatalf("point=%+v err=%v missing=%v", point, err, missing)
	}
}

func TestDetectSkillPanelAtDifferentScales(t *testing.T) {
	for _, scale := range []int{1, 2} {
		t.Run(string(rune('0'+scale)), func(t *testing.T) {
			// ============================================================================
			// ARRANGE
			// ============================================================================
			origin := skillPoint{X: 100, Y: 200}
			img, lines, anchors := panelFixture(scale, origin)
			// ============================================================================
			// ACT
			// ============================================================================
			result, err := detectSkillPanel(img, origin, lines, anchors)
			// ============================================================================
			// ASSERT
			// ============================================================================
			if err != nil {
				t.Fatal(err)
			}
			if result.Extract.X != origin.X+500*scale || result.Increment.X != origin.X+(613*scale+11*scale/2) {
				t.Fatalf("unexpected controls: %+v", result)
			}
			if !result.Forbidden.contains(skillPanelCenter(anchors.Confirm)) || result.Forbidden.contains(result.Extract) || result.Forbidden.contains(result.Increment) {
				t.Fatalf("unexpected protected region: %+v", result.Forbidden)
			}
			if !result.Maximum.contains(skillPoint{X: origin.X + 615*scale, Y: origin.Y + 510*scale}) {
				t.Fatal("value is outside OCR region")
			}
		})
	}
}

func TestDetectSkillPanelUsesSeparateGridCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	grid, lines, anchors := panelFixture(1, skillPoint{})
	panel := image.NewRGBA(grid.Bounds())
	draw.Draw(panel, panel.Bounds(), grid, image.Point{}, draw.Src)
	for _, x := range []int{440, 490} {
		draw.Draw(grid, image.Rect(x+110, 390, x+130, 410), grid, image.Pt(x, 390), draw.Src)
		draw.Draw(grid, image.Rect(x, 390, x+20, 410), image.Black, image.Point{}, draw.Src)
	}
	draw.Draw(panel, image.Rect(435, 385, 515, 415), image.Black, image.Point{}, draw.Src)
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := detectSkillPanelWithGridCapture(panel, grid, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || result.Extract != (skillPoint{X: 610, Y: 400}) {
		t.Fatalf("extract=%+v err=%v", result.Extract, err)
	}
}

func TestFindSkillPanelCloseRequiresAnUnambiguousTitleBar(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	title := skillRect{520, 330, 850, 350}
	protected := skillRect{515, 560, 878, 650}
	lines := []skillOCRLine{
		{"EXTRACT SKILL", skillRect{550, 300, 700, 315}},
		{"X", skillRect{850, 300, 860, 315}},
	}
	// ============================================================================
	// ACT
	// ============================================================================
	close, err := findSkillPanelClose(lines, title, protected)
	_, missing := findSkillPanelClose(lines[:1], title, protected)
	_, ambiguous := findSkillPanelClose(append(lines, skillOCRLine{"x", skillRect{830, 300, 840, 315}}), title, protected)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || close != (skillPoint{855, 307}) || missing == nil || ambiguous == nil || protected.contains(close) {
		t.Fatalf("close=%+v err=%v missing=%v ambiguous=%v", close, err, missing, ambiguous)
	}
}

func TestDetectSkillPanelAllowsExtractButtonBelowAmount(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, lines, anchors := panelFixture(1, skillPoint{})
	for _, x := range []int{440, 490} {
		draw.Draw(img, image.Rect(x, 530, x+20, 550), img, image.Pt(x, 390), draw.Src)
		draw.Draw(img, image.Rect(x, 390, x+20, 410), &image.Uniform{C: color.RGBA{A: 255}}, image.Point{}, draw.Src)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := detectSkillPanel(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if result.Forbidden.contains(result.Extract) || !result.Forbidden.contains(skillPanelCenter(anchors.Confirm)) {
		t.Fatalf("incorrect Confirm protection: %+v", result)
	}
}

func TestDetectSkillPanelFindsLeftmostDigitOutsideOCRReading(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, _, anchors := panelFixture(1, skillPoint{})
	for _, offset := range []int{-66, -33} {
		draw.Draw(img, image.Rect(615+offset, 510, 622+offset, 524), img, image.Pt(615, 510), draw.Src)
		draw.Draw(img, image.Rect(613+offset, 490, 624+offset, 496), img, image.Pt(613, 490), draw.Src)
	}
	lines := []skillOCRLine{{text: "6", bounds: skillRect{648, 510, 655, 524}}}
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := detectSkillPanel(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || result.Increment.X != 552 || result.Maximum.Left > 549 {
		t.Fatalf("missed first digit: %+v, %v", result, err)
	}
}

func TestClippedPanelProtectionRequiresBottomBorder(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, _, anchors := panelFixture(1, skillPoint{})
	clipped := img.SubImage(image.Rect(0, 0, 860, 700))
	// ============================================================================
	// ACT
	// ============================================================================
	protected, err := skillPanelProtection(clipped, skillPoint{}, anchors.PanelTitle, anchors.Confirm)
	draw.Draw(img, image.Rect(515, 640, 860, 655), image.Black, image.Point{}, draw.Src)
	_, missingBorder := skillPanelProtection(clipped, skillPoint{}, anchors.PanelTitle, anchors.Confirm)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || protected.Right != 860 || !protected.contains(skillPanelCenter(anchors.Confirm)) || missingBorder == nil {
		t.Fatalf("protection=%+v err=%v missing-border=%v", protected, err, missingBorder)
	}
}

func TestPanelProtectionDetectsFaintBottomBorder(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, _, anchors := panelFixture(1, skillPoint{})
	draw.Draw(img, image.Rect(518, 647, 875, 650), &image.Uniform{C: color.RGBA{R: 10, G: 10, B: 10, A: 255}}, image.Point{}, draw.Src)
	// ============================================================================
	// ACT
	// ============================================================================
	protected, err := skillPanelProtection(img, skillPoint{}, anchors.PanelTitle, anchors.Confirm)
	draw.Draw(img, image.Rect(518, 640, 875, 655), image.Black, image.Point{}, draw.Src)
	_, missingErr := skillPanelProtection(img, skillPoint{}, anchors.PanelTitle, anchors.Confirm)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !protected.contains(skillPanelCenter(anchors.Confirm)) || missingErr == nil {
		t.Fatalf("protection=%+v err=%v missing-border=%v", protected, err, missingErr)
	}
}

func TestDetectSkillPanelMergesSplitDigitStrokes(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, lines, anchors := panelFixture(1, skillPoint{})
	for _, x := range []int{615, 648} {
		draw.Draw(img, image.Rect(x+2, 510, x+5, 524), image.Black, image.Point{}, draw.Src)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	panel, err := detectSkillPanel(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || panel.Increment.X != 618 {
		t.Fatalf("split digits were not matched to their arrows: %+v, %v", panel, err)
	}
}

func TestIncrementArrowAllowsTrailingEdgePixel(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, _, _ := panelFixture(1, skillPoint{})
	draw.Draw(img, image.Rect(623, 496, 624, 497), image.White, image.Point{}, draw.Src)
	components, err := skillPanelComponents(img, skillPoint{}, skillRect{610, 485, 630, 500}, skillPanelWhite)
	if err != nil || len(components) != 1 {
		t.Fatalf("arrow components: %v, %v", components, err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	up := skillPanelIsUpArrow(img, skillPoint{}, components[0])
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !up {
		t.Fatal("up arrow with a trailing edge pixel was rejected")
	}
}

func TestDetectSkillPanelRejectsMissingAndAmbiguousControls(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	origin := skillPoint{X: 0, Y: 0}
	img, lines, anchors := panelFixture(1, origin)
	// ============================================================================
	// ACT
	// ============================================================================
	draw.Draw(img, image.Rect(715, 510, 722, 524), img, image.Pt(615, 510), draw.Src)
	draw.Draw(img, image.Rect(713, 490, 724, 496), img, image.Pt(613, 490), draw.Src)
	_, ambiguous := detectSkillPanel(img, origin, append(lines, skillOCRLine{text: "1", bounds: skillRect{715, 510, 722, 524}}), anchors)
	draw.Draw(img, image.Rect(640, 485, 665, 500), image.NewUniform(color.Black), image.Point{}, draw.Src)
	_, missing := detectSkillPanel(img, origin, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if ambiguous == nil || !strings.Contains(ambiguous.Error(), "extraction value") {
		t.Fatalf("expected ambiguous value error, got %v", ambiguous)
	}
	if missing == nil || !strings.Contains(missing.Error(), "increment arrows") {
		t.Fatalf("expected missing arrow error, got %v", missing)
	}
}

func TestDetectSkillPanelRejectsDistinctGarbledValue(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, lines, anchors := panelFixture(1, skillPoint{})
	draw.Draw(img, image.Rect(700, 550, 707, 564), img, image.Pt(615, 510), draw.Src)
	draw.Draw(img, image.Rect(698, 530, 709, 536), img, image.Pt(613, 490), draw.Src)
	lines = append(lines, skillOCRLine{"ggg", skillRect{700, 550, 707, 564}})
	// ============================================================================
	// ACT
	// ============================================================================
	_, err := detectSkillPanel(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatal("accepted two distinct plausible extraction values")
	}
}

func TestDetectSkillPanelOverlappingOCRReadings(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, lines, anchors := panelFixture(1, skillPoint{})
	lines = append(lines, skillOCRLine{text: "1", bounds: skillRect{615, 510, 622, 524}}, skillOCRLine{text: "6", bounds: skillRect{648, 510, 655, 524}})
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := detectSkillPanel(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || result.Increment.X != 618 {
		t.Fatalf("overlapping OCR detection failed: %+v %v", result, err)
	}
}

func TestDetectSkillPanelWithMixedDigitColors(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	origin := skillPoint{}
	img, lines, anchors := panelFixture(1, origin)
	draw.Draw(img, image.Rect(615, 510, 622, 524), &image.Uniform{C: color.RGBA{R: 210, G: 220, B: 230, A: 255}}, image.Point{}, draw.Src)
	lines[0].text = "01"
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := detectSkillPanel(img, origin, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || result.Increment.X != 618 {
		t.Fatalf("mixed digit detection failed: %+v %v", result, err)
	}
}

func TestDetectSkillPanelWithFragmentedDigits(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, lines, anchors := panelFixture(1, skillPoint{})
	draw.Draw(img, image.Rect(615, 510, 622, 524), image.NewUniform(color.Black), image.Point{}, draw.Src)
	white := &image.Uniform{C: color.RGBA{210, 220, 230, 255}}
	draw.Draw(img, image.Rect(615, 510, 617, 524), white, image.Point{}, draw.Src)
	draw.Draw(img, image.Rect(618, 510, 621, 524), white, image.Point{}, draw.Src)
	lines[0].text = "01"
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := detectSkillPanel(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || result.Increment.X != 618 {
		t.Fatalf("fragmented digit detection failed: %+v %v", result, err)
	}
}

func TestDetectSkillPanelWithImperfectDigitOCR(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, lines, anchors := panelFixture(1, skillPoint{})
	lines[0].text = "ooi1"
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := detectSkillPanel(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || result.Increment.X != 618 {
		t.Fatalf("imperfect digit OCR detection failed: %+v %v", result, err)
	}
}

func TestDetectSkillPanelWithSlashOCRArtifact(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, lines, anchors := panelFixture(1, skillPoint{})
	lines[0].text = "0/01"
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := detectSkillPanel(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || result.Increment.X != 618 {
		t.Fatalf("slash OCR artifact detection failed: %+v %v", result, err)
	}
}

func TestDetectSkillPanelFromGlyphGeometryWhenOCRIsGarbled(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, lines, anchors := panelFixture(1, skillPoint{})
	lines[0].text = "Oyojey."
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := detectSkillPanel(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || result.Increment.X != 618 {
		t.Fatalf("garbled OCR detection failed: %+v %v", result, err)
	}
}

func TestDetectSkillPanelIgnoresDistantArrowOCR(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, lines, anchors := panelFixture(1, skillPoint{})
	white := &image.Uniform{C: color.RGBA{240, 240, 240, 255}}
	draw.Draw(img, image.Rect(615, 532, 622, 546), white, image.Point{}, draw.Src)
	draw.Draw(img, image.Rect(648, 532, 655, 546), white, image.Point{}, draw.Src)
	lines = append(lines, skillOCRLine{"wwww", skillRect{615, 532, 655, 546}})
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := detectSkillPanel(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || result.Increment.X != 618 {
		t.Fatalf("distant arrows confused detection: %+v %v", result, err)
	}
}

func TestPanelProtectionPreservesNegativeScreenCoordinates(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, _, anchors := panelFixture(1, skillPoint{})
	baseline, baselineErr := skillPanelProtection(img, skillPoint{}, anchors.PanelTitle, anchors.Confirm)
	origin := skillPoint{-1920, -1080}
	title := translateSkillRect(anchors.PanelTitle, origin.X, origin.Y)
	confirm := translateSkillRect(anchors.Confirm, origin.X, origin.Y)
	// ============================================================================
	// ACT
	// ============================================================================
	actual, err := skillPanelProtection(img, origin, title, confirm)
	// ============================================================================
	// ASSERT
	// ============================================================================
	expected := translateSkillRect(baseline, origin.X, origin.Y)
	if baselineErr != nil || err != nil || actual != expected || !actual.contains(skillPanelCenter(confirm)) {
		t.Fatalf("baseline=%+v %v expected=%+v actual=%+v %v", baseline, baselineErr, expected, actual, err)
	}
}

func TestPanelRectanglePreservesNegativeScreenCoordinates(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, _, _ := panelFixture(1, skillPoint{})
	draw.Draw(img, image.Rect(515, 310, 878, 313), &image.Uniform{C: color.RGBA{R: 90, G: 90, B: 90, A: 255}}, image.Point{}, draw.Src)
	grid, button := skillRect{0, 0, 900, 700}, skillRect{490, 390, 510, 410}
	baseline, baselineErr := findSkillPanelRegionThreshold(img, skillPoint{}, grid, button, nil, 15)
	origin := skillPoint{-1920, -1080}
	// ============================================================================
	// ACT
	// ============================================================================
	actual, err := findSkillPanelRegionThreshold(img, origin, translateSkillRect(grid, origin.X, origin.Y), translateSkillRect(button, origin.X, origin.Y), nil, 15)
	// ============================================================================
	// ASSERT
	// ============================================================================
	expected := translateSkillRect(baseline, origin.X, origin.Y)
	if baselineErr != nil || err != nil || actual != expected {
		t.Fatalf("baseline=%+v %v expected=%+v actual=%+v %v", baseline, baselineErr, expected, actual, err)
	}
}

func TestPanelCenterIsIndependentOfScreenOrigin(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	original := skillRect{10, 20, 15, 25}
	origin := skillPoint{-1920, -1080}
	// ============================================================================
	// ACT
	// ============================================================================
	center := skillPanelCenter(original)
	translated := skillPanelCenter(translateSkillRect(original, origin.X, origin.Y))
	// ============================================================================
	// ASSERT
	// ============================================================================
	if translated != (skillPoint{center.X + origin.X, center.Y + origin.Y}) {
		t.Fatalf("center=%+v translated=%+v", center, translated)
	}
}

func TestLiveMacPanelProtection(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_MAC_PANEL_CAPTURE")
	if path == "" {
		t.Skip("diagnostic capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	origin := skillPoint{-1920, -1080}
	title := translateSkillRect(skillRect{1357, 422, 1790, 437}, origin.X, origin.Y)
	confirm := translateSkillRect(skillRect{1699, 658, 1773, 670}, origin.X, origin.Y)
	// ============================================================================
	// ACT
	// ============================================================================
	protected, err := skillPanelProtection(img, origin, title, confirm)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if !protected.contains(skillPoint{-184, -416}) || protected.contains(skillPoint{-361, -520}) {
		t.Fatalf("incorrect protection: %+v", protected)
	}
}
