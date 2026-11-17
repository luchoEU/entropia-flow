//go:build !darwin

package main

import "image"

func platformMiningCalibrationDisplays(displays []image.Rectangle) ([]int, error) {
	return allMiningCalibrationDisplays(displays)
}
