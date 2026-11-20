package main

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestGuardAcceptsSlowOverlayAcknowledgement(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	peer := skillTestPeer()
	session := &skillVisibilitySession{peers: map[*directPeer]bool{peer: true}, acks: make(chan skillVisibilityAck, 1), changed: make(chan struct{})}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	go func() {
		time.Sleep(5100 * time.Millisecond)
		session.acks <- skillVisibilityAck{peer, "guard", true}
	}()
	// ============================================================================
	// ACT
	// ============================================================================
	err := session.wait(ctx, "guard", true)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatalf("a late guard acknowledgement was rejected: %v", err)
	}
}

func TestPersistentVisibilityHidesOtherOverlaysUntilFinish(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	scanner, other := skillTestPeer(), skillTestPeer()
	id := "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	d := &directRelay{clients: map[string]*directPeer{id: scanner}, overlays: map[*directPeer]bool{scanner: true, other: true}}
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	env := &relaySkillCapture{relay: d, ctx: context.Background(), requester: id, base: &fakeCaptureEnv{game: window, current: window}, persistent: true}
	otherPhases, scannerPhases := make(chan string, 4), make(chan string, 8)
	respond := func(peer *directPeer, phases chan string, count int) {
		go func() {
			for i := 0; i < count; i++ {
				var msg directIncoming
				_ = json.Unmarshal(<-peer.queue, &msg)
				phase := strings.TrimPrefix(msg.MessageType, "visibility-")
				phases <- phase
				d.mu.Lock()
				if d.visibility != nil {
					d.visibility.acks <- skillVisibilityAck{peer, phase, true}
				}
				d.mu.Unlock()
			}
		}()
	}
	respond(other, otherPhases, 2)
	respond(scanner, scannerPhases, 4)
	// ============================================================================
	// ACT
	// ============================================================================
	got, finish, err := env.prepare()
	if err != nil {
		t.Fatal(err)
	}
	first := env.guard(context.Background(), skillRect{10, 10, 11, 11}, func() error { return nil })
	second := env.guard(context.Background(), skillRect{30, 30, 40, 40}, func() error { return nil })
	beforeFinish := len(otherPhases)
	finishErr := finish()
	// ============================================================================
	// ASSERT
	// ============================================================================
	if got != window || first != nil || second != nil || finishErr != nil || beforeFinish != 1 || <-otherPhases != "hide" || <-otherPhases != "restore" {
		t.Fatalf("window=%+v first=%v second=%v finish=%v phasesBefore=%d", got, first, second, finishErr, beforeFinish)
	}
	for _, want := range []string{"guard", "guard-release", "guard", "guard-release"} {
		if got := <-scannerPhases; got != want {
			t.Fatalf("scanner phase=%q want=%q", got, want)
		}
	}
}

func TestMacVisibilityLeavesAllOverlaysVisible(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	scanner, other := skillTestPeer(), skillTestPeer()
	id := "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	d := &directRelay{clients: map[string]*directPeer{id: scanner}, overlays: map[*directPeer]bool{scanner: true, other: true}}
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	base := &fakeCaptureEnv{game: window, current: window}
	env := &relaySkillCapture{relay: d, ctx: context.Background(), requester: id, base: base, persistent: true, leaveVisible: true}
	// ============================================================================
	// ACT
	// ============================================================================
	_, finish, err := env.prepare()
	if err != nil {
		t.Fatal(err)
	}
	called := false
	guardErr := env.guard(context.Background(), skillRect{10, 10, 11, 11}, func() error { called = true; return nil })
	finishErr := finish()
	// ============================================================================
	// ASSERT
	// ============================================================================
	if guardErr != nil || finishErr != nil || !called || len(scanner.queue) != 0 || len(other.queue) != 0 || base.restores != 1 {
		t.Fatalf("guard=%v finish=%v called=%v scanner=%d other=%d restores=%d", guardErr, finishErr, called, len(scanner.queue), len(other.queue), base.restores)
	}
}

func TestPersistentGuardFailurePreventsActionAndRestores(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	scanner := skillTestPeer()
	id := "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	d := &directRelay{clients: map[string]*directPeer{id: scanner}, overlays: map[*directPeer]bool{scanner: true}}
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	base := &fakeCaptureEnv{game: window, current: window}
	env := &relaySkillCapture{relay: d, ctx: context.Background(), requester: id, base: base, persistent: true}
	go func() {
		for i := 0; i < 2; i++ {
			var msg directIncoming
			_ = json.Unmarshal(<-scanner.queue, &msg)
			phase := strings.TrimPrefix(msg.MessageType, "visibility-")
			d.mu.Lock()
			d.visibility.acks <- skillVisibilityAck{scanner, phase, phase != "guard"}
			d.mu.Unlock()
		}
	}()
	_, finish, err := env.prepare()
	if err != nil {
		t.Fatal(err)
	}
	called := false
	// ============================================================================
	// ACT
	// ============================================================================
	err = env.guard(context.Background(), skillRect{10, 10, 11, 11}, func() error { called = true; return nil })
	restoreErr := finish()
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || called || restoreErr != nil || base.restores != 1 {
		t.Fatalf("err=%v called=%v restore=%v count=%d", err, called, restoreErr, base.restores)
	}
}

func TestPersistentSessionStopsWhenOverlaySetChanges(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	scanner := skillTestPeer()
	id := "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	d := &directRelay{clients: map[string]*directPeer{id: scanner}, overlays: map[*directPeer]bool{scanner: true}}
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	env := &relaySkillCapture{relay: d, ctx: context.Background(), requester: id, base: &fakeCaptureEnv{game: window, current: window}, persistent: true}
	_, finish, err := env.prepare()
	if err != nil {
		t.Fatal(err)
	}
	d.mu.Lock()
	d.visibilityChangedLocked()
	d.mu.Unlock()
	called := false
	// ============================================================================
	// ACT
	// ============================================================================
	err = env.guard(context.Background(), skillRect{10, 10, 11, 11}, func() error { called = true; return nil })
	restoreErr := finish()
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || called || restoreErr != nil {
		t.Fatalf("err=%v called=%v restore=%v", err, called, restoreErr)
	}
}

func TestRelaySkillCaptureCoordinatesAllOverlays(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	one, two := skillTestPeer(), skillTestPeer()
	id := "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	d := &directRelay{clients: map[string]*directPeer{id: one}, overlays: map[*directPeer]bool{one: true, two: true}}
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	env := &relaySkillCapture{relay: d, ctx: context.Background(), requester: id, base: &fakeCaptureEnv{game: window, current: window}}
	for _, peer := range []*directPeer{one, two} {
		go func(p *directPeer) {
			for i := 0; i < 2; i++ {
				var msg directIncoming
				_ = json.Unmarshal(<-p.queue, &msg)
				d.mu.Lock()
				session := d.visibility
				if session != nil {
					phase := "hide"
					if msg.MessageType == "visibility-restore" {
						phase = "restore"
					}
					session.acks <- skillVisibilityAck{p, phase, true}
				}
				d.mu.Unlock()
			}
		}(peer)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	got, restore, err := env.prepare()
	if err == nil {
		_, err = env.inspect(got)
	}
	if restore != nil {
		if restoreErr := restore(); err == nil {
			err = restoreErr
		}
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || got != window || d.visibility != nil {
		t.Fatalf("coordination failed: %v", err)
	}
}

func TestRelaySkillCaptureRejectsOverlayChanges(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	peer := skillTestPeer()
	id := "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	d := &directRelay{clients: map[string]*directPeer{id: peer}, overlays: map[*directPeer]bool{peer: true}}
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	env := &relaySkillCapture{relay: d, ctx: context.Background(), requester: id, base: &fakeCaptureEnv{game: window, current: window}}
	go func() {
		for i := 0; i < 2; i++ {
			var msg directIncoming
			_ = json.Unmarshal(<-peer.queue, &msg)
			d.mu.Lock()
			phase := "hide"
			if msg.MessageType == "visibility-restore" {
				phase = "restore"
			}
			d.visibility.acks <- skillVisibilityAck{peer, phase, true}
			d.mu.Unlock()
		}
	}()
	// ============================================================================
	// ACT
	// ============================================================================
	_, restore, err := env.prepare()
	if err != nil {
		t.Fatal(err)
	}
	d.mu.Lock()
	d.visibilityChangedLocked()
	d.mu.Unlock()
	_, err = env.inspect(window)
	restoreErr := restore()
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || restoreErr != nil {
		t.Fatalf("expected rejection and restoration: %v %v", err, restoreErr)
	}
}
