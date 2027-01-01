//go:build windows

package main

import (
	"image"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"

	"github.com/lxn/win"
)

// Visible windows of the client's own processes.
func platformOwnWindows() []image.Rectangle {
	user := syscall.NewLazyDLL("user32.dll")
	var found []image.Rectangle
	callback := syscall.NewCallback(func(raw uintptr, _ uintptr) uintptr {
		hwnd := win.HWND(raw)
		var bounds win.RECT
		if !win.IsWindowVisible(hwnd) || win.IsIconic(hwnd) || !win.GetWindowRect(hwnd, &bounds) {
			return 1
		}
		if clientWindow(hwnd) {
			found = append(found, image.Rect(int(bounds.Left), int(bounds.Top), int(bounds.Right), int(bounds.Bottom)))
		}
		return 1
	})
	user.NewProc("EnumWindows").Call(callback, 0)
	return found
}

// Whether the window belongs to a client process.
func clientWindow(hwnd win.HWND) bool {
	var pid uint32
	win.GetWindowThreadProcessId(hwnd, &pid)
	const processQueryLimitedInformation = 0x1000
	process, err := syscall.OpenProcess(processQueryLimitedInformation, false, pid)
	if err != nil {
		return false
	}
	defer syscall.CloseHandle(process)
	var path [1024]uint16
	size := uint32(len(path))
	query := syscall.NewLazyDLL("kernel32.dll").NewProc("QueryFullProcessImageNameW")
	if ok, _, _ := query.Call(uintptr(process), 0, uintptr(unsafe.Pointer(&path[0])), uintptr(unsafe.Pointer(&size))); ok == 0 {
		return false
	}
	return strings.HasPrefix(strings.ToLower(filepath.Base(syscall.UTF16ToString(path[:size]))), "entropiaflowclient")
}
