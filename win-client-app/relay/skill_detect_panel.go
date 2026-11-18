package main

import (
	"fmt"
	"image"
	"sort"
	"strings"
	"unicode"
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

// A close target is accepted only when it shares the extraction panel's title
// bar and lies near the right edge of the independently protected panel.
func findSkillPanelClose(lines []skillOCRLine, title, protected skillRect) (skillPoint, error) {
	if !title.valid() || !protected.valid() {
		return skillPoint{}, fmt.Errorf("invalid extraction panel bounds")
	}
	var headings []skillRect
	for _, line := range lines {
		r := line.bounds
		if normalizeSkillName(line.text) == "extractskill" && r.valid() && r.Bottom <= title.Top && r.Left >= protected.Left && r.Right < protected.Right {
			headings = append(headings, r)
		}
	}
	if len(headings) != 1 {
		return skillPoint{}, fmt.Errorf("could not uniquely identify extraction panel heading")
	}
	heading := headings[0]
	var candidates []skillRect
	for _, line := range lines {
		r := line.bounds
		if strings.EqualFold(strings.TrimSpace(line.text), "x") && r.valid() && r.Left > heading.Right && r.Right <= protected.Right && r.Left >= protected.Left+3*(protected.Right-protected.Left)/4 && absPanel(skillPanelCenter(r).Y-skillPanelCenter(heading).Y) <= heading.Bottom-heading.Top {
			candidates = append(candidates, r)
		}
	}
	if len(candidates) != 1 {
		return skillPoint{}, fmt.Errorf("could not uniquely identify extraction panel close button")
	}
	point := skillPanelCenter(candidates[0])
	if protected.contains(point) {
		return skillPoint{}, fmt.Errorf("extraction panel close button is protected")
	}
	return point, nil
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
func skillPanelWhite(r, g, b uint32) bool      { return r >= 35000 && g >= 35000 && b >= 35000 }
func skillPanelArrowWhite(r, g, b uint32) bool { return r >= 23000 && g >= 23000 && b >= 23000 }

// skillPanelProtection verifies the panel's side and lower edges before
// constructing a protected area around Confirm. Coordinates are physical.
func skillPanelProtection(img image.Image, origin skillPoint, title, confirm skillRect) (skillRect, error) {
	if origin.X < 0 || origin.Y < 0 {
		protected, err := skillPanelProtection(img, skillPoint{}, translateSkillRect(title, -origin.X, -origin.Y), translateSkillRect(confirm, -origin.X, -origin.Y))
		if err != nil {
			return protected, err
		}
		return translateSkillRect(protected, origin.X, origin.Y), nil
	}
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
	vertical := func(x, threshold int) bool {
		if x-2 < window.Left || x+2 >= window.Right {
			return false
		}
		matches := 0
		for y := title.Top; y < confirm.Bottom; y++ {
			if absPanel(gray(x+2, y)-gray(x-2, y)) > threshold {
				matches++
			}
		}
		return matches*10 >= (confirm.Bottom-title.Top)*9
	}
	left, right := -1, -1
	for _, threshold := range []int{15, 6} {
		for x := title.Left; x >= max(window.Left+2, title.Left-8*height); x-- {
			if vertical(x, threshold) {
				left = x
				break
			}
		}
		if left >= 0 {
			break
		}
	}
	for x := max(title.Right, confirm.Right); x < min(window.Right-2, max(title.Right, confirm.Right)+8*height); x++ {
		if vertical(x, 15) {
			right = x
			break
		}
	}
	// If the panel reaches the screen edge, protect through the edge.
	if right < 0 && window.Right-confirm.Right <= 3*height {
		right = window.Right
	}
	if right < 0 {
		for x := max(title.Right, confirm.Right); x < min(window.Right-2, max(title.Right, confirm.Right)+8*height); x++ {
			if vertical(x, 6) {
				right = x
				break
			}
		}
	}
	if left < 0 || right < 0 || left >= right || confirm.Left <= left || confirm.Right >= right {
		return skillRect{}, fmt.Errorf("could not uniquely identify extraction panel sides")
	}
	bottom := -1
	for _, threshold := range []int{15, 6} {
		for y := confirm.Bottom + 2; y < min(window.Bottom-2, confirm.Bottom+8*height); y++ {
			matches := 0
			for x := left; x < right; x++ {
				if absPanel(gray(x, y+2)-gray(x, y-2)) > threshold {
					matches++
				}
			}
			if matches*10 >= (right-left)*9 {
				bottom = y
				break
			}
		}
		if bottom >= 0 {
			break
		}
	}
	top := confirm.Top - 2*height
	if bottom < 0 || top <= title.Bottom || top >= confirm.Top {
		return skillRect{}, fmt.Errorf("could not uniquely identify extraction panel bottom")
	}
	return skillRect{left, top, right, bottom}, nil
}
func skillPanelDigit(r, g, b uint32) bool {
	return skillPanelGreen(r, g, b) || skillPanelWhite(r, g, b)
}

func skillPanelCenter(r skillRect) skillPoint {
	return skillPoint{X: r.Left + (r.Right-r.Left)/2, Y: r.Top + (r.Bottom-r.Top)/2}
}

// Find each visible digit and its aligned up arrow in the current panel image.
func findCurrentSkillIncrement(img image.Image, origin skillPoint, search, digitArea skillRect) (skillPoint, skillRect, error) {
	arrowArea := skillRect{search.Left, search.Top, search.Right, digitArea.Top}
	arrows, err := skillPanelComponents(img, origin, arrowArea, skillPanelArrowWhite)
	if err != nil {
		return skillPoint{}, skillRect{}, err
	}
	var filtered []skillPanelComponent
	for _, a := range arrows {
		gap := digitArea.Top - a.box.Bottom
		if gap >= 0 && gap <= max(8, digitArea.Bottom-digitArea.Top) && skillPanelIsUpArrow(img, origin, a) {
			filtered = append(filtered, a)
		}
	}
	arrows = filtered
	sort.Slice(arrows, func(i, j int) bool { return arrows[i].box.Left < arrows[j].box.Left })
	findDigits := func(match func(uint32, uint32, uint32) bool) ([]skillPanelComponent, error) {
		components, err := skillPanelComponents(img, origin, digitArea, match)
		if err != nil {
			return nil, err
		}
		sort.Slice(components, func(i, j int) bool { return components[i].box.Left < components[j].box.Left })
		var merged []skillPanelComponent
		for _, c := range components {
			if len(merged) > 0 && c.box.Left <= merged[len(merged)-1].box.Right+1 {
				last := &merged[len(merged)-1]
				last.box.Right = max(last.box.Right, c.box.Right)
				last.box.Top = min(last.box.Top, c.box.Top)
				last.box.Bottom = max(last.box.Bottom, c.box.Bottom)
				last.pixels += c.pixels
			} else {
				merged = append(merged, c)
			}
		}
		var result []skillPanelComponent
		for _, d := range merged {
			if d.pixels >= 4 && d.box.Bottom-d.box.Top >= 4 {
				result = append(result, d)
			}
		}
		return result, nil
	}
	digits, err := findDigits(skillPanelDigit)
	if err != nil {
		return skillPoint{}, skillRect{}, err
	}
	if len(digits) != len(arrows) {
		// Small gray digits can break into disconnected strokes. Retry with
		// their dim antialiased pixels, but still require one aligned arrow per digit.
		digits, err = findDigits(func(r, g, b uint32) bool { return skillPanelGreen(r, g, b) || skillPanelArrowWhite(r, g, b) })
		if err != nil {
			return skillPoint{}, skillRect{}, err
		}
	}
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
		return skillPanelArrowWhite(red, green, blue)
	}
	mid := (r.Left + r.Right) / 2
	centerTop := false
	for x := mid - 1; x <= mid+1; x++ {
		if x >= r.Left && x < r.Right && isWhite(x, r.Top) {
			centerTop = true
		}
	}
	for y := r.Bottom - 1; y >= max(r.Top+1, r.Bottom-2); y-- {
		leftBottom, rightBottom, centerBottom := false, false, false
		for x := max(origin.X, r.Left-1); x < min(origin.X+b.Dx(), r.Right+1); x++ {
			if !isWhite(x, y) {
				continue
			}
			if x < r.Left+w/3 {
				leftBottom = true
			}
			if x >= r.Right-w/3 {
				rightBottom = true
			}
			if x == mid {
				centerBottom = true
			}
		}
		if centerTop && leftBottom && rightBottom && !centerBottom {
			return true
		}
	}
	return false
}

func skillPanelIsDownArrow(img image.Image, origin skillPoint, c skillPanelComponent) bool {
	r := c.box
	w, h := r.Right-r.Left, r.Bottom-r.Top
	if w < 4 || h < 3 || w < h || w > h*4 || c.pixels < 5 {
		return false
	}
	b := img.Bounds()
	isWhite := func(x, y int) bool {
		red, green, blue, _ := img.At(b.Min.X+x-origin.X, b.Min.Y+y-origin.Y).RGBA()
		return skillPanelArrowWhite(red, green, blue)
	}
	mid := (r.Left + r.Right) / 2
	centerBottom := false
	for x := mid - 1; x <= mid+1; x++ {
		if x >= r.Left && x < r.Right && isWhite(x, r.Bottom-1) {
			centerBottom = true
		}
	}
	for y := r.Top; y < min(r.Bottom-1, r.Top+2); y++ {
		left, right, center := false, false, false
		for x := max(origin.X, r.Left-1); x < min(origin.X+b.Dx(), r.Right+1); x++ {
			if !isWhite(x, y) {
				continue
			}
			if x < r.Left+w/3 {
				left = true
			}
			if x >= r.Right-w/3 {
				right = true
			}
			if x == mid {
				center = true
			}
		}
		if centerBottom && left && right && !center {
			return true
		}
	}
	return false
}

// Locate digit glyphs only when paired up/down arrows form one unambiguous row.
func skillPanelVisualValues(img image.Image, origin skillPoint, anchors skillCalibrationAnchors, window skillRect) ([]skillOCRLine, error) {
	protected, err := skillPanelProtection(img, origin, anchors.PanelTitle, anchors.Confirm)
	if err != nil {
		return nil, err
	}
	h := anchors.Confirm.Bottom - anchors.Confirm.Top
	search := skillRect{protected.Left, max(anchors.PanelTitle.Bottom, protected.Top-max(100, 10*h)), protected.Right, protected.Top}
	components, err := skillPanelComponents(img, origin, search, skillPanelArrowWhite)
	if err != nil {
		return nil, err
	}
	var ups, downs []skillPanelComponent
	for _, c := range components {
		if skillPanelIsUpArrow(img, origin, c) {
			ups = append(ups, c)
		}
		if skillPanelIsDownArrow(img, origin, c) {
			downs = append(downs, c)
		}
	}
	type pair struct{ arrow, digit skillRect }
	var pairs []pair
	for _, up := range ups {
		ah := up.box.Bottom - up.box.Top
		area := skillRect{max(search.Left, up.box.Left-ah), up.box.Bottom + 1, min(search.Right, up.box.Right+ah), min(search.Bottom, up.box.Bottom+6*ah)}
		if !area.valid() {
			continue
		}
		digits, e := skillPanelComponents(img, origin, area, skillPanelDigit)
		if e != nil {
			return nil, e
		}
		var box skillRect
		for _, d := range digits {
			if d.pixels < 4 || d.box.Bottom-d.box.Top < 3 || absPanel(skillPanelCenter(d.box).X-skillPanelCenter(up.box).X) > ah*2 {
				continue
			}
			if !box.valid() {
				box = d.box
			} else {
				box = skillRect{min(box.Left, d.box.Left), min(box.Top, d.box.Top), max(box.Right, d.box.Right), max(box.Bottom, d.box.Bottom)}
			}
		}
		if !box.valid() {
			continue
		}
		matches := 0
		for _, down := range downs {
			if down.box.Top > box.Bottom && down.box.Top-box.Bottom <= 4*ah && absPanel(skillPanelCenter(down.box).X-skillPanelCenter(up.box).X) <= ah {
				matches++
			}
		}
		if matches == 1 {
			pairs = append(pairs, pair{up.box, box})
		}
	}
	if len(pairs) == 0 || len(pairs) > 8 {
		return nil, fmt.Errorf("could not uniquely identify extraction digit controls")
	}
	sort.Slice(pairs, func(i, j int) bool { return pairs[i].arrow.Left < pairs[j].arrow.Left })
	value := pairs[0].digit
	for _, p := range pairs[1:] {
		if absPanel(skillPanelCenter(p.arrow).Y-skillPanelCenter(pairs[0].arrow).Y) > h/2 || p.digit.Left-value.Right > 2*h {
			return nil, fmt.Errorf("multiple possible extraction value rows")
		}
		value = skillRect{min(value.Left, p.digit.Left), min(value.Top, p.digit.Top), max(value.Right, p.digit.Right), max(value.Bottom, p.digit.Bottom)}
	}
	return []skillOCRLine{{text: "0", bounds: value}}, nil
}

// detectSkillPanel never clicks and rejects ambiguous controls before automatic verification.
func detectSkillPanel(img image.Image, origin skillPoint, lines []skillOCRLine, anchors skillCalibrationAnchors) (skillPanelDetection, error) {
	return detectSkillPanelCaptures(img, img, origin, lines, anchors, false)
}

// The extraction panel may cover the footer. Read the button pair from the
// earlier capture, while reading the panel controls from the current capture.
func detectSkillPanelWithGridCapture(img, gridImage image.Image, origin skillPoint, lines []skillOCRLine, anchors skillCalibrationAnchors) (skillPanelDetection, error) {
	return detectSkillPanelCaptures(img, gridImage, origin, lines, anchors, true)
}

func detectSkillPanelCaptures(img, gridImage image.Image, origin skillPoint, lines []skillOCRLine, anchors skillCalibrationAnchors, separateGrid bool) (skillPanelDetection, error) {
	b := img.Bounds()
	window := skillRect{origin.X, origin.Y, origin.X + b.Dx(), origin.Y + b.Dy()}
	if !window.containsRect(anchors.PanelTitle) || !window.containsRect(anchors.Confirm) || !window.containsRect(anchors.PointsHeader) || anchors.Confirm.Top <= anchors.PanelTitle.Bottom {
		return skillPanelDetection{}, fmt.Errorf("invalid extraction panel anchors")
	}
	// The extraction action is the right-hand member of a visible, aligned pair
	// of purple buttons in the selected skill footer, left of the panel.
	headerWidth := anchors.PointsHeader.Right - anchors.PointsHeader.Left
	search := skillRect{anchors.PointsHeader.Left - 2*headerWidth, anchors.PointsHeader.Bottom, anchors.PanelTitle.Left, window.Bottom}
	if separateGrid {
		search.Right = window.Right
	}
	if search.Left < window.Left {
		search.Left = window.Left
	}
	if search.Right > window.Right {
		search.Right = window.Right
	}
	components, err := skillPanelComponents(gridImage, origin, search, skillPanelPurple)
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
	var pairs [][2]skillRect
	for i, left := range buttons {
		for _, right := range buttons[i+1:] {
			l, r := left.box, right.box
			lw, lh, rw, rh := l.Right-l.Left, l.Bottom-l.Top, r.Right-r.Left, r.Bottom-r.Top
			if r.Left-l.Right <= 3*lw && r.Left > l.Right && absPanel(lh-rh) <= lh/2 && absPanel(lw-rw) <= lw/2 && absPanel(skillPanelCenter(l).Y-skillPanelCenter(r).Y) <= lh/2 {
				pairs = append(pairs, [2]skillRect{l, r})
			}
		}
	}
	if len(pairs) != 1 {
		return skillPanelDetection{}, fmt.Errorf("could not uniquely identify the two extract buttons (%d pairs)", len(pairs))
	}
	r := pairs[0][1]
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
		if pixels < 4 || line.bounds.Right-line.bounds.Left > 12*height {
			continue
		}
		if strings.IndexFunc(line.text, unicode.IsDigit) < 0 {
			tall := false
			for _, component := range green {
				if component.pixels >= 4 && component.box.Bottom-component.box.Top >= max(3, height/3) {
					tall = true
					break
				}
			}
			if !tall {
				continue
			}
		}
		// Only the value row has upward arrow glyphs immediately above it.
		// This distinguishes garbled digits from OCR of the arrows themselves.
		area := skillRect{max(window.Left, line.bounds.Left-2*height), max(anchors.PanelTitle.Bottom, line.bounds.Top-3*height), min(window.Right, line.bounds.Right+2*height), line.bounds.Top}
		if !area.valid() {
			continue
		}
		components, err := skillPanelComponents(img, origin, area, skillPanelArrowWhite)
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
	// Merge overlapping readings and adjacent single-digit boxes on one row.
	// Separate value controls remain separate candidates and are rejected.
	for i := 0; i < len(values); i++ {
		for j := i + 1; j < len(values); {
			a, b := values[i].bounds, values[j].bounds
			overlaps := a.Left < b.Right && b.Left < a.Right && a.Top < b.Bottom && b.Top < a.Bottom
			aText, bText := strings.TrimSpace(values[i].text), strings.TrimSpace(values[j].text)
			height := max(a.Bottom-a.Top, b.Bottom-b.Top)
			gap := max(a.Left, b.Left) - min(a.Right, b.Right)
			adjacentDigits := len(aText) == 1 && len(bText) == 1 && strings.IndexFunc(aText, unicode.IsDigit) >= 0 && strings.IndexFunc(bText, unicode.IsDigit) >= 0 && gap >= 0 && gap <= 2*height && a.Top < b.Bottom && b.Top < a.Bottom
			if overlaps || adjacentDigits {
				values[i].bounds = skillRect{min(a.Left, b.Left), min(a.Top, b.Top), max(a.Right, b.Right), max(a.Bottom, b.Bottom)}
				values = append(values[:j], values[j+1:]...)
				// The expanded region may overlap an earlier non-matching candidate.
				j = i + 1
			} else {
				j++
			}
		}
	}
	if len(values) == 0 {
		values, err = skillPanelVisualValues(img, origin, anchors, window)
		if err != nil {
			return skillPanelDetection{}, fmt.Errorf("could not uniquely identify the extraction value")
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
	white, err := skillPanelComponents(img, origin, arrowRegion, skillPanelArrowWhite)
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
