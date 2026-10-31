//go:build windows

package main

import (
	"errors"
	"os"
	"syscall"
)

// The Neutralino process bridge starts the worker through cmd.exe. When that
// shell is terminated, ensure its account worker cannot outlive the client.
func watchAccountWorkerParent() error {
	parent := os.Getppid()
	if parent <= 0 {
		return errors.New("account worker parent unavailable")
	}
	handle, err := syscall.OpenProcess(syscall.SYNCHRONIZE, false, uint32(parent))
	if err != nil {
		return err
	}
	go func() {
		defer syscall.CloseHandle(handle)
		result, err := syscall.WaitForSingleObject(handle, syscall.INFINITE)
		if err != nil || result == syscall.WAIT_OBJECT_0 {
			os.Exit(0)
		}
	}()
	return nil
}
