package main

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

type accountTestTransport func(*http.Request) (*http.Response, error)

func (f accountTestTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// Transport tests use an already verified fixture; verification is tested separately.
func markVerifiedForTest(session *AccountSession) {
	session.mu.Lock()
	defer session.mu.Unlock()
	session.avatar = "First Nick Last"
}

func TestAccountSessionUsesCookiesOnlyForKnownAccountOperations(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	var seen *http.Request
	transport := accountTestTransport(func(r *http.Request) (*http.Response, error) {
		seen = r
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"items":[]}`)), Request: r}, nil
	})
	session, err := newAccountSession(transport)
	if err != nil {
		t.Fatal(err)
	}
	if err := session.setCookies([]*http.Cookie{{Name: "session", Value: "test-secret", Path: "/", Secure: true}}); err != nil {
		t.Fatal(err)
	}
	markVerifiedForTest(session)

	// ============================================================================
	// ACT
	// ============================================================================
	response, err := session.request(context.Background(), "inventory")
	_, invalidErr := session.request(context.Background(), "https://example.com")

	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || response.Status != 200 {
		t.Fatalf("request failed: %v", err)
	}
	if seen == nil || seen.URL.String() != accountOrigin+"/api/account/myitems" || seen.Method != http.MethodPost {
		t.Fatal("unexpected account request")
	}
	if cookie, err := seen.Cookie("session"); err != nil || cookie.Value != "test-secret" {
		t.Fatal("account cookie not attached")
	}
	if invalidErr == nil {
		t.Fatal("unexpected operation accepted")
	}
}

func TestAccountSessionClearRemovesAuthentication(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	session, err := newAccountSession(accountTestTransport(func(*http.Request) (*http.Response, error) { t.Fatal("unexpected request"); return nil, nil }))
	if err != nil {
		t.Fatal(err)
	}
	if err := session.setCookies([]*http.Cookie{{Name: "session", Value: "test-secret", Path: "/"}}); err != nil {
		t.Fatal(err)
	}

	// ============================================================================
	// ACT
	// ============================================================================
	if err := session.clear(); err != nil {
		t.Fatal(err)
	}
	_, err = session.request(context.Background(), "balance")

	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatal("signed-out request unexpectedly succeeded")
	}
}

func TestAccountSessionReplacesCookiesWhenAccountChanges(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	var seen *http.Request
	session, err := newAccountSession(accountTestTransport(func(r *http.Request) (*http.Response, error) {
		seen = r
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader("{}")), Request: r}, nil
	}))
	if err != nil {
		t.Fatal(err)
	}
	if err := session.setCookies([]*http.Cookie{{Name: "old", Value: "first", Path: "/"}}); err != nil {
		t.Fatal(err)
	}

	// ============================================================================
	// ACT
	// ============================================================================
	if err := session.setCookies([]*http.Cookie{{Name: "new", Value: "second", Path: "/api"}}); err != nil {
		t.Fatal(err)
	}
	markVerifiedForTest(session)
	_, err = session.request(context.Background(), "balance")

	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if _, err := seen.Cookie("old"); err == nil {
		t.Fatal("previous account cookie was retained")
	}
	if cookie, err := seen.Cookie("new"); err != nil || cookie.Value != "second" {
		t.Fatal("new account cookie missing")
	}
}

func TestAccountSessionDoesNotFollowRedirects(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	calls := 0
	session, err := newAccountSession(accountTestTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		header := make(http.Header)
		header.Set("Location", "https://example.com/")
		return &http.Response{StatusCode: 302, Header: header, Body: io.NopCloser(strings.NewReader("")), Request: r}, nil
	}))
	if err != nil {
		t.Fatal(err)
	}
	if err := session.setCookies([]*http.Cookie{{Name: "session", Value: "secret", Path: "/"}}); err != nil {
		t.Fatal(err)
	}
	markVerifiedForTest(session)

	// ============================================================================
	// ACT
	// ============================================================================
	response, err := session.request(context.Background(), "inventory")

	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || response.Status != 302 || calls != 1 {
		t.Fatalf("redirect handling failed: status=%d calls=%d error=%v", response.Status, calls, err)
	}
}

func TestAccountSessionRejectsUnrelatedCookieDomains(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	session, err := newAccountSession(nil)
	if err != nil {
		t.Fatal(err)
	}

	// ============================================================================
	// ACT
	// ============================================================================
	err = session.setCookies([]*http.Cookie{{Name: "session", Value: "secret", Domain: "example.com", Path: "/"}})

	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatal("unrelated cookie domain was accepted")
	}
}

func TestAccountSessionVerifiesFullAvatarFromAuthenticatedPage(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	session, err := newAccountSession(accountTestTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != accountOrigin+"/account/inventory" || r.Method != http.MethodGet {
			t.Fatal("unexpected verification request")
		}
		if r.Header.Get("X-Requested-With") != "" {
			t.Fatal("verification page requested as AJAX")
		}
		body := `<html><script>const data = { avatarName: "First Nick Last" };</script></html>`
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
	avatar, err := session.verifyAvatar(context.Background())

	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || avatar != "First Nick Last" {
		t.Fatalf("unexpected verified avatar %q: %v", avatar, err)
	}
}

func TestAccountSessionRejectsUntrustedOrConflictingAvatarNames(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	cases := []string{
		`<p>avatarName: "First Nick Last"</p>`,
		`<script>avatarName: "First Nick Last"</script><script>avatarName: "Other Nick User"</script>`,
		`<span class="trigger-name">First</span>`,
	}
	for _, body := range cases {
		session, err := newAccountSession(accountTestTransport(func(r *http.Request) (*http.Response, error) {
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
		_, err = session.verifyAvatar(context.Background())

		// ============================================================================
		// ASSERT
		// ============================================================================
		if err == nil {
			t.Fatal("untrusted or conflicting avatar names were accepted")
		}
	}
}

func TestAccountSessionDiscardsLateResponseAfterAccountSwitch(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	started := make(chan struct{})
	release := make(chan struct{})
	session, err := newAccountSession(accountTestTransport(func(r *http.Request) (*http.Response, error) {
		close(started)
		<-release
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"items":[]}`)), Request: r}, nil
	}))
	if err != nil {
		t.Fatal(err)
	}
	if err := session.setCookies([]*http.Cookie{{Name: "first", Value: "secret", Path: "/"}}); err != nil {
		t.Fatal(err)
	}
	markVerifiedForTest(session)
	result := make(chan error, 1)
	go func() { _, err := session.request(context.Background(), "inventory"); result <- err }()
	<-started

	// ============================================================================
	// ACT
	// ============================================================================
	if err := session.setCookies([]*http.Cookie{{Name: "second", Value: "other", Path: "/"}}); err != nil {
		t.Fatal(err)
	}
	close(release)
	err = <-result

	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatal("late response from previous account was accepted")
	}
}
