package main

import (
	"fmt"
	"image"
	"strings"
	"unicode"
)

// verifySkillCalibration independently checks OCR alignment, pixel evidence,
// control relationships, and the protected area before input can be enabled.
func verifySkillCalibration(img image.Image, origin skillPoint, lines []skillOCRLine, anchors skillCalibrationAnchors, cal skillVisionCalibration) error {
	if img == nil || cal.RowHeight <= 0 || cal.RowCount < 2 || !cal.Input.Grid.containsRect(cal.Name) || !cal.Input.Grid.containsRect(cal.Points) || !cal.Input.Grid.containsRect(shiftSkillRect(cal.Name, (cal.RowCount-1)*cal.RowHeight)) || !cal.Input.Grid.containsRect(shiftSkillRect(cal.Points, (cal.RowCount-1)*cal.RowHeight)) {
		return fmt.Errorf("skill grid geometry failed verification")
	}
	if !cal.PageIndicator.containsRect(anchors.PageIndicator) || !cal.PanelTitle.containsRect(anchors.PanelTitle) || !cal.Input.Forbidden.containsRect(anchors.Confirm) || !cal.Input.Grid.contains(cal.ScrollPoint) || cal.Input.Grid.Right >= cal.Scrollbar.Right || cal.Scrollbar.Left < cal.Input.Grid.Right {
		return fmt.Errorf("grid or navigation controls failed verification")
	}
	for _, p := range []skillPoint{cal.Input.Extract, cal.Input.Increment, cal.Input.NextPage} {
		if !cal.Input.Window.Bounds.contains(p) || cal.Input.Forbidden.contains(p) {
			return fmt.Errorf("unsafe control target")
		}
	}
	pageHeight := anchors.PageIndicator.Bottom - anchors.PageIndicator.Top
	if cal.Input.NextPage.X <= anchors.PageIndicator.Right || absIntGrid(cal.Input.NextPage.Y-(anchors.PageIndicator.Top+anchors.PageIndicator.Bottom)/2) > max(8, pageHeight*2) {
		return fmt.Errorf("page navigation target failed verification")
	}
	if cal.Input.Increment.Y >= cal.Maximum.Top || cal.Input.Increment.X < cal.Maximum.Left-10 || cal.Input.Increment.X > cal.Maximum.Right+10 || cal.Input.Extract.X >= cal.PanelTitle.Left || cal.Input.Extract.Y <= cal.Input.Grid.Top || cal.Input.Extract.Y >= cal.Input.Forbidden.Top {
		return fmt.Errorf("extraction controls failed verification")
	}
	rowNames, rowValues := map[int]bool{}, map[int]bool{}
	center := (cal.Name.Top + cal.Name.Bottom) / 2
	for _, line := range lines {
		y := (line.bounds.Top+line.bounds.Bottom)/2 - center
		if y < -cal.RowHeight/3 {
			continue
		}
		index := (y + cal.RowHeight/2) / cal.RowHeight
		if index < 0 || index >= cal.RowCount || absIntGrid(y-index*cal.RowHeight) > max(6, cal.RowHeight/4) {
			continue
		}
		if line.bounds.Left >= cal.Name.Left-3 && line.bounds.Right <= cal.Name.Right+3 && strings.IndexFunc(line.text, unicode.IsLetter) >= 0 {
			rowNames[index] = true
		}
		if line.bounds.Left >= cal.Points.Left-3 && line.bounds.Right <= cal.Points.Right+3 && skillPointsPattern.MatchString(strings.TrimSpace(line.text)) {
			rowValues[index] = true
		}
	}
	matches := 0
	for i := range rowNames {
		if rowValues[i] {
			matches++
		}
	}
	if matches < 3 {
		return fmt.Errorf("skill row alignment failed verification")
	}
	count := func(r skillRect, match func(uint32, uint32, uint32) bool) int {
		n := 0
		for y := r.Top; y < r.Bottom; y++ {
			for x := r.Left; x < r.Right; x++ {
				p := image.Pt(img.Bounds().Min.X+x-origin.X, img.Bounds().Min.Y+y-origin.Y)
				if !p.In(img.Bounds()) {
					continue
				}
				red, green, blue, _ := img.At(p.X, p.Y).RGBA()
				if match(red, green, blue) {
					n++
				}
			}
		}
		return n
	}
	window := cal.Input.Window.Bounds
	extract := skillRect{max(window.Left, cal.Input.Extract.X-8), max(window.Top, cal.Input.Extract.Y-8), min(window.Right, cal.Input.Extract.X+9), min(window.Bottom, cal.Input.Extract.Y+9)}
	if count(extract, skillPanelPurple) < 8 {
		return fmt.Errorf("extract button failed visual verification")
	}
	arrow := skillRect{max(window.Left, cal.Input.Increment.X-7), max(window.Top, cal.Input.Increment.Y-7), min(window.Right, cal.Input.Increment.X+8), min(window.Bottom, cal.Input.Increment.Y+8)}
	components, err := skillPanelComponents(img, origin, arrow, skillPanelWhite)
	if err != nil {
		return fmt.Errorf("increment arrow failed verification: %w", err)
	}
	validArrow := false
	for _, component := range components {
		if skillPanelIsUpArrow(img, origin, component) && component.box.contains(cal.Input.Increment) {
			validArrow = true
		}
	}
	if !validArrow || count(cal.Maximum, skillPanelDigit) < 4 {
		return fmt.Errorf("increment arrow or value failed visual verification")
	}
	sample := cal.ThumbColor
	if count(cal.Scrollbar, func(r, g, b uint32) bool {
		return skillColorDistance(skillRGB{int(r >> 8), int(g >> 8), int(b >> 8)}, skillRGB{int(sample.R), int(sample.G), int(sample.B)}) <= 12
	}) < 8 {
		return fmt.Errorf("scrollbar failed visual verification")
	}
	return nil
}
