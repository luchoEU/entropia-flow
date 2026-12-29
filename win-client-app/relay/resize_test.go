package main

import "testing"

func TestResizeFrame(t *testing.T) {
	screen := resizeRectangle{0, 0, 1000, 800}
	start := resizeRectangle{100, 100, 500, 300} // 400 x 200
	for _, test := range []struct {
		name     string
		edges    string
		locked   bool
		dx, dy   int
		expected resizeRectangle
	}{
		{"right edge grows both, centred vertically", "e", true, 200, 0, resizeRectangle{100, 50, 700, 350}},
		{"bottom edge grows both, centred horizontally", "s", true, 0, 100, resizeRectangle{0, 100, 600, 400}},
		{"left edge keeps the right side", "w", true, 100, 0, resizeRectangle{200, 125, 500, 275}},
		{"corner follows the larger change", "se", true, 40, 100, resizeRectangle{100, 100, 700, 400}},
		{"top-left corner keeps the bottom right", "nw", true, -200, 0, resizeRectangle{0, 0, 600, 300}},
		{"screen limits the scale", "se", true, 4000, 0, resizeRectangle{0, 0, 1000, 500}},
		{"minimum limits the scale", "se", true, -4000, -4000, resizeRectangle{100, 100, 220, 160}},
		{"free resize changes only the dragged side", "e", false, 200, 50, resizeRectangle{100, 100, 700, 300}},
	} {
		t.Run(test.name, func(t *testing.T) {
			// ARRANGE
			expected := test.expected
			// ACT
			result := resizeFrame(start, test.edges, test.locked, test.dx, test.dy, 60, screen)
			// ASSERT
			if result.width() != expected.width() || result.height() != expected.height() {
				t.Fatalf("size %dx%d, expected %dx%d (%v)", result.width(), result.height(), expected.width(), expected.height(), result)
			}
			if result.Left < screen.Left || result.Top < screen.Top || result.Right > screen.Right || result.Bottom > screen.Bottom {
				t.Fatalf("outside the screen: %v", result)
			}
		})
	}
}

func TestResizeFrameAnchorsTheOppositeSide(t *testing.T) {
	// ARRANGE
	screen := resizeRectangle{0, 0, 2000, 1600}
	start := resizeRectangle{500, 500, 900, 700}
	// ACT
	west := resizeFrame(start, "w", true, -200, 0, 60, screen)
	corner := resizeFrame(start, "nw", true, -200, -10, 60, screen)
	// ASSERT
	if west != (resizeRectangle{300, 450, 900, 750}) || corner != (resizeRectangle{300, 400, 900, 700}) {
		t.Fatalf("west %v corner %v", west, corner)
	}
}
