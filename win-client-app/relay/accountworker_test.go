package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestAccountWorkerServesOnlyAllowedOperationsWithoutReturningCookies(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	session, err := newAccountSession(accountTestTransport(func(r *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"items":[]}`)), Request: r}, nil
	}))
	if err != nil {
		t.Fatal(err)
	}
	if err := session.setCookies([]*http.Cookie{{Name: "session", Value: "secret-value", Path: "/"}}); err != nil {
		t.Fatal(err)
	}
	markVerifiedForTest(session)
	input := strings.NewReader("{\"id\":\"1\",\"action\":\"request\",\"operation\":\"inventory\"}\n{\"id\":\"2\",\"action\":\"setCookies\"}\n")
	var output bytes.Buffer

	// ============================================================================
	// ACT
	// ============================================================================
	err = runAccountWorker(input, &output, session, nil)
	lines := strings.Split(strings.TrimSpace(output.String()), "\n")

	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || len(lines) != 2 {
		t.Fatalf("unexpected output: %v", err)
	}
	var first, second accountReply
	if json.Unmarshal([]byte(lines[0]), &first) != nil || json.Unmarshal([]byte(lines[1]), &second) != nil {
		t.Fatal("invalid reply")
	}
	if first.ID != "1" || first.HTTPCode != 200 || first.Error != "" {
		t.Fatal("inventory request failed")
	}
	if second.ID != "2" || second.Error == "" {
		t.Fatal("cookie mutation was accepted")
	}
	if strings.Contains(output.String(), "secret-value") {
		t.Fatal("cookie leaked to parent protocol")
	}
}

func TestAccountWorkerRejectsRequestAfterSignOut(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	session, err := newAccountSession(nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := session.setCookies([]*http.Cookie{{Name: "session", Value: "secret", Path: "/"}}); err != nil {
		t.Fatal(err)
	}

	// ============================================================================
	// ACT
	// ============================================================================
	signedOut := handleAccountCommand(session, accountCommand{ID: "1", Action: "signout"}, nil)
	request := handleAccountCommand(session, accountCommand{ID: "2", Action: "request", Operation: "balance"}, nil)

	// ============================================================================
	// ASSERT
	// ============================================================================
	if signedOut.Status != "signed-out" || request.Error == "" {
		t.Fatal("account remained available after sign-out")
	}
}

func TestAccountWorkerRequiresVerifiedAvatar(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	session, err := newAccountSession(accountTestTransport(func(r *http.Request) (*http.Response, error) {
		body := `<script>avatarName: "First Nick Last"</script>`
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body)), Request: r}, nil
	}))
	if err != nil {
		t.Fatal(err)
	}
	if err := session.setCookies([]*http.Cookie{{Name: "session", Value: "secret", Path: "/"}}); err != nil {
		t.Fatal(err)
	}

	// ============================================================================
	// ACT
	// ============================================================================
	before := handleAccountCommand(session, accountCommand{Action: "status"}, nil)
	request := handleAccountCommand(session, accountCommand{Action: "request", Operation: "inventory"}, nil)
	_, verifyErr := session.verifyAvatar(context.Background())
	after := handleAccountCommand(session, accountCommand{Action: "status"}, nil)

	// ============================================================================
	// ASSERT
	// ============================================================================
	if before.Status != "signed-out" || request.Error == "" {
		t.Fatal("unverified session was exposed")
	}
	if verifyErr != nil || after.Status != "connected" || after.Avatar != "First Nick Last" {
		t.Fatal("verified session was not exposed correctly")
	}
}

func TestAccountWorkerLoginReturnsOnlyVerifiedIdentity(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	session, err := newAccountSession(nil)
	if err != nil {
		t.Fatal(err)
	}
	login := func(s *AccountSession) (string, error) {
		if err := s.setCookies([]*http.Cookie{{Name: "session", Value: "secret", Path: "/"}}); err != nil {
			return "", err
		}
		markVerifiedForTest(s)
		return "First Nick Last", nil
	}

	// ============================================================================
	// ACT
	// ============================================================================
	reply := handleAccountCommand(session, accountCommand{ID: "1", Action: "login"}, login)

	// ============================================================================
	// ASSERT
	// ============================================================================
	if reply.Error != "" || reply.Status != "connected" || reply.Avatar != "First Nick Last" {
		t.Fatal("verified sign-in did not succeed")
	}
}

func TestAccountWorkerRejectsUnverifiedLogin(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	session, err := newAccountSession(nil)
	if err != nil {
		t.Fatal(err)
	}
	login := func(*AccountSession) (string, error) { return "First Nick Last", nil }

	// ============================================================================
	// ACT
	// ============================================================================
	reply := handleAccountCommand(session, accountCommand{Action: "login"}, login)

	// ============================================================================
	// ASSERT
	// ============================================================================
	if reply.Error == "" || reply.Status == "connected" {
		t.Fatal("unverified sign-in was accepted")
	}
}
