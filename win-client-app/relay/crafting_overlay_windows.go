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
	user, kernel := syscall.NewLazyDLL("user32.dll"), syscall.NewLazyDLL("kernel32.dll")
	getPID, query := user.NewProc("GetWindowThreadProcessId"), kernel.NewProc("QueryFullProcessImageNameW")
	var found []image.Rectangle
	callback := syscall.NewCallback(func(raw uintptr, _ uintptr) uintptr {
		hwnd := win.HWND(raw)
		var bounds win.RECT
		if !win.IsWindowVisible(hwnd) || win.IsIconic(hwnd) || !win.GetWindowRect(hwnd, &bounds) {
			return 1
		}
		var pid uint32
		getPID.Call(raw, uintptr(unsafe.Pointer(&pid)))
		const processQueryLimitedInformation = 0x1000
		process, err := syscall.OpenProcess(processQueryLimitedInformation, false, pid)
		if err != nil {
			return 1
		}
		defer syscall.CloseHandle(process)
		var path [1024]uint16
		size := uint32(len(path))
		if ok, _, _ := query.Call(uintptr(process), 0, uintptr(unsafe.Pointer(&path[0])), uintptr(unsafe.Pointer(&size))); ok == 0 {
			return 1
		}
		if strings.HasPrefix(strings.ToLower(filepath.Base(syscall.UTF16ToString(path[:size]))), "entropiaflowclient") {
			found = append(found, image.Rect(int(bounds.Left), int(bounds.Top), int(bounds.Right), int(bounds.Bottom)))
		}
		return 1
	})
	user.NewProc("EnumWindows").Call(callback, 0)
	return found
}
