package main

import (
	"fmt"
	"syscall"
	"unsafe"
)

func getMyDocumentsFolder() (string, error) {
	proc := syscall.NewLazyDLL("shell32.dll").NewProc("SHGetFolderPathW")
	var path [syscall.MAX_PATH]uint16
	ret, _, _ := proc.Call(0, uintptr(0x0005), 0, 0, uintptr(unsafe.Pointer(&path[0])))
	if ret != 0 {
		return "", fmt.Errorf("SHGetFolderPathW failed with code %d", ret)
	}
	return syscall.UTF16ToString(path[:]), nil
}
