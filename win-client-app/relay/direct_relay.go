package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// directRelay is isolated from the legacy, unauthenticated relay registry.
type directRelay struct {
	mu         sync.Mutex
	clients    map[string]*directPeer
	token      string
	path       string
	skills     *skillService
	overlays   map[*directPeer]bool
	visibility *skillVisibilitySession
}

type directMessage struct {
	MessageType string             `json:"type"`
	From        string             `json:"from"`
	To          string             `json:"to,omitempty"`
	Targets     []string           `json:"targets,omitempty"`
	Payload     interface{}        `json:"data"`
	Diagnostics *directDiagnostics `json:"diagnostics,omitempty"`
}

// Decode only the routing envelope; preserve the payload exactly as received.
type directIncoming struct {
	MessageType string             `json:"type"`
	From        string             `json:"from"`
	To          string             `json:"to,omitempty"`
	Targets     []string           `json:"targets,omitempty"`
	Payload     json.RawMessage    `json:"data"`
	Diagnostics *directDiagnostics `json:"diagnostics,omitempty"`
}

func forwardDirectMessage(msg directIncoming) ([]byte, error) {
	header, err := json.Marshal(struct {
		MessageType string             `json:"type"`
		From        string             `json:"from"`
		To          string             `json:"to,omitempty"`
		Targets     []string           `json:"targets,omitempty"`
		Diagnostics *directDiagnostics `json:"diagnostics,omitempty"`
	}{msg.MessageType, msg.From, msg.To, msg.Targets, msg.Diagnostics})
	if err != nil {
		return nil, err
	}
	payload := msg.Payload
	if len(payload) == 0 {
		payload = json.RawMessage("null")
	}
	result := make([]byte, 0, len(header)+len(payload)+8)
	result = append(result, header[:len(header)-1]...)
	result = append(result, `,"data":`...)
	result = append(result, payload...)
	return append(result, '}'), nil
}

type directDiagnostics struct {
	ID string `json:"id"`
}

var directIdentity = regexp.MustCompile(`^overlay-[a-f0-9-]{36}$`)
var directTimingID = regexp.MustCompile(`^[a-f0-9-]{36}$`)

// Each peer has its own bounded queue, so an unresponsive peer cannot stall
// unrelated recipients. Queueing happens while d.mu is held to preserve order.
type directPeer struct {
	conn        *websocket.Conn
	queue       chan []byte
	done        chan struct{}
	once        sync.Once
	mu          sync.Mutex
	queuedBytes int
	write       func([]byte) error
	closeConn   func()
}

func newDirectPeer(conn *websocket.Conn) *directPeer {
	p := &directPeer{conn: conn, queue: make(chan []byte, 32), done: make(chan struct{})}
	p.write = func(data []byte) error {
		if err := conn.SetWriteDeadline(time.Now().Add(5 * time.Second)); err != nil {
			return err
		}
		return conn.WriteMessage(websocket.TextMessage, data)
	}
	p.closeConn = func() { _ = conn.Close() }
	return p
}

func (p *directPeer) stop() { p.once.Do(func() { close(p.done); go p.closeConn() }) }

func (p *directPeer) enqueue(data []byte) {
	p.mu.Lock()
	defer p.mu.Unlock()
	select {
	case <-p.done:
		return
	default:
	}
	if p.queuedBytes+len(data) > 32<<20 {
		p.stop()
		return
	}
	select {
	case p.queue <- data:
		p.queuedBytes += len(data)
	default:
		p.stop()
	}
}

func (p *directPeer) run() {
	defer p.stop()
	for {
		select {
		case <-p.done:
			return
		case data := <-p.queue:
			p.mu.Lock()
			p.queuedBytes -= len(data)
			p.mu.Unlock()
			if p.write(data) != nil {
				return
			}
		}
	}
}

// Caller holds d.mu so main replacement cannot reorder availability events.
func (d *directRelay) notifyOverlaysLocked(kind string) {
	data, _ := json.Marshal(directMessage{MessageType: kind, From: "main", To: "*overlays"})
	for id, client := range d.clients {
		if directIdentity.MatchString(id) {
			client.enqueue(data)
		}
	}
}

func directTokenPath(port int) (string, error) {
	root := os.Getenv("ENTROPIA_FLOW_CONFIG_DIR")
	if root == "" {
		var err error
		root, err = os.UserConfigDir()
		if err != nil {
			return "", err
		}
		root = filepath.Join(root, "EntropiaFlow")
	}
	return filepath.Join(root, "direct-relay", fmt.Sprintf("%d.token", port)), nil
}

func newDirectRelay(port int) (*directRelay, error) {
	path, err := directTokenPath(port)
	if err != nil {
		return nil, err
	}
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return nil, err
	}
	token := hex.EncodeToString(secret)
	if err := writeDirectSecret(path, []byte(token)); err != nil {
		return nil, err
	}
	d := &directRelay{clients: make(map[string]*directPeer), overlays: make(map[*directPeer]bool), token: token, path: path, skills: newSkillService()}
	d.skills.autoEnvironment = func(ctx context.Context, id string) skillCaptureEnvironment {
		return &relaySkillCapture{relay: d, ctx: ctx, requester: id, base: newSkillCaptureEnvironment()}
	}
	return d, nil
}

func (d *directRelay) Close() {
	// A replacement relay may already have published a new secret.
	if existing, err := os.ReadFile(d.path); err == nil && subtle.ConstantTimeCompare(existing, []byte(d.token)) == 1 {
		_ = os.Remove(d.path)
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	for _, client := range d.clients {
		client.stop()
	}
}

func (d *directRelay) handle(w http.ResponseWriter, r *http.Request) {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil || net.ParseIP(host) == nil || !net.ParseIP(host).IsLoopback() {
		http.Error(w, "Forbidden", http.StatusForbidden)
		return
	}
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()
	conn.SetReadLimit(4096)
	_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	var auth struct {
		Type     string `json:"type"`
		Token    string `json:"token"`
		ClientID string `json:"clientId"`
	}
	if err := conn.ReadJSON(&auth); err != nil || auth.Type != "auth" || subtle.ConstantTimeCompare([]byte(auth.Token), []byte(d.token)) != 1 || (auth.ClientID != "main" && !directIdentity.MatchString(auth.ClientID)) {
		return
	}
	conn.SetReadLimit(16 << 20)
	_ = conn.SetReadDeadline(time.Time{})
	client := newDirectPeer(conn)
	ack, _ := json.Marshal(map[string]string{"type": "authenticated", "clientId": auth.ClientID})
	d.mu.Lock()
	if old := d.clients[auth.ClientID]; old != nil {
		old.stop()
	}
	d.clients[auth.ClientID] = client
	client.enqueue(ack)
	go client.run()
	if auth.ClientID == "main" {
		d.notifyOverlaysLocked("main-available")
	}
	d.mu.Unlock()
	defer func() {
		client.stop()
		if d.skills != nil {
			d.skills.closeOwner(client)
		}
		d.mu.Lock()
		if d.overlays[client] {
			delete(d.overlays, client)
			d.visibilityChangedLocked()
		}
		if d.clients[auth.ClientID] == client {
			delete(d.clients, auth.ClientID)
			if auth.ClientID == "main" {
				d.notifyOverlaysLocked("main-disconnected")
			} else if main := d.clients["main"]; main != nil {
				data, _ := json.Marshal(directMessage{MessageType: "overlay-disconnected", From: auth.ClientID, To: "main"})
				main.enqueue(data)
			}
		}
		d.mu.Unlock()
	}()
	for {
		_, raw, err := conn.ReadMessage()
		if err != nil {
			return
		}
		received := time.Now()
		var msg directIncoming
		if json.Unmarshal(raw, &msg) != nil || msg.MessageType == "" {
			continue
		}
		if auth.ClientID != "main" && msg.To == "relay" && len(msg.Targets) == 0 {
			d.mu.Lock()
			if d.clients[auth.ClientID] == client {
				switch msg.MessageType {
				case "visibility-register":
					if d.overlays == nil {
						d.overlays = make(map[*directPeer]bool)
					}
					if !d.overlays[client] {
						d.overlays[client] = true
						d.visibilityChangedLocked()
					}
				case "visibility-ack":
					var ack struct {
						ID    string `json:"id"`
						Phase string `json:"phase"`
						OK    bool   `json:"ok"`
					}
					if json.Unmarshal(msg.Payload, &ack) == nil && d.visibility != nil && ack.ID == d.visibility.id {
						if ack.Phase == "renew" {
							if !ack.OK {
								d.visibilityChangedLocked()
							}
						} else {
							select {
							case d.visibility.acks <- skillVisibilityAck{client, ack.Phase, ack.OK}:
							default:
							}
						}
					}
				}
			}
			d.mu.Unlock()
			continue
		}
		// Skill input is available only on this authenticated, sender-bound
		// channel; it must never be routed through the legacy relay.
		if auth.ClientID != "main" && msg.To == "skill-scanner" && msg.MessageType == "skill_scan_request" && len(msg.Targets) == 0 && d.skills != nil {
			var request skillRPC
			if json.Unmarshal(msg.Payload, &request) == nil {
				d.mu.Lock()
				current := d.clients[auth.ClientID] == client
				d.mu.Unlock()
				if current {
					d.skills.handle(client, request)
				}
			}
			continue
		}
		decoded := time.Now()
		if auth.ClientID == "main" {
			if len(msg.Targets) > 0 {
				if msg.To != "" || len(msg.Targets) > 1024 {
					continue
				}
				valid := true
				for _, id := range msg.Targets {
					if !directIdentity.MatchString(id) {
						valid = false
						break
					}
				}
				if !valid {
					continue
				}
			} else if msg.To != "*overlays" && !directIdentity.MatchString(msg.To) {
				continue
			}
		} else if msg.To != "main" || len(msg.Targets) != 0 {
			continue
		}
		// Never trust an identity supplied inside the envelope.
		msg.From = auth.ClientID
		// Diagnostic metadata is accepted only from the authenticated main endpoint.
		if auth.ClientID != "main" || msg.MessageType != "stream-snapshot" || msg.Diagnostics == nil || !directTimingID.MatchString(msg.Diagnostics.ID) {
			msg.Diagnostics = nil
		}
		data, err := forwardDirectMessage(msg)
		if err != nil {
			continue
		}
		encoded := time.Now()
		d.mu.Lock()
		if d.clients[auth.ClientID] != client {
			d.mu.Unlock()
			return
		}
		var destinations []*directPeer
		if len(msg.Targets) > 0 {
			seen := make(map[string]bool)
			for _, id := range msg.Targets {
				if !seen[id] {
					seen[id] = true
					if dest := d.clients[id]; dest != nil {
						destinations = append(destinations, dest)
					}
				}
			}
		} else if msg.To == "*overlays" {
			for id, destination := range d.clients {
				if directIdentity.MatchString(id) {
					destinations = append(destinations, destination)
				}
			}
		} else if destination := d.clients[msg.To]; destination != nil {
			destinations = append(destinations, destination)
		}
		for _, destination := range destinations {
			destination.enqueue(data)
		}
		forwarded := time.Now()
		if msg.Diagnostics != nil {
			detail, _ := json.Marshal(directMessage{MessageType: "direct-update-timing", From: "relay", Payload: map[string]interface{}{
				"id": msg.Diagnostics.ID, "receivedAt": received.UnixMilli(), "forwardedAt": forwarded.UnixMilli(),
				"decodeMs": float64(decoded.Sub(received).Microseconds()) / 1000, "encodeMs": float64(encoded.Sub(decoded).Microseconds()) / 1000,
				"enqueueMs": float64(forwarded.Sub(encoded).Microseconds()) / 1000, "bytes": len(raw),
			}})
			for _, destination := range destinations {
				destination.enqueue(detail)
			}
		}
		d.mu.Unlock()
	}
}
