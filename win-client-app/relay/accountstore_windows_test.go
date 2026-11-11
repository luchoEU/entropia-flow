//go:build windows

package main

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestWindowsProtectedAccountStoreAcrossInstances(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := filepath.Join(t.TempDir(), "private", "session.dat")
	first := &protectedAccountStore{path: path}
	second := &protectedAccountStore{path: path}
	secret := bytes.Repeat([]byte("synthetic-cookie;"), 16000)

	// ============================================================================
	// ACT
	// ============================================================================
	saveErr := first.save(secret)
	restored, loadErr := second.load()
	encrypted, fileErr := os.ReadFile(path)
	deleteErr := second.delete()
	_, afterDeleteErr := first.load()

	// ============================================================================
	// ASSERT
	// ============================================================================
	if saveErr != nil || loadErr != nil || fileErr != nil || deleteErr != nil {
		t.Fatalf("session storage failed: %v %v %v %v", saveErr, loadErr, fileErr, deleteErr)
	}
	if !bytes.Equal(restored, secret) || bytes.Contains(encrypted, []byte("synthetic-cookie")) {
		t.Fatal("protected session did not round trip securely")
	}
	if !errors.Is(afterDeleteErr, errAccountSessionMissing) {
		t.Fatal("session remained after sign-out")
	}
}
