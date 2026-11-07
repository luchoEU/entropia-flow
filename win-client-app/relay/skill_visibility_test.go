package main

import (
	"context"
	"encoding/json"
	"testing"
)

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
