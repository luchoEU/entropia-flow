//go:build !windows

package main

import "fmt"

// Other platforms resize overlays through their native window frame.
func dragResizeWindow(<-chan struct{}, int, string, bool) error {
	return fmt.Errorf("overlay resizing is only needed on Windows")
}
