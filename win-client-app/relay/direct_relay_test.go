package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func directConnect(t *testing.T, url, token, id string) *websocket.Conn {
	t.Helper()
	c, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(url, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := c.WriteJSON(map[string]string{"type": "auth", "token": token, "clientId": id}); err != nil {
		t.Fatal(err)
	}
	var ack map[string]any
	if err := c.ReadJSON(&ack); err != nil || ack["type"] != "authenticated" {
		t.Fatalf("authentication failed: %v", err)
	}
	t.Cleanup(func() { _ = c.Close() })
	return c
}

func TestDirectRelayAuthenticatesAndBindsSender(t *testing.T) {
	// ARRANGE
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64)}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	main := directConnect(t, server.URL, d.token, "main")
	id := "overlay-11111111-1111-4111-8111-111111111111"
	overlay := directConnect(t, server.URL, d.token, id)
	// ACT
	if err := overlay.WriteJSON(map[string]any{"type": "command", "to": "main", "from": "forged", "data": map[string]int{"value": 1}}); err != nil {
		t.Fatal(err)
	}
	_ = main.SetReadDeadline(time.Now().Add(time.Second))
	var msg RelayMessage
	if err := main.ReadJSON(&msg); err != nil {
		t.Fatal(err)
	}
	// ASSERT
	if msg.From != id || msg.To != "main" || msg.MessageType != "command" {
		t.Fatalf("unexpected envelope: %+v", msg)
	}
}

func TestDirectRelayRoutesSaveRequestAndAcknowledgement(t *testing.T) {
	// ARRANGE
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64)}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	main := directConnect(t, server.URL, d.token, "main")
	id := "overlay-11111111-1111-4111-8111-111111111111"
	overlay := directConnect(t, server.URL, d.token, id)
	token := "22222222-2222-4222-8222-222222222222"
	// ACT
	if err := main.WriteJSON(map[string]any{"type": "overlay-save-request", "to": "*overlays", "data": map[string]any{"token": token, "pids": []string{"11"}}}); err != nil {
		t.Fatal(err)
	}
	_ = overlay.SetReadDeadline(time.Now().Add(time.Second))
	var request map[string]any
	if err := overlay.ReadJSON(&request); err != nil {
		t.Fatal(err)
	}
	if err := overlay.WriteJSON(map[string]any{"type": "overlay-save-ack", "to": "main", "data": map[string]string{"token": token, "pid": "11"}}); err != nil {
		t.Fatal(err)
	}
	_ = main.SetReadDeadline(time.Now().Add(time.Second))
	var ack map[string]any
	if err := main.ReadJSON(&ack); err != nil {
		t.Fatal(err)
	}
	// ASSERT
	if request["type"] != "overlay-save-request" || request["from"] != "main" || ack["type"] != "overlay-save-ack" || ack["from"] != id {
		t.Fatalf("unexpected save messages: %v, %v", request, ack)
	}
}

func TestDirectRelayReportsCorrelatedSnapshotTiming(t *testing.T) {
	// ARRANGE
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64)}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	main := directConnect(t, server.URL, d.token, "main")
	id := "overlay-11111111-1111-4111-8111-111111111111"
	overlay := directConnect(t, server.URL, d.token, id)
	trace := "22222222-2222-4222-8222-222222222222"
	// ACT
	if err := main.WriteJSON(map[string]any{"type": "stream-snapshot", "targets": []string{id}, "data": map[string]any{"private": "item"}, "diagnostics": map[string]string{"id": trace}}); err != nil {
		t.Fatal(err)
	}
	_ = overlay.SetReadDeadline(time.Now().Add(time.Second))
	var snapshot, timing map[string]any
	if err := overlay.ReadJSON(&snapshot); err != nil {
		t.Fatal(err)
	}
	if err := overlay.ReadJSON(&timing); err != nil {
		t.Fatal(err)
	}
	// ASSERT
	if snapshot["type"] != "stream-snapshot" || timing["type"] != "direct-update-timing" || timing["from"] != "relay" {
		t.Fatalf("unexpected messages: %v, %v", snapshot, timing)
	}
	detail, ok := timing["data"].(map[string]any)
	if !ok || detail["id"] != trace || detail["bytes"].(float64) <= 0 || detail["receivedAt"] == nil || detail["forwardedAt"] == nil {
		t.Fatalf("missing timing: %v", timing)
	}
	encoded, _ := json.Marshal(timing)
	if strings.Contains(string(encoded), "item") {
		t.Fatal("timing exposed snapshot contents")
	}
}

func TestDirectRelayPreservesRawSnapshotPayloadForMultipleTargets(t *testing.T) {
	// ARRANGE
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64)}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	main := directConnect(t, server.URL, d.token, "main")
	firstID := "overlay-11111111-1111-4111-8111-111111111111"
	secondID := "overlay-22222222-2222-4222-8222-222222222222"
	first := directConnect(t, server.URL, d.token, firstID)
	second := directConnect(t, server.URL, d.token, secondID)
	payload := `{"integer":9007199254740993, "text":"<tag>\u00e9", "items":[true, null, 1.00], "bulk":"` + strings.Repeat("abcdef", 175000) + `"}`
	wire := `{"type":"stream-snapshot","targets":["` + firstID + `","` + secondID + `"],"data":` + payload + `}`
	// ACT
	if err := main.WriteMessage(websocket.TextMessage, []byte(wire)); err != nil {
		t.Fatal(err)
	}
	var frames [2]struct {
		From string          `json:"from"`
		Data json.RawMessage `json:"data"`
	}
	for index, peer := range []*websocket.Conn{first, second} {
		_ = peer.SetReadDeadline(time.Now().Add(5 * time.Second))
		if err := peer.ReadJSON(&frames[index]); err != nil {
			t.Fatal(err)
		}
	}
	// ASSERT
	for _, frame := range frames {
		if frame.From != "main" || string(frame.Data) != payload {
			t.Fatal("large payload or authenticated sender changed")
		}
	}
}

func TestDirectRelayRejectsInvalidAuthentication(t *testing.T) {
	// ARRANGE
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64)}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	c, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	// ACT
	_ = c.WriteJSON(map[string]string{"type": "auth", "token": "wrong", "clientId": "main"})
	_ = c.SetReadDeadline(time.Now().Add(time.Second))
	_, _, err = c.ReadMessage()
	// ASSERT
	if err == nil {
		t.Fatal("unauthenticated client was accepted")
	}
}

func TestDirectRelayBroadcastsOnlyToAuthenticatedOverlays(t *testing.T) {
	// ARRANGE
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64)}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	main := directConnect(t, server.URL, d.token, "main")
	one := directConnect(t, server.URL, d.token, "overlay-11111111-1111-4111-8111-111111111111")
	two := directConnect(t, server.URL, d.token, "overlay-22222222-2222-4222-8222-222222222222")
	// ACT
	if err := main.WriteJSON(map[string]any{"type": "snapshot", "to": "*overlays", "data": map[string]int{"sequence": 1}}); err != nil {
		t.Fatal(err)
	}
	var first, second RelayMessage
	_ = one.SetReadDeadline(time.Now().Add(time.Second))
	_ = two.SetReadDeadline(time.Now().Add(time.Second))
	if err := one.ReadJSON(&first); err != nil {
		t.Fatal(err)
	}
	if err := two.ReadJSON(&second); err != nil {
		t.Fatal(err)
	}
	// ASSERT
	if first.From != "main" || second.From != "main" || first.MessageType != "snapshot" || second.MessageType != "snapshot" {
		t.Fatal("broadcast was not delivered to both overlays")
	}
}

func TestDirectRelayRejectsOverlayBroadcast(t *testing.T) {
	// ARRANGE
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64)}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	main := directConnect(t, server.URL, d.token, "main")
	one := directConnect(t, server.URL, d.token, "overlay-11111111-1111-4111-8111-111111111111")
	id := "overlay-22222222-2222-4222-8222-222222222222"
	two := directConnect(t, server.URL, d.token, id)
	// ACT
	_ = one.WriteJSON(map[string]any{"type": "forged", "to": "*overlays"})
	_ = one.WriteJSON(map[string]any{"type": "barrier", "to": "main"})
	_ = main.SetReadDeadline(time.Now().Add(time.Second))
	var barrier RelayMessage
	if err := main.ReadJSON(&barrier); err != nil || barrier.MessageType != "barrier" {
		t.Fatalf("barrier failed: %v", err)
	}
	_ = main.WriteJSON(map[string]any{"type": "sentinel", "to": id})
	var msg RelayMessage
	_ = two.SetReadDeadline(time.Now().Add(time.Second))
	if err := two.ReadJSON(&msg); err != nil {
		t.Fatal(err)
	}
	// ASSERT
	if msg.MessageType != "sentinel" || msg.From != "main" {
		t.Fatalf("received unauthorized broadcast: %+v", msg)
	}
}

func TestDirectRelayTargetsMultipleOverlaysOnce(t *testing.T) {
	// ARRANGE
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64)}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	main := directConnect(t, server.URL, d.token, "main")
	id1, id2 := "overlay-11111111-1111-4111-8111-111111111111", "overlay-22222222-2222-4222-8222-222222222222"
	one := directConnect(t, server.URL, d.token, id1)
	two := directConnect(t, server.URL, d.token, id2)
	// ACT
	_ = main.WriteJSON(map[string]any{"type": "multi", "targets": []string{id1, id1, id2}, "data": 1})
	_ = main.WriteJSON(map[string]any{"type": "sentinel", "to": id1})
	_ = one.SetReadDeadline(time.Now().Add(time.Second))
	_ = two.SetReadDeadline(time.Now().Add(time.Second))
	var first, second, third directMessage
	if err := one.ReadJSON(&first); err != nil {
		t.Fatal(err)
	}
	if err := two.ReadJSON(&second); err != nil {
		t.Fatal(err)
	}
	if err := one.ReadJSON(&third); err != nil {
		t.Fatal(err)
	}
	// ASSERT
	if first.MessageType != "multi" || second.MessageType != "multi" || third.MessageType != "sentinel" {
		t.Fatal("multi-target delivery duplicated or missed a message")
	}
}

func TestDirectRelaySlowOverlayDoesNotBlockOtherRecipients(t *testing.T) {
	// ARRANGE
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64)}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	main := directConnect(t, server.URL, d.token, "main")
	slowID := "overlay-11111111-1111-4111-8111-111111111111"
	slowConn := directConnect(t, server.URL, d.token, slowID)
	fast := directConnect(t, server.URL, d.token, "overlay-22222222-2222-4222-8222-222222222222")
	_ = main.SetReadDeadline(time.Now().Add(time.Second))
	_ = slowConn.WriteJSON(map[string]any{"type": "slow-ready", "to": "main"})
	_ = fast.WriteJSON(map[string]any{"type": "fast-ready", "to": "main"})
	var ready1, ready2 directMessage
	if err := main.ReadJSON(&ready1); err != nil {
		t.Fatal(err)
	}
	if err := main.ReadJSON(&ready2); err != nil {
		t.Fatal(err)
	}
	started := make(chan struct{})
	release := make(chan struct{})
	defer close(release)
	var signal sync.Once
	d.mu.Lock()
	slow := d.clients[slowID]
	slow.write = func([]byte) error { signal.Do(func() { close(started) }); <-release; return nil }
	d.mu.Unlock()
	// ACT
	if err := main.WriteJSON(map[string]any{"type": "snapshot", "to": "*overlays", "data": 1}); err != nil {
		t.Fatal(err)
	}
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("slow recipient did not start")
	}
	_ = fast.SetReadDeadline(time.Now().Add(time.Second))
	var received directMessage
	if err := fast.ReadJSON(&received); err != nil {
		t.Fatal(err)
	}
	// ASSERT
	if received.MessageType != "snapshot" || received.From != "main" {
		t.Fatal("fast recipient did not receive broadcast")
	}
}

func TestDirectRelayDisconnectsSlowPeerWhenQueueIsFull(t *testing.T) {
	// ARRANGE
	closed := make(chan struct{})
	peer := &directPeer{queue: make(chan []byte, 1), done: make(chan struct{}), closeConn: func() { close(closed) }}
	// ACT
	peer.enqueue([]byte("first"))
	peer.enqueue([]byte("second"))
	// ASSERT
	select {
	case <-peer.done:
	case <-time.After(time.Second):
		t.Fatal("full queue did not disconnect peer")
	}
	select {
	case <-closed:
	case <-time.After(time.Second):
		t.Fatal("full queue did not close connection")
	}
}

func TestDirectRelayNotifiesOverlaysWhenMainReconnects(t *testing.T) {
	// ARRANGE
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64)}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	overlay := directConnect(t, server.URL, d.token, "overlay-11111111-1111-4111-8111-111111111111")
	_ = overlay.SetReadDeadline(time.Now().Add(2 * time.Second))
	// ACT
	main := directConnect(t, server.URL, d.token, "main")
	var available, disconnected, reconnected directMessage
	if err := overlay.ReadJSON(&available); err != nil {
		t.Fatal(err)
	}
	_ = main.Close()
	if err := overlay.ReadJSON(&disconnected); err != nil {
		t.Fatal(err)
	}
	directConnect(t, server.URL, d.token, "main")
	if err := overlay.ReadJSON(&reconnected); err != nil {
		t.Fatal(err)
	}
	// ASSERT
	if available.MessageType != "main-available" || disconnected.MessageType != "main-disconnected" || reconnected.MessageType != "main-available" {
		t.Fatal("incorrect availability sequence")
	}
	if disconnected.From != "main" || disconnected.To != "*overlays" {
		t.Fatal("unexpected availability sender")
	}
}

func TestDirectRelayReplacementDoesNotSendStaleDisconnect(t *testing.T) {
	// ARRANGE
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64)}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	id := "overlay-11111111-1111-4111-8111-111111111111"
	overlay := directConnect(t, server.URL, d.token, id)
	_ = overlay.SetReadDeadline(time.Now().Add(2 * time.Second))
	directConnect(t, server.URL, d.token, "main")
	var first directMessage
	if err := overlay.ReadJSON(&first); err != nil {
		t.Fatal(err)
	}
	// ACT
	main := directConnect(t, server.URL, d.token, "main")
	var second directMessage
	if err := overlay.ReadJSON(&second); err != nil {
		t.Fatal(err)
	}
	_ = main.WriteJSON(map[string]any{"type": "sentinel", "to": id})
	var next directMessage
	if err := overlay.ReadJSON(&next); err != nil {
		t.Fatal(err)
	}
	// ASSERT
	if first.MessageType != "main-available" || second.MessageType != "main-available" || next.MessageType != "sentinel" {
		t.Fatalf("stale disconnect or incorrect sequence: %s, %s, %s", first.MessageType, second.MessageType, next.MessageType)
	}
}

func TestDirectRelayNotifiesMainOnlyWhenCurrentOverlayDisconnects(t *testing.T) {
	// ARRANGE
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64)}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	main := directConnect(t, server.URL, d.token, "main")
	_ = main.SetReadDeadline(time.Now().Add(2 * time.Second))
	id := "overlay-11111111-1111-4111-8111-111111111111"
	directConnect(t, server.URL, d.token, id)
	// ACT
	replacement := directConnect(t, server.URL, d.token, id)
	_ = replacement.WriteJSON(map[string]any{"type": "sentinel", "to": "main"})
	var first, second directMessage
	if err := main.ReadJSON(&first); err != nil {
		t.Fatal(err)
	}
	_ = replacement.Close()
	if err := main.ReadJSON(&second); err != nil {
		t.Fatal(err)
	}
	// ASSERT
	if first.MessageType != "sentinel" || second.MessageType != "overlay-disconnected" || second.From != id {
		t.Fatal("incorrect overlay disconnect notification")
	}
}

func TestDirectSecretPermissionsAndReplacement(t *testing.T) {
	// ARRANGE
	dir := t.TempDir()
	t.Setenv("ENTROPIA_FLOW_CONFIG_DIR", dir)
	d, err := newDirectRelay(16522)
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(d.path)
	if err != nil {
		t.Fatal(err)
	}
	// ACT
	value, err := os.ReadFile(d.path)
	if err != nil {
		t.Fatal(err)
	}
	if err := writeDirectSecret(d.path, []byte(strings.Repeat("b", 64))); err != nil {
		t.Fatal(err)
	}
	d.Close()
	// ASSERT
	if string(value) != d.token || len(value) != 64 {
		t.Fatal("unexpected session token")
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0600 {
		t.Fatalf("unsafe token permissions: %v", info.Mode())
	}
	if _, err := os.Stat(filepath.Join(dir, "direct-relay", "16522.token")); err != nil {
		t.Fatal("replacement token removed")
	}
}

func TestDirectRelayRejectsNonLoopback(t *testing.T) {
	// ARRANGE
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64)}
	req := httptest.NewRequest(http.MethodGet, "/overlay", nil)
	req.RemoteAddr = "192.0.2.1:1234"
	w := httptest.NewRecorder()
	// ACT
	d.handle(w, req)
	// ASSERT
	if w.Code != http.StatusForbidden {
		raw, _ := json.Marshal(w.Code)
		t.Fatalf("unexpected status: %s", raw)
	}
}
