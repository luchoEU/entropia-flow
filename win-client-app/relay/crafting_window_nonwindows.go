//go:build !windows && !darwin

package main

// Non-Windows detection uses the calibrated construction header to detect movement.
func locateCraftingGameWindow() (*skillWindow, error) { return nil, nil }
func verifyCraftingGameWindow(_ *skillWindow) error   { return nil }
