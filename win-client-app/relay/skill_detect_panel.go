package main

import (
	"fmt"
	"image"
	"sort"
	"strings"
)

type skillPanelDetection struct {
	Extract, Increment             skillPoint
	PanelTitle, Maximum, Forbidden skillRect
	ExtractBounds                  skillRect
}

type skillPanelComponent struct {
	box    skillRect
	pixels int
}

// Coordinates are physical screen coordinates; origin corresponds to img.Bounds().Min.
func skillPanelComponents(img image.Image, origin skillPoint, region skillRect, match func(uint32, uint32, uint32) bool) ([]skillPanelComponent, error) {
	b := img.Bounds()
	window := skillRect{origin.X, origin.Y, origin.X + b.Dx(), origin.Y + b.Dy()}
	if !window.containsRect(region) || (region.Right-region.Left)*(region.Bottom-region.Top) > 20_000_000 {
		return nil, fmt.Errorf("invalid panel search area")
	}
	w, h := region.Right-region.Left, region.Bottom-region.Top
	seen := make([]bool, w*h)
	var out []skillPanelComponent
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			index := y*w + x
			if seen[index] {
				continue
			}
			r, g, blue, _ := img.At(b.Min.X+region.Left-origin.X+x, b.Min.Y+region.Top-origin.Y+y).RGBA()
			if !match(r, g, blue) {
				continue
			}
			seen[index] = true
			queue := []image.Point{{X: x, Y: y}}
			component := skillPanelComponent{box: skillRect{region.Left + x, region.Top + y, region.Left + x + 1, region.Top + y + 1}}
			for len(queue) != 0 {
				p := queue[len(queue)-1]
				queue = queue[:len(queue)-1]
				component.pixels++
				px, py := region.Left+p.X, region.Top+p.Y
				if px < component.box.Left {
					component.box.Left = px
				}
				if px+1 > component.box.Right {
					component.box.Right = px + 1
				}
				if py < component.box.Top {
					component.box.Top = py
				}
				if py+1 > component.box.Bottom {
					component.box.Bottom = py + 1
				}
				for _, d := range [...]image.Point{{X: 1}, {X: -1}, {Y: 1}, {Y: -1}} {
					nx, ny := p.X+d.X, p.Y+d.Y
					if nx < 0 || nx >= w || ny < 0 || ny >= h || seen[ny*w+nx] {
						continue
					}
					r, g, blue, _ := img.At(b.Min.X+region.Left-origin.X+nx, b.Min.Y+region.Top-origin.Y+ny).RGBA()
					if match(r, g, blue) {
						seen[ny*w+nx] = true
						queue = append(queue, image.Pt(nx, ny))
					}
				}
			}
			out = append(out, component)
		}
	}
	return out, nil
}

func skillPanelPurple(r, g, b uint32) bool {
	return r >= 23000 && b >= 18000 && uint64(r)*100 >= uint64(g)*105 && b >= g
}
func skillPanelGreen(r, g, b uint32) bool {
	return g >= 28000 && uint64(g)*100 >= uint64(r)*120 && uint64(g)*100 >= uint64(b)*140
}
func skillPanelWhite(r, g, b uint32) bool { return r >= 35000 && g >= 35000 && b >= 35000 }

// skillPanelProtection verifies the panel's side and lower edges before
// constructing a protected area around Confirm. Coordinates are physical.
func skillPanelProtection(img image.Image, origin skillPoint, title, confirm skillRect) (skillRect, error) {
	b := img.Bounds()
	window := skillRect{origin.X, origin.Y, origin.X + b.Dx(), origin.Y + b.Dy()}
	if !window.containsRect(title) || !window.containsRect(confirm) || confirm.Top <= title.Bottom {
		return skillRect{}, fmt.Errorf("invalid extraction panel anchors")
	}
	height := confirm.Bottom - confirm.Top
	gray := func(x, y int) int {
		r, g, b, _ := img.At(img.Bounds().Min.X+x-origin.X, img.Bounds().Min.Y+y-origin.Y).RGBA()
		return int((r + g + b) / (3 * 257))
	}
	vertical := func(x int) bool {
		if x-2 < window.Left || x+2 >= window.Right {
			return false
		}
		matches := 0
		for y := title.Top; y < confirm.Bottom; y++ {
			if absPanel(gray(x+2, y)-gray(x-2, y)) > 15 {
				matches++
			}
		}
		return matches*10 >= (confirm.Bottom-title.Top)*9
	}
	left, right := -1, -1
	for x := title.Left; x >= max(window.Left+2, title.Left-8*height); x-- {
		if vertical(x) {
			left = x
			break
		}
	}
	for x := max(title.Right, confirm.Right); x < min(window.Right-2, max(title.Right, confirm.Right)+8*height); x++ {
		if vertical(x) {
			right = x
			break
		}
	}
	// A clipped panel has no visible right edge. The Confirm label must be
	// close to the screen edge, and the bottom edge is still verified below.
	if right < 0 && window.Right-confirm.Right <= 3*height {
		right = window.Right
	}
	if left < 0 || right < 0 || left >= right || confirm.Left <= left || confirm.Right >= right {
		return skillRect{}, fmt.Errorf("could not uniquely identify extraction panel sides")
	}
	bottom := -1
	for y := confirm.Bottom + 2; y < min(window.Bottom-2, confirm.Bottom+8*height); y++ {
		matches := 0
		for x := left; x < right; x++ {
			if absPanel(gray(x, y+2)-gray(x, y-2)) > 15 {
				matches++
			}
		}
		if matches*10 >= (right-left)*9 {
			bottom = y
			break
		}
	}
	top := confirm.Top - 3*height
	if bottom < 0 || top <= title.Bottom || top >= confirm.Top {
		return skillRect{}, fmt.Errorf("could not uniquely identify extraction panel bottom")
	}
	return skillRect{left, top, right, bottom}, nil
}
func skillPanelDigit(r, g, b uint32) bool {
	return skillPanelGreen(r, g, b) || skillPanelWhite(r, g, b)
}

func skillPanelCenter(r skillRect) skillPoint {
	return skillPoint{X: (r.Left + r.Right) / 2, Y: (r.Top + r.Bottom) / 2}
}

// Find each visible digit and its aligned up arrow in the current panel image.
func findCurrentSkillIncrement(img image.Image, origin skillPoint, search, digitArea skillRect) (skillPoint, skillRect, error) {
	components, err := skillPanelComponents(img, origin, digitArea, skillPanelDigit)
	if err != nil {
		return skillPoint{}, skillRect{}, err
	}
	sort.Slice(components, func(i, j int) bool { return components[i].box.Left < components[j].box.Left })
	var digits []skillPanelComponent
	for _, c := range components {
		if len(digits) > 0 && c.box.Left <= digits[len(digits)-1].box.Right+1 {
			last := &digits[len(digits)-1]
			last.box.Right = max(last.box.Right, c.box.Right)
			last.box.Top = min(last.box.Top, c.box.Top)
			last.box.Bottom = max(last.box.Bottom, c.box.Bottom)
			last.pixels += c.pixels
		} else {
			digits = append(digits, c)
		}
	}
	var filtered []skillPanelComponent
	for _, d := range digits {
		if d.pixels >= 4 && d.box.Bottom-d.box.Top >= 4 {
			filtered = append(filtered, d)
		}
	}
	digits = filtered
	arrowArea := skillRect{search.Left, search.Top, search.Right, digitArea.Top}
	arrows, err := skillPanelComponents(img, origin, arrowArea, skillPanelWhite)
	if err != nil {
		return skillPoint{}, skillRect{}, err
	}
	filtered = nil
	for _, a := range arrows {
		if skillPanelIsUpArrow(img, origin, a) {
			filtered = append(filtered, a)
		}
	}
	arrows = filtered
	sort.Slice(arrows, func(i, j int) bool { return arrows[i].box.Left < arrows[j].box.Left })
	if len(digits) == 0 || len(digits) > 8 || len(digits) != len(arrows) {
		return skillPoint{}, skillRect{}, fmt.Errorf("could not uniquely identify current increment arrows")
	}
	for i, d := range digits {
		if absPanel(skillPanelCenter(d.box).X-skillPanelCenter(arrows[i].box).X) > max(4, d.box.Bottom-d.box.Top) {
			return skillPoint{}, skillRect{}, fmt.Errorf("increment arrows do not align with digits")
		}
	}
	value := skillRect{digits[0].box.Left, digitArea.Top, digits[len(digits)-1].box.Right, digitArea.Bottom}
	return skillPanelCenter(arrows[0].box), skillPanelExpand(value, search, 3, 0), nil
}
func skillPanelExpand(r, bounds skillRect, px, py int) skillRect {
	if r.Left-px > bounds.Left {
		r.Left -= px
	} else {
		r.Left = bounds.Left
	}
	if r.Right+px < bounds.Right {
		r.Right += px
	} else {
		r.Right = bounds.Right
	}
	if r.Top-py > bounds.Top {
		r.Top -= py
	} else {
		r.Top = bounds.Top
	}
	if r.Bottom+py < bounds.Bottom {
		r.Bottom += py
	} else {
		r.Bottom = bounds.Bottom
	}
	return r
}

func skillPanelIsUpArrow(img image.Image, origin skillPoint, c skillPanelComponent) bool {
	r := c.box
	w, h := r.Right-r.Left, r.Bottom-r.Top
	if w < 4 || h < 3 || w < h || w > h*4 || c.pixels < 5 {
		return false
	}
	b := img.Bounds()
	isWhite := func(x, y int) bool {
		red, green, blue, _ := img.At(b.Min.X+x-origin.X, b.Min.Y+y-origin.Y).RGBA()
		return skillPanelWhite(red, green, blue)
	}
	mid := (r.Left + r.Right) / 2
	centerTop := false
	for x := mid - 1; x <= mid+1; x++ {
		if x >= r.Left && x < r.Right && isWhite(x, r.Top) {
			centerTop = true
		}
	}
	leftBottom, rightBottom, centerBottom := false, false, false
	for x := r.Left; x < r.Right; x++ {
		if !isWhite(x, r.Bottom-1) {
			continue
		}
		if x < r.Left+w/3 {
			leftBottom = true
		}
		if x >= r.Right-w/3 {
			rightBottom = true
		}
		if x >= mid-1 && x <= mid+1 {
			centerBottom = true
		}
	}
	return centerTop && leftBottom && rightBottom && !centerBottom
}

// detectSkillPanel never clicks and rejects ambiguous controls before automatic verification.
func detectSkillPanel(img image.Image, origin skillPoint, lines []skillOCRLine, anchors skillCalibrationAnchors) (skillPanelDetection, error) {
	b := img.Bounds()
	window := skillRect{origin.X, origin.Y, origin.X + b.Dx(), origin.Y + b.Dy()}
	if !window.containsRect(anchors.PanelTitle) || !window.containsRect(anchors.Confirm) || !window.containsRect(anchors.PointsHeader) || anchors.Confirm.Top <= anchors.PanelTitle.Bottom {
		return skillPanelDetection{}, fmt.Errorf("invalid extraction panel anchors")
	}
	// The extraction action is the right-hand member of a visible, aligned pair
	// of purple buttons in the selected skill footer, left of the panel.
	headerWidth := anchors.PointsHeader.Right - anchors.PointsHeader.Left
	search := skillRect{anchors.PointsHeader.Left - 2*headerWidth, anchors.PointsHeader.Bottom, anchors.PanelTitle.Left, window.Bottom}
	if search.Left < window.Left {
		search.Left = window.Left
	}
	if search.Right > window.Right {
		search.Right = window.Right
	}
	components, err := skillPanelComponents(img, origin, search, skillPanelPurple)
	if err != nil {
		return skillPanelDetection{}, fmt.Errorf("extract buttons: %w", err)
	}
	var buttons []skillPanelComponent
	for _, c := range components {
		w, h := c.box.Right-c.box.Left, c.box.Bottom-c.box.Top
		if w >= 8 && h >= 8 && w <= 120 && h <= 120 && w*2 >= h && h*2 >= w && c.pixels >= w*h/4 {
			buttons = append(buttons, c)
		}
	}
	sort.Slice(buttons, func(i, j int) bool { return buttons[i].box.Left < buttons[j].box.Left })
	if len(buttons) != 2 {
		return skillPanelDetection{}, fmt.Errorf("could not uniquely identify the two extract buttons")
	}
	l, r := buttons[0].box, buttons[1].box
	lw, lh, rw, rh := l.Right-l.Left, l.Bottom-l.Top, r.Right-r.Left, r.Bottom-r.Top
	if r.Left-l.Right > 3*lw || r.Left <= l.Right || absPanel(lh-rh) > lh/2 || absPanel(lw-rw) > lw/2 || absPanel(skillPanelCenter(l).Y-skillPanelCenter(r).Y) > lh/2 {
		return skillPanelDetection{}, fmt.Errorf("extract buttons are not an aligned pair")
	}
	// The displayed amount is the unique light or green integer below the panel title and
	// above Confirm. Detect its matching up-arrow glyphs, not estimated offsets.
	var values []skillOCRLine
	for _, line := range lines {
		text := strings.ReplaceAll(strings.TrimSpace(line.text), " ", "")
		if text == "" || len(text) > 12 || line.bounds.Left < anchors.PanelTitle.Left || line.bounds.Top <= anchors.PanelTitle.Bottom || line.bounds.Bottom >= anchors.Confirm.Top || !window.containsRect(line.bounds) {
			continue
		}
		// OCR can misread every character of a small numeric control. Restrict
		// candidates to the lower panel; digit and arrow geometry validates it.
		height := line.bounds.Bottom - line.bounds.Top
		if height < 3 || anchors.Confirm.Top-line.bounds.Bottom > 8*height {
			continue
		}
		green, e := skillPanelComponents(img, origin, line.bounds, skillPanelDigit)
		if e != nil {
			return skillPanelDetection{}, e
		}
		pixels := 0
		for _, c := range green {
			pixels += c.pixels
		}
		if pixels < 4 {
			continue
		}
		// Only the value row has upward arrow glyphs immediately above it.
		// This distinguishes garbled digits from OCR of the arrows themselves.
		area := skillRect{max(window.Left, line.bounds.Left-2*height), max(anchors.PanelTitle.Bottom, line.bounds.Top-3*height), min(window.Right, line.bounds.Right+2*height), line.bounds.Top}
		if !area.valid() {
			continue
		}
		components, err := skillPanelComponents(img, origin, area, skillPanelWhite)
		if err != nil {
			return skillPanelDetection{}, err
		}
		hasArrow := false
		for _, component := range components {
			if skillPanelIsUpArrow(img, origin, component) && line.bounds.Top-component.box.Bottom <= 2*height {
				hasArrow = true
				break
			}
		}
		if hasArrow {
			values = append(values, line)
		}
	}
	// OCR engines can report individual digits and the entire value as
	// overlapping regions. Merge only intersecting regions; separate controls
	// remain separate candidates and are rejected below.
	for i := 0; i < len(values); i++ {
		for j := i + 1; j < len(values); {
			a, b := values[i].bounds, values[j].bounds
			if a.Left < b.Right && b.Left < a.Right && a.Top < b.Bottom && b.Top < a.Bottom {
				values[i].bounds = skillRect{min(a.Left, b.Left), min(a.Top, b.Top), max(a.Right, b.Right), max(a.Bottom, b.Bottom)}
				values = append(values[:j], values[j+1:]...)
				// The expanded region may overlap an earlier non-matching candidate.
				j = i + 1
			} else {
				j++
			}
		}
	}
	if len(values) != 1 {
		return skillPanelDetection{}, fmt.Errorf("could not uniquely identify the extraction value")
	}
	value := values[0].bounds
	height := value.Bottom - value.Top
	// OCR may identify only one digit of a multi-column control. Inspect its
	// surrounding value row before selecting the leftmost increment arrow.
	digitSearch := skillRect{max(anchors.PanelTitle.Left, value.Left-20*height), value.Top, min(window.Right, value.Right+20*height), value.Bottom}
	greenComponents, err := skillPanelComponents(img, origin, digitSearch, skillPanelDigit)
	if err != nil {
		return skillPanelDetection{}, fmt.Errorf("extraction digits: %w", err)
	}
	// Anti-aliased glyphs may split into several disconnected pieces. Merge
	// horizontally overlapping or adjacent pieces before counting the digits.
	sort.Slice(greenComponents, func(i, j int) bool { return greenComponents[i].box.Left < greenComponents[j].box.Left })
	var clusters []skillPanelComponent
	for _, c := range greenComponents {
		if len(clusters) > 0 && c.box.Left <= clusters[len(clusters)-1].box.Right+max(1, height/2) {
			last := &clusters[len(clusters)-1]
			last.box.Right = max(last.box.Right, c.box.Right)
			last.box.Top = min(last.box.Top, c.box.Top)
			last.box.Bottom = max(last.box.Bottom, c.box.Bottom)
			last.pixels += c.pixels
		} else {
			clusters = append(clusters, c)
		}
	}
	var digits []skillPanelComponent
	for _, c := range clusters {
		if c.pixels >= 4 && c.box.Bottom-c.box.Top >= height/3 {
			digits = append(digits, c)
		}
	}
	if len(digits) < 1 || len(digits) > 8 {
		return skillPanelDetection{}, fmt.Errorf("could not uniquely identify each extraction digit")
	}
	value.Left, value.Right = digits[0].box.Left, digits[len(digits)-1].box.Right
	arrowRegion := skillRect{value.Left - 2*height, value.Top - 3*height, value.Right + 2*height, value.Top}
	if arrowRegion.Left < window.Left {
		arrowRegion.Left = window.Left
	}
	if arrowRegion.Right > window.Right {
		arrowRegion.Right = window.Right
	}
	if arrowRegion.Top < anchors.PanelTitle.Bottom {
		arrowRegion.Top = anchors.PanelTitle.Bottom
	}
	white, err := skillPanelComponents(img, origin, arrowRegion, skillPanelWhite)
	if err != nil {
		return skillPanelDetection{}, fmt.Errorf("increment arrow: %w", err)
	}
	var arrows []skillPanelComponent
	for _, c := range white {
		if skillPanelIsUpArrow(img, origin, c) {
			arrows = append(arrows, c)
		}
	}
	sort.Slice(arrows, func(i, j int) bool { return arrows[i].box.Left < arrows[j].box.Left })
	if len(arrows) != len(digits) {
		return skillPanelDetection{}, fmt.Errorf("could not uniquely identify the increment arrows")
	}
	for i, arrow := range arrows {
		p := skillPanelCenter(arrow.box)
		digit := skillPanelCenter(digits[i].box)
		if absPanel(p.X-digit.X) > height || value.Top-arrow.box.Bottom > 2*height {
			return skillPanelDetection{}, fmt.Errorf("increment arrows do not align with the value")
		}
	}
	forbidden, err := skillPanelProtection(img, origin, anchors.PanelTitle, anchors.Confirm)
	if err != nil {
		return skillPanelDetection{}, err
	}
	increment, extract := skillPanelCenter(arrows[0].box), skillPanelCenter(r)
	if forbidden.contains(increment) || forbidden.contains(extract) {
		return skillPanelDetection{}, fmt.Errorf("detected action overlaps protected Confirm area")
	}
	return skillPanelDetection{Extract: extract, Increment: increment, ExtractBounds: r, PanelTitle: skillPanelExpand(anchors.PanelTitle, window, 3, 3), Maximum: skillPanelExpand(value, window, 3, 3), Forbidden: forbidden}, nil
}

func absPanel(value int) int {
	if value < 0 {
		return -value
	}
	return value
}
