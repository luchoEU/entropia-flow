package main

import (
	"bufio"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"testing"
)

func TestAccountLoginHostProcess(t *testing.T) {
	if os.Getenv("ENTROPIA_LOGIN_TEST_HELPER") != "1" {
		return
	}
	reader := bufio.NewReader(os.Stdin)
	fmt.Fprintln(os.Stdout, `[{"Name":"session","Value":"invalid","Path":"/"}]`)
	response, _ := reader.ReadString('\n')
	if strings.TrimSpace(response) != "retry" {
		os.Exit(2)
	}
	fmt.Fprintln(os.Stdout, `[{"Name":"session","Value":"valid","Path":"/"}]`)
	response, _ = reader.ReadString('\n')
	if strings.TrimSpace(response) != "ok" {
		os.Exit(3)
	}
	os.Exit(0)
}

func TestAccountLoginRetriesAndAcceptsOnlyVerifiedSession(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	session, err := newAccountSession(accountTestTransport(func(r *http.Request) (*http.Response, error) {
		cookie, _ := r.Cookie("session")
		body := "not signed in"
		if cookie != nil && cookie.Value == "valid" {
			body = `<script>avatarName: "First Nick Last"</script>`
		}
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body)), Request: r}, nil
	}))
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(os.Args[0], "-test.run=TestAccountLoginHostProcess")
	cmd.Env = append(os.Environ(), "ENTROPIA_LOGIN_TEST_HELPER=1")

	// ============================================================================
	// ACT
	// ============================================================================
	avatar, err := runAccountLoginProcess(session, cmd)

	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || avatar != "First Nick Last" {
		t.Fatalf("verified sign-in failed: %v", err)
	}
	status := handleAccountCommand(session, accountCommand{Action: "status"}, nil)
	if status.Status != "connected" || status.Avatar != avatar {
		t.Fatal("verified account is not active")
	}
}
