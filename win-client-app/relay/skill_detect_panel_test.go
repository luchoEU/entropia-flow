package main

import (
	"image"
	"image/color"
	"image/draw"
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
