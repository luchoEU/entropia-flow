package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"
)

// accountStore is private to the account worker. Its implementation protects
// the serialized session with the current user's operating-system facilities.
type accountStore interface {
	load() ([]byte, error)
	save([]byte) error
	delete() error
}

var errAccountSessionMissing = errors.New("saved account session missing")
var errAccountSessionRejected = errors.New("saved account session rejected")

func (s *AccountSession) saveSession() error {
	if s.store == nil {
		return nil
	}
	s.mu.RLock()
	if !s.active || s.avatar == "" {
		s.mu.RUnlock()
		return errors.New("account is not verified")
	}
	jar, ok := s.client.Jar.(*accountJar)
	if !ok {
		s.mu.RUnlock()
		return errors.New("account session is unavailable")
	}
	cookies, _ := jar.snapshot()
	s.mu.RUnlock()
	data, err := json.Marshal(cookies)
	if err != nil {
		return err
	}
	return s.store.save(data)
}

func (s *AccountSession) restoreSession(ctx context.Context) (string, error) {
	if s.store == nil {
		return "", errAccountSessionMissing
	}
	data, err := s.store.load()
	if err != nil {
		return "", err
	}
	var cookies []*http.Cookie
	if len(data) > 256*1024 || json.Unmarshal(data, &cookies) != nil || len(cookies) > 256 {
		return "", errors.New("saved account session is invalid")
	}
	allExpired := len(cookies) > 0
	for _, cookie := range cookies {
		if cookie == nil || (cookie.MaxAge >= 0 && (cookie.Expires.IsZero() || cookie.Expires.After(time.Now()))) {
			allExpired = false
			break
		}
	}
	if allExpired {
		if err := s.store.delete(); err != nil {
			return "", errors.New("expired account session could not be removed")
		}
		return "", errAccountSessionRejected
	}
	if err := s.setCookies(cookies); err != nil {
		return "", errors.New("saved account session is invalid")
	}
	s.mu.RLock()
	jar, _ := s.client.Jar.(*accountJar)
	s.mu.RUnlock()
	_, before := jar.snapshot()
	avatar, err := s.verifyAvatar(ctx)
	if err != nil {
		_ = s.clear()
		if errors.Is(err, errAccountSessionRejected) {
			if deleteErr := s.store.delete(); deleteErr != nil {
				return "", errors.New("expired account session could not be removed")
			}
		}
		return "", err
	}
	_, after := jar.snapshot()
	if after != before {
		if err := s.saveSession(); err != nil {
			_ = s.clear()
			return "", errors.New("updated account session could not be saved")
		}
	}
	return avatar, nil
}
