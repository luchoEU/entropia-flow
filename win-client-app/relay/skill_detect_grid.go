package main

import (
	"fmt"
	"image"
	"sort"
	"strings"
	"unicode"
)

// skillGridDetection contains only evidence-backed geometry; failure must
// leave automatic calibration unavailable rather than guess an input target.
type skillGridDetection struct {
	Grid, Name, Points, PageIndicator, Scrollbar skillRect
	RowHeight, RowCount                          int
	ScrollPoint, NextPage                        skillPoint
	ThumbColor                                   skillColor
}

type skillRGB struct{ r, g, b int }

func skillGridPixel(img image.Image, origin skillPoint, x, y int) (skillRGB, bool) {
	b := img.Bounds()
	p := image.Pt(b.Min.X+x-origin.X, b.Min.Y+y-origin.Y)
	if !p.In(b) {
		return skillRGB{}, false
	}
	r, g, bl, _ := img.At(p.X, p.Y).RGBA()
	return skillRGB{int(r >> 8), int(g >> 8), int(bl >> 8)}, true
}

func skillColorDistance(a, b skillRGB) int {
	d := func(x int) int {
		if x < 0 {
			return -x
		}
		return x
	}
	return max(d(a.r-b.r), max(d(a.g-b.g), d(a.b-b.b)))
}

func skillThumbPixel(c skillRGB) bool {
	return c.r >= 65 && c.g >= 65 && c.b >= 65 && c.r <= 210 && c.g <= 210 && c.b <= 210 && skillColorDistance(c, skillRGB{c.g, c.g, c.g}) <= 35
}

// findSkillScrollbar identifies a solid, neutral-coloured scroll thumb near
// the Points header. It requires a uniquely identifiable thumb and track.
func findSkillScrollbar(img image.Image, origin skillPoint, anchors skillCalibrationAnchors, rowHeight int) (skillRect, skillColor, error) {
	b := img.Bounds()
	maxX, maxY := origin.X+b.Dx(), origin.Y+b.Dy()
	if anchors.ScrollbarSearchRight > 0 {
		maxX = min(maxX, anchors.ScrollbarSearchRight)
	}
	headerHeight := anchors.PointsHeader.Bottom - anchors.PointsHeader.Top
	if headerHeight < 5 || rowHeight < headerHeight*2 {
		return skillRect{}, skillColor{}, fmt.Errorf("invalid points header or row height")
	}
	y := (anchors.PointsHeader.Top + anchors.PointsHeader.Bottom) / 2
	type run struct {
		x, top, bottom int
		color          skillRGB
	}
	var runs []run
	for x := anchors.PointsHeader.Right + 2; x < min(maxX, anchors.PointsHeader.Right+headerHeight*12); x++ {
		c, ok := skillGridPixel(img, origin, x, y)
		if !ok || !skillThumbPixel(c) {
			continue
		}
		top, bottom := y, y+1
		for top > origin.Y {
			p, _ := skillGridPixel(img, origin, x, top-1)
			if skillColorDistance(p, c) > 12 {
				break
			}
			top--
		}
		for bottom < maxY {
			p, _ := skillGridPixel(img, origin, x, bottom)
			if skillColorDistance(p, c) > 12 {
				break
			}
			bottom++
		}
		if top > anchors.PointsHeader.Top+headerHeight || top < anchors.PointsHeader.Top-headerHeight*3 || bottom-top < rowHeight*2 {
			continue
		}
		runs = append(runs, run{x, top, bottom, c})
	}
	var groups [][]run
	for _, r := range runs {
		if len(groups) == 0 || r.x != groups[len(groups)-1][len(groups[len(groups)-1])-1].x+1 || skillColorDistance(r.color, groups[len(groups)-1][0].color) > 30 {
			groups = append(groups, []run{r})
		} else {
			groups[len(groups)-1] = append(groups[len(groups)-1], r)
		}
	}
	var candidates [][]run
	for _, group := range groups {
		if len(group) >= max(3, headerHeight/3) && len(group) <= headerHeight*4 {
			candidates = append(candidates, group)
		}
	}
	// Verify each candidate against its track before deciding ambiguity.
	type verifiedTrack struct {
		bounds skillRect
		color  skillColor
	}
	var verified []verifiedTrack
	for _, group := range candidates {
		mid := group[len(group)/2]
		darkY := mid.bottom + max(3, headerHeight/2)
		dark, ok := skillGridPixel(img, origin, mid.x, darkY)
		if !ok || dark.r > 55 || dark.g > 55 || dark.b > 55 {
			continue
		}
		end, mismatches := darkY, 0
		for end < maxY {
			p, _ := skillGridPixel(img, origin, mid.x, end)
			if skillColorDistance(p, dark) > 3 {
				mismatches++
			} else {
				mismatches = 0
			}
			end++
			if mismatches >= 3 {
				end -= mismatches
				break
			}
		}
		if mismatches < 3 || end-darkY < rowHeight/2 {
			continue
		}
		verified = append(verified, verifiedTrack{skillRect{group[0].x, mid.top, group[len(group)-1].x + 1, end}, skillColor{uint8(mid.color.r), uint8(mid.color.g), uint8(mid.color.b)}})
	}
	if len(verified) != 1 {
		return skillRect{}, skillColor{}, fmt.Errorf("could not uniquely identify scrollbar thumb and track")
	}
	return verified[0].bounds, verified[0].color, nil
}

// findSkillNextArrow requires exactly one small bright connected shape to the
// right of the page indicator; no presumed coordinate is ever clicked.
func findSkillNextArrow(img image.Image, origin skillPoint, page, scrollbar skillRect) (skillPoint, error) {
	height := page.Bottom - page.Top
	if height < 5 {
		return skillPoint{}, fmt.Errorf("invalid page indicator")
	}
	left, right := page.Right+max(2, height/3), scrollbar.Left-2
	top, bottom := page.Top-height, page.Bottom+height
	b := img.Bounds()
	left = max(left, origin.X)
	right = min(right, origin.X+b.Dx())
	top = max(top, origin.Y)
	bottom = min(bottom, origin.Y+b.Dy())
	if right <= left || bottom <= top {
		return skillPoint{}, fmt.Errorf("next-page arrow search area is empty")
	}
	seen := make(map[skillPoint]bool)
	var candidates []skillRect
	bright := func(p skillPoint) bool {
		c, ok := skillGridPixel(img, origin, p.X, p.Y)
		return ok && c.r+c.g+c.b >= 110 && max(c.r, max(c.g, c.b))-min(c.r, min(c.g, c.b)) <= 35
	}
	for y := top; y < bottom; y++ {
		for x := left; x < right; x++ {
			start := skillPoint{x, y}
			if seen[start] || !bright(start) {
				continue
			}
			seen[start] = true
			queue := []skillPoint{start}
			box := skillRect{x, y, x + 1, y + 1}
			for len(queue) > 0 {
				p := queue[0]
				queue = queue[1:]
				box.Left = min(box.Left, p.X)
				box.Right = max(box.Right, p.X+1)
				box.Top = min(box.Top, p.Y)
				box.Bottom = max(box.Bottom, p.Y+1)
				for _, d := range []skillPoint{{-1, 0}, {1, 0}, {0, -1}, {0, 1}} {
					n := skillPoint{p.X + d.X, p.Y + d.Y}
					if n.X < left || n.X >= right || n.Y < top || n.Y >= bottom || seen[n] || !bright(n) {
						continue
					}
					seen[n] = true
					queue = append(queue, n)
				}
			}
			w, h := box.Right-box.Left, box.Bottom-box.Top
			if w >= max(2, height/4) && w <= height*2 && h >= max(4, height/2) && h <= height*2 {
				candidates = append(candidates, box)
			}
		}
	}
	if len(candidates) != 1 {
		return skillPoint{}, fmt.Errorf("could not uniquely identify next-page arrow")
	}
	c := candidates[0]
	return skillPoint{(c.Left + c.Right) / 2, (c.Top + c.Bottom) / 2}, nil
}

// inferSkillRank finds a rank column only when repeated aligned rank text and
// one sustained, visible divider independently support the same boundary.
func inferSkillRank(img image.Image, origin skillPoint, lines []skillOCRLine, anchors skillCalibrationAnchors) (skillOCRLine, error) {
	h := anchors.NameHeader.Bottom - anchors.NameHeader.Top
	if h < 5 {
		return skillOCRLine{}, fmt.Errorf("invalid skill header")
	}
	var starts []int
	for _, line := range lines {
		if line.bounds.Top <= anchors.NameHeader.Bottom || line.bounds.Left <= anchors.NameHeader.Right+h || line.bounds.Right >= anchors.PointsHeader.Left || strings.IndexFunc(line.text, unicode.IsLetter) < 0 {
			continue
		}
		aligned := false
		for _, value := range lines {
			if value.bounds.Left >= 2*anchors.PointsHeader.Left-anchors.PointsHeader.Right && value.bounds.Right >= anchors.PointsHeader.Left && skillPointsPattern.MatchString(strings.TrimSpace(value.text)) && absGridCenter(line.bounds, value.bounds) <= max(6, value.bounds.Bottom-value.bounds.Top) {
				aligned = true
				break
			}
		}
		if aligned {
			starts = append(starts, line.bounds.Left)
		}
	}
	sort.Ints(starts)
	var candidates []int
	for i := 0; i < len(starts); {
		j := i + 1
		for j < len(starts) && starts[j]-starts[i] <= max(4, h/2) {
			j++
		}
		if j-i >= 2 {
			candidates = append(candidates, starts[i+(j-i)/2])
		}
		i = j
	}
	var confirmed []int
	for _, start := range candidates {
		var runs int
		inside := false
		for x := max(anchors.NameHeader.Right+1, start-max(6, h*3)); x < start-1; x++ {
			hits, samples := 0, 0
			for y := anchors.NameHeader.Bottom + 8; y < min(origin.Y+img.Bounds().Dy(), anchors.NameHeader.Bottom+h*18); y += 2 {
				c, a := skillGridPixel(img, origin, x, y)
				left, b := skillGridPixel(img, origin, x-2, y)
				right, d := skillGridPixel(img, origin, x+2, y)
				if !a || !b || !d {
					continue
				}
				samples++
				if skillColorDistance(c, left) >= 8 && skillColorDistance(c, right) >= 8 {
					hits++
				}
			}
			match := samples >= 8 && hits*4 >= samples*3
			if match && !inside {
				runs++
			}
			inside = match
		}
		if runs == 1 {
			confirmed = append(confirmed, start)
		} else if runs > 1 {
			return skillOCRLine{}, fmt.Errorf("rank column divider is ambiguous")
		}
	}
	if len(confirmed) != 1 {
		return skillOCRLine{}, fmt.Errorf("could not uniquely identify rank column divider")
	}
	return skillOCRLine{text: "Rank", bounds: skillRect{Left: confirmed[0], Top: anchors.NameHeader.Top, Right: confirmed[0] + 1, Bottom: anchors.NameHeader.Bottom}}, nil
}

func detectSkillGrid(img image.Image, origin skillPoint, lines []skillOCRLine, anchors skillCalibrationAnchors) (skillGridDetection, error) {
	if img == nil {
		return skillGridDetection{}, fmt.Errorf("missing game screenshot")
	}
	var rankLines []skillOCRLine
	for _, line := range lines {
		if line.bounds.Top >= anchors.NameHeader.Top-10 && line.bounds.Top <= anchors.NameHeader.Bottom+10 && line.bounds.Left > anchors.NameHeader.Right && line.bounds.Right < anchors.PointsHeader.Left {
			rankLines = append(rankLines, line)
		}
	}
	rank, err := uniqueSkillOCRLine(rankLines, func(s string) bool { return s == "rank" }, "rank header")
	if err != nil {
		matches := 0
		for _, line := range rankLines {
			if strings.EqualFold(strings.TrimSpace(line.text), "rank") {
				matches++
			}
		}
		if matches != 0 {
			return skillGridDetection{}, err
		}
		rank, err = inferSkillRank(img, origin, lines, anchors)
		if err != nil {
			return skillGridDetection{}, err
		}
	}
	// Establish the grid boundary before pairing OCR values with names.
	// The provisional minimum height is checked again against actual row spacing.
	headerHeight := anchors.PointsHeader.Bottom - anchors.PointsHeader.Top
	provisionalTrack, _, err := findSkillScrollbar(img, origin, anchors, headerHeight*2)
	if err != nil {
		return skillGridDetection{}, err
	}
	var values []skillOCRLine
	var matchedNames []skillOCRLine
	var pendingValues []skillOCRLine
	var pendingNames [][]skillOCRLine
	for _, value := range lines {
		text := strings.TrimSpace(value.text)
		if value.bounds.Top <= anchors.PointsHeader.Bottom || value.bounds.Bottom > provisionalTrack.Bottom || value.bounds.Left < 2*anchors.PointsHeader.Left-anchors.PointsHeader.Right || value.bounds.Right < anchors.PointsHeader.Left || value.bounds.Right >= provisionalTrack.Left || !skillPointsPattern.MatchString(text) {
			continue
		}
		var names []skillOCRLine
		for _, name := range lines {
			if name.bounds.Left < anchors.NameHeader.Left || name.bounds.Right >= rank.bounds.Left || name.bounds.Top <= anchors.NameHeader.Bottom || strings.IndexFunc(name.text, unicode.IsLetter) < 0 {
				continue
			}
			if absGridCenter(name.bounds, value.bounds) <= max(6, (value.bounds.Bottom-value.bounds.Top)) {
				names = append(names, name)
			}
		}
		if len(names) > 0 {
			pendingValues = append(pendingValues, value)
			pendingNames = append(pendingNames, names)
			if len(names) == 1 {
				values = append(values, value)
				matchedNames = append(matchedNames, names[0])
			}
		}
	}
	if len(values) < 3 {
		return skillGridDetection{}, fmt.Errorf("could not identify enough matched skill rows")
	}
	starts := make([]int, len(matchedNames))
	for i, name := range matchedNames {
		starts[i] = name.bounds.Left
	}
	sort.Ints(starts)
	nameLeft := starts[len(starts)/2]
	// Reject icon OCR that is not aligned with the other skill names.
	values = nil
	matchedNames = nil
	for i, names := range pendingNames {
		var aligned []skillOCRLine
		for _, name := range names {
			if absIntGrid(name.bounds.Left-nameLeft) <= 8 || (name.bounds.Left < nameLeft && name.bounds.Right > nameLeft) {
				aligned = append(aligned, name)
			}
		}
		if len(aligned) == 1 {
			values = append(values, pendingValues[i])
			matchedNames = append(matchedNames, aligned[0])
		}
	}
	var alignedValues []skillOCRLine
	for i, name := range matchedNames {
		if absIntGrid(name.bounds.Left-nameLeft) <= 8 || (name.bounds.Left < nameLeft && name.bounds.Right > nameLeft) {
			alignedValues = append(alignedValues, values[i])
		}
	}
	values = alignedValues
	sort.Slice(values, func(i, j int) bool { return values[i].bounds.Top < values[j].bounds.Top })
	if len(values) < 3 {
		return skillGridDetection{}, fmt.Errorf("skill name column is ambiguous")
	}
	var gaps []int
	for i := 1; i < len(values); i++ {
		d := values[i].bounds.Top - values[i-1].bounds.Top
		if d > 0 {
			gaps = append(gaps, d)
		}
	}
	sort.Ints(gaps)
	if len(gaps) < 2 {
		return skillGridDetection{}, fmt.Errorf("could not identify row spacing")
	}
	minimumGap := gaps[0]
	consistent, gapTotal := 0, 0
	for _, gap := range gaps {
		if gap <= minimumGap+max(3, minimumGap/10) {
			consistent++
			gapTotal += gap
		}
	}
	rowHeight := (gapTotal + consistent/2) / max(1, consistent)
	if consistent < 2 || rowHeight < 16 {
		return skillGridDetection{}, fmt.Errorf("skill row spacing is ambiguous")
	}
	// A readable earlier name with missing points is not a blank entry.
	for _, line := range lines {
		if line.bounds.Top > anchors.NameHeader.Bottom && line.bounds.Bottom < values[0].bounds.Top-rowHeight/3 && absIntGrid(line.bounds.Left-nameLeft) <= max(4, rowHeight/8) && line.bounds.Right < rank.bounds.Left && strings.IndexFunc(line.text, unicode.IsLetter) >= 0 {
			return skillGridDetection{}, fmt.Errorf("first skill row has unreadable points")
		}
	}
	track, color, err := findSkillScrollbar(img, origin, anchors, rowHeight)
	if err != nil {
		return skillGridDetection{}, err
	}
	if track != provisionalTrack {
		return skillGridDetection{}, fmt.Errorf("scrollbar detection is inconsistent")
	}
	next, err := findSkillNextArrow(img, origin, anchors.PageIndicator, track)
	if err != nil {
		return skillGridDetection{}, err
	}
	first := values[0].bounds
	padding := max(3, (first.Bottom-first.Top)/3)
	top, bottom := first.Top-padding, first.Bottom+padding
	// Preserve an earlier row slot even when it has no recognizable name.
	for top-rowHeight > anchors.NameHeader.Bottom+max(2, padding) {
		top -= rowHeight
		bottom -= rowHeight
	}
	if bottom-top >= rowHeight {
		return skillGridDetection{}, fmt.Errorf("first skill row is ambiguous")
	}
	grid := skillRect{anchors.NameHeader.Left, max(anchors.PointsHeader.Bottom+1, top-rowHeight/3), track.Left - 2, track.Bottom}
	nameRect := skillRect{max(grid.Left, nameLeft-padding), top, rank.bounds.Left - padding, bottom}
	pointsLeft, pointsRight := first.Left, first.Right
	for _, value := range values {
		pointsLeft = min(pointsLeft, value.bounds.Left)
		pointsRight = max(pointsRight, value.bounds.Right)
	}
	pointsRect := skillRect{pointsLeft - padding, top, min(grid.Right, pointsRight+padding), bottom}
	rowCount := (grid.Bottom-bottom)/rowHeight + 1
	if !grid.containsRect(nameRect) || !grid.containsRect(pointsRect) || rowCount < 2 || rowCount > 100 {
		return skillGridDetection{}, fmt.Errorf("detected skill grid is incomplete")
	}
	return skillGridDetection{Grid: grid, Name: nameRect, Points: pointsRect, PageIndicator: anchors.PageIndicator, Scrollbar: track, RowHeight: rowHeight, RowCount: rowCount, ScrollPoint: skillPoint{(grid.Left + grid.Right) / 2, (top + bottom) / 2}, NextPage: next, ThumbColor: color}, nil
}

func absIntGrid(value int) int {
	if value < 0 {
		return -value
	}
	return value
}
func absGridCenter(a, b skillRect) int { return absIntGrid((a.Top+a.Bottom)-(b.Top+b.Bottom)) / 2 }
