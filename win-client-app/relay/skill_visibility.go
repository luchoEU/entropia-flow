package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"time"
)

type skillVisibilityAck struct {
	peer  *directPeer
	phase string
	ok    bool
}
type skillVisibilitySession struct {
	id      string
	peers   map[*directPeer]bool
	acks    chan skillVisibilityAck
	changed chan struct{}
	invalid bool
}

type relaySkillCapture struct {
	relay     *directRelay
	ctx       context.Context
	requester string
	base      skillCaptureEnvironment
	session   *skillVisibilitySession
}

func (d *directRelay) visibilityChangedLocked() {
	if d.visibility != nil && !d.visibility.invalid {
		d.visibility.invalid = true
		close(d.visibility.changed)
	}
}
func (d *directRelay) visibilityMessageLocked(s *skillVisibilitySession, phase string) {
	msg, _ := json.Marshal(directMessage{MessageType: "visibility-" + phase, From: "relay", Payload: map[string]string{"id": s.id}})
	for peer := range s.peers {
		peer.enqueue(msg)
	}
}
func (s *skillVisibilitySession) wait(ctx context.Context, phase string, watchChanges bool) error {
	pending := make(map[*directPeer]bool, len(s.peers))
	for peer := range s.peers {
		pending[peer] = true
	}
	timer := time.NewTimer(5 * time.Second)
	defer timer.Stop()
	changed := s.changed
	for len(pending) > 0 {
		select {
		case ack := <-s.acks:
			if ack.phase != phase || !pending[ack.peer] {
				continue
			}
			delete(pending, ack.peer)
			if !ack.ok {
				return fmt.Errorf("an overlay could not %s", phase)
			}
		case <-changed:
			if watchChanges {
				return fmt.Errorf("an overlay connected or disconnected during capture")
			}
			watchChanges = false
			// A closed change channel must not prevent acknowledgements from being processed.
			changed = nil
		case <-ctx.Done():
			return ctx.Err()
		case <-timer.C:
			return fmt.Errorf("timed out waiting for overlays to %s", phase)
		}
	}
	return nil
}
func (c *relaySkillCapture) prepare() (skillWindow, func() error, error) {
	skillProgress(c.ctx, "Locating game window")
	window, baseRestore, err := c.base.prepare()
	if err != nil {
		return window, nil, err
	}
	d := c.relay
	token := make([]byte, 16)
	if _, err = rand.Read(token); err != nil {
		_ = baseRestore()
		return window, nil, err
	}
	s := &skillVisibilitySession{id: hex.EncodeToString(token), peers: make(map[*directPeer]bool), acks: make(chan skillVisibilityAck, 2048), changed: make(chan struct{})}
	d.mu.Lock()
	requester := d.clients[c.requester]
	if d.visibility != nil || requester == nil || !d.overlays[requester] {
		d.mu.Unlock()
		_ = baseRestore()
		return window, nil, fmt.Errorf("the Skill Scanner overlay is not connected to the relay")
	}
	for peer := range d.overlays {
		s.peers[peer] = true
	}
	d.visibility = s
	c.session = s
	skillProgress(c.ctx, "Hiding overlays")
	d.visibilityMessageLocked(s, "hide")
	d.mu.Unlock()
	restore := func() error {
		d.mu.Lock()
		skillProgress(c.ctx, "Restoring overlays")
		d.visibilityMessageLocked(s, "restore")
		d.mu.Unlock()
		restoreCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		restoreErr := s.wait(restoreCtx, "restore", false)
		d.mu.Lock()
		if d.visibility == s {
			d.visibility = nil
		}
		d.mu.Unlock()
		if err := baseRestore(); err != nil && restoreErr == nil {
			restoreErr = err
		}
		return restoreErr
	}
	if err := s.wait(c.ctx, "hide", true); err != nil {
		if restoreErr := restore(); restoreErr != nil {
			return window, nil, fmt.Errorf("%v; could not restore overlays: %w", err, restoreErr)
		}
		return window, nil, err
	}
	return window, restore, nil
}
func (c *relaySkillCapture) inspect(window skillWindow) (skillWindow, error) {
	c.relay.mu.Lock()
	invalid := c.session == nil || c.session.invalid
	c.relay.mu.Unlock()
	if invalid {
		return skillWindow{}, fmt.Errorf("overlay connections changed during capture")
	}
	return c.base.inspect(window)
}
