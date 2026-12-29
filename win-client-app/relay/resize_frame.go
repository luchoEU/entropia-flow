package main

import "math"

type resizeRectangle struct{ Left, Top, Right, Bottom int }

func (r resizeRectangle) width() int  { return r.Right - r.Left }
func (r resizeRectangle) height() int { return r.Bottom - r.Top }

// resizeFrame sizes a window for a drag of (dx, dy) on the edges named by n, s, e and w.
// A locked resize keeps the starting proportions. The opposite side stays put; the other
// dimension of a locked edge drag changes around the centre. The result stays on screen.
func resizeFrame(start resizeRectangle, edges string, locked bool, dx, dy, minimum int, screen resizeRectangle) resizeRectangle {
	has := func(edge byte) bool {
		for i := 0; i < len(edges); i++ {
			if edges[i] == edge {
				return true
			}
		}
		return false
	}
	startWidth, startHeight := float64(start.width()), float64(start.height())
	width, height := startWidth, startHeight
	if has('e') {
		width += float64(dx)
	} else if has('w') {
		width -= float64(dx)
	}
	if has('s') {
		height += float64(dy)
	} else if has('n') {
		height -= float64(dy)
	}
	clamp := func(value, low, high float64) float64 { return math.Max(low, math.Min(value, math.Max(low, high))) }
	maxWidth, maxHeight := float64(screen.width()), float64(screen.height())
	if locked && startWidth > 0 && startHeight > 0 {
		scale, horizontal, vertical := 1.0, width/startWidth, height/startHeight
		if math.Abs(horizontal-1) >= math.Abs(vertical-1) {
			scale = horizontal
		} else {
			scale = vertical
		}
		scale = clamp(scale, math.Max(float64(minimum)/startWidth, float64(minimum)/startHeight), math.Min(maxWidth/startWidth, maxHeight/startHeight))
		width, height = startWidth*scale, startHeight*scale
	} else {
		width, height = clamp(width, float64(minimum), maxWidth), clamp(height, float64(minimum), maxHeight)
	}
	place := func(from, to, size int, movesStart, movesEnd bool, low, high int) (int, int) {
		position := from + (to-from-size)/2
		if movesStart {
			position = to - size
		} else if movesEnd {
			position = from
		}
		position = max(low, min(position, high-size))
		return position, position + size
	}
	var result resizeRectangle
	result.Left, result.Right = place(start.Left, start.Right, int(math.Round(width)), has('w'), has('e'), screen.Left, screen.Right)
	result.Top, result.Bottom = place(start.Top, start.Bottom, int(math.Round(height)), has('n'), has('s'), screen.Top, screen.Bottom)
	return result
}
