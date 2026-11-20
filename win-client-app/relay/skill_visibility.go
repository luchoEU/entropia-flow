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
	relay        *directRelay
	ctx          context.Context
	requester    string
	base         skillCaptureEnvironment
	session      *skillVisibilitySession
	persistent   bool
	leaveVisible bool
	scanner      *directPeer
}

func (c *relaySkillCapture) activate(window skillWindow) error {
	if activator, ok := c.base.(interface{ activate(skillWindow) error }); ok {
		return activator.activate(window)
	}
	return nil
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
	return s.waitPeers(ctx, phase, watchChanges, s.peers)
}
func (s *skillVisibilitySession) waitPeers(ctx context.Context, phase string, watchChanges bool, peers map[*directPeer]bool) error {
	pending := make(map[*directPeer]bool, len(peers))
	for peer := range peers {
		pending[peer] = true
	}
	timeout := 5 * time.Second
	if phase == "guard" {
		timeout = 15 * time.Second
	}
	timer := time.NewTimer(timeout)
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
	c.scanner = requester
	for peer := range d.overlays {
		if !c.leaveVisible && (!c.persistent || peer != requester) {
			s.peers[peer] = true
		}
	}
	d.visibility = s
	c.session = s
	if !c.leaveVisible {
		skillProgress(c.ctx, "Hiding overlays")
	}
	d.visibilityMessageLocked(s, "hide")
	d.mu.Unlock()
	renewStop := make(chan struct{})
	if c.persistent {
		go func() {
			ticker := time.NewTicker(5 * time.Second)
			defer ticker.Stop()
			for {
				select {
				case <-renewStop:
					return
				case <-s.changed:
					return
				case <-ticker.C:
					d.mu.Lock()
					if d.visibility == s {
						d.visibilityMessageLocked(s, "renew")
					}
					d.mu.Unlock()
				}
			}
		}()
	}
	restore := func() error {
		close(renewStop)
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

func (c *relaySkillCapture) guard(ctx context.Context, region skillRect, action func() error) (err error) {
	if !c.persistent || c.session == nil || c.scanner == nil || !region.valid() {
		return fmt.Errorf("visibility session is unavailable")
	}
	s, d := c.session, c.relay
	peers := map[*directPeer]bool{c.scanner: true}
	send := func(phase string) {
		data, _ := json.Marshal(directMessage{MessageType: "visibility-" + phase, From: "relay", Payload: map[string]interface{}{"id": s.id, "region": region}})
		c.scanner.enqueue(data)
	}
	d.mu.Lock()
	if d.visibility != s || s.invalid {
		d.mu.Unlock()
		return fmt.Errorf("overlay connections changed during scan")
	}
	if c.leaveVisible {
		d.mu.Unlock()
		return action()
	}
	send("guard")
	d.mu.Unlock()
	defer func() {
		d.mu.Lock()
		send("guard-release")
		d.mu.Unlock()
		restoreCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if restoreErr := s.waitPeers(restoreCtx, "guard-release", false, peers); restoreErr != nil {
			if err != nil {
				err = fmt.Errorf("%v; could not restore scanner overlay: %w", err, restoreErr)
			} else {
				err = fmt.Errorf("could not restore scanner overlay: %w", restoreErr)
			}
		}
	}()
	if err = s.waitPeers(ctx, "guard", true, peers); err != nil {
		return err
	}
	return action()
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
