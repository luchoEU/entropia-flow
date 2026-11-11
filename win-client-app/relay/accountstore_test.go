package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

type memoryAccountStore struct {
	data               []byte
	saveErr, deleteErr error
}

func (s *memoryAccountStore) load() ([]byte, error) {
	if s.data == nil {
		return nil, errAccountSessionMissing
	}
	return append([]byte(nil), s.data...), nil
}
func (s *memoryAccountStore) save(b []byte) error {
	if s.saveErr != nil {
		return s.saveErr
	}
	s.data = append([]byte(nil), b...)
	return nil
}
func (s *memoryAccountStore) delete() error {
	if s.deleteErr != nil {
		return s.deleteErr
	}
	s.data = nil
	return nil
}

func TestAccountSessionRestoresOnlyAfterVerificationAndSignOutDeletes(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	store := &memoryAccountStore{}
	transport := accountTestTransport(func(r *http.Request) (*http.Response, error) {
		if c, err := r.Cookie("session"); err != nil || c.Value != "synthetic" {
			t.Fatal("missing session")
		}
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`<script>avatarName: "First Nick Last"</script>`)), Request: r}, nil
	})
	first, _ := newAccountSession(transport)
	first.store = store
	if err := first.setCookies([]*http.Cookie{{Name: "session", Value: "synthetic", Path: "/"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := first.verifyAvatar(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := first.saveSession(); err != nil {
		t.Fatal(err)
	}
	restarted, _ := newAccountSession(transport)
	restarted.store = store

	// ============================================================================
	// ACT
	// ============================================================================
	restored := handleAccountCommand(restarted, accountCommand{Action: "status"}, nil)
	signedOut := handleAccountCommand(restarted, accountCommand{Action: "signout"}, nil)
	again := handleAccountCommand(restarted, accountCommand{Action: "status"}, nil)

	// ============================================================================
	// ASSERT
	// ============================================================================
	if restored.Status != "connected" || restored.Avatar != "First Nick Last" || signedOut.Status != "signed-out" || again.Status != "signed-out" || store.data != nil {
		t.Fatal("session lifecycle failed")
	}
}

func TestAccountRestoreDistinguishesNetworkFailureFromRejection(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	for _, tc := range []struct {
		name    string
		status  int
		network bool
		deleted bool
	}{
		{"network", 0, true, false}, {"server", 503, false, false}, {"forbidden", 403, false, false}, {"redirect", 302, false, false}, {"challenge", 200, false, false}, {"rejected", 401, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &memoryAccountStore{data: []byte(`[{"Name":"session","Value":"synthetic","Path":"/"}]`)}
			session, _ := newAccountSession(accountTestTransport(func(r *http.Request) (*http.Response, error) {
				if tc.network {
					return nil, errors.New("network")
				}
				return &http.Response{StatusCode: tc.status, Header: make(http.Header), Body: io.NopCloser(strings.NewReader("")), Request: r}, nil
			}))
			session.store = store
			// ============================================================================
			// ACT
			// ============================================================================
			reply := handleAccountCommand(session, accountCommand{Action: "status"}, nil)
			// ============================================================================
			// ASSERT
			// ============================================================================
			if (store.data == nil) != tc.deleted {
				t.Fatal("incorrect session deletion")
			}
			if tc.deleted && reply.Status != "signed-out" || !tc.deleted && reply.Error == "" {
				t.Fatal("incorrect restoration result")
			}
		})
	}
}

func TestAccountSessionPersistsRotatedCookies(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	store := &memoryAccountStore{}
	session, _ := newAccountSession(accountTestTransport(func(r *http.Request) (*http.Response, error) {
		header := make(http.Header)
		header.Add("Set-Cookie", "session=rotated; Path=/; HttpOnly; Secure")
		return &http.Response{StatusCode: 200, Header: header, Body: io.NopCloser(strings.NewReader(`<script>avatarName: "First Nick Last"</script>`)), Request: r}, nil
	}))
	session.store = store
	if err := session.setCookies([]*http.Cookie{{Name: "session", Value: "initial", Path: "/"}}); err != nil {
		t.Fatal(err)
	}

	// ============================================================================
	// ACT
	// ============================================================================
	_, err := session.verifyAvatar(context.Background())
	if err == nil {
		err = session.saveSession()
	}

	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !strings.Contains(string(store.data), "rotated") || strings.Contains(string(store.data), "initial") {
		t.Fatal("rotated cookie was not saved")
	}
}

func TestAccountSignOutReportsStorageDeletionFailure(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	store := &memoryAccountStore{data: []byte("synthetic"), deleteErr: errors.New("denied")}
	session, _ := newAccountSession(nil)
	session.store = store

	// ============================================================================
	// ACT
	// ============================================================================
	reply := handleAccountCommand(session, accountCommand{Action: "signout"}, nil)

	// ============================================================================
	// ASSERT
	// ============================================================================
	if reply.Error == "" || store.data == nil {
		t.Fatal("deletion failure was hidden")
	}
}

func TestAccountSessionEncryptionHandlesLargeSessionsAndTampering(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	key := make([]byte, 32)
	plaintext := []byte(strings.Repeat("synthetic-cookie;", 16000))

	// ============================================================================
	// ACT
	// ============================================================================
	first, firstErr := sealAccountSession(key, plaintext)
	second, secondErr := sealAccountSession(key, plaintext)
	restored, restoreErr := openAccountSession(key, first)
	corrupted := append([]byte(nil), first...)
	corrupted[len(corrupted)-1] ^= 1
	_, corruptedErr := openAccountSession(key, corrupted)

	// ============================================================================
	// ASSERT
	// ============================================================================
	if firstErr != nil || secondErr != nil || restoreErr != nil || string(restored) != string(plaintext) {
		t.Fatal("large session did not survive encryption")
	}
	if string(first) == string(second) || strings.Contains(string(first), "synthetic-cookie") {
		t.Fatal("encryption did not use a fresh nonce or concealed data")
	}
	if corruptedErr == nil {
		t.Fatal("modified session was accepted")
	}
}

func TestExpiredSavedCookiesAreRemovedWithoutNetworkRequest(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	data, err := json.Marshal([]*http.Cookie{{Name: "session", Value: "synthetic", Path: "/", Expires: time.Now().Add(-time.Hour)}})
	if err != nil {
		t.Fatal(err)
	}
	store := &memoryAccountStore{data: data}
	session, _ := newAccountSession(accountTestTransport(func(*http.Request) (*http.Response, error) { t.Fatal("expired cookie sent to server"); return nil, nil }))
	session.store = store
	// ============================================================================
	// ACT
	// ============================================================================
	reply := handleAccountCommand(session, accountCommand{Action: "status"}, nil)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if reply.Status != "signed-out" || reply.Error != "" || store.data != nil {
		t.Fatal("expired session was not removed")
	}
}
