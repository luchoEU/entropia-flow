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

func TestCatalogCheckReadsCurrentValidatedCatalog(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	dir := t.TempDir()
	path := filepath.Join(dir, "sa_dca83e717b1f64eb1410_dca83e717b1f64eb1410.neustorage")
	write := func(value string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(value), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write(`{"definitionVersion":2,"layouts":{"one":{"name":"one"}}}`)
	// ============================================================================
	// ACT
	// ============================================================================
	first := readCurrentCatalogLayout(dir, "one")
	write(`{"definitionVersion":2,"layouts":{"two":{}}}`)
	deleted := readCurrentCatalogLayout(dir, "one")
	added := readCurrentCatalogLayout(dir, "two")
	write(`{"definitionVersion":1,"layouts":{"two":{}}}`)
	old := readCurrentCatalogLayout(dir, "two")
	write(`{"definitionVersion":2,"layouts":{"two":`)
	malformed := readCurrentCatalogLayout(dir, "two")
	write(`{"definitionVersion":2,"layouts":{"one":{}},"layouts":{"two":{}}}`)
	duplicate := readCurrentCatalogLayout(dir, "one")
	write(`{"DefinitionVersion":2,"Layouts":{"two":{}}}`)
	wrongCase := readCurrentCatalogLayout(dir, "two")
	if err := os.Truncate(path, (32<<20)+1); err != nil {
		t.Fatal(err)
	}
	oversized := readCurrentCatalogLayout(dir, "two")
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !first || deleted || !added || old || malformed || duplicate || wrongCase || oversized || readCurrentCatalogLayout("", "two") {
		t.Fatalf("catalog check did not respect current validated content: %v %v %v %v %v", first, deleted, added, old, malformed)
	}
}

func TestCatalogCheckIsBoundToAuthenticatedMain(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	dir := t.TempDir()
	path := filepath.Join(dir, "sa_dca83e717b1f64eb1410_dca83e717b1f64eb1410.neustorage")
	if err := os.WriteFile(path, []byte(`{"definitionVersion":2,"layouts":{"layout":{}}}`), 0600); err != nil {
		t.Fatal(err)
	}
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64), catalogDir: dir}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	main := directConnect(t, server.URL, d.token, "main")
	defer main.Close()
	overlay := directConnect(t, server.URL, d.token, "overlay-11111111-1111-4111-8111-111111111111")
	defer overlay.Close()
	id := "22222222-2222-4222-8222-222222222222"
	request := map[string]any{"type": "catalog-check", "to": "relay", "data": map[string]any{"id": id, "layoutId": "layout"}}
	// ============================================================================
	// ACT
	// ============================================================================
	if err := overlay.WriteJSON(request); err != nil {
		t.Fatal(err)
	}
	_ = overlay.SetReadDeadline(time.Now().Add(100 * time.Millisecond))
	var denied map[string]any
	err := overlay.ReadJSON(&denied)
	if err := main.WriteJSON(request); err != nil {
		t.Fatal(err)
	}
	_ = main.SetReadDeadline(time.Now().Add(2 * time.Second))
	var response map[string]any
	if err := main.ReadJSON(&response); err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatalf("overlay received a catalog response: %v", denied)
	}
	data, ok := response["data"].(map[string]any)
	if !ok || response["type"] != "catalog-check-result" || response["from"] != "relay" || data["id"] != id || data["present"] != true {
		t.Fatalf("wrong catalog response: %v", response)
	}
}

func TestCatalogCheckDoesNotReplyToReplacementMain(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	entered, release := make(chan struct{}), make(chan struct{})
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64), catalogDir: t.TempDir(), readCatalog: func(_, _ string) bool { close(entered); <-release; return true }}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	old := directConnect(t, server.URL, d.token, "main")
	defer old.Close()
	request := map[string]any{"type": "catalog-check", "to": "relay", "data": map[string]any{"id": "22222222-2222-4222-8222-222222222222", "layoutId": "layout"}}
	if err := old.WriteJSON(request); err != nil {
		t.Fatal(err)
	}
	select {
	case <-entered:
	case <-time.After(2 * time.Second):
		t.Fatal("catalog check did not start")
	}
	// ============================================================================
	// ACT
	// ============================================================================
	replacement := directConnect(t, server.URL, d.token, "main")
	defer replacement.Close()
	close(release)
	_ = replacement.SetReadDeadline(time.Now().Add(100 * time.Millisecond))
	var response map[string]any
	err := replacement.ReadJSON(&response)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatalf("replacement received an earlier session's result: %v", response)
	}
}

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

func BenchmarkDirectRelayLargeSnapshotForward(b *testing.B) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	payload := strings.Repeat("x", 14<<20)
	raw := []byte(`{"type":"stream-snapshot","targets":["overlay-11111111-1111-4111-8111-111111111111"],"data":{"snapshot":{"payload":"` + payload + `"}}}`)
	b.SetBytes(int64(len(raw)))
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		// ============================================================================
		// ACT
		// ============================================================================
		msg, err := decodeDirectMessage(raw)
		if err != nil {
			b.Fatal(err)
		}
		msg.From = "main"
		forwarded, err := forwardDirectMessage(msg)
		// ============================================================================
		// ASSERT
		// ============================================================================
		if err != nil || len(forwarded) < len(payload) {
			b.Fatal("snapshot forwarding failed")
		}
	}
}

func BenchmarkDirectRelayLargeSnapshotValidation(b *testing.B) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	raw := []byte(`{"type":"stream-snapshot","data":{"snapshot":{"payload":"` + strings.Repeat("x", 14<<20) + `"}}}`)
	b.SetBytes(int64(len(raw)))
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		// ============================================================================
		// ACT / ASSERT
		// ============================================================================
		if !json.Valid(raw) {
			b.Fatal("invalid snapshot")
		}
	}
}

func BenchmarkDirectRelayCachedSnapshotForward(b *testing.B) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	key := "11111111-1111-4111-8111-111111111111"
	epoch := "22222222-2222-4222-8222-222222222222"
	seed := []byte(`{"epoch":"` + epoch + `","sequence":1,"unchanged":true,"snapshot":{"payload":"` + strings.Repeat("x", 14<<20) + `","__directEpoch":"` + epoch + `","__directSequence":1}}`)
	cache := newDirectSnapshotCache(key, seed)
	if cache == nil {
		b.Fatal("cache seed rejected")
	}
	b.SetBytes(int64(len(seed)))
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		// ============================================================================
		// ACT
		// ============================================================================
		forwarded, ok, err := forwardCachedDirectMessage(directIncoming{MessageType: "stream-snapshot", From: "main", Targets: []string{"overlay-11111111-1111-4111-8111-111111111111"}}, cache, key, epoch, uint64(i+2))
		// ============================================================================
		// ASSERT
		// ============================================================================
		if !ok || err != nil || len(forwarded) < len(seed) {
			b.Fatal("cached snapshot forwarding failed")
		}
	}
}

func TestDirectDecodePreservesValidatedSnapshotEnvelope(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	cases := []string{
		`{"type":"stream-snapshot","targets":["overlay-11111111-1111-4111-8111-111111111111"],"data":{"text":"escaped \" and ,\"data\": text","nested":[1,{"value":true}]}}`,
		`{"type":"stream-snapshot","targets":["overlay-11111111-1111-4111-8111-111111111111"],"data":{"value":1},"from":"forged"}`,
		`{"to":"main","type":"overlay-command","data":{"value":1}}`,
		`{"type":"stream-snapshot","targets":["overlay-11111111-1111-4111-8111-111111111111"],"data":{"broken":]}}`,
	}
	// ============================================================================
	// ACT / ASSERT
	// ============================================================================
	for _, raw := range cases {
		var expected directIncoming
		expectedErr := json.Unmarshal([]byte(raw), &expected)
		actual, err := decodeDirectMessage([]byte(raw))
		if (err == nil) != (expectedErr == nil) {
			t.Fatalf("validation mismatch for %q", raw)
		}
		if err == nil {
			want, _ := json.Marshal(expected)
			got, _ := json.Marshal(actual)
			if string(got) != string(want) {
				t.Fatalf("routing envelope changed: %s != %s", got, want)
			}
		}
	}
}

func TestDirectSnapshotCacheReconstructsCompleteSequencedSnapshots(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	key := "11111111-1111-4111-8111-111111111111"
	epoch := "22222222-2222-4222-8222-222222222222"
	seed := []byte(`{"epoch":"` + epoch + `","sequence":4,"unchanged":true,"snapshot":{"layoutData":{"value":"current"},"__directEpoch":"` + epoch + `","__directSequence":4}}`)
	// ============================================================================
	// ACT
	// ============================================================================
	cache := newDirectSnapshotCache(key, seed)
	value, ok := cache.reconstruct(key, epoch, 9)
	_, wrongKey := cache.reconstruct("33333333-3333-4333-8333-333333333333", epoch, 10)
	_, wrongEpoch := cache.reconstruct(key, "33333333-3333-4333-8333-333333333333", 10)
	invalid := newDirectSnapshotCache(key, []byte(`{"epoch":"`+epoch+`","sequence":4,"unchanged":true,"snapshot":{"__directSequence":5}}`))
	// ============================================================================
	// ASSERT
	// ============================================================================
	var result struct {
		Epoch     string         `json:"epoch"`
		Sequence  int            `json:"sequence"`
		Unchanged bool           `json:"unchanged"`
		Snapshot  map[string]any `json:"snapshot"`
	}
	if !ok || json.Unmarshal(value, &result) != nil || result.Epoch != epoch || result.Sequence != 9 || !result.Unchanged || result.Snapshot["__directSequence"] != float64(9) || result.Snapshot["__directEpoch"] != epoch {
		t.Fatalf("invalid reconstructed snapshot: %s", value)
	}
	if result.Snapshot["layoutData"].(map[string]any)["value"] != "current" || wrongKey || wrongEpoch || invalid != nil {
		t.Fatal("cache accepted a different session or invalid seed")
	}
}

func TestCachedSnapshotForwardMatchesCompleteEnvelope(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	key := "11111111-1111-4111-8111-111111111111"
	epoch := "22222222-2222-4222-8222-222222222222"
	seed := []byte(`{"epoch":"` + epoch + `","sequence":4,"unchanged":true,"snapshot":{"value":"current","__directEpoch":"` + epoch + `","__directSequence":4}}`)
	cache := newDirectSnapshotCache(key, seed)
	msg := directIncoming{MessageType: "stream-snapshot", From: "main", Targets: []string{"overlay-11111111-1111-4111-8111-111111111111"}}
	payload, _ := cache.reconstruct(key, epoch, 8)
	msg.Payload = payload
	want, err := forwardDirectMessage(msg)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	got, ok, err := forwardCachedDirectMessage(msg, cache, key, epoch, 8)
	_, wrongKey, _ := forwardCachedDirectMessage(msg, cache, "33333333-3333-4333-8333-333333333333", epoch, 8)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !ok || string(got) != string(want) || wrongKey {
		t.Fatalf("cached envelope differs from full delivery: %s", got)
	}
}

func TestDirectRelayDeliversCompleteCachedSnapshots(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64)}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	main := directConnect(t, server.URL, d.token, "main")
	id := "overlay-11111111-1111-4111-8111-111111111111"
	overlay := directConnect(t, server.URL, d.token, id)
	key := "22222222-2222-4222-8222-222222222222"
	epoch := "33333333-3333-4333-8333-333333333333"
	seed := `{"type":"stream-snapshot","targets":["` + id + `"],"cacheKey":"` + key + `","data":{"epoch":"` + epoch + `","sequence":4,"unchanged":true,"snapshot":{"value":"current","__directEpoch":"` + epoch + `","__directSequence":4}}}`
	_ = main.SetReadDeadline(time.Now().Add(2 * time.Second))
	_ = overlay.SetReadDeadline(time.Now().Add(2 * time.Second))
	// ============================================================================
	// ACT
	// ============================================================================
	if err := main.WriteMessage(websocket.TextMessage, []byte(seed)); err != nil {
		t.Fatal(err)
	}
	var initial, ready map[string]any
	if err := overlay.ReadJSON(&initial); err != nil {
		t.Fatal(err)
	}
	if err := main.ReadJSON(&ready); err != nil {
		t.Fatal(err)
	}
	if err := main.WriteJSON(map[string]any{"type": "stream-snapshot-cache", "targets": []string{id}, "data": map[string]any{"key": "44444444-4444-4444-8444-444444444444", "epoch": epoch, "sequence": 5}}); err != nil {
		t.Fatal(err)
	}
	if err := main.WriteJSON(map[string]any{"type": "stream-snapshot-cache", "targets": []string{id}, "data": map[string]any{"key": key, "epoch": epoch, "sequence": 6}}); err != nil {
		t.Fatal(err)
	}
	var repeated map[string]any
	if err := overlay.ReadJSON(&repeated); err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if ready["type"] != "snapshot-cache-ready" || ready["data"].(map[string]any)["key"] != key {
		t.Fatalf("cache was not acknowledged: %v", ready)
	}
	if repeated["type"] != "stream-snapshot" || repeated["from"] != "main" {
		t.Fatalf("wrong forwarded envelope: %v", repeated)
	}
	data := repeated["data"].(map[string]any)
	snapshot := data["snapshot"].(map[string]any)
	if data["sequence"] != float64(6) || snapshot["__directSequence"] != float64(6) || snapshot["value"] != "current" {
		t.Fatalf("cached snapshot was incomplete or out of order: %v", data)
	}
	// A replacement main must never inherit the former connection's cache.
	_ = main.Close()
	var disconnected map[string]any
	if err := overlay.ReadJSON(&disconnected); err != nil || disconnected["type"] != "main-disconnected" {
		t.Fatalf("missing disconnect: %v", err)
	}
	replacement := directConnect(t, server.URL, d.token, "main")
	var available map[string]any
	if err := overlay.ReadJSON(&available); err != nil || available["type"] != "main-available" {
		t.Fatalf("missing replacement: %v", err)
	}
	if err := replacement.WriteJSON(map[string]any{"type": "stream-snapshot-cache", "targets": []string{id}, "data": map[string]any{"key": key, "epoch": epoch, "sequence": 7}}); err != nil {
		t.Fatal(err)
	}
	if err := replacement.WriteJSON(map[string]any{"type": "marker", "to": id, "data": map[string]any{"value": "new session"}}); err != nil {
		t.Fatal(err)
	}
	var afterReplacement map[string]any
	if err := overlay.ReadJSON(&afterReplacement); err != nil || afterReplacement["type"] != "marker" {
		t.Fatalf("replacement received a stale snapshot: %v %v", afterReplacement, err)
	}
}

func TestControlConnectionIsBoundToMainAndRestrictedToInitialization(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64)}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	main, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer main.Close()
	if err := main.WriteJSON(map[string]string{"type": "auth", "token": d.token, "clientId": "main"}); err != nil {
		t.Fatal(err)
	}
	var mainAck map[string]string
	if err := main.ReadJSON(&mainAck); err != nil {
		t.Fatal(err)
	}
	key := mainAck["controlKey"]
	if len(key) != 64 {
		t.Fatal("main did not receive a control key")
	}
	id := "overlay-11111111-1111-4111-8111-111111111111"
	overlay := directConnect(t, server.URL, d.token, id)
	control, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer control.Close()
	if err := control.WriteJSON(map[string]string{"type": "auth", "token": d.token, "clientId": "main-control", "controlKey": key}); err != nil {
		t.Fatal(err)
	}
	var controlAck map[string]string
	if err := control.ReadJSON(&controlAck); err != nil || controlAck["clientId"] != "main-control" {
		t.Fatalf("control authentication failed: %v", err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	if err := control.WriteJSON(map[string]any{"type": "stream-snapshot", "to": id, "data": "forbidden"}); err != nil {
		t.Fatal(err)
	}
	if err := control.WriteJSON(map[string]any{"type": "overlay-initialization-offer", "to": id, "data": map[string]string{"value": "allowed"}}); err != nil {
		t.Fatal(err)
	}
	_ = overlay.SetReadDeadline(time.Now().Add(time.Second))
	var received directIncoming
	if err := overlay.ReadJSON(&received); err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if received.MessageType != "overlay-initialization-offer" || received.From != "main" {
		t.Fatalf("unexpected forwarded message: %+v", received)
	}
}

func TestControlConnectionIsRevokedWhenMainIsReplaced(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64)}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	main, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer main.Close()
	_ = main.WriteJSON(map[string]string{"type": "auth", "token": d.token, "clientId": "main"})
	var ack map[string]string
	if err := main.ReadJSON(&ack); err != nil {
		t.Fatal(err)
	}
	control, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer control.Close()
	_ = control.WriteJSON(map[string]string{"type": "auth", "token": d.token, "clientId": "main-control", "controlKey": ack["controlKey"]})
	var controlAck map[string]string
	if err := control.ReadJSON(&controlAck); err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	replacement := directConnect(t, server.URL, d.token, "main")
	_ = control.SetReadDeadline(time.Now().Add(time.Second))
	_, _, closed := control.ReadMessage()
	stale, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer stale.Close()
	_ = stale.WriteJSON(map[string]string{"type": "auth", "token": d.token, "clientId": "main-control", "controlKey": ack["controlKey"]})
	_ = stale.SetReadDeadline(time.Now().Add(time.Second))
	_, _, rejected := stale.ReadMessage()
	// ============================================================================
	// ASSERT
	// ============================================================================
	if closed == nil || rejected == nil || replacement == nil {
		t.Fatal("old control session was not revoked")
	}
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

func TestDirectRelayKeepsConnectionForSnapshotLargerThan16MiB(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64)}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	main := directConnect(t, server.URL, d.token, "main")
	id := "overlay-11111111-1111-4111-8111-111111111111"
	overlay := directConnect(t, server.URL, d.token, id)
	_ = overlay.SetReadDeadline(time.Now().Add(10 * time.Second))
	payload := strings.Repeat("x", 17<<20)
	// ============================================================================
	// ACT
	// ============================================================================
	if err := main.WriteJSON(map[string]any{"type": "stream-snapshot", "targets": []string{id}, "data": map[string]string{"payload": payload}}); err != nil {
		t.Fatal(err)
	}
	var snapshot map[string]any
	if err := overlay.ReadJSON(&snapshot); err != nil {
		t.Fatal(err)
	}
	if err := main.WriteJSON(map[string]any{"type": "marker", "to": id, "data": map[string]bool{"ok": true}}); err != nil {
		t.Fatal(err)
	}
	var marker map[string]any
	if err := overlay.ReadJSON(&marker); err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if snapshot["type"] != "stream-snapshot" || len(snapshot["data"].(map[string]any)["payload"].(string)) != len(payload) || marker["type"] != "marker" {
		t.Fatal("large snapshot or subsequent message was not delivered")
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

func TestDirectPeerCoalescesQueuedSnapshotsWithoutCrossingCommands(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	peer := newDirectPeer(nil)
	peer.closeConn = func() {}
	started, release := make(chan struct{}), make(chan struct{})
	written := make(chan string, 4)
	peer.write = func(data []byte) error {
		if string(data) == "in-flight" {
			close(started)
			<-release
		}
		written <- string(data)
		return nil
	}
	go peer.run()
	defer peer.stop()
	peer.enqueue([]byte("in-flight"))
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("write did not start")
	}
	// ============================================================================
	// ACT
	// ============================================================================
	peer.enqueueSnapshot([]byte("snapshot-1"))
	peer.enqueueSnapshot([]byte("snapshot-2"))
	peer.enqueue([]byte("command"))
	peer.enqueueSnapshot([]byte("snapshot-3"))
	peer.enqueueSnapshot([]byte("snapshot-4"))
	close(release)
	// ============================================================================
	// ASSERT
	// ============================================================================
	for _, want := range []string{"in-flight", "snapshot-2", "command", "snapshot-4"} {
		select {
		case got := <-written:
			if got != want {
				t.Fatalf("got %q, want %q", got, want)
			}
		case <-time.After(time.Second):
			t.Fatalf("timed out waiting for %q", want)
		}
	}
}

func TestDirectPeerBoundsSnapshotBacklog(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	peer := newDirectPeer(nil)
	peer.closeConn = func() {}
	snapshot := make([]byte, 14<<20)
	// ============================================================================
	// ACT
	// ============================================================================
	peer.enqueueSnapshot(snapshot)
	peer.enqueueSnapshot(snapshot)
	peer.enqueueSnapshot(snapshot)
	// ============================================================================
	// ASSERT
	// ============================================================================
	select {
	case <-peer.done:
		t.Fatal("repeated snapshots disconnected the peer")
	default:
	}
	if peer.queuedBytes != len(snapshot) || len(peer.queue) != 1 {
		t.Fatalf("unexpected backlog: %d bytes, %d frames", peer.queuedBytes, len(peer.queue))
	}
	peer.stop()
}

func TestDirectPeerRejectsOversizedSnapshotBacklog(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	peer := newDirectPeer(nil)
	peer.closeConn = func() {}
	tooLarge := make([]byte, directMaxQueuedBytes+1)
	// ============================================================================
	// ACT
	// ============================================================================
	peer.enqueueSnapshot(tooLarge)
	// ============================================================================
	// ASSERT
	// ============================================================================
	select {
	case <-peer.done:
	case <-time.After(time.Second):
		t.Fatal("oversized snapshot did not disconnect the peer")
	}
}

func TestDirectPeerPrioritizesInitializationBehindInFlightWrite(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	peer := newDirectPeer(nil)
	peer.closeConn = func() {}
	started := make(chan struct{})
	release := make(chan struct{})
	written := make(chan string, 5)
	peer.write = func(data []byte) error {
		if string(data) == "in-flight" {
			close(started)
			<-release
		}
		written <- string(data)
		return nil
	}
	go peer.run()
	defer peer.stop()
	peer.enqueue([]byte("in-flight"))
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("in-flight write did not start")
	}
	peer.enqueue([]byte("snapshot-1"))
	peer.enqueue([]byte("snapshot-2"))
	peer.enqueuePriority([]byte("offer"))
	peer.enqueuePriority([]byte("settled"))

	// ============================================================================
	// ACT
	// ============================================================================
	close(release)

	// ============================================================================
	// ASSERT
	// ============================================================================
	for _, want := range []string{"in-flight", "offer", "settled", "snapshot-1", "snapshot-2"} {
		select {
		case got := <-written:
			if got != want {
				t.Fatalf("got %q, want %q", got, want)
			}
		case <-time.After(time.Second):
			t.Fatalf("timed out waiting for %q", want)
		}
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
