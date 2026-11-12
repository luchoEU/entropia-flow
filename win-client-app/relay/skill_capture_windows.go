//go:build windows

package main

import (
	"bytes"
	"fmt"
	"image"
	"image/png"
	"strings"
	"syscall"
	"unsafe"

	"github.com/lxn/win"
)

// Capture one visible window belonging to the selected overlay process. A
// desktop screenshot would also disclose overlapping applications, so it is
// never used as a fallback.
func captureOverlayWindow(pid int) ([]byte, error) {
	if pid <= 1 {
		return nil, fmt.Errorf("invalid process")
	}
	user := syscall.NewLazyDLL("user32.dll")
	getPID := user.NewProc("GetWindowThreadProcessId")
	var matches []win.HWND
	callback := syscall.NewCallback(func(raw uintptr, _ uintptr) uintptr {
		hwnd := win.HWND(raw)
		var owner uint32
		getPID.Call(raw, uintptr(unsafe.Pointer(&owner)))
		if int(owner) == pid && win.IsWindowVisible(hwnd) && !win.IsIconic(hwnd) && win.GetWindow(hwnd, win.GW_OWNER) == 0 {
			matches = append(matches, hwnd)
		}
		return 1
	})
	if result, _, _ := user.NewProc("EnumWindows").Call(callback, 0); result == 0 || len(matches) != 1 {
		return nil, fmt.Errorf("overlay window unavailable or ambiguous")
	}
	hwnd := matches[0]
	var bounds win.RECT
	if !win.GetWindowRect(hwnd, &bounds) {
		return nil, fmt.Errorf("window bounds unavailable")
	}
	w, h := bounds.Right-bounds.Left, bounds.Bottom-bounds.Top
	if w <= 0 || h <= 0 || w > 4096 || h > 4096 {
		return nil, fmt.Errorf("invalid window size")
	}
	screen := win.GetDC(hwnd)
	if screen == 0 {
		return nil, fmt.Errorf("window DC unavailable")
	}
	defer win.ReleaseDC(hwnd, screen)
	dc := win.CreateCompatibleDC(screen)
	if dc == 0 {
		return nil, fmt.Errorf("capture DC unavailable")
	}
	defer win.DeleteDC(dc)
	bitmap := win.CreateCompatibleBitmap(screen, w, h)
	if bitmap == 0 {
		return nil, fmt.Errorf("capture bitmap unavailable")
	}
	defer win.DeleteObject(win.HGDIOBJ(bitmap))
	previous := win.SelectObject(dc, win.HGDIOBJ(bitmap))
	if previous == 0 {
		return nil, fmt.Errorf("could not select bitmap")
	}
	printed, _, _ := user.NewProc("PrintWindow").Call(uintptr(hwnd), uintptr(dc), 2)
	win.SelectObject(dc, previous)
	if printed == 0 {
		return nil, fmt.Errorf("window capture failed")
	}
	info := win.BITMAPINFO{BmiHeader: win.BITMAPINFOHEADER{BiSize: uint32(unsafe.Sizeof(win.BITMAPINFOHEADER{})), BiWidth: w, BiHeight: -h, BiPlanes: 1, BiBitCount: 32, BiCompression: win.BI_RGB}}
	pixels := make([]byte, int(w)*int(h)*4)
	if win.GetDIBits(dc, bitmap, 0, uint32(h), &pixels[0], &info, win.DIB_RGB_COLORS) == 0 {
		return nil, fmt.Errorf("could not read window image")
	}
	img := image.NewNRGBA(image.Rect(0, 0, int(w), int(h)))
	for i := 0; i < len(pixels); i += 4 {
		img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = pixels[i+2], pixels[i+1], pixels[i], 255
	}
	var out bytes.Buffer
	if err := png.Encode(&out, img); err != nil || out.Len() > 8*1024*1024 {
		return nil, fmt.Errorf("could not encode window image")
	}
	return out.Bytes(), nil
}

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
