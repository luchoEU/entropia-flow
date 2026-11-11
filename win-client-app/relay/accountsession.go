package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
)

const accountOrigin = "https://account.entropiauniverse.com"
const maxAccountResponseBytes = 10 * 1024 * 1024

var accountPaths = map[string]string{
	"inventory": "/api/account/myitems",
	"balance":   "/api/account/getaccountbalance",
}

var avatarNamePattern = regexp.MustCompile(`avatarName\s*:\s*("(?:\\.|[^"\\])*")`)
var inlineScriptPattern = regexp.MustCompile(`(?is)<script(?:\s[^>]*)?>(.*?)</script\s*>`)

// AccountSession keeps active authentication separate from application storage.
type AccountSession struct {
	mu         sync.RWMutex
	client     *http.Client
	active     bool
	avatar     string
	generation uint64
	store      accountStore
}

type AccountResponse struct {
	Status int
	Body   []byte
}

func newAccountSession(transport http.RoundTripper) (*AccountSession, error) {
	jar, err := cookiejar.New(nil)
	if err != nil {
		return nil, err
	}
	return &AccountSession{client: &http.Client{
		Transport: transport,
		Jar:       jar,
		Timeout:   30 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}}, nil
}

// setCookies is intended for the trusted native login host, never a web page.
func (s *AccountSession) setCookies(cookies []*http.Cookie) error {
	if len(cookies) == 0 {
		return errors.New("no account session cookies")
	}
	origin, _ := url.Parse(accountOrigin)
	baseJar, err := cookiejar.New(nil)
	if err != nil {
		return err
	}
	jar := newAccountJar(baseJar)
	for _, cookie := range cookies {
		if cookie == nil {
			return errors.New("invalid account session cookie")
		}
		domain := strings.TrimPrefix(strings.ToLower(cookie.Domain), ".")
		if domain != "" && domain != "account.entropiauniverse.com" && domain != "entropiauniverse.com" {
			return errors.New("invalid account session cookie domain")
		}
	}
	jar.SetCookies(origin, cookies)
	itemsURL, _ := url.Parse(accountOrigin + accountPaths["inventory"])
	balanceURL, _ := url.Parse(accountOrigin + accountPaths["balance"])
	if len(jar.Cookies(itemsURL)) == 0 && len(jar.Cookies(balanceURL)) == 0 {
		return errors.New("no valid account session cookies")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	client := *s.client
	client.Jar = jar
	s.client = &client
	s.active = true
	s.avatar = ""
	s.generation++
	return nil
}

// clear invalidates the session; an in-flight request retains only its detached jar.
func (s *AccountSession) clear() error {
	jar, err := cookiejar.New(nil)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	client := *s.client
	client.Jar = jar
	s.client = &client
	s.active = false
	s.avatar = ""
	s.generation++
	return nil
}

// request accepts only known account operations and never follows redirects.
func (s *AccountSession) request(ctx context.Context, operation string) (AccountResponse, error) {
	path, ok := accountPaths[operation]
	if !ok {
		return AccountResponse{}, errors.New("unsupported account operation")
	}
	s.mu.RLock()
	verified := s.active && s.avatar != ""
	generation := s.generation
	s.mu.RUnlock()
	if !verified {
		return AccountResponse{}, errors.New("account is not verified")
	}
	s.mu.RLock()
	jar, _ := s.client.Jar.(*accountJar)
	s.mu.RUnlock()
	var before uint64
	if jar != nil {
		_, before = jar.snapshot()
	}
	response, err := s.requestPath(ctx, http.MethodPost, path, generation)
	s.mu.RLock()
	current := s.active && s.avatar != "" && s.generation == generation
	s.mu.RUnlock()
	if !current {
		return AccountResponse{}, errors.New("account session changed")
	}
	if err == nil && jar != nil {
		_, after := jar.snapshot()
		if before != after && s.saveSession() != nil {
			return AccountResponse{}, errors.New("updated account session could not be saved")
		}
	}
	return response, err
}

// verifyAvatar uses the authenticated account page's full avatar name, never a partial UI label.
func (s *AccountSession) verifyAvatar(ctx context.Context) (string, error) {
	s.mu.RLock()
	generation := s.generation
	s.mu.RUnlock()
	response, err := s.requestPath(ctx, http.MethodGet, "/account/inventory", generation)
	if err != nil {
		return "", err
	}
	if response.Status == http.StatusUnauthorized {
		return "", errAccountSessionRejected
	}
	if response.Status != http.StatusOK {
		return "", errors.New("account verification failed")
	}
	var name string
	for _, script := range inlineScriptPattern.FindAllSubmatch(response.Body, -1) {
		for _, match := range avatarNamePattern.FindAllSubmatch(script[1], -1) {
			var candidate string
			if err := json.Unmarshal(match[1], &candidate); err != nil || strings.TrimSpace(candidate) == "" {
				return "", errors.New("full avatar name unavailable")
			}
			candidate = strings.TrimSpace(candidate)
			if name != "" && name != candidate {
				return "", errors.New("conflicting avatar names")
			}
			name = candidate
		}
	}
	if name == "" {
		return "", errors.New("full avatar name unavailable")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.active || s.generation != generation {
		return "", errors.New("account session changed")
	}
	s.avatar = name
	return name, nil
}

func (s *AccountSession) requestPath(ctx context.Context, method, path string, generation uint64) (AccountResponse, error) {
	s.mu.RLock()
	if !s.active || s.generation != generation {
		s.mu.RUnlock()
		return AccountResponse{}, errors.New("account is signed out")
	}
	client := s.client
	s.mu.RUnlock()

	req, err := http.NewRequestWithContext(ctx, method, accountOrigin+path, nil)
	if err != nil {
		return AccountResponse{}, err
	}
	if method == http.MethodPost {
		req.Header.Set("Accept", "application/json, text/javascript, */*; q=0.01")
		req.Header.Set("Origin", accountOrigin)
		req.Header.Set("X-Requested-With", "XMLHttpRequest")
	} else {
		req.Header.Set("Accept", "text/html,application/xhtml+xml")
	}
	res, err := client.Do(req)
	if err != nil {
		return AccountResponse{}, errors.New("account request failed")
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, maxAccountResponseBytes+1))
	if err != nil {
		return AccountResponse{}, errors.New("account response could not be read")
	}
	if len(body) > maxAccountResponseBytes {
		return AccountResponse{}, fmt.Errorf("account response exceeds %d bytes", maxAccountResponseBytes)
	}
	return AccountResponse{Status: res.StatusCode, Body: body}, nil
}
