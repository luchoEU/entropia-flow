package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	"image/png"
	"sort"
	"strings"
	"time"

	"golang.org/x/image/draw"
)

var errSkillPanelNotFound = errors.New("no extraction panel borders found")
var errSkillTargetObstructed = errors.New("scan target is obstructed")

type skillPanelCandidatesError struct{ candidates []skillRect }

type skillPanelCrowd struct {
	region skillRect
	count  int
}

func (c *skillPanelCrowd) add(r skillRect) {
	if c.count == 0 {
		c.region = r
	} else {
		c.region = skillRect{min(c.region.Left, r.Left), min(c.region.Top, r.Top), max(c.region.Right, r.Right), max(c.region.Bottom, r.Bottom)}
	}
	c.count++
}

func (c skillPanelCrowd) bounded(window skillRect) (skillRect, bool) {
	area := int64(c.region.Right-c.region.Left) * int64(c.region.Bottom-c.region.Top)
	windowArea := int64(window.Right-window.Left) * int64(window.Bottom-window.Top)
	return c.region, c.count > 0 && window.containsRect(c.region) && area > 0 && area*10 <= windowArea*7
}

// The region covers every candidate; it only authorizes bounded OCR.
func skillPanelCandidateArea(candidates []skillRect, window skillRect) (skillRect, bool) {
	var crowd skillPanelCrowd
	for _, candidate := range candidates {
		if !window.containsRect(candidate) || candidate.Left >= candidate.Right || candidate.Top >= candidate.Bottom {
			return skillRect{}, false
		}
		crowd.add(candidate)
	}
	if crowd.count > 0 {
		crowd.region = skillRect{max(window.Left, crowd.region.Left-8), max(window.Top, crowd.region.Top-8), min(window.Right, crowd.region.Right+8), min(window.Bottom, crowd.region.Bottom+8)}
	}
	return crowd.bounded(window)
}

type skillPanelCrowdedError struct{ region skillRect }

func (e *skillPanelCrowdedError) Error() string { return "too many possible extraction panels" }

func (e *skillPanelCandidatesError) Error() string {
	return fmt.Sprintf("could not uniquely identify extraction panel borders (%d candidates: %v)", len(e.candidates), e.candidates)
}

type skillPreviewRegion struct {
	Label  string `json:"label"`
	Left   int    `json:"left"`
	Top    int    `json:"top"`
	Right  int    `json:"right"`
	Bottom int    `json:"bottom"`
}
type skillCalibrationPreview struct {
	Image   string               `json:"image"`
	Width   int                  `json:"width"`
	Height  int                  `json:"height"`
	Regions []skillPreviewRegion `json:"regions"`
}

// findSkillOCRRegions locates the visible skill window and extraction panel
// using their borders and the aligned extraction buttons, before reading text.
func findSkillOCRRegions(img image.Image, origin skillPoint) (skillRect, skillRect, error) {
	if origin.X < 0 || origin.Y < 0 {
		grid, panel, err := findSkillOCRRegions(img, skillPoint{})
		if err != nil {
			return grid, panel, err
		}
		return translateSkillRect(grid, origin.X, origin.Y), translateSkillRect(panel, origin.X, origin.Y), nil
	}
	grid, button, err := findSkillClosedGridRegion(img, origin)
	if err != nil {
		return skillRect{}, skillRect{}, err
	}
	b := img.Bounds()
	w := skillRect{origin.X, origin.Y, origin.X + b.Dx(), origin.Y + b.Dy()}
	gridRight := grid.Right
	buttonWidth, buttonHeight := button.Right-button.Left, button.Bottom-button.Top
	gray := func(x, y int) int {
		r, g, b, _ := img.At(img.Bounds().Min.X+x-origin.X, img.Bounds().Min.Y+y-origin.Y).RGBA()
		return int((r + g + b) / (3 * 257))
	}
	vedge := func(x, y int) bool { return x-2 >= w.Left && x+2 < w.Right && absPanel(gray(x+2, y)-gray(x-2, y)) > 15 }
	hedge := func(x, y int) bool { return y-2 >= w.Top && y+2 < w.Bottom && absPanel(gray(x, y+2)-gray(x, y-2)) > 15 }

	panelLeft, panelTop, panelEnd := -1, 0, 0
	for x := gridRight + 4; x < min(w.Right-2, gridRight+5*buttonWidth); x++ {
		// The panel can be above or below the grid footer. Find its edge over
		// the full screen instead of looking beside the selected button.
		start, end := -1, -1
		for y := w.Top; y <= w.Bottom; y++ {
			if y < w.Bottom && vedge(x, y) {
				if start < 0 {
					start = y
				}
				end = y + 1
			} else if start >= 0 && (y == w.Bottom || y-end > max(8, buttonHeight)) {
				if end-start > panelEnd-panelTop && end-start >= 6*buttonHeight {
					panelLeft, panelTop, panelEnd = x, start, end
				}
				start, end = -1, -1
			}
		}
	}
	if panelLeft < 0 {
		return skillRect{}, skillRect{}, fmt.Errorf("could not identify extraction panel border")
	}
	panelRight := -1
	for x := panelLeft + 4*buttonWidth; x < w.Right-2; x++ {
		matches := 0
		for y := panelTop; y < panelEnd; y++ {
			if vedge(x, y) {
				matches++
			}
		}
		if matches*10 >= (panelEnd-panelTop)*9 {
			if panelRight >= 0 && x-panelRight > max(8, buttonWidth/2) {
				return skillRect{}, skillRect{}, fmt.Errorf("ambiguous extraction panel borders")
			}
			if panelRight < 0 {
				panelRight = x
			}
		}
	}
	clipped := panelRight < 0
	if clipped {
		panelRight = w.Right
	}
	panelEdge := func(expected int) int {
		best, distance := -1, 2*buttonHeight+1
		for y := max(w.Top+2, expected-2*buttonHeight); y < min(w.Bottom-2, expected+2*buttonHeight+1); y++ {
			matches := 0
			for x := panelLeft; x < panelRight; x++ {
				if hedge(x, y) {
					matches++
				}
			}
			if matches*10 >= (panelRight-panelLeft)*9 && absPanel(y-expected) < distance {
				best, distance = y, absPanel(y-expected)
			}
		}
		return best
	}
	panelTopEdge, panelBottomEdge := panelEdge(panelTop), panelEdge(panelEnd)
	if clipped {
		// A panel clipped at the screen edge has no right border. Its horizontal
		// edges must reach that edge and its left edge must join them.
		panelBottomEdge = panelEdge(panelEnd)
		panelTopEdge = -1
		if panelBottomEdge >= 0 {
			for y := w.Top + 2; y < panelBottomEdge-6*buttonHeight; y++ {
				matches := 0
				for x := panelLeft; x < panelRight; x++ {
					if hedge(x, y) {
						matches++
					}
				}
				if matches*10 < (panelRight-panelLeft)*9 {
					continue
				}
				matches = 0
				for py := y; py < panelBottomEdge; py++ {
					if vedge(panelLeft, py) {
						matches++
					}
				}
				if matches*10 >= (panelBottomEdge-y)*9 {
					panelTopEdge = y
					break
				}
			}
		}
	}
	if panelTopEdge < 0 || panelBottomEdge <= panelTopEdge {
		return skillRect{}, skillRect{}, fmt.Errorf("could not identify extraction panel top and bottom")
	}
	if clipped {
		// A crop reaching the screen boundary must have visible horizontal
		// borders there; a dark overlay covering the right side is not a crop.
		width := max(4, buttonWidth/2)
		for _, y := range []int{panelTopEdge, panelBottomEdge} {
			matches := 0
			for x := max(panelLeft, panelRight-width); x < panelRight; x++ {
				if hedge(x, y) {
					matches++
				}
			}
			if matches*4 < width*3 {
				return skillRect{}, skillRect{}, fmt.Errorf("extraction panel border is obscured at the screen edge")
			}
		}
	}
	panel := skillRect{panelLeft, panelTopEdge, panelRight, panelBottomEdge + 1}
	if !w.containsRect(panel) || panel.Right-panel.Left < 4*buttonWidth {
		return skillRect{}, skillRect{}, fmt.Errorf("invalid detected window regions")
	}
	return grid, panel, nil
}

// findSkillClosedGridRegion locates the grid and extraction button before the panel opens.
func findSkillClosedGridRegion(img image.Image, origin skillPoint) (skillRect, skillRect, error) {
	b := img.Bounds()
	w := skillRect{origin.X, origin.Y, origin.X + b.Dx(), origin.Y + b.Dy()}
	var pairs [][2]skillRect
	for _, predicate := range []func(uint32, uint32, uint32) bool{skillPanelPurple, func(r, g, b uint32) bool {
		return r >= 9000 && b >= 6300 && uint64(r)*100 >= uint64(g)*105 && b >= g
	}} {
		components, err := skillPanelComponents(img, origin, w, predicate)
		if err != nil {
			return skillRect{}, skillRect{}, err
		}
		var buttons []skillRect
		for _, c := range components {
			cw, ch := c.box.Right-c.box.Left, c.box.Bottom-c.box.Top
			if cw >= 8 && ch >= 8 && cw <= 120 && ch <= 120 && cw*4 >= ch*3 && ch*4 >= cw*3 && c.pixels >= cw*ch/4 {
				buttons = append(buttons, c.box)
			}
		}
		pairs = nil
		for _, a := range buttons {
			for _, b := range buttons {
				aw, ah, bw, bh := a.Right-a.Left, a.Bottom-a.Top, b.Right-b.Left, b.Bottom-b.Top
				if b.Left > a.Right && b.Left-a.Right <= 3*aw && absPanel(aw-bw) <= aw/2 && absPanel(ah-bh) <= ah/2 && absPanel(skillPanelCenter(a).Y-skillPanelCenter(b).Y) <= ah/2 {
					pairs = append(pairs, [2]skillRect{a, b})
				}
			}
		}
		if len(pairs) > 0 {
			break
		}
	}
	var grids, controls []skillRect
	for _, pair := range pairs {
		grid, button, err := findSkillGridForButton(img, origin, pair[1])
		if err == nil {
			grids, controls = append(grids, grid), append(controls, button)
		}
	}
	if len(grids) != 1 {
		return skillRect{}, skillRect{}, fmt.Errorf("could not uniquely identify extraction buttons and window (%d pairs, %d verified)", len(pairs), len(grids))
	}
	return grids[0], controls[0], nil
}

func findSkillGridForButton(img image.Image, origin skillPoint, button skillRect) (skillRect, skillRect, error) {
	if origin.X < 0 || origin.Y < 0 {
		grid, anchor, err := findSkillGridForButton(img, skillPoint{}, translateSkillRect(button, -origin.X, -origin.Y))
		if err != nil {
			return grid, anchor, err
		}
		return translateSkillRect(grid, origin.X, origin.Y), translateSkillRect(anchor, origin.X, origin.Y), nil
	}
	grid, anchor, err := findSkillGridForButtonThreshold(img, origin, button, 15)
	if err != nil {
		grid, anchor, err = findSkillGridForButtonThreshold(img, origin, button, 6)
	}
	if err != nil {
		return grid, anchor, err
	}
	b := img.Bounds()
	window := skillRect{origin.X, origin.Y, origin.X + b.Dx(), origin.Y + b.Dy()}
	if !skillGreenRowBoundary(img, window, grid) {
		return grid, anchor, nil
	}
	w, h := button.Right-button.Left, button.Bottom-button.Top
	area := skillRect{max(window.Left, grid.Right-5*w), window.Top, min(window.Right, grid.Right), grid.Top}
	components, componentErr := skillPanelComponents(img, origin, area, func(r, g, b uint32) bool { return r >= 90*257 && g >= 90*257 && b >= 90*257 })
	if componentErr != nil {
		return skillRect{}, skillRect{}, componentErr
	}
	var matches []skillRect
	for _, component := range components {
		c := component.box
		cw, ch := c.Right-c.Left, c.Bottom-c.Top
		if cw < 6 || cw > 20 || ch < 8 || ch > 24 || cw*2 < ch || cw > ch+3 || component.pixels < 20 || component.pixels*4 < cw*ch || component.pixels*4 > 3*cw*ch {
			continue
		}
		full, titleErr := findSkillGridForTitle(img, origin, c)
		full.Bottom = grid.Bottom
		if titleErr == nil && full.containsRect(button) && absPanel(full.Right-grid.Right) <= max(6, h/3) && skillReferenceBordersMatch(img, window, full, c) {
			matches = append(matches, full)
		}
	}
	if len(matches) != 1 {
		return skillRect{}, skillRect{}, fmt.Errorf("could not uniquely recover skill window above selected row")
	}
	return matches[0], anchor, nil
}

// A title-bar anchor needs the bottom of the enclosing window, not the first
// long row separator below it. Independently check both the right border and
// the horizontal edges beside its ends before accepting the rectangle.
func findSkillGridForTitle(img image.Image, origin skillPoint, anchor skillRect) (skillRect, error) {
	if origin.X < 0 || origin.Y < 0 {
		grid, err := findSkillGridForTitle(img, skillPoint{}, translateSkillRect(anchor, -origin.X, -origin.Y))
		return translateSkillRect(grid, origin.X, origin.Y), err
	}
	b := img.Bounds()
	window := skillRect{origin.X, origin.Y, origin.X + b.Dx(), origin.Y + b.Dy()}
	w, h := anchor.Right-anchor.Left, anchor.Bottom-anchor.Top
	if w < 1 || h < 1 || !window.containsRect(anchor) {
		return skillRect{}, fmt.Errorf("invalid title anchor")
	}
	gray := func(x, y int) int {
		r, g, blue, _ := img.At(b.Min.X+x-origin.X, b.Min.Y+y-origin.Y).RGBA()
		return int((r + g + blue) / (3 * 257))
	}
	vertical := func(x, y int) bool {
		return x-2 >= window.Left && x+2 < window.Right && absPanel(gray(x-2, y)-gray(x+2, y)) > 15
	}
	center := (anchor.Top + anchor.Bottom) / 2
	run := func(x int) (int, int) {
		start := -1
		for y := max(window.Top, center-8); y < min(window.Bottom, center+9); y++ {
			if vertical(x, y) {
				start = y
				break
			}
		}
		if start < 0 {
			return 0, 0
		}
		lo, hi, gap := start, start+1, 0
		for y := start - 1; y >= window.Top; y-- {
			if vertical(x, y) {
				lo = y
				gap = 0
			} else {
				gap++
				if gap > max(8, h) {
					break
				}
			}
		}
		gap = 0
		for y := start + 1; y < window.Bottom; y++ {
			if vertical(x, y) {
				hi = y + 1
				gap = 0
			} else {
				gap++
				if gap > max(8, h) {
					break
				}
			}
		}
		return lo, hi
	}
	bestTop, bestEnd, right := 0, 0, -1
	for x := max(window.Left+2, anchor.Right); x <= min(window.Right-3, anchor.Right+5*w); x++ {
		lo, hi := run(x)
		if hi-lo > bestEnd-bestTop {
			bestTop, bestEnd, right = lo, hi, x
		}
	}
	if right < 0 || bestEnd-bestTop < 9*h {
		return skillRect{}, fmt.Errorf("could not identify title window border")
	}
	left := window.Left
	for x := window.Left + 2; x < anchor.Left-8*w; x++ {
		lo, hi := run(x)
		if hi-lo >= 9*h && absPanel(lo-bestTop) <= 2*h && absPanel(hi-bestEnd) <= 2*h {
			left = x
			break
		}
	}
	if right-left < 8*w {
		return skillRect{}, fmt.Errorf("could not identify title window width")
	}
	horizontal := func(y int) bool {
		if y-2 < window.Top || y+2 >= window.Bottom {
			return false
		}
		matches := 0
		for x := left; x < right; x++ {
			if absPanel(gray(x, y-2)-gray(x, y+2)) > 15 {
				matches++
			}
		}
		return matches*10 >= (right-left)*8
	}
	top, bottom := -1, -1
	for y := max(window.Top+2, anchor.Top-3*h); y < anchor.Top; y++ {
		if horizontal(y) {
			top = y
			break
		}
	}
	for y := max(anchor.Bottom+1, bestEnd-2*h); y < min(window.Bottom-2, bestEnd+2*h); y++ {
		if horizontal(y) {
			bottom = y + 1
			break
		}
	}
	grid := skillRect{left, top, right, bottom}
	if top < 0 || bottom < 0 || anchor.Top-top > 3*h || !window.containsRect(grid) || !grid.containsRect(anchor) || grid.Bottom-grid.Top < 9*h {
		return skillRect{}, fmt.Errorf("could not verify title window boundaries")
	}
	return grid, nil
}

func findSkillGridForButtonThreshold(img image.Image, origin skillPoint, button skillRect, threshold int) (skillRect, skillRect, error) {
	b := img.Bounds()
	w := skillRect{origin.X, origin.Y, origin.X + b.Dx(), origin.Y + b.Dy()}
	buttonWidth, buttonHeight := button.Right-button.Left, button.Bottom-button.Top
	centerY := skillPanelCenter(button).Y
	gray := func(x, y int) int {
		r, g, b, _ := img.At(img.Bounds().Min.X+x-origin.X, img.Bounds().Min.Y+y-origin.Y).RGBA()
		return int((r + g + b) / (3 * 257))
	}
	vedge := func(x, y int) bool {
		return x-2 >= w.Left && x+2 < w.Right && absPanel(gray(x+2, y)-gray(x-2, y)) > threshold
	}
	hedge := func(x, y int) bool {
		return y-2 >= w.Top && y+2 < w.Bottom && absPanel(gray(x, y+2)-gray(x, y-2)) > threshold
	}
	// Find an edge run crossing the selected button, allowing short breaks.
	run := func(x int) (int, int) {
		start := -1
		for y := max(w.Top, centerY-8); y < min(w.Bottom, centerY+9); y++ {
			if vedge(x, y) {
				start = y
				break
			}
		}
		if start < 0 {
			return 0, 0
		}
		lo, hi, gap := start, start+1, 0
		for y := start - 1; y >= w.Top; y-- {
			if vedge(x, y) {
				lo = y
				gap = 0
			} else {
				gap++
				if gap > max(8, buttonHeight) {
					break
				}
			}
		}
		gap = 0
		for y := start + 1; y < w.Bottom; y++ {
			if vedge(x, y) {
				hi = y + 1
				gap = 0
			} else {
				gap++
				if gap > max(8, buttonHeight) {
					break
				}
			}
		}
		return lo, hi
	}
	gridRight, gridTop, gridEnd := -1, 0, 0
	for x := button.Right; x < min(w.Right-2, button.Right+5*buttonWidth); x++ {
		top, end := run(x)
		if end-top > gridEnd-gridTop {
			gridRight, gridTop, gridEnd = x, top, end
		}
	}
	clippedGrid := func() (skillRect, skillRect, error) {
		if gridRight < 0 || gridEnd-gridTop < 2*buttonHeight || w.Bottom-gridEnd > max(3, buttonHeight/2) {
			return skillRect{}, skillRect{}, fmt.Errorf("could not identify clipped skill window border")
		}
		for y := w.Top + 2; y < button.Top-2*buttonHeight; y++ {
			matches := 0
			for x := w.Left; x < gridRight; x++ {
				if hedge(x, y) {
					matches++
				}
			}
			if matches*10 >= (gridRight-w.Left)*8 {
				grid := skillRect{w.Left, y, gridRight, w.Bottom}
				if grid.containsRect(button) {
					return grid, button, nil
				}
			}
		}
		return skillRect{}, skillRect{}, fmt.Errorf("could not verify clipped skill window border")
	}

	if gridRight < 0 || gridEnd-gridTop < 8*buttonHeight {
		return clippedGrid()
	}
	bestLeft, bottom, bestWidth := 0, -1, 0
	for y := button.Bottom; y < min(w.Bottom-2, gridEnd); y++ {
		last, gap := gridRight, 0
		for x := gridRight - 1; x >= w.Left; x-- {
			if hedge(x, y) {
				last, gap = x, 0
			} else {
				gap++
				if gap > 8 {
					break
				}
			}
		}
		if gridRight-last > bestWidth {
			bestLeft, bottom, bestWidth = last, y, gridRight-last
		}
	}
	if bottom < 0 || bestWidth < 8*buttonWidth || bestLeft > w.Left+4*buttonWidth {
		// A faint edge may contain gaps that defeat the contiguous-run search.
		// Require a strong horizontal boundary across the window and a matching
		// top boundary before accepting it.
		bestMatches := 0
		for y := button.Bottom + 1; y < min(w.Bottom-2, gridEnd); y++ {
			matches := 0
			for x := w.Left; x < gridRight; x++ {
				if hedge(x, y) {
					matches++
				}
			}
			if matches > bestMatches {
				bestMatches, bottom = matches, y
			}
		}
		if bestMatches*10 < (gridRight-w.Left)*8 {
			return clippedGrid()
		}
		bestLeft, bestWidth = w.Left, gridRight-w.Left
	}
	// A long but partial horizontal edge can start inside the window. Verify
	// the left edge against the same vertical span as the right border.
	for x := w.Left + 2; x < bestLeft; x++ {
		leftTop, leftEnd := run(x)
		if absPanel(leftTop-gridTop) <= max(8, buttonHeight) && absPanel(leftEnd-gridEnd) <= max(8, buttonHeight) && leftEnd-leftTop >= 8*buttonHeight {
			bestLeft, bestWidth = x, gridRight-x
			break
		}
	}
	top := -1
	for y := max(w.Top+2, gridTop-3*buttonHeight); y < min(bottom, gridTop+3*buttonHeight); y++ {
		matches := 0
		for x := bestLeft; x < gridRight; x++ {
			if hedge(x, y) {
				matches++
			}
		}
		if matches*10 >= bestWidth*8 {
			top = y
			break
		}
	}
	if top < 0 {
		return skillRect{}, skillRect{}, fmt.Errorf("could not identify skill window top")
	}

	grid := skillRect{bestLeft, top, gridRight, bottom + 1}
	if !grid.containsRect(button) || (threshold < 15 && grid.Bottom-button.Bottom < max(2, buttonHeight/2)) {
		return skillRect{}, skillRect{}, fmt.Errorf("invalid skill window region")
	}
	return grid, button, nil
}

// Prefix counts let repeated candidate borders share the same edge readings.
func skillHorizontalEdgePrefix(gray []uint8, width, row int) []uint32 {
	return skillHorizontalEdgePrefixThreshold(gray, width, row, 15)
}

func skillHorizontalEdgePrefixThreshold(gray []uint8, width, row, threshold int) []uint32 {
	prefix := make([]uint32, width+1)
	top, bottom := (row-2)*width, (row+2)*width
	for x := 0; x < width; x++ {
		prefix[x+1] = prefix[x]
		if absPanel(int(gray[bottom+x])-int(gray[top+x])) > threshold {
			prefix[x+1]++
		}
	}
	return prefix
}

func skillHorizontalEdgeCount(prefix []uint32, left, right int) int {
	return int(prefix[right+1] - prefix[left])
}

func skillPanelGrayscale(img image.Image) []uint8 {
	b := img.Bounds()
	gray := make([]uint8, b.Dx()*b.Dy())
	if rgba, ok := img.(*image.RGBA); ok {
		for y := 0; y < b.Dy(); y++ {
			offset := rgba.PixOffset(b.Min.X, b.Min.Y+y)
			for x := 0; x < b.Dx(); x++ {
				p := offset + 4*x
				gray[y*b.Dx()+x] = uint8((int(rgba.Pix[p]) + int(rgba.Pix[p+1]) + int(rgba.Pix[p+2])) / 3)
			}
		}
		return gray
	}
	for y := 0; y < b.Dy(); y++ {
		for x := 0; x < b.Dx(); x++ {
			r, g, blue, _ := img.At(b.Min.X+x, b.Min.Y+y).RGBA()
			gray[y*b.Dx()+x] = uint8((r + g + blue) / (3 * 257))
		}
	}
	return gray
}

// Find panel borders independently of the grid image: the open panel may
// cover the grid and its extraction buttons.
func findSkillOpenPanelRegion(img image.Image, origin skillPoint, grid, button skillRect) (skillRect, error) {
	return findSkillPanelRegionThreshold(img, origin, grid, button, nil, 15)
}

func findSkillPanelNearPoint(img image.Image, origin skillPoint, grid, button skillRect, point skillPoint) (skillRect, error) {
	return findSkillPanelRegionThreshold(img, origin, grid, button, &point, 15)
}

func findSkillPanelRegionWithFaintFallback(img image.Image, origin skillPoint, grid, button skillRect, point *skillPoint, collectCrowded ...bool) (skillRect, error) {
	panel, err := findSkillPanelRegionThreshold(img, origin, grid, button, point, 15, collectCrowded...)
	if errors.Is(err, errSkillPanelNotFound) {
		return findSkillPanelRegionThreshold(img, origin, grid, button, point, 6, collectCrowded...)
	}
	return panel, err
}

// Observation may retry a smaller scale; callers must still verify panel labels
// and controls before issuing input.
func findSkillPanelForObservation(img image.Image, origin skillPoint, grid, button skillRect, collectCrowded ...bool) (skillRect, error) {
	panel, err := findSkillPanelRegionWithFaintFallback(img, origin, grid, button, nil, collectCrowded...)
	var ambiguous *skillPanelCandidatesError
	if errors.As(err, &ambiguous) {
		if selected, ok := selectAlignedPanelCandidate(ambiguous.candidates, button.Right-button.Left); ok {
			return selected, nil
		}
	}
	if !errors.Is(err, errSkillPanelNotFound) {
		return panel, err
	}
	width, height := button.Right-button.Left, button.Bottom-button.Top
	scaledWidth, scaledHeight := width*3/4, height*3/4
	if scaledWidth < 8 || scaledHeight < 8 {
		return panel, err
	}
	left, top := button.Left+(width-scaledWidth)/2, button.Top+(height-scaledHeight)/2
	scaled := skillRect{left, top, left + scaledWidth, top + scaledHeight}
	panel, err = findSkillPanelRegionWithFaintFallback(img, origin, grid, scaled, nil, collectCrowded...)
	if errors.As(err, &ambiguous) {
		if selected, ok := selectAlignedPanelCandidate(ambiguous.candidates, width); ok {
			return selected, nil
		}
	}
	return panel, err
}

// These are observations only. Callers independently verify the panel labels,
// close control, and protected confirmation area before sending any input.
func selectAlignedPanelCandidate(candidates []skillRect, buttonWidth int) (skillRect, bool) {
	if len(candidates) < 2 || buttonWidth < 8 {
		return skillRect{}, false
	}
	best := candidates[0]
	for _, candidate := range candidates[1:] {
		if candidate.Top < best.Top-2 || (absPanel(candidate.Top-best.Top) <= 2 && candidate.Bottom > best.Bottom) {
			best = candidate
		}
	}
	for _, candidate := range candidates {
		if absPanel(candidate.Right-best.Right) > buttonWidth || absPanel(candidate.Left-best.Left) > 2*buttonWidth || candidate.Top < best.Top-2 || candidate.Bottom > best.Bottom+2 {
			return skillRect{}, false
		}
	}
	return best, true
}

func findSkillPanelRegionThreshold(img image.Image, origin skillPoint, grid, button skillRect, point *skillPoint, threshold int, collectCrowded ...bool) (skillRect, error) {
	if origin.X < 0 || origin.Y < 0 {
		var localPoint *skillPoint
		if point != nil {
			localPoint = &skillPoint{point.X - origin.X, point.Y - origin.Y}
		}
		panel, err := findSkillPanelRegionThreshold(img, skillPoint{}, translateSkillRect(grid, -origin.X, -origin.Y), translateSkillRect(button, -origin.X, -origin.Y), localPoint, threshold, collectCrowded...)
		if err != nil {
			var crowded *skillPanelCrowdedError
			if errors.As(err, &crowded) {
				return panel, &skillPanelCrowdedError{translateSkillRect(crowded.region, origin.X, origin.Y)}
			}
			var ambiguous *skillPanelCandidatesError
			if errors.As(err, &ambiguous) {
				translated := make([]skillRect, len(ambiguous.candidates))
				for i, candidate := range ambiguous.candidates {
					translated[i] = translateSkillRect(candidate, origin.X, origin.Y)
				}
				return panel, &skillPanelCandidatesError{translated}
			}
			return panel, err
		}
		return translateSkillRect(panel, origin.X, origin.Y), nil
	}
	if img == nil {
		return skillRect{}, fmt.Errorf("missing extraction panel screenshot")
	}
	b := img.Bounds()
	w := skillRect{origin.X, origin.Y, origin.X + b.Dx(), origin.Y + b.Dy()}
	if !w.containsRect(grid) || !w.containsRect(button) {
		return skillRect{}, fmt.Errorf("invalid grid or extraction button")
	}
	bw, bh := button.Right-button.Left, button.Bottom-button.Top
	if bw < 8 || bh < 8 {
		return skillRect{}, fmt.Errorf("invalid extraction button size")
	}
	nearPoint := func(r skillRect) bool {
		if point == nil {
			return true
		}
		margin := 2 * max(bw, bh)
		return (skillRect{r.Left - margin, r.Top - margin, r.Right + margin, r.Bottom + margin}).contains(*point)
	}
	// The border search samples the same pixels many times. Convert once so
	// those comparisons do not repeatedly go through image.Color conversion.
	grays := skillPanelGrayscale(img)
	gray := func(x, y int) int { return int(grays[(y-origin.Y)*b.Dx()+x-origin.X]) }
	vertical := func(x, y int) bool { return absPanel(gray(x+2, y)-gray(x-2, y)) > threshold }
	horizontal := func(x, y int) bool { return absPanel(gray(x, y+2)-gray(x, y-2)) > 15 }
	prefixRows := make(map[int][]uint32)
	weakPrefixRows := make(map[int][]uint32)
	horizontalCount := func(y, left, right int) int {
		row := y - origin.Y
		prefix := prefixRows[row]
		if prefix == nil {
			prefix = skillHorizontalEdgePrefix(grays, b.Dx(), row)
			prefixRows[row] = prefix
		}
		return skillHorizontalEdgeCount(prefix, left-origin.X, right-origin.X)
	}
	weakHorizontalCount := func(y, left, right int) int {
		row := y - origin.Y
		prefix := weakPrefixRows[row]
		if prefix == nil {
			prefix = skillHorizontalEdgePrefixThreshold(grays, b.Dx(), row, 6)
			weakPrefixRows[row] = prefix
		}
		return skillHorizontalEdgeCount(prefix, left-origin.X, right-origin.X)
	}
	type edge struct{ x, top, bottom int }
	var edges []edge
	for x := max(w.Left+2, grid.Left+(grid.Right-grid.Left)/2); x < w.Right-2; x++ {
		start, last := -1, -1
		for y := w.Top + 2; y <= w.Bottom-2; y++ {
			if y < w.Bottom-2 && vertical(x, y) {
				if start < 0 {
					start = y
				}
				last = y + 1
			} else if start >= 0 && (y == w.Bottom-2 || y-last > max(8, bh)) {
				if last-start >= 6*bh {
					edges = append(edges, edge{x, start, last})
				}
				start, last = -1, -1
			}
		}
	}
	if len(edges) > 2000 {
		return skillRect{}, fmt.Errorf("too many possible extraction panel edges")
	}
	// A panel can end at the game-window edge. A candidate edge there is
	// accepted only if both horizontal borders reach that edge below.
	for _, left := range append([]edge(nil), edges...) {
		edges = append(edges, edge{w.Right - 1, left.top, left.bottom})
	}
	var candidates []skillRect
	var crowd skillPanelCrowd
	collect := len(collectCrowded) > 0 && collectCrowded[0]
	overflow := false
	for _, left := range edges {
		for _, right := range edges {
			width := right.x - left.x
			if width < 8*bw || width > 60*bw || absPanel(left.top-right.top) > 8*bh || absPanel(left.bottom-right.bottom) > 2*bh {
				continue
			}
			top, bottom := max(left.top, right.top), min(left.bottom, right.bottom)
			if bottom-top < 8*bh || bottom-top > 60*bh {
				continue
			}
			findHorizontal := func(expected int) int {
				best, count := -1, 0
				bestWeak, weakCount := -1, 0
				for y := max(w.Top+2, expected-2*bh); y < min(w.Bottom-2, expected+2*bh+1); y++ {
					matches := horizontalCount(y, left.x, right.x)
					weak := weakHorizontalCount(y, left.x, right.x)
					if weak > weakCount {
						bestWeak, weakCount = y, weak
					}
					tailLeft := max(left.x, right.x-max(4, bw/2)+1)
					tailWidth := right.x - tailLeft + 1
					tail := horizontalCount(y, tailLeft, right.x)
					if tail*4 < tailWidth*3 && (threshold != 6 || weakHorizontalCount(y, tailLeft, right.x)*4 < tailWidth*3) {
						continue
					}
					if matches > count {
						best, count = y, matches
					}
				}
				if count*10 < width*8 {
					if threshold != 6 || right.x == w.Right-1 || weakCount*10 < width*8 {
						return -1
					}
					return bestWeak
				}
				return best
			}
			t, b := findHorizontal(top), findHorizontal(bottom)
			if t < 0 || b <= t || b-t < 6*bh {
				continue
			}
			if right.x == w.Right-1 {
				valid := true
				for _, y := range []int{t, b} {
					matches := horizontalCount(y, right.x-max(4, bw/2)+1, right.x)
					if matches*4 < max(4, bw/2)*3 {
						valid = false
					}
				}
				if !valid {
					continue
				}
			}
			candidate := skillRect{left.x, t, right.x + 1, b + 1}
			if !nearPoint(candidate) {
				continue
			}
			if width*10 < (b-t)*9 || width*10 > (b-t)*17 {
				continue
			}
			if collect {
				crowd.add(candidate)
				if _, ok := crowd.bounded(w); !ok || crowd.count > 50000 {
					return skillRect{}, fmt.Errorf("too many possible extraction panels")
				}
				if overflow {
					continue
				}
			}
			duplicate := false
			for _, old := range candidates {
				if absPanel(old.Left-candidate.Left) <= 8 && absPanel(old.Right-candidate.Right) <= 8 && absPanel(old.Top-candidate.Top) <= 8 && absPanel(old.Bottom-candidate.Bottom) <= 8 {
					duplicate = true
					break
				}
			}
			if !duplicate {
				candidates = append(candidates, candidate)
				if len(candidates) > 256 {
					if !collect {
						return skillRect{}, fmt.Errorf("too many possible extraction panels")
					}
					overflow = true
				}
			}
		}
	}
	if overflow {
		return skillRect{}, &skillPanelCrowdedError{crowd.region}
	}
	if len(candidates) == 0 {
		type hline struct{ y, left int }
		var lines []hline
		for y := w.Top + 2; y < w.Bottom-2; y++ {
			last, gap := w.Right-1, 0
			for x := w.Right - 1; x >= max(w.Left+2, grid.Left+(grid.Right-grid.Left)/2); x-- {
				if horizontal(x, y) {
					last, gap = x, 0
				} else {
					gap++
					if gap > max(4, bh/2) {
						break
					}
				}
			}
			if w.Right-last >= 8*bw {
				lines = append(lines, hline{y, last})
			}
		}
		for i, top := range lines {
			for _, bottom := range lines[i+1:] {
				height, width := bottom.y-top.y, w.Right-max(top.left, bottom.left)
				if height < 8*bh || height > 60*bh || absPanel(top.left-bottom.left) > max(4, bw/2) || width*10 < height*9 || width*10 > height*17 {
					continue
				}
				left := min(top.left, bottom.left)
				found := false
				for x := max(w.Left+2, left-4); x <= min(w.Right-3, left+4); x++ {
					hits := 0
					for y := top.y; y <= bottom.y; y++ {
						if absPanel(gray(x+2, y)-gray(x-2, y)) > 6 {
							hits++
						}
					}
					if hits*10 >= (height+1)*8 {
						left = x
						found = true
						break
					}
				}
				if !found {
					continue
				}
				c := skillRect{left, top.y, w.Right, bottom.y + 1}
				if !nearPoint(c) {
					continue
				}
				duplicate := false
				for _, old := range candidates {
					if absPanel(old.Left-c.Left) <= 8 && absPanel(old.Top-c.Top) <= 8 && absPanel(old.Bottom-c.Bottom) <= 8 {
						duplicate = true
						break
					}
				}
				if !duplicate {
					candidates = append(candidates, c)
					if len(candidates) > 256 {
						return skillRect{}, fmt.Errorf("too many possible extraction panels")
					}
				}
			}
		}
	}

	// A background line can extend a panel's top and bottom into a false
	// rectangle. Only disambiguate matching candidates when exactly one right
	// edge is continuous and all the alternatives are distinctly fragmented.
	if len(candidates) > 1 {
		first := candidates[0]
		comparable, winner, winners := true, skillRect{}, 0
		for _, candidate := range candidates {
			if absPanel(candidate.Left-first.Left) > 8 || absPanel(candidate.Top-first.Top) > 8 || absPanel(candidate.Bottom-first.Bottom) > 8 || candidate.Right >= w.Right {
				comparable = false
				break
			}
			x := candidate.Right - 1
			top, bottom := candidate.Top+bh/2, candidate.Bottom-bh/2
			hits := 0
			for y := top; y < bottom; y++ {
				if vertical(x, y) {
					hits++
				}
			}
			height := bottom - top
			if hits*10 >= height*8 {
				winner, winners = candidate, winners+1
			} else if hits*10 >= height*6 {
				comparable = false
				break
			}
		}
		if comparable && winners == 1 {
			candidates = []skillRect{winner}
		}
	}

	// Inner horizontal divisions can form a second rectangle sharing the
	// panel's sides and bottom. Only collapse candidates with those same edges.
	if len(candidates) > 1 {
		outer := candidates[0]
		for _, candidate := range candidates[1:] {
			if candidate.Top < outer.Top {
				outer = candidate
			}
		}
		samePanel := true
		for _, candidate := range candidates {
			if absPanel(candidate.Left-outer.Left) > 8 || absPanel(candidate.Right-outer.Right) > 8 || absPanel(candidate.Bottom-outer.Bottom) > 8 {
				samePanel = false
				break
			}
		}
		if samePanel {
			candidates = []skillRect{outer}
		}
	}

	// An opened panel may cover the extraction button. Prefer the only border
	// enclosing that button over unrelated game HUD rectangles; its contents
	// are still independently verified by the calibration OCR.
	if len(candidates) > 1 {
		var covering []skillRect
		for _, candidate := range candidates {
			if candidate.contains(skillPanelCenter(button)) {
				covering = append(covering, candidate)
			}
		}
		if len(covering) == 1 {
			candidates = covering
		}
	}
	if len(candidates) == 0 {
		return skillRect{}, errSkillPanelNotFound
	}
	if len(candidates) != 1 {
		return skillRect{}, &skillPanelCandidatesError{candidates}
	}
	return candidates[0], nil
}

func rapidSkillPageRetryRegion(window, header, points skillRect) skillRect {
	height := points.Bottom - points.Top
	return skillRect{max(window.Left, points.Left-3*height), max(window.Top, header.Top-6*height), min(window.Right, points.Right+3*height), min(window.Bottom, header.Top)}
}

// Pack only the detected windows into one image so the OCR model is loaded once.
func packSkillOCRRegions(img image.Image, origin skillPoint, grid, panel skillRect) (*image.RGBA, skillRect, skillRect, error) {
	b := img.Bounds()
	window := skillRect{origin.X, origin.Y, origin.X + b.Dx(), origin.Y + b.Dy()}
	if !window.containsRect(grid) || !window.containsRect(panel) || grid.Left >= grid.Right || grid.Top >= grid.Bottom || panel.Left >= panel.Right || panel.Top >= panel.Bottom {
		return nil, skillRect{}, skillRect{}, fmt.Errorf("invalid OCR regions")
	}
	gw, gh := grid.Right-grid.Left, grid.Bottom-grid.Top
	pw, ph := panel.Right-panel.Left, panel.Bottom-panel.Top
	packed := image.NewRGBA(image.Rect(0, 0, max(gw, pw), gh+32+ph))
	draw.Draw(packed, packed.Bounds(), image.Black, image.Point{}, draw.Src)
	gridArea := skillRect{0, 0, gw, gh}
	panelArea := skillRect{0, gh + 32, pw, gh + 32 + ph}
	draw.Draw(packed, image.Rect(gridArea.Left, gridArea.Top, gridArea.Right, gridArea.Bottom), img, image.Pt(b.Min.X+grid.Left-origin.X, b.Min.Y+grid.Top-origin.Y), draw.Src)
	draw.Draw(packed, image.Rect(panelArea.Left, panelArea.Top, panelArea.Right, panelArea.Bottom), img, image.Pt(b.Min.X+panel.Left-origin.X, b.Min.Y+panel.Top-origin.Y), draw.Src)
	return packed, gridArea, panelArea, nil
}

func restoreSkillOCRCoordinates(lines []skillOCRLine, grid, panel, gridArea, panelArea skillRect) ([]skillOCRLine, error) {
	result := make([]skillOCRLine, 0, len(lines))
	for _, line := range lines {
		var source, area skillRect
		switch {
		case gridArea.containsRect(line.bounds):
			source, area = grid, gridArea
		case panelArea.containsRect(line.bounds):
			source, area = panel, panelArea
		default:
			return nil, fmt.Errorf("OCR text crossed detected window boundaries")
		}
		line.bounds.Left += source.Left - area.Left
		line.bounds.Right += source.Left - area.Left
		line.bounds.Top += source.Top - area.Top
		line.bounds.Bottom += source.Top - area.Top
		result = append(result, line)
	}
	return result, nil
}

// OCR the captured game image in a private temporary directory. Cancellation
// also terminates the OCR process when the requesting overlay disconnects.
// genericSkillOCR reads the supplied crop without interpreting its contents.
func genericSkillOCR(ctx context.Context, img image.Image, origin skillPoint) ([]skillOCRLine, error) {
	return genericSkillOCRForEngine(ctx, img, origin, "auto")
}

func genericSkillOCRForEngine(ctx context.Context, img image.Image, origin skillPoint, engine string) ([]skillOCRLine, error) {
	rapid := func(ctx context.Context, scaled image.Image) ([]skillOCRLine, error) {
		lines, _, err := runRapidSkillOCR(ctx, scaled)
		return lines, err
	}
	fallback := func(ctx context.Context, scaled image.Image) ([]skillOCRLine, error) {
		output, err := runSkillTesseract(ctx, scaled, "11", false, true)
		if err != nil {
			return nil, err
		}
		return parseSkillOCRLines(output, skillPoint{})
	}
	if engine == "tesseract" {
		return genericSkillOCRWithEngines(ctx, img, origin, fallback, nil)
	}
	return genericSkillOCRWithEngines(ctx, img, origin, rapid, fallback)
}

type skillPanelSafetyOriginalSizeKey struct{}

func genericSkillOCRWithEngines(ctx context.Context, img image.Image, origin skillPoint, rapid, fallback func(context.Context, image.Image) ([]skillOCRLine, error)) ([]skillOCRLine, error) {
	b := img.Bounds()
	if b.Empty() || int64(b.Dx())*int64(b.Dy()) > 5_000_000 {
		return nil, fmt.Errorf("OCR image is too large or empty")
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	scale := 2
	if original, _ := ctx.Value(skillPanelSafetyOriginalSizeKey{}).(bool); original {
		scale = 1
	}
	scaled := image.NewRGBA(image.Rect(0, 0, b.Dx()*scale, b.Dy()*scale))
	if scale == 1 {
		draw.Draw(scaled, scaled.Bounds(), img, b.Min, draw.Src)
	} else {
		draw.CatmullRom.Scale(scaled, scaled.Bounds(), img, b, draw.Over, nil)
	}
	lines, rapidErr := rapid(ctx, scaled)
	if rapidErr != nil {
		if fallback == nil {
			return nil, rapidErr
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		var err error
		lines, err = fallback(ctx, scaled)
		if err != nil {
			return nil, fmt.Errorf("RapidOCR failed: %v; Tesseract failed: %w", rapidErr, err)
		}
	}
	for i := range lines {
		r := &lines[i].bounds
		*r = skillRect{origin.X + r.Left/scale, origin.Y + r.Top/scale, origin.X + (r.Right+scale-1)/scale, origin.Y + (r.Bottom+scale-1)/scale}
	}
	return lines, nil
}

func autoSkillOCR(ctx context.Context, img image.Image, origin skillPoint) ([]skillOCRLine, error) {
	if report := skillDiagnosticFromContext(ctx); report != nil {
		report.OCRTiming = &skillOCRTiming{}
	}
	run := func(source image.Image, scale int) ([]skillOCRLine, error) {
		lines, _, err := runRapidSkillOCR(ctx, source)
		fullFallback := false
		if err != nil {
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			output, fallbackErr := runSkillTesseract(ctx, source, "11", false, true)
			if fallbackErr != nil {
				return nil, fmt.Errorf("automatic calibration RapidOCR failed: %v; Tesseract failed: %w", err, fallbackErr)
			}
			lines, fallbackErr = parseSkillOCRLines(output, skillPoint{})
			if fallbackErr != nil {
				return nil, fallbackErr
			}
			fullFallback = true
		}
		var tsv strings.Builder
		tsv.WriteString("level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n")
		for i, l := range lines {
			fmt.Fprintf(&tsv, "5\t1\t%d\t1\t1\t1\t%d\t%d\t%d\t%d\t0\t%s\n", i+1, l.bounds.Left, l.bounds.Top, l.bounds.Right-l.bounds.Left, l.bounds.Bottom-l.bounds.Top, strings.ReplaceAll(l.text, "\t", " "))
		}
		for i := range lines {
			r := &lines[i].bounds
			*r = skillRect{origin.X + r.Left/scale, origin.Y + r.Top/scale, origin.X + (r.Right+scale-1)/scale, origin.Y + (r.Bottom+scale-1)/scale}
		}
		retried, pageFallback := false, false
		originalLines := lines
		lines, err = completeSkillPage(ctx, lines, func(ctx context.Context) ([]skillOCRLine, error) {
			retried = true
			var header, points skillRect
			for _, line := range lines {
				if skillNameHeaderText(line.text) {
					header = line.bounds
				}
				if skillPointsHeaderText(line.text) {
					points = line.bounds
				}
			}
			window := skillRect{origin.X, origin.Y, origin.X + img.Bounds().Dx(), origin.Y + img.Bounds().Dy()}
			region := rapidSkillPageRetryRegion(window, header, points)
			crop, err := skillVerificationCrop(img, origin, region)
			if err != nil {
				return nil, err
			}
			resized := enhanceSkillPage(crop)
			retry, _, rapidErr := runRapidSkillOCR(ctx, resized)
			valid := false
			for _, line := range retry {
				if skillPagePattern.MatchString(strings.TrimSpace(line.text)) && validSkillNumericReading(line.text) {
					valid = true
				}
			}
			if rapidErr != nil || !valid {
				if ctx.Err() != nil {
					return nil, ctx.Err()
				}
				output, fallbackErr := runSkillTesseract(ctx, resized, "11", true, true)
				if fallbackErr != nil {
					return nil, fallbackErr
				}
				retry, fallbackErr = parseSkillOCRLines(output, skillPoint{})
				if fallbackErr != nil {
					return nil, fallbackErr
				}
				pageFallback = true
			}
			for i := range retry {
				b := &retry[i].bounds
				*b = skillRect{region.Left + b.Left/3, region.Top + b.Top/3, region.Left + (b.Right+2)/3, region.Top + (b.Bottom+2)/3}
			}
			return retry, nil
		})
		if report := skillDiagnosticFromContext(ctx); report != nil {
			report.OCR = tsv.String()
			report.OCRScale = scale
			if err != nil {
				report.Lines = originalLines
			} else {
				report.Lines = lines
			}
			if fullFallback {
				report.Fallback = "Tesseract full-screen fallback"
			}
			if retried {
				if report.Fallback != "" {
					report.Fallback += "; "
				}
				if pageFallback {
					report.Fallback += "Tesseract page indicator fallback"
				} else {
					report.Fallback += "RapidOCR page indicator retry"
				}
				if err != nil {
					report.Fallback += ": " + err.Error()
				}
			}
		}
		if err != nil {
			return nil, err
		}
		return lines, nil
	}
	skillProgress(ctx, "Reading text")
	b := img.Bounds()
	if int64(b.Dx())*int64(b.Dy()) > 5_000_000 {
		return nil, fmt.Errorf("game screenshot is too large for double-size OCR")
	}
	scaled := image.NewRGBA(image.Rect(0, 0, b.Dx()*2, b.Dy()*2))
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	started := time.Now()
	draw.CatmullRom.Scale(scaled, scaled.Bounds(), img, b, draw.Over, nil)
	if report := skillDiagnosticFromContext(ctx); report != nil && report.OCRTiming != nil {
		report.OCRTiming.ResizeMs = float64(time.Since(started).Microseconds()) / 1000
	}
	return run(scaled, 2)
}

func autoSkillPanelOCR(ctx context.Context, img image.Image, origin skillPoint, region skillRect) ([]skillOCRLine, error) {
	crop, err := skillVerificationCrop(img, origin, region)
	if err != nil {
		return nil, err
	}
	b := crop.Bounds()
	scaled := image.NewRGBA(image.Rect(0, 0, b.Dx()*2, b.Dy()*2))
	draw.CatmullRom.Scale(scaled, scaled.Bounds(), crop, b, draw.Over, nil)
	convert := func(lines []skillOCRLine) []skillOCRLine {
		for i := range lines {
			r := lines[i].bounds
			lines[i].bounds = skillRect{region.Left + r.Left/2, region.Top + r.Top/2, region.Left + (r.Right+1)/2, region.Top + (r.Bottom+1)/2}
		}
		return lines
	}
	complete := func(lines []skillOCRLine) bool {
		title, confirm, err := findSkillPanelLabels(lines)
		if err != nil {
			return false
		}
		protected, err := skillPanelProtection(img, origin, title.bounds, confirm.bounds)
		if err != nil {
			return false
		}
		_, err = findSkillPanelClose(lines, title.bounds, protected)
		return err == nil
	}
	skillProgress(ctx, "Reading extraction panel")
	lines, _, rapidErr := runRapidSkillOCR(ctx, scaled)
	if rapidErr == nil {
		lines = convert(lines)
		if complete(lines) {
			return lines, nil
		}
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	output, err := runSkillTesseract(ctx, scaled, "11", false, true)
	if err != nil {
		return nil, fmt.Errorf("could not read extraction panel: %w", err)
	}
	fallback, err := parseSkillOCRLines(output, skillPoint{})
	if err != nil {
		return nil, err
	}
	for _, candidate := range convert(fallback) {
		overlaps := false
		for _, existing := range lines {
			a, b := candidate.bounds, existing.bounds
			if a.Left < b.Right && b.Left < a.Right && a.Top < b.Bottom && b.Top < a.Bottom {
				overlaps = true
				break
			}
		}
		if !overlaps {
			lines = append(lines, candidate)
		}
	}
	if !complete(lines) {
		return nil, fmt.Errorf("could not identify extraction panel labels and close button")
	}
	return lines, nil
}

// Preview coordinates are relative to the scaled image; no game input is sent.
func makeSkillCalibrationPreview(img image.Image, origin skillPoint, regions []skillPreviewRegion) (skillCalibrationPreview, error) {
	b := img.Bounds()
	width, height := b.Dx(), b.Dy()
	if width <= 0 || height <= 0 {
		return skillCalibrationPreview{}, fmt.Errorf("empty game screenshot")
	}
	if width > 1200 {
		height = height * 1200 / width
		width = 1200
	}
	if height <= 0 || height > 4000 {
		return skillCalibrationPreview{}, fmt.Errorf("unsupported game screenshot dimensions")
	}
	thumb := image.NewRGBA(image.Rect(0, 0, width, height))
	for y := 0; y < height; y++ {
		for x := 0; x < width; x++ {
			thumb.Set(x, y, img.At(b.Min.X+x*b.Dx()/width, b.Min.Y+y*b.Dy()/height))
		}
	}
	previewRegions := make([]skillPreviewRegion, 0, len(regions))
	for _, r := range regions {
		if r.Left < origin.X || r.Top < origin.Y || r.Right > origin.X+b.Dx() || r.Bottom > origin.Y+b.Dy() || r.Left >= r.Right || r.Top >= r.Bottom {
			return skillCalibrationPreview{}, fmt.Errorf("preview region %s is outside the game window", r.Label)
		}
		previewRegions = append(previewRegions, skillPreviewRegion{Label: r.Label, Left: (r.Left - origin.X) * width / b.Dx(), Top: (r.Top - origin.Y) * height / b.Dy(), Right: ((r.Right-origin.X)*width + b.Dx() - 1) / b.Dx(), Bottom: ((r.Bottom-origin.Y)*height + b.Dy() - 1) / b.Dy()})
	}
	var encoded bytes.Buffer
	if err := png.Encode(&encoded, thumb); err != nil {
		return skillCalibrationPreview{}, err
	}
	if encoded.Len() > 2_900_000 {
		return skillCalibrationPreview{}, fmt.Errorf("game preview is too large")
	}
	return skillCalibrationPreview{Image: "data:image/png;base64," + base64.StdEncoding.EncodeToString(encoded.Bytes()), Width: width, Height: height, Regions: previewRegions}, nil
}

func skillPreviewBox(label string, r skillRect) skillPreviewRegion {
	return skillPreviewRegion{Label: label, Left: r.Left, Top: r.Top, Right: r.Right, Bottom: r.Bottom}
}

func skillPreviewPoint(label string, p skillPoint, bounds skillRect) skillPreviewRegion {
	return skillPreviewBox(label, skillRect{max(bounds.Left, p.X-6), max(bounds.Top, p.Y-6), min(bounds.Right, p.X+7), min(bounds.Bottom, p.Y+7)})
}

// A candidate is returned only after every control has been detected and the
// existing input and vision safety checks accept the resulting geometry.
func detectAutomaticSkillCalibration(ctx context.Context, img image.Image, window skillWindow, mouse skillMouse) (skillVisionCalibration, skillCalibrationPreview, error) {
	origin := skillPoint{window.Bounds.Left, window.Bounds.Top}
	grid, panel, err := findSkillOCRRegions(img, origin)
	if err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, err
	}
	packed, gridArea, panelArea, err := packSkillOCRRegions(img, origin, grid, panel)
	if err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, err
	}
	lines, ocrErr := autoSkillOCR(ctx, packed, skillPoint{})
	if report := skillDiagnosticFromContext(ctx); report != nil && len(report.Lines) > 0 {
		if restored, e := restoreSkillOCRCoordinates(report.Lines, grid, panel, gridArea, panelArea); e == nil {
			report.Lines = restored
			var tsv strings.Builder
			tsv.WriteString("level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n")
			for i, line := range restored {
				r, scale := line.bounds, report.OCRScale
				fmt.Fprintf(&tsv, "5\t1\t%d\t1\t1\t1\t%d\t%d\t%d\t%d\t0\t%s\n", i+1, (r.Left-origin.X)*scale, (r.Top-origin.Y)*scale, (r.Right-r.Left)*scale, (r.Bottom-r.Top)*scale, strings.ReplaceAll(line.text, "\t", " "))
			}
			report.OCR = tsv.String()
		}
	}
	if ocrErr != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, ocrErr
	}
	lines, err = restoreSkillOCRCoordinates(lines, grid, panel, gridArea, panelArea)
	if err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, err
	}
	if report := skillDiagnosticFromContext(ctx); report != nil {
		report.Lines = lines
	}
	return detectSkillCalibrationWithPanelFallback(ctx, img, window, mouse, lines, tesseractSkillPanelLines)
}

func guardedSkillDetectionClick(ctx context.Context, env skillCaptureEnvironment, window skillWindow, mouse skillMouse, p skillPoint) error {
	_, err := guardedSkillDetectionClicks(ctx, env, window, mouse, p, 1)
	return err
}

func guardedSkillDetectionClicks(ctx context.Context, env skillCaptureEnvironment, window skillWindow, mouse skillMouse, p skillPoint, count int) (int, error) {
	if count < 1 || count > 10 {
		return 0, fmt.Errorf("invalid click count")
	}
	completed := 0
	err := guardedSkillOperation(ctx, env, window, skillRect{p.X, p.Y, p.X + 1, p.Y + 1}, func() error {
		current, err := mouse.inspect(window)
		if err != nil || current != window || !mouse.unobstructed(window, p) {
			if err == nil && current == window {
				if describer, ok := mouse.(interface{ targetWindowDescription(skillPoint) string }); ok {
					return fmt.Errorf("game window or click target is unavailable: %s: %w", describer.targetWindowDescription(p), errSkillTargetObstructed)
				}
				if receiver, ok := mouse.(interface{ targetWindow(skillPoint) uintptr }); ok {
					return fmt.Errorf("game window or click target is unavailable: window %d: %w", receiver.targetWindow(p), errSkillTargetObstructed)
				}
				return fmt.Errorf("game window or click target is unavailable: %w", errSkillTargetObstructed)
			}
			return fmt.Errorf("game window or click target is unavailable")
		}
		if err := mouse.move(p); err != nil {
			return err
		}
		// Give the game time to observe the new pointer position before input.
		if err := skillWait(ctx, 200*time.Millisecond); err != nil {
			return err
		}
		for completed < count {
			if err := ctx.Err(); err != nil {
				return err
			}
			actual, err := mouse.position()
			current, inspectErr := mouse.inspect(window)
			if inspectErr != nil {
				return fmt.Errorf("game window changed after %d clicks: %w", completed, inspectErr)
			}
			if current != window {
				return fmt.Errorf("game window changed after %d clicks", completed)
			}
			if !mouse.unobstructed(window, p) {
				if describer, ok := mouse.(interface{ targetWindowDescription(skillPoint) string }); ok {
					return fmt.Errorf("click target became obstructed after %d clicks: %s: %w", completed, describer.targetWindowDescription(p), errSkillTargetObstructed)
				}
				if receiver, ok := mouse.(interface{ targetWindow(skillPoint) uintptr }); ok {
					return fmt.Errorf("click target became obstructed after %d clicks: window %d: %w", completed, receiver.targetWindow(p), errSkillTargetObstructed)
				}
				return fmt.Errorf("click target became obstructed after %d clicks: %w", completed, errSkillTargetObstructed)
			}
			if err != nil {
				return fmt.Errorf("could not read pointer position: %w", err)
			}
			if actual != p {
				return errSkillPointerMoved
			}
			if err := mouse.click(); err != nil {
				return err
			}
			completed++
		}
		return nil
	})
	return completed, err
}

func recordedSkillPanelClick(ctx context.Context, env skillCaptureEnvironment, window skillWindow, mouse skillMouse, p skillPoint) error {
	entry := skillDetectionClickDiagnostic{Target: p}
	if receiver, ok := mouse.(interface{ targetWindow(skillPoint) uintptr }); ok {
		entry.ReceivingWindow = receiver.targetWindow(p)
	}
	if foreground, err := mouse.foreground(); err == nil {
		entry.ForegroundBefore = &foreground
	}
	err := guardedSkillDetectionClick(ctx, env, window, mouse, p)
	if foreground, e := mouse.foreground(); e == nil {
		entry.ForegroundAfter = &foreground
	}
	if err != nil {
		entry.Error = err.Error()
	}
	if report := skillDiagnosticFromContext(ctx); report != nil {
		report.PanelAttempts = append(report.PanelAttempts, entry)
	}
	return err
}

type detectionCandidate struct {
	name  string
	point skillPoint
}

func skillRectsNear(a, b skillRect, tolerance int) bool {
	return absPanel(a.Left-b.Left) <= tolerance && absPanel(a.Top-b.Top) <= tolerance && absPanel(a.Right-b.Right) <= tolerance && absPanel(a.Bottom-b.Bottom) <= tolerance
}

func detectionCandidateRows(grid skillGridDetection, lines []skillOCRLine) []detectionCandidate {
	var rows []detectionCandidate
	for _, line := range lines {
		if line.bounds.Left < grid.Name.Left || line.bounds.Right > grid.Name.Right || !grid.Grid.containsRect(line.bounds) {
			continue
		}
		name, err := resolveSkillName(line.text)
		if err != nil {
			continue
		}
		matched := 0
		for _, value := range lines {
			if value.bounds.Left >= grid.Points.Left && value.bounds.Right <= grid.Points.Right && grid.Grid.containsRect(value.bounds) && skillPointsPattern.MatchString(strings.TrimSpace(value.text)) && absGridCenter(line.bounds, value.bounds) <= max(6, value.bounds.Bottom-value.bounds.Top) {
				matched++
			}
		}
		if matched == 1 {
			rows = append(rows, detectionCandidate{name, skillPoint{(line.bounds.Left + line.bounds.Right) / 2, (line.bounds.Top + line.bounds.Bottom) / 2}})
		}
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].point.Y < rows[j].point.Y })
	return rows
}

// Detection uses a closed-grid capture, then an open-panel capture. Input is
// limited to the visually identified extract and close controls.
func detectAutomaticSkillCalibrationTwoStage(ctx context.Context, closed image.Image, window skillWindow, mouse skillMouse, env skillCaptureEnvironment, capture func(skillRect) (image.Image, error)) (cal skillVisionCalibration, preview skillCalibrationPreview, resultErr error) {
	origin := skillPoint{window.Bounds.Left, window.Bounds.Top}
	gridRegion, button, err := findSkillClosedGridRegion(closed, origin)
	if err != nil {
		return cal, preview, err
	}
	gridImage, err := skillVerificationCrop(closed, origin, gridRegion)
	if err != nil {
		return cal, preview, err
	}
	gridLines, err := autoSkillOCR(ctx, gridImage, skillPoint{gridRegion.Left, gridRegion.Top})
	if err != nil {
		return cal, preview, err
	}
	anchors, err := findSkillGridAnchors(gridLines)
	if err != nil {
		return cal, preview, err
	}
	grid, err := detectSkillGrid(closed, origin, gridLines, anchors)
	if err != nil {
		return cal, preview, err
	}
	selected, _, selectedErr := findSelectedSkillDetail(gridLines, grid, button)
	buttonImage, err := skillVerificationCrop(closed, origin, button)
	if err != nil {
		return cal, preview, err
	}
	enabled, stateErr := classifySkillButton(buttonImage, skillButtonPixels(buttonImage))
	if selectedErr != nil || stateErr != nil || !enabled {
		if _, _, panelErr := findSkillPanelLabels(gridLines); panelErr == nil {
			return cal, preview, fmt.Errorf("close the extraction panel before detection")
		}
		candidates := detectionCandidateRows(grid, gridLines)
		selected = ""
		for _, candidate := range candidates {
			var name string
			for attempt := 0; attempt < 2; attempt++ {
				skillProgress(ctx, "Selecting an extractable skill")
				if report := skillDiagnosticFromContext(ctx); report != nil {
					point := candidate.point
					report.SelectionClick, report.SelectionExpected = &point, candidate.name
				}
				if err := guardedSkillDetectionClick(ctx, env, window, mouse, candidate.point); err != nil {
					return cal, preview, err
				}
				if err := skillWait(ctx, 400*time.Millisecond); err != nil {
					return cal, preview, err
				}
				err = guardedSkillOperation(ctx, env, window, gridRegion, func() error { var e error; closed, e = capture(window.Bounds); return e })
				if err != nil {
					return cal, preview, err
				}
				if report := skillDiagnosticFromContext(ctx); report != nil {
					report.SelectionCapture = closed
				}
				currentRegion, currentButton, e := findSkillClosedGridRegion(closed, origin)
				if e != nil || !skillRectsNear(currentRegion, gridRegion, 4) || absPanel(skillPanelCenter(currentButton).X-skillPanelCenter(button).X) > 3 || absPanel(skillPanelCenter(currentButton).Y-skillPanelCenter(button).Y) > 3 {
					return cal, preview, fmt.Errorf("skill window changed while selecting a row")
				}
				button = currentButton
				gridImage, e = skillVerificationCrop(closed, origin, gridRegion)
				if e != nil {
					return cal, preview, e
				}
				gridLines, e = autoSkillOCR(ctx, gridImage, skillPoint{gridRegion.Left, gridRegion.Top})
				if e != nil {
					return cal, preview, e
				}
				name, _, e = findSelectedSkillDetail(gridLines, grid, button)
				if report := skillDiagnosticFromContext(ctx); report != nil {
					report.SelectionObserved = name
					report.SelectionOCR = nil
					for _, line := range gridLines {
						report.SelectionOCR = append(report.SelectionOCR, line.text)
					}
				}
				if e == nil && name == candidate.name {
					break
				}
				if attempt == 0 && name == "" {
					continue
				}
				return cal, preview, fmt.Errorf("could not verify the selected skill")
			}
			buttonImage, err = skillVerificationCrop(closed, origin, button)
			if err != nil {
				return cal, preview, err
			}
			enabled, e := classifySkillButton(buttonImage, skillButtonPixels(buttonImage))
			if e == nil && enabled {
				selected = name
				break
			}
		}
		if selected == "" {
			return cal, preview, fmt.Errorf("could not find an extractable skill")
		}
	}
	skillProgress(ctx, "Opening extraction panel")
	if report := skillDiagnosticFromContext(ctx); report != nil {
		point := skillPanelCenter(button)
		report.PanelClick = &point
	}
	_, detail, err := findSelectedSkillDetail(gridLines, grid, button)
	if err != nil {
		return cal, preview, fmt.Errorf("could not verify the selected skill before opening extraction")
	}
	detailPixels, err := sampleSkillVerificationPatch(closed, origin, detail)
	if err != nil {
		return cal, preview, err
	}
	detailReference := skillVerificationPatch{Region: detail, Pixels: detailPixels}
	if err := recordedSkillPanelClick(ctx, env, window, mouse, skillPanelCenter(button)); err != nil {
		return cal, preview, err
	}
	// Move away from the button so its tooltip cannot obscure the next capture.
	neutral := skillPoint{gridRegion.Left + 2, gridRegion.Top + 2}
	if err := guardedSkillOperation(ctx, env, window, skillRect{neutral.X, neutral.Y, neutral.X + 1, neutral.Y + 1}, func() error {
		if !mouse.unobstructed(window, neutral) {
			return fmt.Errorf("neutral pointer position is obstructed")
		}
		return mouse.move(neutral)
	}); err != nil {
		return cal, preview, err
	}
	var opened image.Image
	var panelRegion skillRect
	retried := false
	deadline := time.Now().Add(5 * time.Second)
	for {
		if err := skillWait(ctx, 300*time.Millisecond); err != nil {
			return cal, preview, err
		}
		err = guardedSkillOperation(ctx, env, window, window.Bounds, func() error {
			var captureErr error
			opened, captureErr = capture(window.Bounds)
			return captureErr
		})
		if err != nil {
			return cal, preview, err
		}
		if report := skillDiagnosticFromContext(ctx); report != nil {
			report.PanelCapture = opened
		}
		panelRegion, err = findSkillOpenPanelRegion(opened, origin, gridRegion, button)
		if err == nil {
			break
		}
		if time.Now().After(deadline) {
			if retried {
				return cal, preview, fmt.Errorf("could not locate the opened extraction panel: %w", err)
			}
			currentGrid, currentButton, checkErr := findSkillClosedGridRegion(opened, origin)
			if checkErr != nil || !skillRectsNear(currentGrid, gridRegion, 4) || absPanel(skillPanelCenter(currentButton).X-skillPanelCenter(button).X) > 3 || absPanel(skillPanelCenter(currentButton).Y-skillPanelCenter(button).Y) > 3 {
				return cal, preview, fmt.Errorf("could not safely retry opening extraction: skill window changed")
			}
			matches, checkErr := skillVerificationPatchMatches(opened, origin, detailReference)
			if checkErr != nil || !matches {
				return cal, preview, fmt.Errorf("could not safely retry opening extraction: selected skill changed")
			}
			currentButtonImage, checkErr := skillVerificationCrop(opened, origin, currentButton)
			if checkErr != nil {
				return cal, preview, checkErr
			}
			enabled, checkErr := classifySkillButton(currentButtonImage, skillButtonPixels(buttonImage))
			if checkErr != nil || !enabled {
				return cal, preview, fmt.Errorf("could not safely retry opening extraction: button unavailable")
			}
			if checkErr = recordedSkillPanelClick(ctx, env, window, mouse, skillPanelCenter(currentButton)); checkErr != nil {
				return cal, preview, checkErr
			}
			if checkErr = guardedSkillOperation(ctx, env, window, skillRect{neutral.X, neutral.Y, neutral.X + 1, neutral.Y + 1}, func() error {
				if !mouse.unobstructed(window, neutral) {
					return fmt.Errorf("neutral pointer position is obstructed")
				}
				return mouse.move(neutral)
			}); checkErr != nil {
				return cal, preview, checkErr
			}
			retried = true
			deadline = time.Now().Add(5 * time.Second)
		}
	}
	panelLines, err := autoSkillPanelOCR(ctx, opened, origin, panelRegion)
	if err != nil {
		return cal, preview, fmt.Errorf("%w; close the extraction panel before retrying", err)
	}
	if report := skillDiagnosticFromContext(ctx); report != nil {
		report.Lines = append(append([]skillOCRLine{}, gridLines...), panelLines...)
	}
	title, confirm, err := findSkillPanelLabels(panelLines)
	if err != nil || !skillTitleMatches(title.text, selected) {
		return cal, preview, fmt.Errorf("extraction panel does not match the selected skill; close it before retrying")
	}
	protected, err := skillPanelProtection(opened, origin, title.bounds, confirm.bounds)
	if err != nil {
		return cal, preview, err
	}
	closePoint, err := findSkillPanelClose(panelLines, title.bounds, protected)
	if err != nil {
		return cal, preview, err
	}
	closedPatch, err := buildClosedPanelReference(closed, opened, origin, closePoint)
	if err != nil {
		return cal, preview, err
	}
	defer func() {
		if ctx.Err() != nil {
			return
		}
		skillProgress(ctx, "Closing extraction panel")
		closeErr := closeSkillPanelSafely(ctx, selected, func(ctx context.Context) (string, error) {
			var current image.Image
			err := guardedSkillOperation(ctx, env, window, panelRegion, func() error {
				var captureErr error
				current, captureErr = capture(window.Bounds)
				return captureErr
			})
			if err != nil {
				return "", err
			}
			lines, err := autoSkillPanelOCR(ctx, current, origin, panelRegion)
			if err != nil {
				return "", err
			}
			line, _, err := findSkillPanelLabels(lines)
			return line.text, err
		}, func() error {
			return guardedSkillDetectionClick(ctx, env, window, mouse, closePoint)
		}, func(ctx context.Context) (bool, error) {
			var current image.Image
			err := guardedSkillOperation(ctx, env, window, closedPatch.Region, func() error {
				var captureErr error
				current, captureErr = capture(window.Bounds)
				return captureErr
			})
			if err != nil {
				return false, err
			}
			return skillVerificationPatchMatches(current, origin, closedPatch)
		}, func() {})
		if closeErr != nil {
			if resultErr != nil {
				resultErr = fmt.Errorf("%v; could not close extraction panel: %w", resultErr, closeErr)
			} else {
				resultErr = closeErr
			}
		}
	}()
	cal, preview, err = detectSkillCalibrationFromCaptures(ctx, closed, opened, window, mouse, gridLines, panelLines, true)
	if err != nil && err.Error() == "could not uniquely identify the extraction value" {
		combined := append(append([]skillOCRLine{}, gridLines...), panelLines...)
		anchors, anchorErr := findSkillCalibrationAnchors(combined)
		if anchorErr != nil {
			return cal, preview, err
		}
		fallback, fallbackErr := tesseractSkillPanelLines(ctx, opened, origin, anchors)
		if report := skillDiagnosticFromContext(ctx); report != nil {
			report.Fallback = "Tesseract extraction-value fallback"
			if fallbackErr != nil {
				report.Fallback += ": " + fallbackErr.Error()
			}
		}
		if fallbackErr != nil {
			return cal, preview, fallbackErr
		}
		panelLines = append(panelLines, fallback...)
		cal, preview, err = detectSkillCalibrationFromCaptures(ctx, closed, opened, window, mouse, gridLines, panelLines, true)
	}
	return cal, preview, err
}

func detectSkillCalibrationWithPanelFallback(ctx context.Context, img image.Image, window skillWindow, mouse skillMouse, lines []skillOCRLine, read func(context.Context, image.Image, skillPoint, skillCalibrationAnchors) ([]skillOCRLine, error)) (skillVisionCalibration, skillCalibrationPreview, error) {
	origin := skillPoint{window.Bounds.Left, window.Bounds.Top}
	cal, preview, err := detectSkillCalibrationFromLines(ctx, img, window, mouse, lines)
	if err == nil || err.Error() != "could not uniquely identify the extraction value" {
		return cal, preview, err
	}
	anchors, anchorErr := findSkillCalibrationAnchors(lines)
	if anchorErr != nil {
		return cal, preview, err
	}
	fallback, fallbackErr := read(ctx, img, origin, anchors)
	if report := skillDiagnosticFromContext(ctx); report != nil {
		if report.Fallback != "" {
			report.Fallback += "; "
		}
		report.Fallback += "Tesseract extraction-value fallback"
		if fallbackErr != nil {
			report.Fallback += ": " + fallbackErr.Error()
		}
	}
	if fallbackErr != nil {
		return cal, preview, fallbackErr
	}
	lines = append(lines, fallback...)
	if report := skillDiagnosticFromContext(ctx); report != nil {
		report.Lines = lines
	}
	return detectSkillCalibrationFromLines(ctx, img, window, mouse, lines)
}

// Run the complete control detection and safety validation on coordinate OCR.
func findSelectedSkillDetail(lines []skillOCRLine, grid skillGridDetection, button skillRect) (string, skillRect, error) {
	var matches []skillOCRLine
	var names []string
	buttonY := skillPanelCenter(button).Y
	for _, line := range lines {
		r := line.bounds
		if r.Top < grid.Grid.Bottom || r.Bottom > buttonY || r.Left < grid.Name.Left-20 || r.Left > grid.Name.Right {
			continue
		}
		name, err := resolveSkillName(line.text)
		if err == nil {
			matches = append(matches, line)
			names = append(names, name)
		}
	}
	if len(matches) != 1 {
		return "", skillRect{}, fmt.Errorf("could not uniquely identify selected skill detail")
	}
	r := matches[0].bounds
	region := skillRect{max(grid.Grid.Left, r.Left-4), max(grid.Grid.Bottom, r.Top-4), min(grid.Grid.Right, r.Left+max(400, 2*(grid.Name.Right-grid.Name.Left))), min(buttonY, r.Bottom+4)}
	return names[0], region, nil
}

func detectSelectedSkillName(lines []skillOCRLine, anchors skillCalibrationAnchors, grid skillGridDetection, panel skillPanelDetection) (skillRect, error) {
	var expected string
	for _, line := range lines {
		if line.bounds == anchors.PanelTitle {
			expected, _ = skillTitleName(line.text)
			break
		}
	}
	if expected == "" {
		return skillRect{}, fmt.Errorf("could not identify the selected skill in the extraction panel")
	}
	var matches []skillOCRLine
	for _, line := range lines {
		if line.bounds.Top < grid.Grid.Bottom || line.bounds.Bottom > panel.Extract.Y || line.bounds.Left < grid.Name.Left-20 || line.bounds.Left > grid.Name.Right {
			continue
		}
		name, err := resolveSkillName(line.text)
		if err == nil && name == expected {
			matches = append(matches, line)
		}
	}
	if len(matches) != 1 {
		return skillRect{}, fmt.Errorf("could not uniquely identify selected skill detail")
	}
	b := matches[0].bounds
	return skillRect{max(grid.Grid.Left, b.Left-4), max(grid.Grid.Bottom, b.Top-4), min(grid.Grid.Right, b.Left+max(400, 2*(grid.Name.Right-grid.Name.Left))), min(panel.Extract.Y, b.Bottom+4)}, nil
}

func detectSkillCalibrationFromLines(ctx context.Context, img image.Image, window skillWindow, mouse skillMouse, lines []skillOCRLine) (skillVisionCalibration, skillCalibrationPreview, error) {
	return detectSkillCalibrationFromCaptures(ctx, img, img, window, mouse, lines, lines, false)
}

func detectSkillCalibrationFromCaptures(ctx context.Context, img, panelImage image.Image, window skillWindow, mouse skillMouse, gridLines, panelLines []skillOCRLine, separate bool) (skillVisionCalibration, skillCalibrationPreview, error) {
	origin := skillPoint{window.Bounds.Left, window.Bounds.Top}
	skillProgress(ctx, "Locating controls")
	lines := gridLines
	if separate {
		lines = append(append([]skillOCRLine{}, gridLines...), panelLines...)
	}
	anchors, err := findSkillCalibrationAnchors(lines)
	if err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, err
	}
	grid, err := detectSkillGrid(img, origin, gridLines, anchors)
	if err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, err
	}
	var panel skillPanelDetection
	if separate {
		panel, err = detectSkillPanelWithGridCapture(panelImage, img, origin, panelLines, anchors)
	} else {
		panel, err = detectSkillPanel(img, origin, lines, anchors)
	}
	if err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, err
	}
	selectedLines := lines
	if separate {
		selectedLines = append(append([]skillOCRLine{}, gridLines...), panelLines...)
	}
	selected, err := detectSelectedSkillName(selectedLines, anchors, grid, panel)
	if err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, err
	}
	button := image.NewRGBA(image.Rect(0, 0, panel.ExtractBounds.Right-panel.ExtractBounds.Left, panel.ExtractBounds.Bottom-panel.ExtractBounds.Top))
	for y := 0; y < button.Bounds().Dy(); y++ {
		for x := 0; x < button.Bounds().Dx(); x++ {
			button.Set(x, y, img.At(img.Bounds().Min.X+panel.ExtractBounds.Left-origin.X+x, img.Bounds().Min.Y+panel.ExtractBounds.Top-origin.Y+y))
		}
	}
	reference := skillButtonPixels(button)
	if enabled, err := classifySkillButton(button, reference); err != nil || !enabled {
		return skillVisionCalibration{}, skillCalibrationPreview{}, fmt.Errorf("could not verify enabled extraction button")
	}
	cal := skillVisionCalibration{
		Input: skillInputCalibration{Window: window, Grid: grid.Grid, Forbidden: panel.Forbidden, Extract: panel.Extract, Increment: panel.Increment, NextPage: grid.NextPage},
		Name:  grid.Name, Points: grid.Points, PageIndicator: grid.PageIndicator, PanelTitle: panel.PanelTitle, SelectedName: selected, ExtractButton: panel.ExtractBounds, EnabledButton: reference, Maximum: panel.Maximum, Scrollbar: grid.Scrollbar,
		RowHeight: grid.RowHeight, RowCount: grid.RowCount, ScrollPoint: grid.ScrollPoint, ThumbColor: grid.ThumbColor,
	}
	if separate {
		close, closeErr := findSkillPanelClose(panelLines, panel.PanelTitle, panel.Forbidden)
		if closeErr != nil {
			return skillVisionCalibration{}, skillCalibrationPreview{}, closeErr
		}
		cal.Input.PanelClose = close
		cal.PanelClosed, closeErr = buildClosedPanelReference(img, panelImage, origin, close)
		if closeErr != nil {
			return skillVisionCalibration{}, skillCalibrationPreview{}, closeErr
		}
	}
	if _, err = newSkillVision(mouse, cal); err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, fmt.Errorf("detected controls failed safety checks: %w", err)
	}
	if err = verifySkillCalibrationCaptures(img, panelImage, origin, lines, anchors, cal); err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, fmt.Errorf("automatic verification failed: %w", err)
	}
	cal.Verification, err = buildSkillVerification(img, anchors, cal)
	if err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, fmt.Errorf("could not save verification data: %w", err)
	}
	if err = validateSkillVerificationGeometry(cal); err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, err
	}
	regions := []skillPreviewRegion{
		skillPreviewBox("Grid", cal.Input.Grid), skillPreviewBox("Skill name", cal.Name), skillPreviewBox("Points", cal.Points),
		skillPreviewBox("Page indicator", cal.PageIndicator), skillPreviewBox("Scrollbar", cal.Scrollbar), skillPreviewPoint("Scroll point", cal.ScrollPoint, window.Bounds),
		skillPreviewPoint("Next page", cal.Input.NextPage, window.Bounds), skillPreviewPoint("Extract button", cal.Input.Extract, window.Bounds),
		skillPreviewBox("Panel title", cal.PanelTitle), skillPreviewPoint("Increment arrow", cal.Input.Increment, window.Bounds),
		skillPreviewBox("Maximum value", cal.Maximum), skillPreviewBox("Confirm protected area", cal.Input.Forbidden),
	}
	if separate {
		regions = append(regions, skillPreviewPoint("Panel close", cal.Input.PanelClose, window.Bounds))
	}
	skillProgress(ctx, "Preparing detection")
	preview, err := makeSkillCalibrationPreview(img, origin, regions)
	if err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, err
	}
	return cal, preview, nil
}
