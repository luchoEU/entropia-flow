package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// directRelay is isolated from the legacy, unauthenticated relay registry.
type directRelay struct {
	mu          sync.Mutex
	clients     map[string]*directPeer
	token       string
	controlKey  string
	path        string
	skills      *skillService
	overlays    map[*directPeer]bool
	visibility  *skillVisibilitySession
	catalogDir  string
	readCatalog func(string, string) bool
}

// Read only the application's fixed stream catalog; negative results always
// fall back to the main client's normal catalog loading and migration.
func readCurrentCatalogLayout(dir, layoutID string) bool {
	if dir == "" || layoutID == "" || len(layoutID) > 1024 {
		return false
	}
	file, err := os.Open(filepath.Join(dir, "sa_dca83e717b1f64eb1410_dca83e717b1f64eb1410.neustorage"))
	if err != nil {
		return false
	}
	defer file.Close()
	const limit = 32 << 20
	if info, err := file.Stat(); err != nil || info.Size() > limit {
		return false
	}
	data, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil || len(data) > limit {
		return false
	}
	var catalog map[string]json.RawMessage
	if json.Unmarshal(data, &catalog) != nil {
		return false
	}
	var version int
	if json.Unmarshal(catalog["definitionVersion"], &version) != nil || version != 2 {
		return false
	}
	var layouts map[string]json.RawMessage
	if json.Unmarshal(catalog["layouts"], &layouts) != nil {
		return false
	}
	value := bytes.TrimSpace(layouts[layoutID])
	return len(value) >= 2 && value[0] == '{' && value[len(value)-1] == '}'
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
	CacheKey    string             `json:"cacheKey,omitempty"`
}

var directSnapshotCachePrefix = regexp.MustCompile(`^\{"epoch":"([a-f0-9-]{36})","sequence":(0|[1-9][0-9]*),"unchanged":true,"snapshot":`)

type directSnapshotCache struct {
	key, epoch     string
	snapshotPrefix []byte
}

type directSnapshotReference struct {
	Key      string `json:"key"`
	Epoch    string `json:"epoch"`
	Sequence uint64 `json:"sequence"`
}

func newDirectSnapshotCache(key string, payload []byte) *directSnapshotCache {
	if !directTimingID.MatchString(key) || !json.Valid(payload) {
		return nil
	}
	match := directSnapshotCachePrefix.FindSubmatchIndex(payload)
	if match == nil {
		return nil
	}
	epoch := string(payload[match[2]:match[3]])
	sequence := string(payload[match[4]:match[5]])
	value, err := strconv.ParseUint(sequence, 10, 53)
	if err != nil || value > 1<<53-1 {
		return nil
	}
	suffix := []byte(`,"__directEpoch":"` + epoch + `","__directSequence":` + sequence + `}}`)
	if !bytes.HasSuffix(payload, suffix) {
		return nil
	}
	end := len(payload) - len(sequence) - 2
	if end < match[1] {
		return nil
	}
	return &directSnapshotCache{key: key, epoch: epoch, snapshotPrefix: bytes.Clone(payload[match[1]:end])}
}

func (cache *directSnapshotCache) reconstruct(key, epoch string, sequence uint64) ([]byte, bool) {
	if !cache.matches(key, epoch, sequence) {
		return nil, false
	}
	payload := make([]byte, 0, len(cache.snapshotPrefix)+len(epoch)+96)
	return cache.appendPayload(payload, epoch, sequence), true
}

func (cache *directSnapshotCache) matches(key, epoch string, sequence uint64) bool {
	return cache != nil && key == cache.key && epoch == cache.epoch && sequence <= 1<<53-1
}

func (cache *directSnapshotCache) appendPayload(payload []byte, epoch string, sequence uint64) []byte {
	value := strconv.FormatUint(sequence, 10)
	payload = append(payload, `{"epoch":"`...)
	payload = append(payload, epoch...)
	payload = append(payload, `","sequence":`...)
	payload = append(payload, value...)
	payload = append(payload, `,"unchanged":true,"snapshot":`...)
	payload = append(payload, cache.snapshotPrefix...)
	payload = append(payload, value...)
	payload = append(payload, '}', '}')
	return payload
}

// Validate the complete frame, but do not decode and copy a large snapshot
// payload merely to route it. Other envelopes retain the standard decoder.
func decodeDirectMessage(raw []byte) (directIncoming, error) {
	const prefix = `{"type":"stream-snapshot","targets":`
	const separator = `,"data":`
	if bytes.HasPrefix(raw, []byte(prefix)) && len(raw) > 0 && raw[len(raw)-1] == '}' {
		if boundary := bytes.Index(raw, []byte(separator)); boundary > 0 && boundary < 65536 {
			header := make([]byte, boundary+1)
			copy(header, raw[:boundary])
			header[boundary] = '}'
			var msg directIncoming
			payload := raw[boundary+len(separator) : len(raw)-1]
			if json.Unmarshal(header, &msg) == nil && msg.MessageType == "stream-snapshot" && len(msg.Targets) > 0 && json.Valid(payload) {
				msg.Payload = json.RawMessage(payload)
				return msg, nil
			}
		}
	}
	var msg directIncoming
	err := json.Unmarshal(raw, &msg)
	return msg, err
}

func directMessageHeader(msg directIncoming) ([]byte, error) {
	return json.Marshal(struct {
		MessageType string             `json:"type"`
		From        string             `json:"from"`
		To          string             `json:"to,omitempty"`
		Targets     []string           `json:"targets,omitempty"`
		Diagnostics *directDiagnostics `json:"diagnostics,omitempty"`
	}{msg.MessageType, msg.From, msg.To, msg.Targets, msg.Diagnostics})
}

func forwardDirectMessage(msg directIncoming) ([]byte, error) {
	header, err := directMessageHeader(msg)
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

func forwardCachedDirectMessage(msg directIncoming, cache *directSnapshotCache, key, epoch string, sequence uint64) ([]byte, bool, error) {
	if !cache.matches(key, epoch, sequence) {
		return nil, false, nil
	}
	header, err := directMessageHeader(msg)
	if err != nil {
		return nil, false, err
	}
	result := make([]byte, 0, len(header)+len(cache.snapshotPrefix)+len(epoch)+112)
	result = append(result, header[:len(header)-1]...)
	result = append(result, `,"data":`...)
	result = cache.appendPayload(result, epoch, sequence)
	return append(result, '}'), true, nil
}

type directDiagnostics struct {
	ID string `json:"id"`
}

var directIdentity = regexp.MustCompile(`^overlay-[a-f0-9-]{36}$`)
var directTimingID = regexp.MustCompile(`^[a-f0-9-]{36}$`)

const directMaxFrameBytes = 64 << 20
const directMaxQueuedBytes = 96 << 20

// Each peer has its own bounded queue, so an unresponsive peer cannot stall
// unrelated recipients. Queueing happens while d.mu is held to preserve order.
type directPeer struct {
	conn             *websocket.Conn
	queue            chan []byte
	priority         chan []byte
	done             chan struct{}
	once             sync.Once
	mu               sync.Mutex
	queuedBytes      int
	snapshotTail     uint64
	snapshotSequence uint64
	snapshotSlots    map[uint64][]byte
	write            func([]byte) error
	closeConn        func()
}

func newDirectPeer(conn *websocket.Conn) *directPeer {
	p := &directPeer{conn: conn, queue: make(chan []byte, 32), priority: make(chan []byte, 32), done: make(chan struct{})}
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
	p.enqueueTo(data, p.queue, true)
}

func (p *directPeer) enqueuePriority(data []byte) {
	if p.priority == nil {
		p.enqueue(data)
		return
	}
	p.enqueueTo(data, p.priority, false)
}

func (p *directPeer) enqueueTo(data []byte, queue chan []byte, barrier bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	select {
	case <-p.done:
		return
	default:
	}
	if barrier {
		p.snapshotTail = 0
	}
	if p.queuedBytes+len(data) > directMaxQueuedBytes {
		p.stop()
		return
	}
	select {
	case queue <- data:
		p.queuedBytes += len(data)
	default:
		p.stop()
	}
}

// A zero-prefixed marker cannot be a valid forwarded JSON frame. It identifies
// a queued snapshot slot without placing the large payload in the channel.
func (p *directPeer) enqueueSnapshot(data []byte) {
	p.mu.Lock()
	defer p.mu.Unlock()
	select {
	case <-p.done:
		return
	default:
	}
	if p.snapshotTail != 0 {
		old := p.snapshotSlots[p.snapshotTail]
		if p.queuedBytes-len(old)+len(data) > directMaxQueuedBytes {
			p.stop()
			return
		}
		p.snapshotSlots[p.snapshotTail] = data
		p.queuedBytes += len(data) - len(old)
		return
	}
	if p.queuedBytes+len(data) > directMaxQueuedBytes {
		p.stop()
		return
	}
	if p.snapshotSlots == nil {
		p.snapshotSlots = make(map[uint64][]byte)
	}
	p.snapshotSequence++
	if p.snapshotSequence == 0 {
		p.stop()
		return
	}
	marker := make([]byte, 9)
	binary.BigEndian.PutUint64(marker[1:], p.snapshotSequence)
	select {
	case p.queue <- marker:
		p.snapshotSlots[p.snapshotSequence] = data
		p.snapshotTail = p.snapshotSequence
		p.queuedBytes += len(data)
	default:
		p.stop()
	}
}

func (p *directPeer) run() {
	defer p.stop()
	priorityStreak := 0
	for {
		var data []byte
		var priority bool
		select {
		case <-p.done:
			return
		default:
		}
		if priorityStreak >= 4 {
			select {
			case data = <-p.queue:
			default:
			}
		}
		if data == nil {
			select {
			case data = <-p.priority:
				priority = true
			default:
				select {
				case <-p.done:
					return
				case data = <-p.priority:
					priority = true
				case data = <-p.queue:
				}
			}
		}
		if priority {
			priorityStreak++
		} else {
			priorityStreak = 0
		}
		p.mu.Lock()
		if len(data) == 9 && data[0] == 0 {
			id := binary.BigEndian.Uint64(data[1:])
			data = p.snapshotSlots[id]
			delete(p.snapshotSlots, id)
			if p.snapshotTail == id {
				p.snapshotTail = 0
			}
		}
		p.queuedBytes -= len(data)
		p.mu.Unlock()
		if p.write(data) != nil {
			return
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
	d := &directRelay{clients: make(map[string]*directPeer), overlays: make(map[*directPeer]bool), token: token, path: path, skills: newSkillService(), catalogDir: os.Getenv("ENTROPIA_FLOW_STORAGE_DIR")}
	d.skills.autoEnvironment = func(ctx context.Context, id string) skillCaptureEnvironment {
		return &relaySkillCapture{relay: d, ctx: ctx, requester: id, base: newSkillCaptureEnvironment(), leaveVisible: runtime.GOOS == "darwin"}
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
		Type       string `json:"type"`
		Token      string `json:"token"`
		ClientID   string `json:"clientId"`
		ControlKey string `json:"controlKey"`
	}
	if err := conn.ReadJSON(&auth); err != nil || auth.Type != "auth" || subtle.ConstantTimeCompare([]byte(auth.Token), []byte(d.token)) != 1 || (auth.ClientID != "main" && auth.ClientID != "main-control" && !directIdentity.MatchString(auth.ClientID)) {
		return
	}
	var nextControlKey string
	if auth.ClientID == "main" {
		secret := make([]byte, 32)
		if _, err := rand.Read(secret); err != nil {
			return
		}
		nextControlKey = hex.EncodeToString(secret)
	}
	conn.SetReadLimit(directMaxFrameBytes)
	_ = conn.SetReadDeadline(time.Time{})
	client := newDirectPeer(conn)
	d.mu.Lock()
	if auth.ClientID == "main-control" && (d.clients["main"] == nil || d.controlKey == "" || subtle.ConstantTimeCompare([]byte(auth.ControlKey), []byte(d.controlKey)) != 1) {
		d.mu.Unlock()
		return
	}
	if auth.ClientID == "main" {
		if control := d.clients["main-control"]; control != nil {
			control.stop()
			delete(d.clients, "main-control")
		}
		d.controlKey = nextControlKey
	}
	if old := d.clients[auth.ClientID]; old != nil {
		old.stop()
	}
	d.clients[auth.ClientID] = client
	ackData := map[string]string{"type": "authenticated", "clientId": auth.ClientID}
	if auth.ClientID == "main" {
		ackData["controlKey"] = nextControlKey
		ackData["snapshotCache"] = "1"
		if d.catalogDir != "" {
			ackData["catalogCheck"] = "1"
		}
	}
	ack, _ := json.Marshal(ackData)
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
				d.controlKey = ""
				if control := d.clients["main-control"]; control != nil {
					control.stop()
					delete(d.clients, "main-control")
				}
				d.notifyOverlaysLocked("main-disconnected")
			} else if auth.ClientID != "main-control" {
				if main := d.clients["main"]; main != nil {
					data, _ := json.Marshal(directMessage{MessageType: "overlay-disconnected", From: auth.ClientID, To: "main"})
					main.enqueue(data)
				}
			}
		}
		d.mu.Unlock()
	}()
	var snapshotCache *directSnapshotCache
	catalogSlots := make(chan struct{}, 4)
	for {
		_, raw, err := conn.ReadMessage()
		if err != nil {
			return
		}
		received := time.Now()
		msg, err := decodeDirectMessage(raw)
		if err != nil || msg.MessageType == "" {
			continue
		}
		if msg.MessageType == "catalog-check" {
			if auth.ClientID != "main" || d.catalogDir == "" || msg.To != "relay" || len(msg.Targets) != 0 || len(msg.Payload) > 4096 {
				continue
			}
			var request struct {
				ID       string `json:"id"`
				LayoutID string `json:"layoutId"`
			}
			if json.Unmarshal(msg.Payload, &request) != nil || !directTimingID.MatchString(request.ID) || request.LayoutID == "" || len(request.LayoutID) > 1024 {
				continue
			}
			select {
			case catalogSlots <- struct{}{}:
				go func() {
					defer func() { <-catalogSlots }()
					read := d.readCatalog
					if read == nil {
						read = readCurrentCatalogLayout
					}
					present := read(d.catalogDir, request.LayoutID)
					response, err := json.Marshal(directMessage{MessageType: "catalog-check-result", From: "relay", To: "main", Payload: map[string]interface{}{"id": request.ID, "present": present}})
					if err != nil {
						return
					}
					d.mu.Lock()
					defer d.mu.Unlock()
					if d.clients["main"] == client {
						client.enqueue(response)
					}
				}()
			default:
				// The main client falls back to its normal read after a short timeout.
			}
			continue
		}
		var cachedReference *directSnapshotReference
		if msg.MessageType == "stream-snapshot-cache" {
			if auth.ClientID != "main" || len(msg.Payload) > 512 {
				continue
			}
			var reference directSnapshotReference
			if json.Unmarshal(msg.Payload, &reference) != nil {
				continue
			}
			if !snapshotCache.matches(reference.Key, reference.Epoch, reference.Sequence) {
				continue
			}
			cachedReference = &reference
			msg.MessageType, msg.CacheKey = "stream-snapshot", ""
		}
		if auth.ClientID == "main-control" && ((msg.MessageType != "overlay-initialization-offer" && msg.MessageType != "overlay-initialization-settled") || len(msg.Targets) != 0 || !directIdentity.MatchString(msg.To)) {
			continue
		}
		if auth.ClientID != "main" && auth.ClientID != "main-control" && msg.To == "relay" && len(msg.Targets) == 0 {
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
		if auth.ClientID != "main" && auth.ClientID != "main-control" && msg.To == "skill-scanner" && msg.MessageType == "skill_scan_request" && len(msg.Targets) == 0 && d.skills != nil {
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
		if auth.ClientID == "main" || auth.ClientID == "main-control" {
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
		if auth.ClientID == "main-control" {
			msg.From = "main"
		}
		// Diagnostic metadata is accepted only from the authenticated main endpoint.
		if auth.ClientID != "main" || msg.MessageType != "stream-snapshot" || msg.Diagnostics == nil || !directTimingID.MatchString(msg.Diagnostics.ID) {
			msg.Diagnostics = nil
		}
		var data []byte
		if cachedReference != nil {
			data, _, err = forwardCachedDirectMessage(msg, snapshotCache, cachedReference.Key, cachedReference.Epoch, cachedReference.Sequence)
		} else {
			data, err = forwardDirectMessage(msg)
		}
		if err != nil {
			continue
		}
		var candidate *directSnapshotCache
		if auth.ClientID == "main" && msg.MessageType == "stream-snapshot" && msg.CacheKey != "" && len(msg.Targets) > 0 {
			candidate = newDirectSnapshotCache(msg.CacheKey, msg.Payload)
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
			if auth.ClientID == "main-control" {
				destination.enqueuePriority(data)
			} else if auth.ClientID == "main" && msg.MessageType == "stream-snapshot" && len(msg.Targets) > 0 && msg.Diagnostics == nil {
				destination.enqueueSnapshot(data)
			} else {
				destination.enqueue(data)
			}
		}
		if candidate != nil {
			snapshotCache = candidate
			ack, _ := json.Marshal(directMessage{MessageType: "snapshot-cache-ready", From: "relay", To: "main", Payload: map[string]string{"key": candidate.key}})
			client.enqueue(ack)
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
