package main

import (
	"image"
	"regexp"
	"strings"
)

// The scan captures the screen, so overlays drawn over the game are read as well.

const craftingOverlayMessage = "move the Entropia Flow overlay off the construction window"

var craftingTableFooter = regexp.MustCompile(`^\d+\s*/\s*\d+$`)

func (s *skillService) ownWindows() []image.Rectangle {
	if s.craftingOwnWindows == nil {
		return nil
	}
	return s.craftingOwnWindows()
}

// craftingSplitOwnText separates the text shown inside Entropia Flow's windows.
func craftingSplitOwnText(lines []skillOCRLine, own []image.Rectangle, display craftingDiagnosticDisplay) (kept, ignored []skillOCRLine) {
	for _, line := range lines {
		r := craftingLineRect(craftingDiagnosticLine{Bounds: line.bounds}, display)
		center := image.Pt((r.Min.X+r.Max.X)/2, (r.Min.Y+r.Max.Y)/2)
		inside := false
		for _, window := range own {
			inside = inside || (line.bounds.valid() && center.In(window))
		}
		if inside {
			ignored = append(ignored, line)
		} else {
			kept = append(kept, line)
		}
	}
	return kept, ignored
}

func craftingOverlaps(area image.Rectangle, own []image.Rectangle) bool {
	for _, window := range own {
		if area.Overlaps(window) {
			return true
		}
	}
	return false
}

// craftingResultsCovered reports whether an own window hides part of the results
// table, which would otherwise be read with rows missing. The table ends at its
// "0 / 0" footer, or else at the given bottom.
func craftingResultsCovered(lines []skillOCRLine, own []image.Rectangle, display craftingDiagnosticDisplay, bottom int) bool {
	var header, value image.Rectangle
	rect := func(line skillOCRLine) image.Rectangle {
		return craftingLineRect(craftingDiagnosticLine{Bounds: line.bounds}, display)
	}
	for _, line := range lines {
		r := rect(line)
		if strings.EqualFold(strings.TrimSpace(line.text), "results") && !r.Empty() && r.Min.Y > header.Min.Y {
			header = r
		}
		if strings.EqualFold(strings.TrimSpace(line.text), "value") && !r.Empty() && r.Min.Y > value.Min.Y {
			value = r
		}
	}
	if header.Empty() || value.Empty() || value.Min.X <= header.Min.X {
		return false
	}
	for _, line := range lines {
		if r := rect(line); !r.Empty() && r.Min.Y > header.Max.Y && r.Min.Y < bottom && craftingTableFooter.MatchString(strings.TrimSpace(line.text)) {
			bottom = r.Min.Y
		}
	}
	return craftingOverlaps(image.Rect(header.Min.X, header.Max.Y, value.Max.X, bottom), own)
}

// craftingWindowArea is the estimated construction window on screen.
func craftingWindowArea(lines []skillOCRLine, display craftingDiagnosticDisplay) image.Rectangle {
	window, found := craftingWindow(lines)
	if !found {
		return image.Rectangle{}
	}
	return craftingLineRect(craftingDiagnosticLine{Bounds: window}, display)
}
