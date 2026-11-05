package main

import (
	"github.com/gorilla/websocket"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestConcurrentRelayWrites(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	s := NewServer(&ConfigService{})
	server := httptest.NewServer(http.HandlerFunc(s.handleWebSocket))
	defer server.Close()
	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err = conn.WriteJSON(RelayMessage{MessageType: "identify", From: "test"}); err != nil {
		t.Fatal(err)
	}
	if _, _, err = conn.ReadMessage(); err != nil {
		t.Fatal(err)
	}
	const count = 100
	received := make(chan error, 1)
	go func() {
		for i := 0; i < count; i++ {
			if _, _, err := conn.ReadMessage(); err != nil {
				received <- err
				return
			}
		}
		received <- nil
	}()
	failures := make(chan interface{}, count)
	var group sync.WaitGroup
	// ============================================================================
	// ACT
	// ============================================================================
	for i := 0; i < count; i++ {
		group.Add(1)
		go func(i int) {
			defer group.Done()
			defer func() {
				if v := recover(); v != nil {
					failures <- v
				}
			}()
			target := "test"
			if i%2 == 0 {
				target = "*ALL"
			}
			s.router.RouteMessage(RelayMessage{MessageType: "test", To: target, Payload: strings.Repeat("x", 4096)})
		}(i)
	}
	group.Wait()
	// ============================================================================
	// ASSERT
	// ============================================================================
	if len(failures) > 0 {
		t.Fatalf("concurrent writes panicked: %v", <-failures)
	}
	select {
	case err := <-received:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("messages were lost")
	}
}

func TestWatcherReportsUnexpectedExitAndRestarts(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := filepath.Join(t.TempDir(), "chat.log")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	s := NewServer(&ConfigService{config: AppConfig{LogWatcherPath: path}})
	lw := &LogWatcher{server: s}
	lw.start()
	lw.mutex.Lock()
	old := lw.watcher
	lw.mutex.Unlock()
	if old == nil {
		t.Fatal("watcher did not start")
	}
	// ============================================================================
	// ACT
	// ============================================================================
	old.Close()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		lw.mutex.Lock()
		stopped := lw.watcher == nil
		lw.mutex.Unlock()
		if stopped {
			break
		}
		time.Sleep(time.Millisecond)
	}
	lw.mutex.Lock()
	stopped, message := lw.watcher == nil, lw.lastErrorMsg
	lw.mutex.Unlock()
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !stopped || message == "" {
		t.Fatal("unexpected exit must clear the watcher and report an error")
	}
	lw.start()
	lw.mutex.Lock()
	restarted := lw.watcher != nil
	lw.mutex.Unlock()
	if !restarted {
		t.Fatal("watcher did not restart")
	}
	lw.stop()
}

func TestReplacedConnectionRemainsRegistered(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	s := NewServer(&ConfigService{})
	server := httptest.NewServer(http.HandlerFunc(s.handleWebSocket))
	defer server.Close()
	url := "ws" + strings.TrimPrefix(server.URL, "http")
	first, _, err := websocket.DefaultDialer.Dial(url, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer first.Close()
	if err = first.WriteJSON(RelayMessage{MessageType: "identify", From: "test"}); err != nil {
		t.Fatal(err)
	}
	if _, _, err = first.ReadMessage(); err != nil {
		t.Fatal(err)
	}
	second, _, err := websocket.DefaultDialer.Dial(url, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer second.Close()
	// ============================================================================
	// ACT
	// ============================================================================
	if err = second.WriteJSON(RelayMessage{MessageType: "identify", From: "test"}); err != nil {
		t.Fatal(err)
	}
	if _, _, err = second.ReadMessage(); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		s.mutex.Lock()
		client := s.clients["test"]
		s.mutex.Unlock()
		if client == nil {
			t.Fatal("old connection removed replacement")
		}
		time.Sleep(time.Millisecond)
	}
	s.router.RouteMessage(RelayMessage{MessageType: "test", To: "test"})
	// ============================================================================
	// ASSERT
	// ============================================================================
	second.SetReadDeadline(time.Now().Add(time.Second))
	for {
		var msg RelayMessage
		if err = second.ReadJSON(&msg); err != nil {
			t.Fatal(err)
		}
		if msg.MessageType == "test" {
			break
		}
	}
}

func TestStoppedWatcherDoesNotCloseReplacement(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := filepath.Join(t.TempDir(), "chat.log")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	lw := &LogWatcher{server: NewServer(&ConfigService{config: AppConfig{LogWatcherPath: path}})}
	lw.start()
	// ============================================================================
	// ACT
	// ============================================================================
	for i := 0; i < 30; i++ {
		lw._stop(false)
		lw.start()
	}
	time.Sleep(50 * time.Millisecond)
	lw.mutex.Lock()
	active, failure := lw.watcher != nil, lw.lastErrorMsg
	lw.mutex.Unlock()
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !active || failure != "" {
		t.Fatalf("replacement watcher failed: %s", failure)
	}
	lw.stop()
}
