package main

import (
	"image"
	"image/color"
	"image/draw"
	"testing"
)

func skillGridFixture(scale int, origin skillPoint) (*image.RGBA, []skillOCRLine, skillCalibrationAnchors) {
	img := image.NewRGBA(image.Rect(0, 0, 500*scale, 350*scale))
	fill := func(rect image.Rectangle, c color.RGBA) {
		draw.Draw(img, image.Rect(rect.Min.X*scale, rect.Min.Y*scale, rect.Max.X*scale, rect.Max.Y*scale), &image.Uniform{C: c}, image.Point{}, draw.Src)
	}
	fill(image.Rect(0, 0, 500, 350), color.RGBA{20, 20, 20, 255})
	fill(image.Rect(420, 55, 428, 290), color.RGBA{6, 11, 13, 255})
	fill(image.Rect(420, 55, 428, 160), color.RGBA{138, 148, 153, 255})
	for y := 0; y < 9; y++ {
		x := 400 + 4 - absGrid(4-y)
		fill(image.Rect(x, 26+y, x+2, 27+y), color.RGBA{90, 96, 99, 255})
	}
	rect := func(l, t, r, b int) skillRect {
		return skillRect{origin.X + l*scale, origin.Y + t*scale, origin.X + r*scale, origin.Y + b*scale}
	}
	anchors := skillCalibrationAnchors{NameHeader: rect(10, 60, 70, 70), PointsHeader: rect(350, 60, 380, 70), PageIndicator: rect(350, 25, 380, 37)}
	lines := []skillOCRLine{{"Skill Name", anchors.NameHeader}, {"Rank", rect(160, 60, 185, 70)}, {"Points", anchors.PointsHeader}, {"1 / 14", anchors.PageIndicator}}
	for i := 0; i < 4; i++ {
		y := 100 + i*40
		lines = append(lines, skillOCRLine{"Example", rect(40, y, 100, y+12)}, skillOCRLine{"1,234.56", rect(350, y, 390, y+12)})
	}
	return img, lines, anchors
}

func absGrid(x int) int {
	if x < 0 {
		return -x
	}
	return x
}

func TestAutomaticGridDetectionAtDifferentScales(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	for _, scale := range []int{1, 2} {
		origin := skillPoint{100, 50}
		img, lines, anchors := skillGridFixture(scale, origin)
		// ============================================================================
		// ACT
		// ============================================================================
		result, err := detectSkillGrid(img, origin, lines, anchors)
		// ============================================================================
		// ASSERT
		// ============================================================================
		if err != nil {
			t.Fatalf("scale %d: %v", scale, err)
		}
		if result.RowHeight != 40*scale || result.RowCount != 5 {
			t.Fatalf("scale %d: wrong row geometry %+v", scale, result)
		}
		if result.NextPage.X < origin.X+399*scale || result.NextPage.X > origin.X+407*scale {
			t.Fatalf("scale %d: wrong next-page control %+v", scale, result.NextPage)
		}
		if !result.Grid.containsRect(result.Name) || !result.Grid.containsRect(result.Points) {
			t.Fatalf("scale %d: invalid text bounds", scale)
		}
	}
}

func TestAutomaticGridIgnoresNumericOCRBeyondScrollbar(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, lines, anchors := skillGridFixture(1, skillPoint{})
	lines = append(lines, skillOCRLine{text: "4", bounds: skillRect{450, 141, 456, 150}})
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := detectSkillGrid(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || result.RowHeight != 40 || result.Points.Right >= result.Scrollbar.Left {
		t.Fatalf("outside number affected grid: %+v %v", result, err)
	}
}

func TestScrollbarIgnoresBackgroundWithoutTrack(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, lines, anchors := skillGridFixture(1, skillPoint{})
	draw.Draw(img, image.Rect(450, 55, 460, 130), &image.Uniform{C: color.RGBA{90, 91, 92, 255}}, image.Point{}, draw.Src)
	draw.Draw(img, image.Rect(450, 130, 460, 290), &image.Uniform{C: color.RGBA{80, 82, 84, 255}}, image.Point{}, draw.Src)
	// ============================================================================
	// ACT
	// ============================================================================
	grid, err := detectSkillGrid(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || grid.Scrollbar.Left != 420 {
		t.Fatalf("grid=%+v err=%v", grid, err)
	}
}

func TestScrollbarSearchIsBoundedToSkillWindow(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, lines, anchors := skillGridFixture(1, skillPoint{})
	anchors.ScrollbarSearchRight = 440
	draw.Draw(img, image.Rect(450, 55, 458, 290), &image.Uniform{C: color.RGBA{6, 11, 13, 255}}, image.Point{}, draw.Src)
	draw.Draw(img, image.Rect(450, 55, 458, 160), &image.Uniform{C: color.RGBA{138, 148, 153, 255}}, image.Point{}, draw.Src)
	// ============================================================================
	// ACT
	// ============================================================================
	grid, err := detectSkillGrid(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || grid.Scrollbar.Left != 420 {
		t.Fatalf("grid=%+v err=%v", grid, err)
	}
}

func TestAutomaticGridDetectionRejectsMissingAndAmbiguousControls(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	origin := skillPoint{0, 0}
	img, lines, anchors := skillGridFixture(1, origin)
	draw.Draw(img, image.Rect(450, 55, 458, 290), &image.Uniform{C: color.RGBA{6, 11, 13, 255}}, image.Point{}, draw.Src)
	draw.Draw(img, image.Rect(450, 55, 458, 160), &image.Uniform{C: color.RGBA{138, 148, 153, 255}}, image.Point{}, draw.Src)
	// ============================================================================
	// ACT
	// ============================================================================
	_, ambiguous := detectSkillGrid(img, origin, lines, anchors)
	missingImage, missingLines, missingAnchors := skillGridFixture(1, origin)
	draw.Draw(missingImage, image.Rect(395, 20, 410, 40), &image.Uniform{C: color.RGBA{20, 20, 20, 255}}, image.Point{}, draw.Src)
	_, missing := detectSkillGrid(missingImage, origin, missingLines, missingAnchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if ambiguous == nil || missing == nil {
		t.Fatal("ambiguous scrollbar and missing arrow must be rejected")
	}
}

func TestAutomaticGridDetectionRejectsUnreadableFirstRow(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	origin := skillPoint{0, 0}
	img, lines, anchors := skillGridFixture(1, origin)
	lines = append(lines[:5], lines[6:]...) // Remove the first row's points.
	// ============================================================================
	// ACT
	// ============================================================================
	_, err := detectSkillGrid(img, origin, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatal("must not silently start at the second row")
	}
}

func TestAutomaticGridUsesFirstNamedRowAfterBlankAndAcceptsIntegers(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, lines, anchors := skillGridFixture(1, skillPoint{})
	lines = append(lines, skillOCRLine{"1", skillRect{350, 78, 360, 87}}) // Blank entry above the first named row.
	lines[5].text = "95"
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := detectSkillGrid(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || result.RowHeight != 40 || !result.Name.contains(skillPoint{X: 45, Y: 105}) {
		t.Fatalf("wrong first named row: %+v %v", result, err)
	}
}

func TestAutomaticGridKeepsFirstNameMergedWithIcon(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, lines, anchors := skillGridFixture(1, skillPoint{})
	lines[4] = skillOCRLine{"icon | Agility", skillRect{12, 91, 100, 124}}
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := detectSkillGrid(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !result.Name.contains(skillPoint{X: 45, Y: 105}) {
		t.Fatalf("first skill row was lost: %+v %v", result, err)
	}
}

func TestAutomaticGridIncludesUnnamedFirstPositionAndIgnoresIconOCR(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, lines, anchors := skillGridFixture(1, skillPoint{})
	for i := 4; i < len(lines); i++ {
		lines[i].bounds.Top += 40
		lines[i].bounds.Bottom += 40
	}
	lines = append(lines, skillOCRLine{"1", skillRect{375, 100, 380, 112}}, skillOCRLine{"\\P", skillRect{12, 137, 32, 155}})
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := detectSkillGrid(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || result.RowHeight != 40 || !result.Name.contains(skillPoint{X: 45, Y: 105}) || result.RowCount < 4 {
		t.Fatalf("first position or icon handling incorrect: %+v %v", result, err)
	}
}

func TestAutomaticGridUsesDividerWhenRankHeaderIsMissing(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, lines, anchors := skillGridFixture(1, skillPoint{})
	lines = append(lines[:1], lines[2:]...) // Rank header missing from OCR.
	draw.Draw(img, image.Rect(158, 75, 160, 260), &image.Uniform{C: color.RGBA{55, 55, 55, 255}}, image.Point{}, draw.Src)
	for i := 0; i < 4; i++ {
		y := 100 + i*40
		lines = append(lines, skillOCRLine{"Skilled", skillRect{165, y, 195, y + 12}})
	}
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := detectSkillGrid(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !result.Name.contains(skillPoint{X: 45, Y: 105}) {
		t.Fatalf("rank fallback failed: %+v %v", result, err)
	}
}

func TestAutomaticGridRejectsAmbiguousRankFallback(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img, lines, anchors := skillGridFixture(1, skillPoint{})
	lines = append(lines[:1], lines[2:]...)
	draw.Draw(img, image.Rect(158, 75, 160, 260), &image.Uniform{C: color.RGBA{55, 55, 55, 255}}, image.Point{}, draw.Src)
	draw.Draw(img, image.Rect(148, 75, 150, 260), &image.Uniform{C: color.RGBA{55, 55, 55, 255}}, image.Point{}, draw.Src)
	for i := 0; i < 4; i++ {
		y := 100 + i*40
		lines = append(lines, skillOCRLine{"Skilled", skillRect{165, y, 195, y + 12}})
	}
	// ============================================================================
	// ACT
	// ============================================================================
	_, err := detectSkillGrid(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatal("ambiguous divider candidates must fail")
	}
}
