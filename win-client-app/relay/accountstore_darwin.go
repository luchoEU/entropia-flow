//go:build darwin

package main

import (
	"crypto/rand"
	"encoding/base64"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
)

const accountKeychainService = "com.entropiaflow.account-session-key"
const accountKeychainAccount = "verified-session"

type protectedAccountStore struct{ path, keychain string }

func newProtectedAccountStore() (accountStore, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return nil, err
	}
	return &protectedAccountStore{path: filepath.Join(dir, "Entropia Flow", "account-session", "session.dat")}, nil
}
func (s *protectedAccountStore) readAccountKey() ([]byte, error) {
	args := []string{"find-generic-password", "-s", accountKeychainService, "-a", accountKeychainAccount, "-w"}
	if s.keychain != "" {
		args = append(args, s.keychain)
	}
	cmd := exec.Command("/usr/bin/security", args...)
	output, err := cmd.Output()
	if err != nil {
		var exit *exec.ExitError
		if errors.As(err, &exit) && exit.ExitCode() == 44 {
			return nil, errAccountSessionMissing
		}
		return nil, errors.New("account Keychain key unavailable")
	}
	key, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(output)))
	if err != nil || len(key) != 32 {
		return nil, errors.New("account Keychain key invalid")
	}
	return key, nil
}
func (s *protectedAccountStore) getOrCreateAccountKey() ([]byte, error) {
	key, err := s.readAccountKey()
	if err == nil {
		return key, nil
	}
	if !errors.Is(err, errAccountSessionMissing) {
		return nil, err
	}
	candidate := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, candidate); err != nil {
		return nil, err
	}
	// The key travels over stdin, never a command-line argument. Do not use -U:
	// if another worker creates the entry first, its key must not be replaced.
	cmd := exec.Command("/usr/bin/security", "-i")
	command := "add-generic-password -s " + accountKeychainService + " -a " + accountKeychainAccount + " -w " + base64.StdEncoding.EncodeToString(candidate)
	if s.keychain != "" {
		command += " " + strconv.Quote(s.keychain)
	}
	cmd.Stdin = strings.NewReader(command + "\n")
	runErr := cmd.Run()
	key, err = s.readAccountKey()
	if err != nil {
		if runErr != nil {
			return nil, errors.New("account Keychain key could not be saved")
		}
		return nil, err
	}
	return key, nil
}
func (s *protectedAccountStore) load() ([]byte, error) {
	encrypted, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, errAccountSessionMissing
	}
	if err != nil {
		return nil, err
	}
	key, err := s.readAccountKey()
	if err != nil {
		return nil, errors.New("account Keychain key unavailable")
	}
	return openAccountSession(key, encrypted)
}
func (s *protectedAccountStore) save(data []byte) error {
	key, err := s.getOrCreateAccountKey()
	if err != nil {
		return err
	}
	encrypted, err := sealAccountSession(key, data)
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
