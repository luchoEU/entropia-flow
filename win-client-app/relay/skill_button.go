package main

import (
	"fmt"
	"image"
	"math"
)

func skillButtonPixels(img image.Image) []uint8 {
	if img == nil {
		return nil
	}
	b := img.Bounds()
	pixels := make([]uint8, 0, b.Dx()*b.Dy())
	for y := b.Min.Y; y < b.Max.Y; y++ {
		for x := b.Min.X; x < b.Max.X; x++ {
			r, g, b, _ := img.At(x, y).RGBA()
			pixels = append(pixels, uint8((r+g+b)/3/257))
		}
	}
	return pixels
}

// Compare the exact button geometry with the enabled calibration capture.
// A large brightness drop with the same icon shape indicates a disabled button;
// missing, changed, or intermediate evidence is never treated as disabled.
func classifySkillButton(img image.Image, reference []uint8) (bool, error) {
	pixels := skillButtonPixels(img)
	if len(pixels) < 25 || len(pixels) > 4096 || len(pixels) != len(reference) {
		return false, fmt.Errorf("extraction button state is unclear")
	}
	var a, b, aa, bb, ab float64
	for i, x := range reference {
		y := float64(pixels[i])
		v := float64(x)
		a += v
		b += y
		aa += v * v
		bb += y * y
		ab += v * y
	}
	n := float64(len(pixels))
	varianceA, varianceB := n*aa-a*a, n*bb-b*b
	if a/n < 70 || varianceA <= 0 || varianceB <= 0 || (n*ab-a*b)/math.Sqrt(varianceA*varianceB) < 0.90 {
		return false, fmt.Errorf("extraction button state is unclear")
	}
	ratio := b / a
	if ratio <= 0.70 {
		return false, nil
	}
	if ratio >= 0.85 && ratio <= 1.20 {
		return true, nil
	}
	return false, fmt.Errorf("extraction button state is unclear")
}
