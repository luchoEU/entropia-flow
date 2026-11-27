package main

import (
	"encoding/json"
	"errors"
	"sync"
	"time"
)

// Each subscriber receives every observation in order. A stalled subscriber is
// disconnected instead of silently losing a probe transition.
type miningSharedStream struct {
	mu          sync.Mutex
	subscribers map[*directPeer]chan miningSharedEvent
	owner       *directPeer
	done        chan struct{}
	previous    <-chan struct{}
}
type miningSharedEvent struct {
	reading map[string]string
	err     error
}

func (s *skillService) subscribeMining(owner *directPeer, id string) {
	s.sharedMiningMu.Lock()
	stream := s.sharedMining
	if stream == nil {
		stream = &miningSharedStream{subscribers: make(map[*directPeer]chan miningSharedEvent), done: make(chan struct{}), previous: s.sharedMiningPrevious}
		s.sharedMining = stream
		go s.runSharedMining(stream)
	}
	stream.mu.Lock()
	if _, exists := stream.subscribers[owner]; !exists {
		stream.subscribers[owner] = make(chan miningSharedEvent, 64)
	}
	stream.mu.Unlock()
	s.sharedMiningMu.Unlock()
	skillRespond(owner, id, map[string]bool{"ok": true}, nil)
}

func (s *skillService) unsubscribeMining(owner *directPeer) {
	s.sharedMiningMu.Lock()
	stream := s.sharedMining
	if stream != nil {
		stream.mu.Lock()
		delete(stream.subscribers, owner)
		empty := len(stream.subscribers) == 0
		if empty && stream.owner != nil {
			stream.owner.stop()
		}
		stream.mu.Unlock()
		if empty {
			s.sharedMining = nil
			s.sharedMiningPrevious = stream.done
		}
	}
	s.sharedMiningMu.Unlock()
}

func (s *skillService) nextMining(owner *directPeer, id string) {
	s.sharedMiningMu.Lock()
	stream := s.sharedMining
	var events chan miningSharedEvent
	if stream != nil {
		stream.mu.Lock()
		events = stream.subscribers[owner]
		stream.mu.Unlock()
	}
	s.sharedMiningMu.Unlock()
	if events == nil {
		skillRespond(owner, id, nil, errors.New("mining subscription unavailable"))
		return
	}
	select {
	case event := <-events:
		skillRespond(owner, id, event.reading, event.err)
	case <-owner.done:
	case <-stream.done:
		skillRespond(owner, id, nil, errors.New("mining observation stopped"))
	}
}

func (stream *miningSharedStream) publish(event miningSharedEvent) {
	stream.mu.Lock()
	defer stream.mu.Unlock()
	for owner, queue := range stream.subscribers {
		select {
		case queue <- event:
		default:
			owner.stop()
		}
	}
}

func (s *skillService) runSharedMining(stream *miningSharedStream) {
	defer close(stream.done)
	if stream.previous != nil {
		<-stream.previous
	}
	owner := &directPeer{queue: make(chan []byte, 8), done: make(chan struct{}), closeConn: func() {}}
	stream.mu.Lock()
	if len(stream.subscribers) == 0 {
		stream.mu.Unlock()
		owner.stop()
		return
	}
	stream.owner = owner
	stream.mu.Unlock()
	defer func() { owner.stop(); s.closeOwner(owner) }()
	request := func(action string) (map[string]string, error) {
		finished := make(chan struct{})
		go func() { defer close(finished); s.handleMining(owner, skillRPC{Action: action, RequestID: "shared"}) }()
		select {
		case raw := <-owner.queue:
			owner.mu.Lock()
			owner.queuedBytes -= len(raw)
			owner.mu.Unlock()
			var message struct {
				Data struct {
					Result json.RawMessage `json:"result"`
					Error  string          `json:"error"`
				} `json:"data"`
			}
			if err := json.Unmarshal(raw, &message); err != nil {
				return nil, err
			}
			if message.Data.Error != "" {
				return nil, errors.New(message.Data.Error)
			}
			if action == "mining-calibrate" {
				return nil, nil
			}
			var result map[string]string
			if err := json.Unmarshal(message.Data.Result, &result); err != nil {
				return nil, err
			}
			return result, nil
		case <-owner.done:
			<-finished
			return nil, errors.New("mining observation stopped")
		}
	}
	calibrated := false
	for {
		select {
		case <-owner.done:
			return
		default:
		}
		if !calibrated {
			_, err := request("mining-calibrate")
			if err != nil {
				stream.publish(miningSharedEvent{err: err})
				select {
				case <-owner.done:
					return
				case <-time.After(500 * time.Millisecond):
				}
				continue
			}
			calibrated = true
		}
		started := time.Now()
		reading, err := request("mining-read")
		stream.publish(miningSharedEvent{reading: reading, err: err})
		if err != nil {
			calibrated = false
		}
		delay := time.Until(started.Add(500 * time.Millisecond))
		if delay > 0 {
			select {
			case <-owner.done:
				return
			case <-time.After(delay):
			}
		}
	}
}
