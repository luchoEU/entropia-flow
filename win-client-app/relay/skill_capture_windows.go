//go:build windows

package main

import (
	"fmt"
	"strings"
	"syscall"
	"unsafe"

	"github.com/lxn/win"
)

type windowsSkillCapture struct{}

func newSkillCaptureEnvironment() skillCaptureEnvironment { return windowsSkillCapture{} }

func skillWindowTitle(hwnd win.HWND) string {
	var title [512]uint16
	syscall.NewLazyDLL("user32.dll").NewProc("GetWindowTextW").Call(uintptr(hwnd), uintptr(unsafe.Pointer(&title[0])), uintptr(len(title)))
	return syscall.UTF16ToString(title[:])
}

func (capture windowsSkillCapture) prepare() (skillWindow, func() error, error) {
	var game []skillWindow
	callback := syscall.NewCallback(func(raw uintptr, _ uintptr) uintptr {
		hwnd := win.HWND(raw)
		if !win.IsWindowVisible(hwnd) || win.IsIconic(hwnd) {
			return 1
		}
		title := skillWindowTitle(hwnd)
		var bounds win.RECT
		if !win.GetWindowRect(hwnd, &bounds) {
			return 1
		}
		window := skillWindow{ID: raw, Title: title, Bounds: skillRect{int(bounds.Left), int(bounds.Top), int(bounds.Right), int(bounds.Bottom)}}
		if isSkillGameWindow(window) && strings.HasPrefix(strings.ToLower(strings.TrimSpace(title)), "entropia universe client") {
			game = append(game, window)
		}
		return 1
	})
	result, _, callErr := syscall.NewLazyDLL("user32.dll").NewProc("EnumWindows").Call(callback, 0)
	if result == 0 {
		return skillWindow{}, nil, fmt.Errorf("could not enumerate game windows: %v", callErr)
	}
	if len(game) != 1 {
		return skillWindow{}, nil, fmt.Errorf("expected one visible Entropia game window; found %d", len(game))
	}
	return game[0], func() error { return nil }, nil
}

func (windowsSkillCapture) inspect(window skillWindow) (skillWindow, error) {
	hwnd := win.HWND(window.ID)
	var bounds win.RECT
	if !win.IsWindowVisible(hwnd) || win.IsIconic(hwnd) || !win.GetWindowRect(hwnd, &bounds) {
		return skillWindow{}, fmt.Errorf("game window is not visible")
	}
	return skillWindow{ID: window.ID, Title: skillWindowTitle(hwnd), Bounds: skillRect{int(bounds.Left), int(bounds.Top), int(bounds.Right), int(bounds.Bottom)}}, nil
}
