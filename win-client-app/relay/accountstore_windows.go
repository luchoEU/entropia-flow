//go:build windows

package main

import (
	"errors"
	"os"
	"path/filepath"
	"unsafe"

	"golang.org/x/sys/windows"
)

type protectedAccountStore struct{ path string }

func newProtectedAccountStore() (accountStore, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return nil, err
	}
	return &protectedAccountStore{path: filepath.Join(dir, "Entropia Flow", "account-session", "session.dat")}, nil
}

func protectAccountData(input []byte, encrypt bool) ([]byte, error) {
	if len(input) == 0 {
		return nil, errors.New("empty account session")
	}
	in := windows.DataBlob{Size: uint32(len(input)), Data: &input[0]}
	var out windows.DataBlob
	var err error
	if encrypt {
		err = windows.CryptProtectData(&in, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	} else {
		err = windows.CryptUnprotectData(&in, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	}
	if err != nil {
		return nil, err
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	return append([]byte(nil), unsafe.Slice(out.Data, out.Size)...), nil
}
func (s *protectedAccountStore) load() ([]byte, error) {
	data, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, errAccountSessionMissing
	}
	if err != nil {
		return nil, err
	}
	return protectAccountData(data, false)
}
func (s *protectedAccountStore) save(data []byte) error {
	encrypted, err := protectAccountData(data, true)
	if err != nil {
		return err
	}
	return writeDirectSecret(s.path, encrypted)
}
func (s *protectedAccountStore) delete() error {
	err := os.Remove(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}
