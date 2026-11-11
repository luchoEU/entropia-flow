//go:build windows

package main

import (
	"fmt"
	"syscall"
	"time"
	"unsafe"

	"github.com/lxn/win"
)

// Coordinates use the same Windows screen coordinate space as window bounds.
type windowsSkillMouse struct{}

func newPlatformSkillMouse() (skillMouse, error) { return windowsSkillMouse{}, nil }

func (windowsSkillMouse) foreground() (skillWindow, error) {
	hwnd := win.GetForegroundWindow()
	var rect win.RECT
	if hwnd == 0 || !win.GetWindowRect(hwnd, &rect) {
		return skillWindow{}, fmt.Errorf("cannot read foreground window")
	}
	var title [512]uint16
	proc := syscall.NewLazyDLL("user32.dll").NewProc("GetWindowTextW")
	proc.Call(uintptr(hwnd), uintptr(unsafe.Pointer(&title[0])), uintptr(len(title)))
	return skillWindow{ID: uintptr(hwnd), Bounds: skillRect{int(rect.Left), int(rect.Top), int(rect.Right), int(rect.Bottom)}, Title: syscall.UTF16ToString(title[:])}, nil
}

func (windowsSkillMouse) inspect(window skillWindow) (skillWindow, error) {
	return (windowsSkillCapture{}).inspect(window)
}

func (windowsSkillMouse) unobstructed(window skillWindow, p skillPoint) bool {
	hwnd := win.WindowFromPoint(win.POINT{X: int32(p.X), Y: int32(p.Y)})
	game := win.HWND(window.ID)
	if hwnd == 0 || (hwnd != game && !win.IsChild(game, hwnd)) {
		return false
	}
	// WindowFromPoint can skip click-through overlays. Check visible windows
	// above the game as well, including their full bounds.
	seen := map[win.HWND]bool{game: true}
	for candidate := win.GetWindow(game, win.GW_HWNDPREV); candidate != 0; candidate = win.GetWindow(candidate, win.GW_HWNDPREV) {
		if seen[candidate] {
			return false
		}
		seen[candidate] = true
		if !win.IsWindowVisible(candidate) || win.IsIconic(candidate) {
			continue
		}
		var bounds win.RECT
		if win.GetWindowRect(candidate, &bounds) && p.X >= int(bounds.Left) && p.X < int(bounds.Right) && p.Y >= int(bounds.Top) && p.Y < int(bounds.Bottom) {
			return false
		}
	}
	return true
}

func (windowsSkillMouse) targetWindow(p skillPoint) uintptr {
	return uintptr(win.WindowFromPoint(win.POINT{X: int32(p.X), Y: int32(p.Y)}))
}

func (windowsSkillMouse) move(p skillPoint) error {
	if !win.SetCursorPos(int32(p.X), int32(p.Y)) {
		return fmt.Errorf("could not move pointer")
	}
	return nil
}

func (windowsSkillMouse) position() (skillPoint, error) {
	var p win.POINT
	if !win.GetCursorPos(&p) {
		return skillPoint{}, fmt.Errorf("could not read pointer position")
	}
	return skillPoint{int(p.X), int(p.Y)}, nil
}

func sendSkillMouse(flags uint32, data uint32) error {
	input := win.MOUSE_INPUT{Type: win.INPUT_MOUSE, Mi: win.MOUSEINPUT{DwFlags: flags, MouseData: data}}
	if win.SendInput(1, unsafe.Pointer(&input), int32(unsafe.Sizeof(input))) != 1 {
		return fmt.Errorf("Windows rejected mouse input")
	}
	return nil
}

func (windowsSkillMouse) click() error {
	return skillPressRelease(
		func() error { return sendSkillMouse(win.MOUSEEVENTF_LEFTDOWN, 0) },
		func() { time.Sleep(100 * time.Millisecond) },
		func() error { return sendSkillMouse(win.MOUSEEVENTF_LEFTUP, 0) },
	)
}

func (windowsSkillMouse) scroll(delta int) error {
	return sendSkillMouse(win.MOUSEEVENTF_WHEEL, uint32(int32(delta)))
}
