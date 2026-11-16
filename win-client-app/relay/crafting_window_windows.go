//go:build windows

package main

import "fmt"

// Window enumeration does not hide overlays or send input.
func locateCraftingGameWindow() (*skillWindow, error) {
	window, _, err := (windowsSkillCapture{}).prepare()
	if err != nil {
		return nil, err
	}
	return &window, nil
}
func verifyCraftingGameWindow(expected *skillWindow) error {
	if expected == nil {
		return fmt.Errorf("game window unavailable")
	}
	current, err := (windowsSkillCapture{}).inspect(*expected)
	if err != nil || current != *expected {
		return fmt.Errorf("game window moved, resized, or is unavailable")
	}
	return nil
}
