//go:build darwin

package main

import (
	"bytes"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestMacProtectedAccountStoreAcrossInstances(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	dir := t.TempDir()
	keychain := filepath.Join(dir, "synthetic test.keychain-db")
	if output, err := exec.Command("/usr/bin/security", "create-keychain", "-p", "synthetic-test-password", keychain).CombinedOutput(); err != nil {
		t.Fatalf("create temporary keychain: %v: %s", err, output)
	}
	t.Cleanup(func() { _ = exec.Command("/usr/bin/security", "delete-keychain", keychain).Run() })
	if output, err := exec.Command("/usr/bin/security", "unlock-keychain", "-p", "synthetic-test-password", keychain).CombinedOutput(); err != nil {
		t.Fatalf("unlock temporary keychain: %v: %s", err, output)
	}
	path := filepath.Join(dir, "private", "session.dat")
	first := &protectedAccountStore{path: path, keychain: keychain}
	second := &protectedAccountStore{path: path, keychain: keychain}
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
