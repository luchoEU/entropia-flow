package main

import "strings"

// craftingWindow estimates the construction window from its title and the
// controls of its right-hand panel. Without both, its extent is unknown.
func craftingWindow(lines []skillOCRLine) (skillRect, bool) {
	var title skillRect
	for _, line := range lines {
		text := strings.ToLower(strings.TrimSpace(line.text))
		// OCR can read the title's icon as a short prefix.
		if line.bounds.valid() && strings.HasSuffix(text, "construction") && len(text) <= len("construction")+3 {
			title = line.bounds
		}
	}
	if !title.valid() {
		return skillRect{}, false
	}
	height := title.Bottom - title.Top
	// Controls ordered by how close they sit to the window's right edge, with the
	// remaining distance to it in title heights. The leftmost match is used, so
	// the same word outside the window does not widen it.
	for _, control := range []struct {
		text   string
		margin int
	}{{"required", 6}, {"symbols", 6}, {"results", 14}} {
		var found skillRect
		for _, line := range lines {
			b := line.bounds
			if b.valid() && b.Left > title.Right && b.Top > title.Top && strings.EqualFold(strings.TrimSpace(line.text), control.text) && (!found.valid() || b.Left < found.Left) {
				found = b
			}
		}
		if found.valid() {
			window := skillRect{Left: title.Left - 5*height, Top: title.Top - 2*height, Right: found.Right + control.margin*height}
			// The window is wider than tall; this leaves room for a taller one.
			window.Bottom = window.Top + window.Right - window.Left
			return window, true
		}
	}
	return skillRect{}, false
}

// Drop text outside the construction window, such as overlays and tooltips.
func craftingWindowLines(lines []skillOCRLine) []skillOCRLine {
	window, found := craftingWindow(lines)
	if !found {
		return lines
	}
	var inside []skillOCRLine
	for _, line := range lines {
		b := line.bounds
		if !b.valid() || window.contains(skillPoint{X: (b.Left + b.Right) / 2, Y: (b.Top + b.Bottom) / 2}) {
			inside = append(inside, line)
		}
	}
	return inside
}
