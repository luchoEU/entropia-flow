package main

import (
	"net/http"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"
)

// accountJar retains cookie attributes that net/http/cookiejar does not return
// from Cookies, including paths, domains, expiry, and HttpOnly.
type accountJar struct {
	jar      http.CookieJar
	mu       sync.Mutex
	cookies  map[string]*http.Cookie
	revision uint64
}

func newAccountJar(jar http.CookieJar) *accountJar {
	return &accountJar{jar: jar, cookies: make(map[string]*http.Cookie)}
}
func (j *accountJar) Cookies(u *url.URL) []*http.Cookie { return j.jar.Cookies(u) }
func (j *accountJar) SetCookies(u *url.URL, cookies []*http.Cookie) {
	j.jar.SetCookies(u, cookies)
	j.mu.Lock()
	defer j.mu.Unlock()
	for _, c := range cookies {
		if c == nil || c.Name == "" {
			continue
		}
		domain := strings.TrimPrefix(strings.ToLower(c.Domain), ".")
		if domain == "" {
			domain = strings.ToLower(u.Hostname())
		}
		if domain != "account.entropiauniverse.com" && domain != "entropiauniverse.com" {
			continue
		}
		path := c.Path
		if path == "" || path[0] != '/' {
			path = u.EscapedPath()
			if i := strings.LastIndex(path, "/"); i <= 0 {
				path = "/"
			} else {
				path = path[:i]
			}
		}
		key := domain + "\x00" + path + "\x00" + c.Name
		if c.MaxAge < 0 || (!c.Expires.IsZero() && c.Expires.Before(time.Now())) {
			delete(j.cookies, key)
			j.revision++
			continue
		}
		copy := *c
		copy.Path = path
		if c.MaxAge > 0 {
			copy.Expires = time.Now().Add(time.Duration(c.MaxAge) * time.Second)
			copy.MaxAge = 0
		}
		j.cookies[key] = &copy
		j.revision++
	}
}
func (j *accountJar) snapshot() ([]*http.Cookie, uint64) {
	j.mu.Lock()
	defer j.mu.Unlock()
	keys := make([]string, 0, len(j.cookies))
	for key := range j.cookies {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	cookies := make([]*http.Cookie, 0, len(keys))
	for _, key := range keys {
		c := *j.cookies[key]
		cookies = append(cookies, &c)
	}
	return cookies, j.revision
}
