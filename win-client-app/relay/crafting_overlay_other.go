//go:build !windows && !darwin

package main

import "image"

func platformOwnWindows() []image.Rectangle { return nil }
