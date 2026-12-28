//go:build windows

package main

import (
	"fmt"
	"runtime"
	"syscall"
	"time"
	"unsafe"

	"github.com/lxn/win"
)

const resizeMinimum = 60

var (
	resizeUser32       = syscall.NewLazyDLL("user32.dll")
	resizeAsyncKey     = resizeUser32.NewProc("GetAsyncKeyState")
	resizeMetrics      = resizeUser32.NewProc("GetSystemMetrics")
	resizeDpiContext   = resizeUser32.NewProc("SetThreadDpiAwarenessContext")
	resizeFindWindowEx = resizeUser32.NewProc("FindWindowExW")
)

func resizeButtonPressed() bool {
	key := uintptr(0x01)                                       // VK_LBUTTON
	if swapped, _, _ := resizeMetrics.Call(23); swapped != 0 { // SM_SWAPBUTTON
		key = 0x02 // VK_RBUTTON
	}
	state, _, _ := resizeAsyncKey.Call(key)
	return state&0x8000 != 0
}

// The visible top-level window of the overlay process that sent the request.
func resizeWindow(pid int) win.HWND {
	var after uintptr
	for {
		after, _, _ = resizeFindWindowEx.Call(0, after, 0, 0)
		if after == 0 {
			return 0
		}
		var owner uint32
		win.GetWindowThreadProcessId(win.HWND(after), &owner)
		if int(owner) == pid && win.IsWindowVisible(win.HWND(after)) {
			return win.HWND(after)
		}
	}
}

// dragResizeWindow follows the pointer until the button is released. Size and position
// are set in one call, so a locked resize never shows an intermediate shape.
func dragResizeWindow(done <-chan struct{}, pid int, edges string, locked bool) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	// Use physical pixels for this thread only; scanner captures keep their own setting.
	if resizeDpiContext.Find() == nil {
		previous, _, _ := resizeDpiContext.Call(^uintptr(3)) // per monitor aware v2
		defer resizeDpiContext.Call(previous)
	}
	hwnd := resizeWindow(pid)
	if hwnd == 0 {
		return fmt.Errorf("overlay window not found")
	}
	var rect win.RECT
	var origin win.POINT
	if !win.GetWindowRect(hwnd, &rect) || !win.GetCursorPos(&origin) {
		return fmt.Errorf("cannot read the overlay window")
	}
	monitor := win.MONITORINFO{CbSize: uint32(unsafe.Sizeof(win.MONITORINFO{}))}
	if !win.GetMonitorInfo(win.MonitorFromWindow(hwnd, win.MONITOR_DEFAULTTONEAREST), &monitor) {
		return fmt.Errorf("cannot read the screen size")
	}
	toRectangle := func(r win.RECT) resizeRectangle {
		return resizeRectangle{int(r.Left), int(r.Top), int(r.Right), int(r.Bottom)}
	}
	start, screen := toRectangle(rect), toRectangle(monitor.RcMonitor)
	last := start
	deadline := time.Now().Add(80 * time.Second)
	ticker := time.NewTicker(8 * time.Millisecond)
	defer ticker.Stop()
	for resizeButtonPressed() && time.Now().Before(deadline) {
		select {
		case <-done:
			return nil
		case <-ticker.C:
		}
		var cursor win.POINT
		if !win.GetCursorPos(&cursor) {
			continue
		}
		next := resizeFrame(start, edges, locked, int(cursor.X-origin.X), int(cursor.Y-origin.Y), resizeMinimum, screen)
		if next == last {
			continue
		}
		if !win.SetWindowPos(hwnd, 0, int32(next.Left), int32(next.Top), int32(next.width()), int32(next.height()), win.SWP_NOZORDER|win.SWP_NOACTIVATE) {
			return fmt.Errorf("cannot resize the overlay window")
		}
		last = next
	}
	return nil
}
