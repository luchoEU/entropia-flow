package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/kbinani/screenshot"
)

type skillProgressKey struct{}

// skillSnapshots retains only bounded game crops, independently of the live
// capture session. The owner can release game input before reading them.
type skillSnapshot struct {
	image  *image.RGBA
	region skillRect
}

type skillSnapshots struct {
	mu       sync.Mutex
	items    map[uint64]skillSnapshot
	next     uint64
	bytes    int64
	maxItems int
	maxBytes int64
}

func newSkillSnapshots(maxItems int, maxBytes int64) *skillSnapshots {
	return &skillSnapshots{items: make(map[uint64]skillSnapshot), maxItems: maxItems, maxBytes: maxBytes}
}

func (s *skillSnapshots) add(img image.Image, region skillRect) (uint64, error) {
	if img == nil || region.Right <= region.Left || region.Bottom <= region.Top || img.Bounds().Dx() != region.Right-region.Left || img.Bounds().Dy() != region.Bottom-region.Top {
		return 0, fmt.Errorf("invalid scanner snapshot")
	}
	size := int64(img.Bounds().Dx()) * int64(img.Bounds().Dy()) * 4
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.items) >= s.maxItems || size > s.maxBytes-s.bytes {
		return 0, fmt.Errorf("scanner snapshot capacity exceeded")
	}
	copy := image.NewRGBA(image.Rect(0, 0, img.Bounds().Dx(), img.Bounds().Dy()))
	draw.Draw(copy, copy.Bounds(), img, img.Bounds().Min, draw.Src)
	s.next++
	s.items[s.next] = skillSnapshot{image: copy, region: region}
	s.bytes += size
	return s.next, nil
}

func (s *skillSnapshots) crop(id uint64, region skillRect) (*image.RGBA, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	snapshot, ok := s.items[id]
	if !ok || !snapshot.region.containsRect(region) {
		return nil, fmt.Errorf("scanner snapshot or region unavailable")
	}
	return skillVerificationCrop(snapshot.image, skillPoint{snapshot.region.Left, snapshot.region.Top}, region)
}

func (s *skillSnapshots) drop(id uint64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if snapshot, ok := s.items[id]; ok {
		s.bytes -= int64(snapshot.image.Bounds().Dx()) * int64(snapshot.image.Bounds().Dy()) * 4
		delete(s.items, id)
	}
}

func skillProgress(ctx context.Context, stage string) {
	if report, ok := ctx.Value(skillProgressKey{}).(func(string)); ok {
		report(stage)
	}
}

type skillRPC struct {
	Window          int                    `json:"window"`
	Edges           string                 `json:"edges"`
	LockAspect      bool                   `json:"lockAspect"`
	MapID           string                 `json:"mapId"`
	MapDirectory    string                 `json:"mapDirectory"`
	MapTile         string                 `json:"mapTile"`
	RequestID       string                 `json:"requestId"`
	FrameID         *uint64                `json:"frameId"`
	SnapshotID      uint64                 `json:"snapshotId"`
	Action          string                 `json:"action"`
	ScanID          string                 `json:"scanId"`
	DelayMs         int                    `json:"delayMs"`
	OverlayID       string                 `json:"overlayId"`
	ExpectedWindow  *skillWindow           `json:"expectedWindow"`
	Calibration     skillVisionCalibration `json:"calibration"`
	Region          skillRect              `json:"region"`
	Anchor          skillRect              `json:"anchor"`
	Reference       skillRect              `json:"reference"`
	RectangleMode   string                 `json:"rectangleMode"`
	Button          skillRect              `json:"button"`
	Name            string                 `json:"name"`
	Outcome         string                 `json:"outcome"`
	FailedStage     string                 `json:"failedStage"`
	Stride          int                    `json:"stride"`
	Point           skillPoint             `json:"point"`
	ClickCount      int                    `json:"clickCount"`
	ProofRegion     skillRect              `json:"proofRegion"`
	Proof           []byte                 `json:"proof"`
	Forbidden       skillRect              `json:"forbidden"`
	SafetyRegion    *skillRect             `json:"safetyRegion"`
	Delta           int                    `json:"delta"`
	Numeric         bool                   `json:"numeric"`
	SingleCharacter bool                   `json:"singleCharacter"`
	Scale           int                    `json:"scale"`
	Engine          string                 `json:"engine"`
	Axis            string                 `json:"axis"`
	Threshold       int                    `json:"threshold"`
	Coverage        int                    `json:"coverage"`
	Offset          int                    `json:"offset"`
	Park            *skillPoint            `json:"park"`
	ResumePointer   bool                   `json:"resumePointer"`
	Page            int                    `json:"page"`
	Row             int                    `json:"row"`
	ColorFilter     skillColorFilter       `json:"colorFilter"`
}

type skillColorFilter struct {
	MinRed           int  `json:"minRed"`
	MinGreen         int  `json:"minGreen"`
	MinBlue          int  `json:"minBlue"`
	RedGreenPercent  int  `json:"redGreenPercent"`
	GreenRedPercent  int  `json:"greenRedPercent"`
	GreenBluePercent int  `json:"greenBluePercent"`
	BlueAtLeastGreen bool `json:"blueAtLeastGreen"`
	MaxChannel       int  `json:"maxChannel"`
	MaxSpread        int  `json:"maxSpread"`
}

func skillGenericComponents(img image.Image, region skillRect, filter skillColorFilter) ([]map[string]interface{}, error) {

	if filter.MinRed < 0 || filter.MinRed > 255 || filter.MinGreen < 0 || filter.MinGreen > 255 || filter.MinBlue < 0 || filter.MinBlue > 255 || filter.RedGreenPercent < 0 || filter.RedGreenPercent > 1000 || filter.GreenRedPercent < 0 || filter.GreenRedPercent > 1000 || filter.GreenBluePercent < 0 || filter.GreenBluePercent > 1000 || filter.MaxChannel < 0 || filter.MaxChannel > 255 || filter.MaxSpread < 0 || filter.MaxSpread > 255 {
		return nil, fmt.Errorf("invalid color filter")
	}
	components, err := skillPanelComponents(img, skillPoint{region.Left, region.Top}, region, func(r, g, b uint32) bool {
		maximum, minimum := max(r, max(g, b)), min(r, min(g, b))
		return r >= uint32(filter.MinRed)*257 && g >= uint32(filter.MinGreen)*257 && b >= uint32(filter.MinBlue)*257 && uint64(r)*100 >= uint64(g)*uint64(filter.RedGreenPercent) && uint64(g)*100 >= uint64(r)*uint64(filter.GreenRedPercent) && uint64(g)*100 >= uint64(b)*uint64(filter.GreenBluePercent) && (!filter.BlueAtLeastGreen || b >= g) && (filter.MaxChannel == 0 || maximum <= uint32(filter.MaxChannel)*257) && (filter.MaxSpread == 0 || maximum-minimum <= uint32(filter.MaxSpread)*257)
	})
	if err != nil {
		return nil, err
	}
	if len(components) > 10000 {
		return nil, fmt.Errorf("too many image components")
	}
	result := make([]map[string]interface{}, 0, len(components))
	for _, component := range components {
		center := skillPanelCenter(component.box)
		r, g, b, _ := img.At(img.Bounds().Min.X+center.X-region.Left, img.Bounds().Min.Y+center.Y-region.Top).RGBA()
		result = append(result, map[string]interface{}{"bounds": component.box, "pixels": component.pixels, "color": skillColor{R: uint8(r >> 8), G: uint8(g >> 8), B: uint8(b >> 8)}})
	}
	return result, nil
}

type genericEdge struct {
	Position int `json:"position"`
	Coverage int `json:"coverage"`
}

// genericImageEdges reports contrast lines; callers decide what they represent.
func genericImageEdges(img image.Image, origin skillPoint, axis string, threshold, coverage, offset int) ([]genericEdge, error) {
	b := img.Bounds()
	if (axis != "vertical" && axis != "horizontal") || threshold < 1 || threshold > 255 || coverage < 1 || coverage > 100 || offset < 1 || offset > 16 || b.Dx() <= 2*offset || b.Dy() <= 2*offset {
		return nil, fmt.Errorf("invalid edge analysis")
	}
	gray := func(x, y int) int {
		r, g, blue, _ := img.At(b.Min.X+x, b.Min.Y+y).RGBA()
		return int((r + g + blue) / (3 * 257))
	}
	width, height := b.Dx(), b.Dy()
	primary, secondary, originPosition := width, height, origin.X
	if axis == "horizontal" {
		primary, secondary, originPosition = height, width, origin.Y
	}
	result := make([]genericEdge, 0)
	for p := offset; p < primary-offset; p++ {
		matches := 0
		for q := 0; q < secondary; q++ {
			var a, z int
			if axis == "vertical" {
				a, z = gray(p-offset, q), gray(p+offset, q)
			} else {
				a, z = gray(q, p-offset), gray(q, p+offset)
			}
			if a-z > threshold || z-a > threshold {
				matches++
			}
		}
		if matches*100 >= secondary*coverage {
			result = append(result, genericEdge{Position: originPosition + p, Coverage: matches * 100 / secondary})
		}
	}
	return result, nil
}

type skillSafetyOCRKey struct {
	pixels            [32]byte
	region, forbidden skillRect
	panel             bool
}
type skillSafetyOCRCache struct {
	valid bool
	key   skillSafetyOCRKey
	lines []skillOCRLine
}

func safetyOCRKey(img image.Image, region, forbidden skillRect, panel bool) (skillSafetyOCRKey, bool) {
	rgba, ok := img.(*image.RGBA)
	if !ok || rgba.Bounds().Min != (image.Point{}) || rgba.Bounds().Dx() != region.Right-region.Left || rgba.Bounds().Dy() != region.Bottom-region.Top || rgba.Stride != 4*rgba.Bounds().Dx() || len(rgba.Pix) != rgba.Stride*rgba.Bounds().Dy() {
		return skillSafetyOCRKey{}, false
	}
	return skillSafetyOCRKey{pixels: sha256.Sum256(rgba.Pix), region: region, forbidden: forbidden, panel: panel}, true
}
func (cache *skillSafetyOCRCache) get(img image.Image, region, forbidden skillRect, panel bool) ([]skillOCRLine, bool) {
	key, ok := safetyOCRKey(img, region, forbidden, panel)
	if !ok || !cache.valid || key != cache.key {
		return nil, false
	}
	return append([]skillOCRLine(nil), cache.lines...), true
}
func (cache *skillSafetyOCRCache) missReason(img image.Image, region, forbidden skillRect, panel bool) string {
	key, ok := safetyOCRKey(img, region, forbidden, panel)
	if !ok {
		return "invalid"
	}
	if !cache.valid {
		return "empty"
	}
	if key.region != cache.key.region || key.forbidden != cache.key.forbidden || key.panel != cache.key.panel {
		return "geometry"
	}
	if key.pixels != cache.key.pixels {
		return "pixels"
	}
	return ""
}
func (cache *skillSafetyOCRCache) store(img image.Image, region, forbidden skillRect, panel bool, lines []skillOCRLine) {
	key, ok := safetyOCRKey(img, region, forbidden, panel)
	if !ok || len(lines) == 0 {
		cache.valid = false
		return
	}
	cache.key, cache.lines, cache.valid = key, append([]skillOCRLine(nil), lines...), true
}

// Track changes without reusing OCR or altering the safety decision.
type skillSafetyGridChanges struct {
	region   skillRect
	previous *image.RGBA
}

func (tracker *skillSafetyGridChanges) observe(img image.Image, region skillRect) (int, int, bool) {
	current, ok := img.(*image.RGBA)
	if !ok || current.Bounds().Min != (image.Point{}) || current.Bounds().Dx() != region.Right-region.Left || current.Bounds().Dy() != region.Bottom-region.Top {
		tracker.previous = nil
		return 0, 0, false
	}
	height, width := current.Bounds().Dy(), current.Bounds().Dx()
	comparable := tracker.previous != nil && tracker.region == region && tracker.previous.Bounds() == current.Bounds()
	var changedTwo [2]bool
	var changedFour [4]bool
	if comparable {
		for y := 0; y < height; y++ {
			oldRow := tracker.previous.Pix[y*tracker.previous.Stride : y*tracker.previous.Stride+4*width]
			newRow := current.Pix[y*current.Stride : y*current.Stride+4*width]
			if bytes.Equal(oldRow, newRow) {
				continue
			}
			for i := range changedTwo {
				if y >= max(0, height*i/2-32) && y < min(height, height*(i+1)/2+32) {
					changedTwo[i] = true
				}
			}
			for i := range changedFour {
				if y >= max(0, height*i/4-32) && y < min(height, height*(i+1)/4+32) {
					changedFour[i] = true
				}
			}
		}
	}
	snapshot := image.NewRGBA(current.Bounds())
	for y := 0; y < height; y++ {
		copy(snapshot.Pix[y*snapshot.Stride:y*snapshot.Stride+4*width], current.Pix[y*current.Stride:y*current.Stride+4*width])
	}
	tracker.previous, tracker.region = snapshot, region
	two, four := 0, 0
	for _, changed := range changedTwo {
		if changed {
			two++
		}
	}
	for _, changed := range changedFour {
		if changed {
			four++
		}
	}
	return two, four, comparable
}

// A step owns one full-window capture; all regions are derived from it.
type skillStepFrame struct {
	id         uint64
	image      image.Image
	capturedAt time.Time
	consumed   bool
}

func attachSkillFailureFrame(report *skillScanDiagnostic, frame *skillStepFrame, window skillWindow) {
	if frame.image == nil || !window.Bounds.valid() || frame.image.Bounds().Dx() != window.Bounds.Right-window.Bounds.Left || frame.image.Bounds().Dy() != window.Bounds.Bottom-window.Bounds.Top {
		return
	}
	region := window.Bounds
	report.FailureFrameRegion = &region
	report.failureFrame = frame.image
}

func (frame *skillStepFrame) capture(ctx context.Context, env skillCaptureEnvironment, window skillWindow, id uint64, region skillRect, _ bool, capture func(skillRect) (image.Image, error)) (image.Image, error) {
	if id == 0 || !window.Bounds.containsRect(region) {
		return nil, fmt.Errorf("invalid scan step")
	}
	if id < frame.id {
		return nil, fmt.Errorf("scan step is out of order")
	}
	if id == frame.id && frame.image == nil {
		return nil, fmt.Errorf("scan step capture failed")
	}
	if id > frame.id {
		frame.id, frame.image, frame.consumed = id, nil, true
		var img image.Image
		err := guardedSkillOperation(ctx, env, window, window.Bounds, func() error { var e error; img, e = capture(window.Bounds); return e })
		if err != nil {
			return nil, err
		}
		if img == nil || img.Bounds().Dx() != window.Bounds.Right-window.Bounds.Left || img.Bounds().Dy() != window.Bounds.Bottom-window.Bounds.Top {
			return nil, fmt.Errorf("scan capture has unexpected dimensions")
		}
		frame.id, frame.image, frame.capturedAt, frame.consumed = id, img, time.Now(), false
	} else {
		if frame.consumed {
			return nil, fmt.Errorf("scan step already sent input")
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if current, err := env.inspect(window); err != nil || current != window {
			return nil, fmt.Errorf("game window or overlays changed before scan operation")
		}
	}
	if region == window.Bounds {
		return frame.image, nil
	}
	return skillVerificationCrop(frame.image, skillPoint{window.Bounds.Left, window.Bounds.Top}, region)
}

func (frame *skillStepFrame) consume() { frame.consumed = true }

type skillPrimitiveSession struct {
	ctx            context.Context
	cancel         context.CancelFunc
	ready          chan struct{}
	done           chan struct{}
	mu             sync.Mutex
	window         skillWindow
	env            skillCaptureEnvironment
	err            error
	report         skillScanDiagnostic
	savedReport    *skillScanDiagnostic
	diagnostic     string
	detection      skillDiagnostic
	detectionImage image.Image
	grid           skillRect
	button         skillRect
	enabledButton  []byte
	gridReference  skillVerificationPatch
	detected       skillGridDetection
	pointer        skillPoint
	hasPointer     bool
	panelOpen      bool
	openAttempts   int
	increments     int
	closedImage    image.Image
	selected       string
	safetyOCR      skillSafetyOCRCache
	panelSafetyOCR [2]skillSafetyOCRCache
	gridChanges    skillSafetyGridChanges
	stepFrame      skillStepFrame
}

type skillRun struct {
	owner      *directPeer
	overlayID  string
	ctx        context.Context
	cancel     context.CancelFunc
	state      string
	stage      string
	page       int
	rows       []skillScanResult
	err        string
	diagnostic string
	heartbeat  time.Time
	resume     chan struct{}
}

type skillService struct {
	sharedMiningMu              sync.Mutex
	sharedMining                *miningSharedStream
	sharedMiningPrevious        <-chan struct{}
	mining                      map[*directPeer]miningCalibration
	miningGates                 map[*directPeer]*miningResultGate
	crafting                    map[*directPeer]*craftingCalibration
	craftingLocate              func() (*skillWindow, error)
	craftingVerify              func(*skillWindow) error
	craftingOwnWindows          func() []image.Rectangle
	miningDisplays              func() []image.Rectangle
	miningCalibrationDisplays   func([]image.Rectangle) ([]int, error)
	miningCapture               func(image.Rectangle) (image.Image, error)
	miningOCR                   func(context.Context, image.Image, int, int, int) (string, error)
	miningNumberOCR             func(context.Context, image.Image, int) (string, error)
	miningBatchOCR              miningSingleOCR
	saveMiningDiagnostic        func(miningDiagnostic)
	saveMiningAttemptDiagnostic func(miningAttemptDiagnostic)
	saveCraftingDiagnostic      func(craftingDiagnostic) (string, error)
	mu                          sync.Mutex
	captures                    map[*directPeer]skillWindow
	captureOverlays             map[*directPeer]string
	runs                        map[string]*skillRun
	active                      *skillRun
	primitives                  map[*directPeer]*skillPrimitiveSession
	snapshots                   map[*directPeer]*skillSnapshots
	newMouse                    func() (skillMouse, error)
	readPixel                   func(skillPoint) (skillColor, error)
	autoCapture                 func(skillRect) (image.Image, error)
	primitiveOCR                func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error)
	genericOCR                  func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error)
	genericFallbackOCR          func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error)
	primitivePanelOCR           func(context.Context, image.Image, skillPoint, skillRect) ([]skillOCRLine, error)
	primitiveNumeric            func(context.Context, image.Image, bool) (string, error)
	primitiveSingleCharacter    func(context.Context, image.Image) (string, error)
	verifyGridReference         func(image.Image, skillRect, skillRect, skillRect) error
	autoEnvironment             func(context.Context, string) skillCaptureEnvironment
	autoDetect                  func(context.Context, image.Image, skillWindow, skillMouse) (skillVisionCalibration, skillCalibrationPreview, error)
	saveDiagnostic              func(image.Image, skillDiagnostic) string
	saveScanDiagnostic          func(skillScanDiagnostic) string
}

func newSkillService() *skillService {
	return &skillService{mining: map[*directPeer]miningCalibration{}, miningDisplays: func() []image.Rectangle {
		displays := make([]image.Rectangle, 0, screenshot.NumActiveDisplays())
		for i := 0; i < screenshot.NumActiveDisplays(); i++ {
			displays = append(displays, screenshot.GetDisplayBounds(i))
		}
		return displays
	}, miningCalibrationDisplays: platformMiningCalibrationDisplays, craftingOwnWindows: platformOwnWindows, miningBatchOCR: miningPlatformOCR(), saveMiningDiagnostic: persistMiningDiagnostic, saveMiningAttemptDiagnostic: persistMiningAttemptDiagnostic, saveCraftingDiagnostic: persistCraftingDiagnostic, miningCapture: func(region image.Rectangle) (image.Image, error) { return screenshot.CaptureRect(region) }, miningOCR: recognizeMiningText, captures: map[*directPeer]skillWindow{}, captureOverlays: map[*directPeer]string{}, runs: map[string]*skillRun{}, primitives: map[*directPeer]*skillPrimitiveSession{}, newMouse: newPlatformSkillMouse, primitiveOCR: autoSkillOCR, genericOCR: genericSkillOCR, genericFallbackOCR: func(ctx context.Context, img image.Image, origin skillPoint) ([]skillOCRLine, error) {
		return genericSkillOCRForEngine(ctx, img, origin, "tesseract")
	}, primitivePanelOCR: autoSkillPanelOCR, primitiveNumeric: recognizeSkillImage, primitiveSingleCharacter: tesseractSkillSingleDigit, verifyGridReference: primitiveVerifyGridReference, autoEnvironment: func(context.Context, string) skillCaptureEnvironment { return newSkillCaptureEnvironment() }, saveDiagnostic: persistSkillDiagnostic, saveScanDiagnostic: persistSkillScanDiagnostic, autoCapture: func(r skillRect) (image.Image, error) {
		return screenshot.CaptureRect(image.Rect(r.Left, r.Top, r.Right, r.Bottom))
	}, readPixel: func(p skillPoint) (skillColor, error) {
		img, err := screenshot.CaptureRect(image.Rect(p.X, p.Y, p.X+1, p.Y+1))
		if err != nil {
			return skillColor{}, err
		}
		c := color.RGBAModel.Convert(img.At(img.Bounds().Min.X, img.Bounds().Min.Y)).(color.RGBA)
		return skillColor{R: c.R, G: c.G, B: c.B}, nil
	}}
}

func (s *skillService) closeOwner(owner *directPeer) {
	s.unsubscribeMining(owner)
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.mining, owner)
	delete(s.miningGates, owner)
	delete(s.crafting, owner)
	delete(s.captures, owner)
	delete(s.captureOverlays, owner)
	delete(s.snapshots, owner)
	if session := s.primitives[owner]; session != nil {
		session.cancel()
	}
	for id, run := range s.runs {
		if run.owner == owner {
			run.cancel()
			delete(s.runs, id)
		}
	}
}

func skillRespond(owner *directPeer, id string, result interface{}, err error) {
	payload := map[string]interface{}{"requestId": id}
	if err != nil {
		payload["error"] = err.Error()
	} else {
		payload["result"] = result
	}
	data, marshalErr := json.Marshal(directMessage{MessageType: "skill_scan_response", From: "relay", Payload: payload})
	if marshalErr == nil {
		owner.enqueue(data)
	}
}

func isSkillGameWindow(window skillWindow) bool {
	title := strings.ToLower(window.Title)
	return window.ID != 0 && window.Bounds.valid() && strings.Contains(title, "entropia") && !strings.Contains(title, "entropia flow")
}

// The session mutex is held by the caller while issuing input.
func (s *skillService) primitiveClick(session *skillPrimitiveSession, point skillPoint) (skillMouse, error) {
	mouse, _, err := s.primitiveClicks(session, point, 1)
	return mouse, err
}

func (s *skillService) primitiveClicks(session *skillPrimitiveSession, point skillPoint, count int) (skillMouse, int, error) {
	mouse, err := s.newMouse()
	if err != nil {
		return nil, 0, err
	}
	if session.hasPointer {
		current, err := mouse.position()
		if err != nil {
			return nil, 0, err
		}
		if current != session.pointer {
			return nil, 0, errSkillPointerMoved
		}
	}
	session.report.ClickPosition = &skillPoint{X: point.X, Y: point.Y}
	if receiver, ok := mouse.(interface{ targetWindow(skillPoint) uintptr }); ok {
		session.report.ReceivingWindow = receiver.targetWindow(point)
	}
	completed, err := guardedSkillDetectionClicks(session.ctx, session.env, session.window, mouse, point, count)
	if err != nil {
		return mouse, completed, err
	}
	session.pointer, session.hasPointer = point, true
	return mouse, completed, nil
}

func verifyPrimitiveTarget(img image.Image, window skillWindow, point skillPoint, proofRegion skillRect, proof []byte, forbidden skillRect, lines []skillOCRLine, click bool) error {
	if !window.Bounds.containsRect(proofRegion) || !proofRegion.contains(point) || !window.Bounds.containsRect(forbidden) || forbidden.contains(point) {
		return fmt.Errorf("input target is outside its verified area or protected")
	}
	area := (proofRegion.Right - proofRegion.Left) * (proofRegion.Bottom - proofRegion.Top)
	if area < 25 || area > 4096 || len(proof) != area*3 {
		return fmt.Errorf("invalid target pixel proof")
	}
	matches, err := skillVerificationPatchMatches(img, skillPoint{window.Bounds.Left, window.Bounds.Top}, skillVerificationPatch{Region: proofRegion, Pixels: proof})
	if err != nil || !matches {
		return fmt.Errorf("input target changed")
	}
	if !click {
		return nil
	}
	if len(lines) == 0 {
		return fmt.Errorf("screen text could not be checked")
	}
	panelEvidence := false
	for _, line := range lines {
		name := normalizeSkillName(line.text)
		if name == "ok" {
			return fmt.Errorf("a dialog covers the click target; dismiss it and try again")
		}
		if name == "confirm" || strings.HasPrefix(name, "selecttheamountof") {
			panelEvidence = true
		}
	}
	if panelEvidence {
		title, confirm, err := findSkillPanelLabels(lines)
		if err != nil {
			return fmt.Errorf("confirmation area could not be verified")
		}
		protected, err := skillPanelProtection(img, skillPoint{window.Bounds.Left, window.Bounds.Top}, title.bounds, confirm.bounds)
		if err := validatePanelProtection(forbidden, protected, point, err); err != nil {
			return err
		}
	}
	return nil
}

func validatePanelProtection(forbidden, protected skillRect, point skillPoint, boundaryErr error) error {
	if boundaryErr != nil {
		return fmt.Errorf("confirmation boundary could not be detected: %w", boundaryErr)
	}
	if !forbidden.containsRect(protected) {
		return fmt.Errorf("declared confirmation area %+v does not cover verified area %+v (target %+v)", forbidden, protected, point)
	}
	if protected.contains(point) {
		return fmt.Errorf("input target %+v is inside verified confirmation area %+v", point, protected)
	}
	return nil
}

func primitiveSafetyRegion(window skillRect, point skillPoint, forbidden skillRect, requested *skillRect) (skillRect, error) {
	if requested == nil {
		return skillRect{}, fmt.Errorf("bounded input safety region required")
	}
	if !window.containsRect(*requested) || *requested == window || !requested.contains(point) || !requested.containsRect(forbidden) {
		return skillRect{}, fmt.Errorf("invalid input safety region")
	}
	return *requested, nil
}

func skillGridSafetyTargetRegion(grid, anchor skillRect, point skillPoint) skillRect {
	w, h := anchor.Right-anchor.Left, anchor.Bottom-anchor.Top
	return skillRect{max(grid.Left, point.X-6*w), max(grid.Top, point.Y-4*h), min(grid.Right, point.X+6*w), min(grid.Bottom, point.Y+4*h)}
}

func skillGridSafetyBandRegion(grid, target skillRect) skillRect {
	height := min(grid.Bottom-grid.Top, max(target.Bottom-target.Top, (grid.Right-grid.Left+6)/7))
	top := max(grid.Top, min(target.Top-(height-(target.Bottom-target.Top))/2, grid.Bottom-height))
	return skillRect{grid.Left, top, grid.Right, top + height}
}

// Find a bounded line-like group without assuming that the visual search can
// rule out an obscuring dialog. The target is always OCRed independently.
func skillGridSafetyTextCandidate(img image.Image, origin skillPoint, band skillRect, point skillPoint) (skillRect, bool) {
	components, err := skillPanelComponents(img, origin, band, func(r, g, b uint32) bool {
		return r >= 16000 && g >= 16000 && b >= 16000
	})
	if err != nil || len(components) > 4096 {
		return skillRect{}, false
	}
	var glyphs []skillPanelComponent
	for _, c := range components {
		w, h := c.box.Right-c.box.Left, c.box.Bottom-c.box.Top
		if w >= 1 && w <= 28 && h >= 4 && h <= 32 && c.pixels >= 3 {
			glyphs = append(glyphs, c)
		}
	}
	sort.Slice(glyphs, func(i, j int) bool { return glyphs[i].box.Left < glyphs[j].box.Left })
	type group struct {
		box   skillRect
		count int
	}
	var groups []group
	for _, c := range glyphs {
		best := -1
		for i := range groups {
			g := groups[i].box
			gap := c.box.Left - g.Right
			if gap >= -2 && gap <= 16 && absPanel((g.Top+g.Bottom)-(c.box.Top+c.box.Bottom)) <= 12 {
				best = i
				break
			}
		}
		if best < 0 {
			groups = append(groups, group{box: c.box, count: 1})
			continue
		}
		g := &groups[best]
		g.box = skillRect{min(g.box.Left, c.box.Left), min(g.box.Top, c.box.Top), max(g.box.Right, c.box.Right), max(g.box.Bottom, c.box.Bottom)}
		g.count++
	}
	var best skillRect
	bestDistance := int(^uint(0) >> 1)
	for _, g := range groups {
		if g.count < 3 || g.box.Right-g.box.Left < 20 {
			continue
		}
		b := skillRect{max(band.Left, g.box.Left-12), max(band.Top, g.box.Top-16), min(band.Right, g.box.Right+12), min(band.Bottom, g.box.Bottom+16)}
		if b == band || (b.Right-b.Left)*(b.Bottom-b.Top) >= (band.Right-band.Left)*(band.Bottom-band.Top)/2 {
			continue
		}
		d := absPanel((b.Left+b.Right)/2-point.X) + absPanel((b.Top+b.Bottom)/2-point.Y)
		if d < bestDistance {
			best, bestDistance = b, d
		}
	}
	return best, bestDistance != int(^uint(0)>>1)
}

func (s *skillService) readGridSafetyText(ctx context.Context, img image.Image, region, anchor skillRect, point skillPoint, diagnostics ...map[string]float64) ([]skillOCRLine, error) {
	read := func(img image.Image, origin skillPoint, key string) ([]skillOCRLine, error) {
		started := time.Now()
		lines, _, err := s.readSafetyText(ctx, img, origin, false)
		if len(diagnostics) > 0 {
			diagnostics[0][key] = float64(time.Since(started).Microseconds()) / 1000
			diagnostics[0][key+"Left"] = float64(origin.X)
			diagnostics[0][key+"Top"] = float64(origin.Y)
			diagnostics[0][key+"Width"] = float64(img.Bounds().Dx())
			diagnostics[0][key+"Height"] = float64(img.Bounds().Dy())
		}
		return lines, err
	}
	target := skillGridSafetyTargetRegion(region, anchor, point)
	crop, err := skillVerificationCrop(img, skillPoint{region.Left, region.Top}, target)
	if err != nil {
		return nil, err
	}
	lines, err := read(crop, skillPoint{target.Left, target.Top}, "safetyGridTargetMs")
	if err != nil || len(lines) > 0 {
		return lines, err
	}
	band := skillGridSafetyBandRegion(region, target)
	if band != target && band != region {
		if candidate, ok := skillGridSafetyTextCandidate(img, skillPoint{region.Left, region.Top}, band, point); ok {
			crop, err = skillVerificationCrop(img, skillPoint{region.Left, region.Top}, candidate)
			if err != nil {
				return nil, err
			}
			lines, err = read(crop, skillPoint{candidate.Left, candidate.Top}, "safetyGridCandidateMs")
			if err != nil || len(lines) > 0 {
				return lines, err
			}
		}
		crop, err = skillVerificationCrop(img, skillPoint{region.Left, region.Top}, band)
		if err != nil {
			return nil, err
		}
		lines, err = read(crop, skillPoint{band.Left, band.Top}, "safetyGridBandMs")
		if err != nil || len(lines) > 0 {
			return lines, err
		}
	}
	lines, err = read(img, skillPoint{region.Left, region.Top}, "safetyGridFullMs")
	return lines, err
}

func (s *skillService) readSafetyText(ctx context.Context, img image.Image, origin skillPoint, panelFound bool) ([]skillOCRLine, bool, error) {
	if panelFound {
		lines, err := s.genericOCR(context.WithValue(ctx, skillPanelSafetyOriginalSizeKey{}, true), img, origin)
		if err == nil {
			if _, _, labelsErr := findSkillPanelLabels(lines); labelsErr == nil {
				return lines, true, nil
			}
		}
		if err := ctx.Err(); err != nil {
			return nil, false, err
		}
	}
	lines, err := s.genericOCR(ctx, img, origin)
	return lines, false, err
}

// Read the two independent safety labels from bounded regions. Ambiguous or
// invalid crops fall back to the existing full-panel, double-size read.
func (s *skillService) readPanelSafetyText(ctx context.Context, img image.Image, origin skillPoint, forbidden skillRect) ([]skillOCRLine, bool, error) {
	lines, original, _, err := s.readPanelSafetyTextCached(ctx, img, origin, forbidden, nil)
	return lines, original, err
}

func skillPanelSafetyLabelRegions(panel, forbidden skillRect) (skillRect, skillRect) {
	height := panel.Bottom - panel.Top
	split := max(panel.Top, min(panel.Bottom, forbidden.Top))
	titleBottom := min(split, panel.Top+max(16, height*3/10))
	confirmTop := max(split, panel.Bottom-max(16, height*3/10))
	return skillRect{panel.Left, panel.Top, panel.Right, titleBottom}, skillRect{panel.Left, confirmTop, panel.Right, panel.Bottom}
}

func (s *skillService) readPanelSafetyTextCached(ctx context.Context, img image.Image, origin skillPoint, forbidden skillRect, cache *[2]skillSafetyOCRCache, diagnostics ...map[string]float64) ([]skillOCRLine, bool, int, error) {
	bounds := img.Bounds()
	region := skillRect{origin.X, origin.Y, origin.X + bounds.Dx(), origin.Y + bounds.Dy()}
	title, protected := skillPanelSafetyLabelRegions(region, forbidden)
	actualChecked := false
	// Fallback OCR can locate labels outside the estimated bands. Reuse both
	// actual label crops only when their complete pixels and geometry match.
	if cache != nil && cache[0].valid && cache[1].valid && (cache[0].key.region != title || cache[1].key.region != protected) {
		actualChecked = true
		var cached [2][]skillOCRLine
		var hits [2]bool
		for i := range cache {
			r := cache[i].key.region
			if !region.containsRect(r) {
				continue
			}
			crop, cropErr := skillVerificationCrop(img, origin, r)
			if cropErr != nil {
				continue
			}
			cached[i], hits[i] = cache[i].get(crop, r, forbidden, true)
			if !hits[i] && len(diagnostics) > 0 {
				label := []string{"Title", "Confirm"}[i]
				if reason := cache[i].missReason(crop, r, forbidden, true); reason != "" {
					diagnostics[0]["safety"+label+"ActualMiss_"+reason] = 1
				}
			}
		}
		if hits[0] && hits[1] {
			lines := append(cached[0], cached[1]...)
			if _, _, labelsErr := findSkillPanelLabels(lines); labelsErr == nil {
				return lines, true, 2, nil
			}
		}
		if !hits[0] && hits[1] && cache[0].key.forbidden == forbidden {
			r := cache[0].key.region
			nameRegion := skillRect{region.Left, r.Top, region.Right, r.Bottom}
			if region.containsRect(nameRegion) {
				if crop, cropErr := skillVerificationCrop(img, origin, nameRegion); cropErr == nil {
					for _, original := range []bool{true, false} {
						ocrCtx := ctx
						if original {
							ocrCtx = context.WithValue(ctx, skillPanelSafetyOriginalSizeKey{}, true)
						}
						if fresh, ocrErr := s.genericOCR(ocrCtx, crop, skillPoint{nameRegion.Left, nameRegion.Top}); ocrErr == nil {
							lines := append(fresh, cached[1]...)
							if _, _, labelsErr := findSkillPanelLabels(lines); labelsErr == nil {
								cache[0].store(crop, nameRegion, forbidden, true, fresh)
								return lines, original, 1, nil
							}
						}
					}
				}
			}
		}
	}
	if title.valid() && protected.valid() {
		a, aErr := skillVerificationCrop(img, origin, title)
		b, bErr := skillVerificationCrop(img, origin, protected)
		if aErr == nil && bErr == nil {
			if cache != nil && len(diagnostics) > 0 && !actualChecked {
				for i, item := range []struct {
					img    image.Image
					region skillRect
					label  string
				}{{a, title, "Title"}, {b, protected, "Confirm"}} {
					if reason := cache[i].missReason(item.img, item.region, forbidden, true); reason != "" {
						diagnostics[0]["safety"+item.label+"Miss_"+reason] = 1
					}
				}
			}
			originalCtx := context.WithValue(ctx, skillPanelSafetyOriginalSizeKey{}, true)
			var first, second []skillOCRLine
			var firstHit, secondHit bool
			if cache != nil {
				first, firstHit = cache[0].get(a, title, forbidden, true)
			}
			var firstErr error
			if !firstHit {
				first, firstErr = s.genericOCR(originalCtx, a, skillPoint{title.Left, title.Top})
			}
			if firstErr == nil {
				if cache != nil {
					second, secondHit = cache[1].get(b, protected, forbidden, true)
				}
				var secondErr error
				if !secondHit {
					second, secondErr = s.genericOCR(originalCtx, b, skillPoint{protected.Left, protected.Top})
				}
				if secondErr == nil {
					lines := append(first, second...)
					if _, _, labelsErr := findSkillPanelLabels(lines); labelsErr == nil {
						if cache != nil {
							cache[0].store(a, title, forbidden, true, first)
							cache[1].store(b, protected, forbidden, true, second)
						}
						hits := 0
						if firstHit {
							hits++
						}
						if secondHit {
							hits++
						}
						return lines, true, hits, nil
					}
				}
			}
		}
	}
	if err := ctx.Err(); err != nil {
		return nil, false, 0, err
	}
	lines, err := s.genericOCR(ctx, img, origin)
	if err == nil && cache != nil && title.valid() && protected.valid() {
		panel, confirm, labelsErr := findSkillPanelLabels(lines)
		blocked := false
		for _, line := range lines {
			if normalizeSkillName(line.text) == "ok" {
				blocked = true
			}
		}
		if labelsErr == nil && !blocked {
			if !title.containsRect(panel.bounds) || !protected.containsRect(confirm.bounds) {
				pad := func(r skillRect) skillRect {
					return skillRect{max(region.Left, r.Left-4), max(region.Top, r.Top-4), min(region.Right, r.Right+4), min(region.Bottom, r.Bottom+4)}
				}
				title, protected = pad(panel.bounds), pad(confirm.bounds)
			}
			a, aErr := skillVerificationCrop(img, origin, title)
			b, bErr := skillVerificationCrop(img, origin, protected)
			if aErr == nil && bErr == nil {
				var first, second []skillOCRLine
				for _, line := range lines {
					if title.containsRect(line.bounds) {
						first = append(first, line)
					}
					if protected.containsRect(line.bounds) {
						second = append(second, line)
					}
				}
				cache[0].store(a, title, forbidden, true, first)
				cache[1].store(b, protected, forbidden, true, second)
			}
		}
	}
	return lines, false, 0, err
}

// Check the current capture for a panel before relying on a bounded OCR crop.
// A crop of the grid alone cannot protect a panel that extends beyond the grid.
func primitivePanelSafety(img image.Image, window, reference, anchor, forbidden, crop skillRect, find func(image.Image, skillPoint, skillRect, skillRect) (skillRect, error)) (bool, error) {
	found, _, err := primitivePanelSafetyRegion(img, window, reference, anchor, forbidden, crop, find)
	return found, err
}

func primitivePanelSafetyRegion(img image.Image, window, reference, anchor, forbidden, crop skillRect, find func(image.Image, skillPoint, skillRect, skillRect) (skillRect, error)) (bool, skillRect, error) {
	if !window.containsRect(reference) || !reference.containsRect(anchor) {
		return false, crop, fmt.Errorf("input reference is unavailable")
	}
	panel, err := find(img, skillPoint{window.Left, window.Top}, reference, anchor)
	expectsPanel := (forbidden.Right-forbidden.Left)*(forbidden.Bottom-forbidden.Top) > 100
	if errors.Is(err, errSkillPanelNotFound) {
		if expectsPanel {
			return false, crop, fmt.Errorf("confirmation area could not be verified")
		}
		if !crop.containsRect(reference) {
			return false, crop, fmt.Errorf("grid safety area is incomplete")
		}
		return false, crop, nil
	}
	if err != nil {
		return false, crop, fmt.Errorf("screen rectangles are unclear: %w", err)
	}
	if !expectsPanel || !window.containsRect(panel) {
		return false, crop, fmt.Errorf("visible panel is outside the verified safety area")
	}
	expanded := skillRect{min(crop.Left, panel.Left), min(crop.Top, panel.Top), max(crop.Right, panel.Right), max(crop.Bottom, panel.Bottom)}
	if !window.containsRect(expanded) || expanded == window {
		return false, crop, fmt.Errorf("panel safety area is invalid")
	}
	return true, expanded, nil
}

// Ambiguous or missed expected panel borders may be checked using independent
// panel labels and confirmation boundary; verifyPrimitiveTarget remains required.
func primitiveCanVerifyAmbiguousPanel(window, reference, anchor, forbidden, crop skillRect, err error) bool {
	if err == nil || errors.Is(err, errSkillPanelNotFound) {
		return false
	}
	message := err.Error()
	if message != "confirmation area could not be verified" && !strings.Contains(message, "uniquely identify extraction panel") && !strings.Contains(message, "too many possible extraction") {
		return false
	}
	return window.containsRect(reference) && reference.containsRect(anchor) && window.containsRect(crop) && crop != window && crop.containsRect(forbidden) && (forbidden.Right-forbidden.Left)*(forbidden.Bottom-forbidden.Top) > 100
}

func primitiveVerifyGridReference(img image.Image, window, reference, anchor skillRect) error {
	if !window.containsRect(reference) || !reference.containsRect(anchor) {
		return fmt.Errorf("grid reference could not be verified")
	}
	observed, _, err := findSkillGridForButton(img, skillPoint{window.Left, window.Top}, anchor)
	if err == nil && skillRectsNear(reference, observed, max(6, (anchor.Bottom-anchor.Top)/3)) && !skillGreenRowBoundary(img, window, observed) {
		return nil
	}
	titleGrid, titleErr := findSkillGridForTitle(img, skillPoint{window.Left, window.Top}, anchor)
	if titleErr == nil && skillRectsNear(reference, titleGrid, max(6, (anchor.Bottom-anchor.Top)/3)) {
		return nil
	}
	// A selected row can interrupt the button-side border and look like the
	// window top. Locate the title-bar close control independently and require
	// its full-height window boundaries to agree with the saved reference.
	width, height := anchor.Right-anchor.Left, anchor.Bottom-anchor.Top
	titleArea := skillRect{max(window.Left, reference.Right-5*width), max(window.Top, reference.Top), min(window.Right, reference.Right), min(window.Bottom, reference.Top+4*height)}
	components, componentErr := skillPanelComponents(img, skillPoint{window.Left, window.Top}, titleArea, func(r, g, b uint32) bool {
		return r >= 90*257 && g >= 90*257 && b >= 90*257
	})
	if componentErr == nil {
		for _, component := range components {
			candidate := component.box
			w, h := candidate.Right-candidate.Left, candidate.Bottom-candidate.Top
			if w < 6 || w > 20 || h < 8 || h > 24 || w*2 < h || w > h+3 || component.pixels < 20 || component.pixels*4 < w*h || component.pixels*4 > 3*w*h {
				continue
			}
			observed, err := findSkillGridForTitle(img, skillPoint{window.Left, window.Top}, candidate)
			if err == nil && skillRectsNear(reference, observed, max(6, height/3)) {
				return nil
			}
			if skillReferenceBordersMatch(img, window, reference, candidate) {
				return nil
			}
		}
	}
	return fmt.Errorf("grid reference could not be verified")
}

func skillGreenRowBoundary(img image.Image, window, rect skillRect) bool {
	b := img.Bounds()
	for y := max(window.Top, rect.Top-3); y < min(window.Bottom, rect.Top+4); y++ {
		green := 0
		for x := rect.Left; x < rect.Right; x++ {
			r, g, blue, _ := img.At(b.Min.X+x-window.Left, b.Min.Y+y-window.Top).RGBA()
			if g > 60*257 && g*10 > r*12 && g*10 > blue*12 {
				green++
			}
		}
		if green*2 >= rect.Right-rect.Left {
			return true
		}
	}
	return false
}

// Verify the horizontal boundaries and most of the right boundary independently
// of the interrupted button-side edge run. The title control must be an X.
func skillReferenceBordersMatch(img image.Image, window, ref, title skillRect) bool {
	b := img.Bounds()
	gray := func(x, y int) int {
		r, g, blue, _ := img.At(b.Min.X+x-window.Left, b.Min.Y+y-window.Top).RGBA()
		return int((r + g + blue) / (3 * 257))
	}
	w, h := title.Right-title.Left, title.Bottom-title.Top
	var cells [9]int
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			if gray(title.Left+x, title.Top+y) >= 90 {
				cells[3*(y*3/h)+x*3/w]++
			}
		}
	}
	if cells[0] == 0 || cells[2] == 0 || cells[4] == 0 || cells[6] == 0 || cells[8] == 0 || cells[4] < cells[3]+cells[5] {
		return false
	}
	const tolerance = 6
	horizontal := func(expected int) bool {
		for y := max(window.Top+2, expected-tolerance); y <= min(window.Bottom-3, expected+tolerance); y++ {
			matches := 0
			for x := ref.Left; x < ref.Right; x++ {
				if absPanel(gray(x, y-2)-gray(x, y+2)) > 6 {
					matches++
				}
			}
			if matches*10 >= (ref.Right-ref.Left)*8 {
				return true
			}
		}
		return false
	}
	if !horizontal(ref.Top) || !horizontal(ref.Bottom-1) {
		return false
	}
	leftMatches := false
	for x := max(window.Left+2, ref.Left-tolerance); x <= min(window.Right-3, ref.Left+tolerance); x++ {
		matchingQuarters, totalMatches := 0, 0
		for quarter := 0; quarter < 4; quarter++ {
			start := ref.Top + (ref.Bottom-ref.Top)*quarter/4
			end := ref.Top + (ref.Bottom-ref.Top)*(quarter+1)/4
			matches := 0
			for y := start; y < end; y++ {
				if absPanel(gray(x-2, y)-gray(x+2, y)) > 6 {
					matches++
				}
			}
			totalMatches += matches
			if matches*10 >= (end-start)*6 {
				matchingQuarters++
			}
		}
		if matchingQuarters >= 3 && totalMatches*10 >= (ref.Bottom-ref.Top)*6 {
			leftMatches = true
			break
		}
	}
	if !leftMatches {
		return false
	}
	for x := max(window.Left+2, ref.Right-tolerance); x <= min(window.Right-3, ref.Right+tolerance); x++ {
		matchingQuarters := 0
		totalMatches := 0
		for quarter := 0; quarter < 4; quarter++ {
			start := ref.Top + (ref.Bottom-ref.Top)*quarter/4
			end := ref.Top + (ref.Bottom-ref.Top)*(quarter+1)/4
			matches := 0
			for y := start; y < end; y++ {
				if absPanel(gray(x-2, y)-gray(x+2, y)) > 6 {
					matches++
				}
			}
			totalMatches += matches
			if matches*10 >= (end-start)*6 {
				matchingQuarters++
			}
		}
		if matchingQuarters >= 3 && totalMatches*10 >= (ref.Bottom-ref.Top)*6 {
			return true
		}
	}
	return false
}

func primitiveVerifyGrid(session *skillPrimitiveSession, img image.Image, origin skillPoint) error {
	matches, err := skillVerificationPatchMatches(img, origin, session.gridReference)
	if err != nil || !matches || !session.grid.valid() || !session.button.valid() {
		return fmt.Errorf("skill grid changed")
	}
	if len(session.enabledButton) == 0 {
		return nil
	}
	buttonImg, err := skillVerificationCrop(img, origin, session.button)
	if err != nil {
		return fmt.Errorf("skill grid changed")
	}
	_, err = classifySkillButton(buttonImg, session.enabledButton)
	if err != nil {
		return fmt.Errorf("skill grid changed")
	}
	return nil
}

// A saved close target is usable only if the current OCR independently
// identifies the same extraction panel and close control.
func recoverySkillPanelClose(cal skillVisionCalibration, window skillWindow, lines []skillOCRLine) (skillPoint, error) {
	if cal.Input.Window != window || !cal.PanelTitle.valid() || !cal.Input.Forbidden.valid() || !cal.PanelClosed.Region.valid() || !window.Bounds.containsRect(cal.PanelClosed.Region) {
		return skillPoint{}, fmt.Errorf("saved panel geometry is unavailable")
	}
	title, confirm, err := findSkillPanelLabels(lines)
	if err != nil || !skillRectsNear(title.bounds, cal.PanelTitle, 12) || !cal.Input.Forbidden.containsRect(confirm.bounds) {
		return skillPoint{}, fmt.Errorf("open panel could not be verified")
	}
	point, err := findSkillPanelClose(lines, title.bounds, cal.Input.Forbidden)
	if err != nil || absPanel(point.X-cal.Input.PanelClose.X) > 5 || absPanel(point.Y-cal.Input.PanelClose.Y) > 5 || !window.Bounds.contains(point) {
		return skillPoint{}, fmt.Errorf("open panel close target could not be verified")
	}
	return point, nil
}

func primitiveSkillPanelValue(img image.Image, window skillWindow, panel skillRect, lines []skillOCRLine, selected string) (skillPoint, skillRect, error) {
	origin := skillPoint{window.Bounds.Left, window.Bounds.Top}
	title, confirm, err := findSkillPanelLabels(lines)
	if err != nil || selected != "" && !skillTitleMatches(title.text, selected) {
		return skillPoint{}, skillRect{}, fmt.Errorf("extraction panel title changed")
	}
	protected, err := skillPanelProtection(img, origin, title.bounds, confirm.bounds)
	if err != nil {
		return skillPoint{}, skillRect{}, err
	}
	values, err := skillPanelVisualValues(img, origin, skillCalibrationAnchors{PanelTitle: title.bounds, Confirm: confirm.bounds}, window.Bounds)
	if err != nil || len(values) != 1 {
		return skillPoint{}, skillRect{}, fmt.Errorf("extraction value controls are unclear")
	}
	value := values[0].bounds
	height := value.Bottom - value.Top
	digitTop, digitBottom := max(title.bounds.Bottom, value.Top-3), min(protected.Top, value.Bottom+3)
	search := skillRect{max(panel.Left, value.Left-6*height), max(title.bounds.Bottom, value.Top-3*height), min(panel.Right, value.Right+6*height), digitBottom}
	digits := skillRect{search.Left, digitTop, search.Right, digitBottom}
	point, valueArea, err := findCurrentSkillIncrement(img, origin, search, digits)
	if err != nil {
		return skillPoint{}, skillRect{}, fmt.Errorf("increment control is unclear: %w (search %v digits %v)", err, search, digits)
	}
	if protected.contains(point) || !panel.contains(point) {
		return skillPoint{}, skillRect{}, fmt.Errorf("increment control is unclear or protected")
	}
	return point, valueArea, nil
}

func primitiveSkillViewport(img image.Image, origin skillPoint, grid skillGridDetection, lines []skillOCRLine) (skillViewport, error) {
	pageLine, err := uniqueSkillOCRLine(lines, skillPagePattern.MatchString, "page indicator")
	if err != nil {
		return skillViewport{}, err
	}
	parts := skillPagePattern.FindStringSubmatch(pageLine.text)
	page, err := strconv.Atoi(parts[1])
	if err != nil || page < 1 {
		return skillViewport{}, fmt.Errorf("page indicator is unclear")
	}
	track, err := skillVerificationCrop(img, origin, grid.Scrollbar)
	if err != nil {
		return skillViewport{}, err
	}
	top, bottom, err := skillThumbBounds(track, color.RGBA{R: grid.ThumbColor.R, G: grid.ThumbColor.G, B: grid.ThumbColor.B, A: 255})
	if err != nil {
		return skillViewport{}, err
	}
	view := skillViewport{Page: page, AtTop: top, AtBottom: bottom}
	candidates := detectionCandidateRows(grid, lines)
	for i := 0; i < grid.RowCount; i++ {
		nameRegion := shiftSkillRect(grid.Name, i*grid.RowHeight)
		nameImg, err := skillVerificationCrop(img, origin, nameRegion)
		if err != nil {
			return skillViewport{}, err
		}
		if skillNameAreaIsBlank(nameImg) {
			continue
		}
		var rows []detectionCandidate
		for _, candidate := range candidates {
			if nameRegion.contains(candidate.point) {
				rows = append(rows, candidate)
			}
		}
		if len(rows) != 1 {
			return skillViewport{}, fmt.Errorf("skill name on row %d is unclear", i+1)
		}
		var values []string
		for _, line := range lines {
			if line.bounds.Left >= grid.Points.Left && line.bounds.Right <= grid.Points.Right && grid.Grid.containsRect(line.bounds) && skillPointsPattern.MatchString(strings.TrimSpace(line.text)) && absPanel(skillPanelCenter(line.bounds).Y-rows[0].point.Y) <= max(6, line.bounds.Bottom-line.bounds.Top) {
				values = append(values, strings.TrimSpace(line.text))
			}
		}
		if len(values) != 1 {
			return skillViewport{}, fmt.Errorf("skill points on row %d are unclear", i+1)
		}
		view.Rows = append(view.Rows, skillVisibleRow{Name: rows[0].name, Points: values[0], Position: rows[0].point, Page: page})
	}
	if len(view.Rows) == 0 {
		return skillViewport{}, fmt.Errorf("no readable skill rows")
	}
	return view, nil
}

func (s *skillService) handle(owner *directPeer, request skillRPC) {
	if !directTimingID.MatchString(request.RequestID) {
		return
	}
	switch request.Action {
	case "window-resize-drag":
		go func() {
			skillRespond(owner, request.RequestID, true, dragResizeWindow(owner.done, request.Window, request.Edges, request.LockAspect))
		}()
		return
	case "map-catalog", "map-list", "map-tile", "map-data-directory":
		go func() {
			if request.Action == "map-data-directory" {
				archives, err := mapArchives("")
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				skillRespond(owner, request.RequestID, filepath.Dir(archives[0]), nil)
				return
			}
			wanted := ""
			if request.Action == "map-tile" {
				wanted = request.MapTile
			}
			if request.Action == "map-catalog" {
				result, err := mapCatalog(request.MapDirectory)
				skillRespond(owner, request.RequestID, result, err)
				return
			}
			prefix := request.MapID
			if prefix == "" {
				prefix = mapPrefix
			}
			result, err := mapEntriesFor(request.MapDirectory, prefix, wanted)
			skillRespond(owner, request.RequestID, result, err)
		}()
		return
	case "crafting-calibrate", "crafting-read":
		go s.handleCraftingRead(owner, request)
		return
	case "mining-subscribe":
		s.subscribeMining(owner, request.RequestID)
		return
	case "mining-next":
		go s.nextMining(owner, request.RequestID)
		return
	case "mining-calibrate", "mining-read":
		go s.handleMining(owner, request)
		return
	case "primitive-begin", "primitive-hide-overlays":
		if !directIdentity.MatchString(request.OverlayID) {
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("invalid scanner overlay"))
			return
		}
		ctx, cancel := context.WithCancel(context.Background())
		session := &skillPrimitiveSession{ctx: ctx, cancel: cancel, ready: make(chan struct{}), done: make(chan struct{}), report: skillScanDiagnostic{Stage: "starting"}}
		s.mu.Lock()
		if s.primitives[owner] != nil {
			s.mu.Unlock()
			cancel()
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("scanner session already active"))
			return
		}
		s.primitives[owner] = session
		s.mu.Unlock()
		go prewarmRapidSkillOCR(ctx)
		go func() {
			defer cancel()
			go func() {
				select {
				case <-owner.done:
					cancel()
				case <-ctx.Done():
				}
			}()
			env := s.autoEnvironment(ctx, request.OverlayID)
			window, finish, err := beginSkillVisibility(ctx, env, nil)
			session.mu.Lock()
			session.env, session.window, session.err = env, window, err
			session.detection.Window = window
			session.mu.Unlock()
			close(session.ready)
			if err != nil {
				session.mu.Lock()
				session.report.Stage, session.report.Outcome = "starting", err.Error()
				session.diagnostic = s.saveScanDiagnostic(session.report)
				diagnostic := session.diagnostic
				session.mu.Unlock()
				skillRespond(owner, request.RequestID, nil, fmt.Errorf("%w. %s", err, diagnostic))
			} else {
				skillRespond(owner, request.RequestID, map[string]interface{}{"window": window}, nil)
				<-ctx.Done()
				session.mu.Lock()
				session.err = finish()
				if session.report.Outcome == "" {
					session.report.Outcome = "Scanner session disconnected or canceled"
				}
				if session.err != nil {
					session.report.Outcome += "; overlay restoration failed: " + session.err.Error()
				}
				if session.detection.Outcome == "" {
					session.detection.Outcome = session.report.Outcome
				}
				s.saveDiagnostic(session.detectionImage, session.detection)
				session.diagnostic = s.saveScanDiagnostic(session.report)
				session.mu.Unlock()
			}
			s.mu.Lock()
			if s.primitives[owner] == session {
				delete(s.primitives, owner)
			}
			s.mu.Unlock()
			close(session.done)
		}()
	case "primitive-ocr-frame", "primitive-components-frame", "primitive-drop-frame":
		s.mu.Lock()
		store := s.snapshots[owner]
		s.mu.Unlock()
		if store == nil || request.SnapshotID == 0 {
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("scanner snapshot unavailable"))
			return
		}
		if request.Action == "primitive-drop-frame" {
			store.drop(request.SnapshotID)
			skillRespond(owner, request.RequestID, map[string]interface{}{"ok": true}, nil)
			return
		}
		img, err := store.crop(request.SnapshotID, request.Region)
		if err != nil {
			skillRespond(owner, request.RequestID, nil, err)
			return
		}
		if request.Action == "primitive-components-frame" {
			result, err := skillGenericComponents(img, request.Region, request.ColorFilter)
			skillRespond(owner, request.RequestID, map[string]interface{}{"components": result}, err)
			return
		}
		go func() {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			go func() {
				select {
				case <-owner.done:
					cancel()
				case <-ctx.Done():
				}
			}()
			if (request.Scale != 0 && request.Scale != 2) || (request.Scale == 2 && (!request.Numeric || (request.Engine != "rapid" && request.Engine != "tesseract") || request.SingleCharacter)) || (request.Scale == 0 && (request.Engine != "" && request.Engine != "auto" && request.Engine != "tesseract" && request.Engine != "skill-digit" || request.SingleCharacter && (!request.Numeric || request.Engine != "tesseract") || request.Engine == "skill-digit" && !request.Numeric)) {
				skillRespond(owner, request.RequestID, nil, fmt.Errorf("invalid OCR engine"))
				return
			}
			if request.Numeric {
				var value string
				var err error
				if request.Scale == 2 {
					value, err = recognizeSkillDoubleSize(ctx, img, request.Engine)
				} else if request.Engine == "skill-digit" {
					value, err = recognizeSkillDigit(ctx, img)
				} else if request.SingleCharacter {
					value, err = s.primitiveSingleCharacter(ctx, img)
				} else if request.Engine == "tesseract" {
					value, err = acceptSkillFallback(ctx, img, true, "", tesseractSkillText)
				} else {
					value, err = s.primitiveNumeric(ctx, img, true)
				}
				skillRespond(owner, request.RequestID, map[string]interface{}{"text": value}, err)
				return
			}
			ocr := s.genericOCR
			if request.Engine == "tesseract" {
				ocr = s.genericFallbackOCR
			}
			lines, err := ocr(ctx, img, skillPoint{request.Region.Left, request.Region.Top})
			result := make([]map[string]interface{}, 0, len(lines))
			for _, line := range lines {
				result = append(result, map[string]interface{}{"text": line.text, "bounds": line.bounds})
			}
			skillRespond(owner, request.RequestID, map[string]interface{}{"lines": result}, err)
		}()
	case "primitive-reactivate":
		s.mu.Lock()
		session := s.primitives[owner]
		s.mu.Unlock()
		if session == nil {
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("scanner session unavailable"))
			return
		}
		go func() {
			select {
			case <-session.ready:
			case <-session.ctx.Done():
				skillRespond(owner, request.RequestID, nil, session.ctx.Err())
				return
			}
			session.mu.Lock()
			defer session.mu.Unlock()
			if session.err != nil {
				skillRespond(owner, request.RequestID, nil, session.err)
				return
			}
			err := reactivateSkillWindow(session.env, session.window)
			skillRespond(owner, request.RequestID, map[string]interface{}{"ok": err == nil}, err)
		}()
		return
	case "primitive-capture", "primitive-capture-frame", "primitive-ocr", "primitive-sample", "primitive-components", "primitive-edges", "primitive-rectangle", "primitive-click", "primitive-scroll-at", "primitive-save-diagnostic", "primitive-bind-regions", "primitive-reference-button", "primitive-find-grid", "primitive-find-panel", "primitive-open-panel", "primitive-close-panel", "primitive-read-value", "primitive-increment", "primitive-read-rows", "primitive-select-skill", "primitive-verify-selected", "primitive-scroll", "primitive-next-page", "primitive-rearm":
		s.mu.Lock()
		session := s.primitives[owner]
		s.mu.Unlock()
		if session == nil {
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("scanner session unavailable"))
			return
		}
		go func() {
			select {
			case <-session.ready:
			case <-session.ctx.Done():
				skillRespond(owner, request.RequestID, nil, session.ctx.Err())
				return
			}
			session.mu.Lock()
			defer session.mu.Unlock()
			session.report.Stage = strings.TrimPrefix(request.Action, "primitive-")
			if session.err != nil {
				skillRespond(owner, request.RequestID, nil, session.err)
				return
			}
			region := request.Region
			if request.Action == "primitive-click" || request.Action == "primitive-scroll-at" || request.Action == "primitive-save-diagnostic" || request.Action == "primitive-bind-regions" || request.Action == "primitive-reference-button" || request.Action == "primitive-find-grid" || request.Action == "primitive-find-panel" || request.Action == "primitive-open-panel" || request.Action == "primitive-close-panel" || request.Action == "primitive-read-value" || request.Action == "primitive-increment" || request.Action == "primitive-read-rows" || request.Action == "primitive-select-skill" || request.Action == "primitive-verify-selected" || request.Action == "primitive-scroll" || request.Action == "primitive-next-page" || request.Action == "primitive-rearm" {
				region = session.window.Bounds
			}
			if !session.window.Bounds.containsRect(region) || int64(region.Right-region.Left)*int64(region.Bottom-region.Top) > 20_000_000 {
				skillRespond(owner, request.RequestID, nil, fmt.Errorf("invalid capture region"))
				return
			}
			captureStarted := time.Now()
			var img image.Image
			var err error
			if request.FrameID != nil {
				if request.Action == "primitive-save-diagnostic" && session.stepFrame.image != nil && session.stepFrame.id == *request.FrameID {
					img = session.stepFrame.image
				} else {
					img, err = session.stepFrame.capture(session.ctx, session.env, session.window, *request.FrameID, region, request.Action == "primitive-click" || request.Action == "primitive-scroll-at", s.autoCapture)
				}
			} else {
				err = guardedSkillOperation(session.ctx, session.env, session.window, region, func() error { var e error; img, e = s.autoCapture(region); return e })
			}
			captureMs := float64(time.Since(captureStarted).Microseconds()) / 1000
			if err != nil {
				skillRespond(owner, request.RequestID, nil, err)
				return
			}
			if request.Action == "primitive-capture-frame" {
				if region == session.window.Bounds {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("full-window snapshots are not allowed"))
					return
				}
				s.mu.Lock()
				select {
				case <-owner.done:
					s.mu.Unlock()
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("scanner connection closed"))
					return
				default:
				}
				if s.snapshots == nil {
					s.snapshots = make(map[*directPeer]*skillSnapshots)
				}
				store := s.snapshots[owner]
				if store == nil {
					store = newSkillSnapshots(2048, 512*1024*1024)
					s.snapshots[owner] = store
				}
				s.mu.Unlock()
				id, err := store.add(img, region)
				skillRespond(owner, request.RequestID, map[string]interface{}{"snapshotId": id}, err)
				return
			}
			if session.detectionImage == nil && region == session.window.Bounds && request.Action == "primitive-components" {
				session.detectionImage = img
			}
			session.report.Region, session.report.image = region, img
			if request.Action == "primitive-save-diagnostic" {
				report := session.report
				report.Outcome, report.Stage, report.Page, report.Row = strings.TrimSpace(request.Outcome), strings.TrimSpace(request.FailedStage), request.Page, request.Row
				if len(report.Outcome) > 500 {
					report.Outcome = report.Outcome[:500]
				}
				if len(report.Stage) > 100 {
					report.Stage = report.Stage[:100]
				}
				if report.Page < 0 || report.Page > 1000 || report.Row < 0 || report.Row > 1000 {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("invalid diagnostic position"))
					return
				}
				path := s.saveScanDiagnostic(report)
				session.savedReport = &report
				skillRespond(owner, request.RequestID, map[string]interface{}{"diagnostic": path}, nil)
				return
			}
			if request.Action == "primitive-click" || request.Action == "primitive-scroll-at" {
				click := request.Action == "primitive-click"
				if click && (request.ClickCount < 0 || request.ClickCount > 10) {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("invalid click count"))
					return
				}
				if click {
					session.report.ClickPosition = &skillPoint{X: request.Point.X, Y: request.Point.Y}
					session.report.ReceivingWindow = 0
				}
				timings := map[string]float64{"captureMs": captureMs}
				if request.Park != nil && (!session.window.Bounds.contains(*request.Park) || request.Forbidden.contains(*request.Park)) {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("unsafe pointer parking position"))
					return
				}
				var lines []skillOCRLine
				var safetyImage image.Image
				var cachedRegion skillRect
				var cachedForbidden skillRect
				var cachedPanel, cacheHit bool
				if click {
					safetyRegion, safetyErr := primitiveSafetyRegion(session.window.Bounds, request.Point, request.Forbidden, request.SafetyRegion)
					if safetyErr != nil {
						skillRespond(owner, request.RequestID, nil, safetyErr)
						return
					}
					visualStarted := time.Now()
					panelFound, expandedSafetyRegion, safetyErr := primitivePanelSafetyRegion(img, session.window.Bounds, request.Reference, request.Anchor, request.Forbidden, safetyRegion, func(image image.Image, origin skillPoint, grid, anchor skillRect) (skillRect, error) {
						if (request.Forbidden.Right-request.Forbidden.Left)*(request.Forbidden.Bottom-request.Forbidden.Top) > 100 {
							return findSkillPanelRegionWithFaintFallback(image, origin, grid, anchor, &request.Point)
						}
						return findSkillPanelNearPoint(image, origin, grid, anchor, request.Point)
					})
					safetyRegion = expandedSafetyRegion
					if primitiveCanVerifyAmbiguousPanel(session.window.Bounds, request.Reference, request.Anchor, request.Forbidden, safetyRegion, safetyErr) {
						// Label OCR and verifyPrimitiveTarget below must independently establish
						// the real protected boundary before any click is sent.
						panelFound, safetyErr = true, nil
						timings["safetyPanelLabelFallback"] = 1
					}
					if safetyErr == nil && !panelFound {
						safetyErr = s.verifyGridReference(img, session.window.Bounds, request.Reference, request.Anchor)
					}
					timings["safetyVisualMs"] = float64(time.Since(visualStarted).Microseconds()) / 1000
					if safetyErr != nil {
						session.report.safetyImage = img
						session.report.SafetyReference = &request.Reference
						session.report.SafetyCrop = &safetyRegion
						session.report.SafetyAnchor = &request.Anchor
						session.report.SafetyError = safetyErr.Error()
						observed, _, observeErr := findSkillGridForButton(img, skillPoint{session.window.Bounds.Left, session.window.Bounds.Top}, request.Anchor)
						if observeErr == nil {
							session.report.SafetyObserved = &observed
						} else {
							session.report.SafetyError += "; " + observeErr.Error()
						}
						skillRespond(owner, request.RequestID, nil, safetyErr)
						return
					}
					ocrImage := img
					if request.SafetyRegion != nil {
						ocrImage, safetyErr = skillVerificationCrop(img, skillPoint{region.Left, region.Top}, safetyRegion)
						if safetyErr != nil {
							skillRespond(owner, request.RequestID, nil, safetyErr)
							return
						}
					}
					if !panelFound {
						if two, four, comparable := session.gridChanges.observe(ocrImage, safetyRegion); comparable {
							timings["safetyGridChangedTwoBands"] = float64(two)
							timings["safetyGridChangedFourBands"] = float64(four)
						}
					}
					ocrStarted := time.Now()
					ocrReport := &skillDiagnostic{OCRTiming: &skillOCRTiming{}}
					ocrCtx := context.WithValue(session.ctx, skillDiagnosticKey{}, ocrReport)
					safetyImage, cachedRegion, cachedPanel = ocrImage, safetyRegion, panelFound
					cachedForbidden = request.Forbidden
					if !panelFound {
						cachedForbidden = skillGridSafetyTargetRegion(safetyRegion, request.Anchor, request.Point)
					}
					var originalUsed bool
					lines, cacheHit = session.safetyOCR.get(ocrImage, safetyRegion, cachedForbidden, panelFound)
					if cacheHit {
						timings["safetyCacheHit"] = 1
					} else if panelFound {
						var hits int
						lines, originalUsed, hits, err = s.readPanelSafetyTextCached(ocrCtx, ocrImage, skillPoint{safetyRegion.Left, safetyRegion.Top}, request.Forbidden, &session.panelSafetyOCR, timings)
						if hits > 0 {
							timings["safetyRegionCacheHits"] = float64(hits)
						}
					} else {
						lines, err = s.readGridSafetyText(ocrCtx, ocrImage, safetyRegion, request.Anchor, request.Point, timings)
					}
					if panelFound && !cacheHit {
						if originalUsed {
							timings["safetyOriginalUsed"] = 1
						} else {
							timings["safetyOriginalFallback"] = 1
						}
					}
					timings["safetyOcrMs"] = float64(time.Since(ocrStarted).Microseconds()) / 1000
					for key, value := range skillOCRTimingParts(ocrReport.OCRTiming) {
						timings[key] = value
					}
					if err != nil {
						skillRespond(owner, request.RequestID, nil, err)
						return
					}
					if (request.Forbidden.Right-request.Forbidden.Left)*(request.Forbidden.Bottom-request.Forbidden.Top) > 100 {
						if _, _, err = findSkillPanelLabels(lines); err != nil {
							skillRespond(owner, request.RequestID, nil, fmt.Errorf("confirmation area could not be verified"))
							return
						}
					}
				}
				if err := verifyPrimitiveTarget(img, session.window, request.Point, request.ProofRegion, request.Proof, request.Forbidden, lines, click); err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				if click && !cacheHit && session.ctx.Err() == nil {
					session.safetyOCR.store(safetyImage, cachedRegion, cachedForbidden, cachedPanel, lines)
				}
				if request.FrameID != nil {
					session.stepFrame.consume()
				}
				if request.ResumePointer {
					mouse, err := s.newMouse()
					if err != nil {
						skillRespond(owner, request.RequestID, nil, err)
						return
					}
					current, err := mouse.position()
					if err != nil {
						skillRespond(owner, request.RequestID, nil, fmt.Errorf("could not read pointer position: %w", err))
						return
					}
					session.pointer, session.hasPointer = current, true
				}
				if click {
					inputStarted := time.Now()
					clickCount := request.ClickCount
					if clickCount == 0 {
						clickCount = 1
					}
					mouse, completed, err := s.primitiveClicks(session, request.Point, clickCount)
					timings["inputMs"] = float64(time.Since(inputStarted).Microseconds()) / 1000
					timings["clicksCompleted"] = float64(completed)
					if errors.Is(err, errSkillTargetObstructed) {
						skillRespond(owner, request.RequestID, map[string]interface{}{"ok": false, "reason": "obstructed", "completed": completed, "timings": timings}, nil)
						return
					}
					if errors.Is(err, errSkillPointerMoved) && completed > 0 {
						skillRespond(owner, request.RequestID, map[string]interface{}{"ok": false, "reason": "pointer-moved", "completed": completed, "timings": timings}, nil)
						return
					}
					parkStarted := time.Now()
					if err == nil && request.Park != nil {
						err = skillWait(session.ctx, 200*time.Millisecond)
					}
					if err == nil && request.Park != nil {
						park := *request.Park
						if !session.window.Bounds.contains(park) || request.Forbidden.contains(park) {
							err = fmt.Errorf("unsafe pointer parking position")
						} else {
							err = guardedSkillOperation(session.ctx, session.env, session.window, skillRect{park.X, park.Y, park.X + 1, park.Y + 1}, func() error {
								if !mouse.unobstructed(session.window, park) {
									return fmt.Errorf("pointer parking position is obstructed")
								}
								return mouse.move(park)
							})
							if err == nil {
								session.pointer = park
							}
						}
					}
					timings["parkMs"] = float64(time.Since(parkStarted).Microseconds()) / 1000
					skillRespond(owner, request.RequestID, map[string]interface{}{"ok": true, "timings": timings}, err)
					return
				}
				if request.Delta == 0 || request.Delta < -120 || request.Delta > 120 {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("invalid scroll amount"))
					return
				}
				mouse, err := s.newMouse()
				if err == nil && session.hasPointer {
					var p skillPoint
					p, err = mouse.position()
					if err == nil && p != session.pointer {
						err = errSkillPointerMoved
					}
				}
				if err == nil {
					err = guardedSkillOperation(session.ctx, session.env, session.window, skillRect{request.Point.X, request.Point.Y, request.Point.X + 1, request.Point.Y + 1}, func() error {
						if !mouse.unobstructed(session.window, request.Point) {
							return fmt.Errorf("scroll target is obstructed: %w", errSkillTargetObstructed)
						}
						if err := mouse.move(request.Point); err != nil {
							return err
						}
						p, err := mouse.position()
						if err != nil || p != request.Point {
							return errSkillPointerMoved
						}
						return mouse.scroll(request.Delta)
					})
				}
				if errors.Is(err, errSkillTargetObstructed) {
					skillRespond(owner, request.RequestID, map[string]interface{}{"ok": false, "reason": "obstructed", "completed": 0}, nil)
					return
				}
				if err == nil {
					session.pointer, session.hasPointer = request.Point, true
				}
				skillRespond(owner, request.RequestID, map[string]interface{}{"ok": true}, err)
				return
			}
			if request.Action == "primitive-bind-regions" {
				origin := skillPoint{region.Left, region.Top}
				proposed, button := request.Region, request.Button
				width, height := button.Right-button.Left, button.Bottom-button.Top
				if !session.window.Bounds.containsRect(proposed) || !proposed.containsRect(button) || width < 8 || height < 8 || width > 64 || height > 64 {
					skillRespond(owner, request.RequestID, map[string]interface{}{"accepted": false}, nil)
					return
				}
				lines, err := s.primitiveOCR(session.ctx, img, origin)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				anchors, err := findSkillGridAnchorsMatchingPage(lines, skillPagePattern.MatchString)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				if !proposed.containsRect(anchors.NameHeader) || !proposed.containsRect(anchors.PointsHeader) || button.Left < anchors.PointsHeader.Left-4*(anchors.PointsHeader.Bottom-anchors.PointsHeader.Top) || button.Top <= anchors.PointsHeader.Bottom+4*(anchors.PointsHeader.Bottom-anchors.PointsHeader.Top) {
					skillRespond(owner, request.RequestID, map[string]interface{}{"accepted": false}, nil)
					return
				}
				search := skillRect{max(proposed.Left, button.Left-5*width), max(proposed.Top, button.Top-height), min(proposed.Right, button.Right+width), min(proposed.Bottom, button.Bottom+height)}
				components, err := skillPanelComponents(img, origin, search, func(r, g, b uint32) bool { return r >= 9000 && b >= 6300 && uint64(r)*100 >= uint64(g)*105 && b >= g })
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				matched, companion := false, false
				for _, c := range components {
					cw, ch := c.box.Right-c.box.Left, c.box.Bottom-c.box.Top
					if absPanel(cw-width) > width/2 || absPanel(ch-height) > height/2 || absPanel(skillPanelCenter(c.box).Y-skillPanelCenter(button).Y) > height/2 {
						continue
					}
					if skillRectsNear(c.box, button, 4) {
						matched = true
					}
					if c.box.Right < button.Left && button.Left-c.box.Right <= 3*width {
						companion = true
					}
				}
				if !matched || !companion {
					skillRespond(owner, request.RequestID, map[string]interface{}{"accepted": false}, nil)
					return
				}
				pixels, err := sampleSkillVerificationPatch(img, origin, anchors.NameHeader)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				session.grid, session.button = proposed, button
				session.gridReference = skillVerificationPatch{Region: anchors.NameHeader, Pixels: pixels}
				session.detectionImage, session.detection.Lines = img, append([]skillOCRLine(nil), lines...)
				buttonImg, err := skillVerificationCrop(img, origin, button)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				baseline := skillButtonPixels(buttonImg)
				if enabled, e := classifySkillButton(buttonImg, baseline); e == nil && enabled {
					session.enabledButton = baseline
				} else {
					session.enabledButton = nil
				}
				skillRespond(owner, request.RequestID, map[string]interface{}{"accepted": true, "enabledReference": len(session.enabledButton) > 0}, nil)
				return
			}
			if request.Action == "primitive-reference-button" {
				origin := skillPoint{region.Left, region.Top}
				if err := primitiveVerifyGrid(session, img, origin); err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				if session.selected == "" || !session.detected.Grid.valid() {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("selected skill is unavailable"))
					return
				}
				gridImg, err := skillVerificationCrop(img, origin, session.grid)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				lines, err := s.primitiveOCR(session.ctx, gridImg, skillPoint{session.grid.Left, session.grid.Top})
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				name, _, err := findSelectedSkillDetail(lines, session.detected, session.button)
				if err != nil || name != session.selected {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("selected skill could not be verified"))
					return
				}
				buttonImg, err := skillVerificationCrop(img, origin, session.button)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				pixels := skillButtonPixels(buttonImg)
				enabled, err := classifySkillButton(buttonImg, pixels)
				if err != nil || !enabled {
					skillRespond(owner, request.RequestID, map[string]interface{}{"available": false}, nil)
					return
				}
				session.enabledButton = pixels
				skillRespond(owner, request.RequestID, map[string]interface{}{"available": true}, nil)
				return
			}
			if request.Action == "primitive-rearm" {
				origin := skillPoint{region.Left, region.Top}
				if !session.detected.Grid.valid() || session.report.Page < 1 {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("scan position cannot be verified"))
					return
				}
				if session.panelOpen {
					panel, err := findSkillOpenPanelRegion(img, origin, session.grid, session.button)
					if err != nil {
						skillRespond(owner, request.RequestID, nil, err)
						return
					}
					lines, err := s.primitivePanelOCR(session.ctx, img, origin, panel)
					if err != nil {
						skillRespond(owner, request.RequestID, nil, err)
						return
					}
					title, _, err := findSkillPanelLabels(lines)
					if err != nil || session.selected == "" || !skillTitleMatches(title.text, session.selected) {
						skillRespond(owner, request.RequestID, nil, fmt.Errorf("extraction panel changed"))
						return
					}
				} else {
					if err := primitiveVerifyGrid(session, img, origin); err != nil {
						skillRespond(owner, request.RequestID, nil, fmt.Errorf("skill grid changed"))
						return
					}
				}
				pageImg, err := skillVerificationCrop(img, origin, session.detected.PageIndicator)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				page, err := readSkillPageWithFallback(session.ctx, pageImg, func(ctx context.Context, input image.Image) (string, error) {
					return recognizeSkillImageRapid(ctx, input, true)
				}, tesseractSkillText)
				if err != nil || page != session.report.Page {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("scan page changed"))
					return
				}
				mouse, err := s.newMouse()
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				point, err := mouse.position()
				if err != nil || !session.window.Bounds.contains(point) {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("pointer is outside the game window"))
					return
				}
				session.pointer, session.hasPointer = point, true
				skillRespond(owner, request.RequestID, map[string]interface{}{}, nil)
				return
			}
			if request.Action == "primitive-find-grid" {
				session.detectionImage = img
				grid, button, err := findSkillClosedGridRegion(img, skillPoint{region.Left, region.Top})
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				session.grid, session.button = grid, button
				referenceRegion := skillRect{grid.Left + 4, grid.Top + 4, min(grid.Right, grid.Left+60), min(grid.Bottom, grid.Top+20)}
				pixels, referenceErr := sampleSkillVerificationPatch(img, skillPoint{region.Left, region.Top}, referenceRegion)
				if referenceErr != nil {
					skillRespond(owner, request.RequestID, nil, referenceErr)
					return
				}
				session.gridReference = skillVerificationPatch{Region: referenceRegion, Pixels: pixels}
				buttonImg, referenceErr := skillVerificationCrop(img, skillPoint{region.Left, region.Top}, button)
				if referenceErr != nil {
					skillRespond(owner, request.RequestID, nil, referenceErr)
					return
				}
				baseline := skillButtonPixels(buttonImg)
				if enabled, e := classifySkillButton(buttonImg, baseline); e == nil && enabled {
					session.enabledButton = baseline
				} else {
					session.enabledButton = nil
				}
				skillRespond(owner, request.RequestID, map[string]interface{}{"grid": grid, "button": button}, nil)
				return
			}
			if request.Action == "primitive-find-panel" {
				var panel skillRect
				deadline := time.Now().Add(5 * time.Second)
				for {
					panel, err = findSkillOpenPanelRegion(img, skillPoint{region.Left, region.Top}, session.grid, session.button)
					if err == nil || time.Now().After(deadline) {
						break
					}
					if err = skillWait(session.ctx, 300*time.Millisecond); err != nil {
						break
					}
					err = guardedSkillOperation(session.ctx, session.env, session.window, region, func() error { var e error; img, e = s.autoCapture(region); return e })
					if err != nil {
						break
					}
				}
				if err != nil {
					if strings.Contains(err.Error(), "(0 candidates:") {
						skillRespond(owner, request.RequestID, map[string]interface{}{"found": false}, nil)
						return
					}
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				session.detection.PanelCapture = img
				skillRespond(owner, request.RequestID, map[string]interface{}{"found": true, "panel": panel}, nil)
				return
			}
			if request.Action == "primitive-verify-selected" {
				if session.panelOpen || session.selected == "" || !session.detected.Grid.valid() {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("selected skill is unavailable"))
					return
				}
				origin := skillPoint{region.Left, region.Top}
				if err := primitiveVerifyGrid(session, img, origin); err != nil {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("skill grid changed"))
					return
				}
				current := session.grid
				crop, err := skillVerificationCrop(img, origin, current)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				lines, err := s.primitiveOCR(session.ctx, crop, skillPoint{current.Left, current.Top})
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				name, _, err := findSelectedSkillDetail(lines, session.detected, session.button)
				skillRespond(owner, request.RequestID, map[string]interface{}{"matches": err == nil && name == session.selected}, nil)
				return
			}
			if request.Action == "primitive-read-value" || request.Action == "primitive-increment" {
				if !session.panelOpen {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("no verified panel is open"))
					return
				}
				if request.Action == "primitive-increment" && session.increments >= 10 {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("extraction increment limit reached"))
					return
				}
				origin := skillPoint{region.Left, region.Top}
				panel, err := findSkillOpenPanelRegion(img, origin, session.grid, session.button)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				lines, err := s.primitivePanelOCR(session.ctx, img, origin, panel)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				point, valueArea, err := primitiveSkillPanelValue(img, session.window, panel, lines, session.selected)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				if session.detection.Preview == nil && session.detectionImage != nil && session.detected.Grid.valid() {
					title, confirm, labelsErr := findSkillPanelLabels(lines)
					if labelsErr == nil {
						protected, protectErr := skillPanelProtection(img, origin, title.bounds, confirm.bounds)
						if protectErr == nil {
							regions := []skillPreviewRegion{skillPreviewBox("Grid", session.detected.Grid), skillPreviewBox("Skill name", session.detected.Name), skillPreviewBox("Points", session.detected.Points), skillPreviewBox("Page indicator", session.detected.PageIndicator), skillPreviewBox("Scrollbar", session.detected.Scrollbar), skillPreviewBox("Extract button", session.button), skillPreviewBox("Panel title", title.bounds), skillPreviewBox("Maximum value", valueArea), skillPreviewBox("Confirm protected area", protected), skillPreviewPoint("Increment arrow", point, session.window.Bounds)}
							if preview, previewErr := makeSkillCalibrationPreview(session.detectionImage, origin, regions); previewErr == nil {
								session.detection.Preview = &preview
								session.detection.Outcome = "Detection succeeded"
							}
						}
					}
				}
				if request.Action == "primitive-increment" {
					_, err = s.primitiveClick(session, point)
					if err == nil {
						session.increments++
					}
					if err == nil {
						err = skillWait(session.ctx, 500*time.Millisecond)
					}
					skillRespond(owner, request.RequestID, map[string]interface{}{}, err)
					return
				}
				crop, err := skillVerificationCrop(img, origin, valueArea)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				value, err := s.primitiveNumeric(session.ctx, crop, true)
				if err == nil {
					value = strings.TrimSpace(value)
					if !skillMaximumPattern.MatchString(value) {
						err = fmt.Errorf("extraction value is unreadable")
					}
				}
				skillRespond(owner, request.RequestID, map[string]interface{}{"value": value}, err)
				return
			}
			if request.Action == "primitive-close-panel" {
				if !session.panelOpen || session.closedImage == nil {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("no verified panel is open"))
					return
				}
				origin := skillPoint{region.Left, region.Top}
				panel, err := findSkillOpenPanelRegion(img, origin, session.grid, session.button)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				lines, err := s.primitivePanelOCR(session.ctx, img, origin, panel)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				title, confirm, err := findSkillPanelLabels(lines)
				if err != nil || session.selected != "" && !skillTitleMatches(title.text, session.selected) {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("extraction panel title changed"))
					return
				}
				protected, err := skillPanelProtection(img, origin, title.bounds, confirm.bounds)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				point, err := findSkillPanelClose(lines, title.bounds, protected)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				patch, err := buildClosedPanelReference(session.closedImage, img, origin, point)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				_, err = s.primitiveClick(session, point)
				if err == nil {
					err = skillWait(session.ctx, 300*time.Millisecond)
				}
				var closed image.Image
				if err == nil {
					err = guardedSkillOperation(session.ctx, session.env, session.window, region, func() error { var e error; closed, e = s.autoCapture(region); return e })
				}
				if err == nil {
					var matches bool
					matches, err = skillVerificationPatchMatches(closed, origin, patch)
					if err == nil && !matches {
						err = fmt.Errorf("could not verify that the extraction panel closed")
					}
				}
				if err == nil {
					session.panelOpen = false
					session.closedImage = nil
				}
				skillRespond(owner, request.RequestID, map[string]interface{}{}, err)
				return
			}
			if request.Action == "primitive-scroll" || request.Action == "primitive-next-page" {
				if session.panelOpen {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("close the extraction panel before navigating"))
					return
				}
				origin := skillPoint{region.Left, region.Top}
				if err := primitiveVerifyGrid(session, img, origin); err != nil || !session.detected.Grid.valid() {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("skill grid is unavailable or changed"))
					return
				}
				if request.Action == "primitive-next-page" {
					point := session.detected.NextPage
					if !session.grid.contains(point) {
						skillRespond(owner, request.RequestID, nil, fmt.Errorf("page control is outside the skill window"))
						return
					}
					_, err := s.primitiveClick(session, point)
					if err == nil {
						err = skillWait(session.ctx, 500*time.Millisecond)
					}
					if err == nil {
						session.selected = ""
					}
					skillRespond(owner, request.RequestID, map[string]interface{}{}, err)
					return
				}
				point := session.detected.ScrollPoint
				if !session.detected.Grid.contains(point) {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("scroll point is outside the skill grid"))
					return
				}
				mouse, err := s.newMouse()
				if err == nil && session.hasPointer {
					var p skillPoint
					p, err = mouse.position()
					if err == nil && p != session.pointer {
						err = errSkillPointerMoved
					}
				}
				if err == nil {
					err = guardedSkillOperation(session.ctx, session.env, session.window, skillRect{point.X, point.Y, point.X + 1, point.Y + 1}, func() error {
						if !mouse.unobstructed(session.window, point) {
							return fmt.Errorf("scroll target is obstructed")
						}
						if err := mouse.move(point); err != nil {
							return err
						}
						p, err := mouse.position()
						if err != nil || p != point {
							return errSkillPointerMoved
						}
						return mouse.scroll(-120)
					})
				}
				if err == nil {
					session.pointer, session.hasPointer = point, true
					err = skillWait(session.ctx, 400*time.Millisecond)
				}
				skillRespond(owner, request.RequestID, map[string]interface{}{}, err)
				return
			}
			if request.Action == "primitive-read-rows" || request.Action == "primitive-select-skill" {
				if session.panelOpen {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("close the extraction panel before reading or selecting rows"))
					return
				}
				origin := skillPoint{region.Left, region.Top}
				if err := primitiveVerifyGrid(session, img, origin); err != nil {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("skill grid changed"))
					return
				}
				current := session.grid
				crop, err := skillVerificationCrop(img, origin, current)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				lines, err := s.primitiveOCR(session.ctx, crop, skillPoint{current.Left, current.Top})
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				if session.detection.Lines == nil {
					session.detection.Lines = append([]skillOCRLine(nil), lines...)
					var tsv strings.Builder
					tsv.WriteString("level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n")
					for i, line := range lines {
						r := line.bounds
						fmt.Fprintf(&tsv, "5\t1\t%d\t1\t1\t1\t%d\t%d\t%d\t%d\t0\t%s\n", i+1, r.Left-origin.X, r.Top-origin.Y, r.Right-r.Left, r.Bottom-r.Top, strings.ReplaceAll(line.text, "\t", " "))
					}
					session.detection.OCR, session.detection.OCRScale = tsv.String(), 1
				}
				grid := session.detected
				if !grid.Grid.valid() {
					anchors, err := findSkillGridAnchorsMatchingPage(lines, skillPagePattern.MatchString)
					if err != nil {
						skillRespond(owner, request.RequestID, nil, err)
						return
					}
					grid, err = detectSkillGrid(img, origin, lines, anchors)
					if err != nil {
						skillRespond(owner, request.RequestID, nil, err)
						return
					}
					session.detected = grid
				}
				rows := detectionCandidateRows(grid, lines)
				if request.Action == "primitive-read-rows" {
					view, err := primitiveSkillViewport(img, origin, grid, lines)
					if err != nil {
						skillRespond(owner, request.RequestID, nil, err)
						return
					}
					session.report.Page, session.report.Row = view.Page, 0
					result := make([]map[string]interface{}, 0, len(view.Rows))
					for _, row := range view.Rows {
						result = append(result, map[string]interface{}{"name": row.Name, "points": row.Points, "position": row.Position, "page": row.Page})
					}
					skillRespond(owner, request.RequestID, map[string]interface{}{"page": view.Page, "atTop": view.AtTop, "atBottom": view.AtBottom, "rows": result}, nil)
					return
				}
				name, err := resolveSkillName(request.Name)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("unrecognized skill name"))
					return
				}
				var matches []skillPoint
				for i, row := range rows {
					if row.name == name {
						matches = append(matches, row.point)
						session.report.Row = i + 1
					}
				}
				if len(matches) != 1 {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("skill row is not uniquely visible"))
					return
				}
				_, err = s.primitiveClick(session, matches[0])
				if err == nil {
					session.selected = name
					err = skillWait(session.ctx, 400*time.Millisecond)
				}
				skillRespond(owner, request.RequestID, map[string]interface{}{}, err)
				return
			}
			if request.Action == "primitive-open-panel" {
				if session.panelOpen {
					if session.openAttempts >= 2 {
						skillRespond(owner, request.RequestID, nil, fmt.Errorf("extraction panel did not open after retry"))
						return
					}
					if _, panelErr := findSkillOpenPanelRegion(img, skillPoint{region.Left, region.Top}, session.grid, session.button); panelErr == nil {
						skillRespond(owner, request.RequestID, map[string]interface{}{"available": true}, nil)
						return
					} else if !strings.Contains(panelErr.Error(), "(0 candidates:") {
						skillRespond(owner, request.RequestID, nil, panelErr)
						return
					}
				}
				origin := skillPoint{region.Left, region.Top}
				matches, err := skillVerificationPatchMatches(img, origin, session.gridReference)
				if err != nil || !matches || len(session.enabledButton) == 0 {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("extraction button reference is unavailable or changed"))
					return
				}
				buttonImg, err := skillVerificationCrop(img, origin, session.button)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				enabled, err := classifySkillButton(buttonImg, session.enabledButton)
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				if session.selected != "" {
					crop, verifyErr := skillVerificationCrop(img, origin, session.grid)
					if verifyErr != nil {
						skillRespond(owner, request.RequestID, nil, verifyErr)
						return
					}
					lines, verifyErr := s.primitiveOCR(session.ctx, crop, skillPoint{session.grid.Left, session.grid.Top})
					if verifyErr != nil {
						skillRespond(owner, request.RequestID, nil, verifyErr)
						return
					}
					name, _, verifyErr := findSelectedSkillDetail(lines, session.detected, session.button)
					if verifyErr != nil || name != session.selected {
						skillRespond(owner, request.RequestID, nil, fmt.Errorf("selected skill could not be verified"))
						return
					}
				}
				if !enabled {
					skillRespond(owner, request.RequestID, map[string]interface{}{"available": false}, nil)
					return
				}
				if err := primitiveVerifyGrid(session, img, origin); err != nil {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("extraction button or grid changed"))
					return
				}
				grid, button := session.grid, session.button
				mouse, err := s.primitiveClick(session, skillPanelCenter(button))
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				point := skillPanelCenter(button)
				session.detection.PanelClick = &point
				if !session.panelOpen {
					session.closedImage, session.increments, session.openAttempts = img, 0, 0
				}
				session.panelOpen = true
				session.openAttempts++
				neutral := skillPoint{grid.Left + 2, grid.Top + 2}
				err = guardedSkillOperation(session.ctx, session.env, session.window, skillRect{neutral.X, neutral.Y, neutral.X + 1, neutral.Y + 1}, func() error {
					if !mouse.unobstructed(session.window, neutral) {
						return fmt.Errorf("neutral pointer position is obstructed")
					}
					return mouse.move(neutral)
				})
				if err == nil {
					session.pointer = neutral
				}
				skillRespond(owner, request.RequestID, map[string]interface{}{"available": true}, err)
				return
			}
			if request.Action == "primitive-ocr" {
				if region == session.window.Bounds {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("full-window OCR is not allowed"))
					return
				}
				if (request.Scale != 0 && request.Scale != 2) || (request.Scale == 2 && (!request.Numeric || (request.Engine != "rapid" && request.Engine != "rapid-digit" && request.Engine != "tesseract") || request.SingleCharacter)) || (request.Scale == 0 && (request.Engine != "" && request.Engine != "auto" && request.Engine != "tesseract" && request.Engine != "page" && request.Engine != "page-threshold" && request.Engine != "skill-digit" || request.Engine == "skill-digit" && !request.Numeric || request.SingleCharacter && (!request.Numeric || request.Engine != "tesseract") || (request.Engine == "page" || request.Engine == "page-threshold") && (!request.Numeric || request.SingleCharacter))) {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("invalid OCR engine"))
					return
				}
				ocrReport := &skillDiagnostic{OCRTiming: &skillOCRTiming{}}
				ocrCtx := context.WithValue(session.ctx, skillDiagnosticKey{}, ocrReport)
				if request.Numeric {
					var text string
					var err error
					if request.Scale == 2 {
						text, err = recognizeSkillDoubleSize(ocrCtx, img, request.Engine)
					} else if request.Engine == "page" {
						text, err = tesseractSkillText(ocrCtx, enhanceSkillPage(img), true)
					} else if request.Engine == "page-threshold" {
						if img.Bounds().Dx() > 256 || img.Bounds().Dy() > 128 {
							err = fmt.Errorf("page region too large")
						} else {
							text, err = runSkillTesseract(ocrCtx, thresholdSkillPage(img), "7", true, false)
						}
					} else if request.Engine == "skill-digit" {
						text, err = recognizeSkillDigit(ocrCtx, img)
					} else if request.SingleCharacter {
						text, err = s.primitiveSingleCharacter(ocrCtx, img)
					} else if request.Engine == "tesseract" {
						text, err = acceptSkillFallback(ocrCtx, img, true, "", tesseractSkillText)
					} else {
						text, err = s.primitiveNumeric(ocrCtx, img, true)
					}
					skillRespond(owner, request.RequestID, map[string]interface{}{"text": text, "timings": skillOCRTimingParts(ocrReport.OCRTiming)}, err)
					return
				}
				ocr := s.genericOCR
				if request.Engine == "tesseract" {
					ocr = s.genericFallbackOCR
				}
				lines, err := ocr(ocrCtx, img, skillPoint{request.Region.Left, request.Region.Top})
				if err != nil {
					skillRespond(owner, request.RequestID, nil, err)
					return
				}
				result := make([]map[string]interface{}, 0, len(lines))
				for _, line := range lines {
					result = append(result, map[string]interface{}{"text": line.text, "bounds": line.bounds})
				}
				skillRespond(owner, request.RequestID, map[string]interface{}{"lines": result, "timings": skillOCRTimingParts(ocrReport.OCRTiming)}, nil)
				return
			}
			if request.Action == "primitive-sample" {
				stride := request.Stride
				if stride < 1 || stride > 16 {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("invalid sample stride"))
					return
				}
				width := (region.Right - region.Left + stride - 1) / stride
				height := (region.Bottom - region.Top + stride - 1) / stride
				if int64(width)*int64(height) > 2_000_000 {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("sample is too large"))
					return
				}
				pixels := make([]byte, 0, width*height*3)
				bounds := img.Bounds()
				for y := 0; y < bounds.Dy(); y += stride {
					for x := 0; x < bounds.Dx(); x += stride {
						r, g, b, _ := img.At(bounds.Min.X+x, bounds.Min.Y+y).RGBA()
						pixels = append(pixels, byte(r>>8), byte(g>>8), byte(b>>8))
					}
				}
				skillRespond(owner, request.RequestID, map[string]interface{}{"width": width, "height": height, "stride": stride, "region": region, "rgb": base64.StdEncoding.EncodeToString(pixels)}, nil)
				return
			}
			if request.Action == "primitive-edges" {
				lines, err := genericImageEdges(img, skillPoint{region.Left, region.Top}, request.Axis, request.Threshold, request.Coverage, request.Offset)
				skillRespond(owner, request.RequestID, map[string]interface{}{"edges": lines}, err)
				return
			}
			if request.Action == "primitive-rectangle" {
				origin := skillPoint{region.Left, region.Top}
				if !region.containsRect(request.Anchor) {
					skillRespond(owner, request.RequestID, nil, fmt.Errorf("rectangle anchor is outside the capture"))
					return
				}
				var rectangle skillRect
				var rectangleErr error
				switch request.RectangleMode {
				case "enclosing":
					rectangle, _, rectangleErr = findSkillGridForButton(img, origin, request.Anchor)
				case "title-enclosing":
					rectangle, rectangleErr = findSkillGridForTitle(img, origin, request.Anchor)
				case "overlapping", "observing":
					if !region.containsRect(request.Reference) {
						rectangleErr = fmt.Errorf("rectangle reference is outside the capture")
						break
					}
					rectangle, rectangleErr = findSkillPanelForObservation(img, origin, request.Reference, request.Anchor)
					if request.RectangleMode == "observing" {
						if rectangleErr != nil && rectangleErr.Error() == "too many possible extraction panels" {
							rectangle, rectangleErr = findSkillPanelForObservation(img, origin, request.Reference, request.Anchor, true)
							var crowded *skillPanelCrowdedError
							if errors.As(rectangleErr, &crowded) {
								skillRespond(owner, request.RequestID, map[string]interface{}{"candidateRegion": crowded.region}, nil)
								return
							}
						}
						var ambiguous *skillPanelCandidatesError
						if errors.As(rectangleErr, &ambiguous) {
							if union, ok := skillPanelCandidateArea(ambiguous.candidates, region); ok {
								skillRespond(owner, request.RequestID, map[string]interface{}{"candidateRegion": union}, nil)
								return
							}
						}
					}
					if rectangleErr != nil {
						session.report.panelSearchImage = img
						session.report.PanelSearchError = rectangleErr.Error()
					}
				default:
					rectangleErr = fmt.Errorf("invalid rectangle mode")
				}
				skillRespond(owner, request.RequestID, map[string]interface{}{"rectangle": rectangle}, rectangleErr)
				return
			}
			if request.Action == "primitive-components" {
				result, err := skillGenericComponents(img, region, request.ColorFilter)
				skillRespond(owner, request.RequestID, map[string]interface{}{"components": result}, err)
				return
			}
			var encoded bytes.Buffer
			if err := png.Encode(&encoded, img); err != nil {
				skillRespond(owner, request.RequestID, nil, err)
				return
			}
			skillRespond(owner, request.RequestID, map[string]interface{}{"image": base64.StdEncoding.EncodeToString(encoded.Bytes()), "region": request.Region}, nil)
		}()
	case "primitive-end", "primitive-restore-overlays":
		s.mu.Lock()
		session := s.primitives[owner]
		s.mu.Unlock()
		if session == nil {
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("scanner session unavailable"))
			return
		}
		session.mu.Lock()
		if session.savedReport != nil && (request.Outcome == "" || request.Outcome == "Scan completed") {
			session.report = *session.savedReport
		} else {
			session.report.Outcome = strings.TrimSpace(request.Outcome)
		}
		if request.FailedStage != "" {
			session.report.Stage = strings.TrimPrefix(request.FailedStage, "primitive-")
		} else if session.savedReport == nil && session.report.Outcome == "Scan completed" {
			session.report.Stage = "completed"
		}
		if len(session.report.Outcome) > 500 {
			session.report.Outcome = session.report.Outcome[:500]
		}
		if session.report.Outcome != "" && session.report.Outcome != "Scan completed" {
			attachSkillFailureFrame(&session.report, &session.stepFrame, session.window)
		}
		session.mu.Unlock()
		session.cancel()
		go func() {
			<-session.done
			session.mu.Lock()
			err, diagnostic := session.err, session.diagnostic
			session.mu.Unlock()
			skillRespond(owner, request.RequestID, map[string]interface{}{"diagnostic": diagnostic}, err)
		}()
	case "auto-calibrate":
		if request.DelayMs < 1000 || request.DelayMs > 10000 || !directIdentity.MatchString(request.OverlayID) {
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("invalid capture delay"))
			return
		}
		s.mu.Lock()
		delete(s.captures, owner)
		delete(s.captureOverlays, owner)
		s.mu.Unlock()
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
			defer cancel()
			report := &skillDiagnostic{}
			ctx = context.WithValue(ctx, skillDiagnosticKey{}, report)
			ctx = context.WithValue(ctx, skillProgressKey{}, func(stage string) {
				data, err := json.Marshal(directMessage{MessageType: "skill_scan_progress", From: "relay", Payload: map[string]string{"requestId": request.RequestID, "stage": stage}})
				if err == nil {
					owner.enqueue(data)
				}
			})
			var diagnosticImage image.Image
			failure := func(err error) {
				report.Outcome = err.Error()
				err = fmt.Errorf("%s. %s", err, s.saveDiagnostic(diagnosticImage, *report))
				skillRespond(owner, request.RequestID, nil, err)
			}
			go func() {
				select {
				case <-owner.done:
					cancel()
				case <-ctx.Done():
				}
			}()
			mouse, err := s.newMouse()
			if err != nil {
				failure(err)
				return
			}
			env := s.autoEnvironment(ctx, request.OverlayID)
			window, finish, err := beginSkillVisibility(ctx, env, nil)
			report.Window = window
			if err != nil {
				failure(err)
				return
			}
			var cal skillVisionCalibration
			var preview skillCalibrationPreview
			err = func() error {
				width, height := window.Bounds.Right-window.Bounds.Left, window.Bounds.Bottom-window.Bounds.Top
				if width <= 0 || height <= 0 || int64(width)*int64(height) > 20_000_000 {
					return fmt.Errorf("unsupported game window dimensions")
				}
				if err := skillWait(ctx, 300*time.Millisecond); err != nil {
					return err
				}
				skillProgress(ctx, "Capturing game screen")
				err := guardedSkillOperation(ctx, env, window, window.Bounds, func() error {
					var captureErr error
					diagnosticImage, captureErr = s.autoCapture(window.Bounds)
					return captureErr
				})
				if err != nil {
					return err
				}
				if _, _, gridErr := findSkillClosedGridRegion(diagnosticImage, skillPoint{window.Bounds.Left, window.Bounds.Top}); gridErr != nil && request.Calibration.Input.Window == window && request.Calibration.PanelTitle.valid() && request.Calibration.Input.Forbidden.valid() {
					old := request.Calibration
					region := skillRect{old.Input.Forbidden.Left, max(window.Bounds.Top, old.Input.PanelClose.Y-50), old.Input.Forbidden.Right, old.Input.Forbidden.Bottom}
					if window.Bounds.containsRect(region) {
						skillProgress(ctx, "Checking open extraction panel")
						lines, readErr := autoSkillPanelOCR(ctx, diagnosticImage, skillPoint{window.Bounds.Left, window.Bounds.Top}, region)
						if readErr == nil {
							point, verifyErr := recoverySkillPanelClose(old, window, lines)
							if verifyErr == nil {
								if err := guardedSkillDetectionClick(ctx, env, window, mouse, point); err != nil {
									return err
								}
								if err := skillWait(ctx, 300*time.Millisecond); err != nil {
									return err
								}
								if err := guardedSkillOperation(ctx, env, window, window.Bounds, func() error { var e error; diagnosticImage, e = s.autoCapture(window.Bounds); return e }); err != nil {
									return err
								}
								matches, err := skillVerificationPatchMatches(diagnosticImage, skillPoint{window.Bounds.Left, window.Bounds.Top}, old.PanelClosed)
								if err != nil || !matches {
									return fmt.Errorf("could not verify that the extraction panel closed")
								}
							}
						}
					}
				}
				if s.autoDetect != nil {
					cal, preview, err = s.autoDetect(ctx, diagnosticImage, window, mouse)
				} else {
					cal, preview, err = detectAutomaticSkillCalibrationTwoStage(ctx, diagnosticImage, window, mouse, env, s.autoCapture)
				}
				if err != nil {
					return err
				}
				if err := ctx.Err(); err != nil {
					return err
				}
				if current, inspectErr := env.inspect(window); inspectErr != nil || current != window {
					return fmt.Errorf("game window or overlays changed during detection")
				}
				if _, err = newSkillVision(mouse, cal); err != nil || cal.Input.Window != window {
					return fmt.Errorf("detected calibration failed validation")
				}
				return nil
			}()
			if restoreErr := finish(); restoreErr != nil {
				if err != nil {
					err = fmt.Errorf("%v; could not restore overlays: %w", err, restoreErr)
				} else {
					err = fmt.Errorf("could not restore overlays: %w", restoreErr)
				}
			}
			if err != nil {
				if ctx.Err() == context.DeadlineExceeded {
					failure(fmt.Errorf("automatic detection timed out; try again"))
				} else {
					failure(err)
				}
				return
			}
			s.mu.Lock()
			select {
			case <-owner.done:
				s.mu.Unlock()
				failure(fmt.Errorf("automatic detection cancelled"))
				return
			default:
			}
			s.captures[owner] = window
			s.captureOverlays[owner] = request.OverlayID
			s.mu.Unlock()
			response := map[string]interface{}{"calibration": cal, "preview": preview}
			report.Outcome = "Detection succeeded"
			report.Preview = &preview
			skillProgress(ctx, "Saving diagnostics")
			response["diagnostic"] = s.saveDiagnostic(diagnosticImage, *report)
			skillRespond(owner, request.RequestID, response, nil)
		}()
	case "capture":
		if request.DelayMs < 1000 || request.DelayMs > 10000 {
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("invalid capture delay"))
			return
		}
		go func() {
			t := time.NewTimer(time.Duration(request.DelayMs) * time.Millisecond)
			defer t.Stop()
			select {
			case <-owner.done:
				return
			case <-t.C:
			}
			mouse, err := s.newMouse()
			if err != nil {
				skillRespond(owner, request.RequestID, nil, err)
				return
			}
			window, err := mouse.foreground()
			if err != nil {
				skillRespond(owner, request.RequestID, nil, err)
				return
			}
			if !isSkillGameWindow(window) || (request.ExpectedWindow != nil && window != *request.ExpectedWindow) {
				skillRespond(owner, request.RequestID, nil, fmt.Errorf("focus the same Entropia game window"))
				return
			}
			position, err := mouse.position()
			if err != nil || !window.Bounds.contains(position) {
				skillRespond(owner, request.RequestID, nil, fmt.Errorf("pointer is outside the game window"))
				return
			}
			pixel, err := s.readPixel(position)
			if err != nil {
				skillRespond(owner, request.RequestID, nil, err)
				return
			}
			after, err := mouse.foreground()
			if err != nil || after != window {
				skillRespond(owner, request.RequestID, nil, fmt.Errorf("game focus changed during capture"))
				return
			}
			afterPosition, err := mouse.position()
			if err != nil || afterPosition != position {
				skillRespond(owner, request.RequestID, nil, fmt.Errorf("pointer moved during capture"))
				return
			}
			select {
			case <-owner.done:
				return
			default:
			}
			s.mu.Lock()
			s.captures[owner] = window
			s.mu.Unlock()
			skillRespond(owner, request.RequestID, map[string]interface{}{"window": window, "position": position, "color": pixel}, nil)
		}()
	case "start":
		if !directTimingID.MatchString(request.ScanID) || request.DelayMs < 0 || request.DelayMs > 10000 {
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("invalid scan ID or start delay"))
			return
		}
		mouse, err := s.newMouse()
		if err != nil {
			skillRespond(owner, request.RequestID, nil, err)
			return
		}
		vision, err := newSkillVision(mouse, request.Calibration)
		if err != nil {
			skillRespond(owner, request.RequestID, nil, err)
			return
		}
		s.mu.Lock()
		window, ok := s.captures[owner]
		overlayID := s.captureOverlays[owner]
		if !ok {
			window = request.Calibration.Input.Window
			overlayID = request.OverlayID
			if !directIdentity.MatchString(overlayID) || validateSkillVerificationGeometry(request.Calibration) != nil {
				s.mu.Unlock()
				skillRespond(owner, request.RequestID, nil, fmt.Errorf("saved detection is unavailable; detect again"))
				return
			}
		}
		if overlayID == "" || window != request.Calibration.Input.Window || !isSkillGameWindow(window) || s.active != nil || s.runs[request.ScanID] != nil {
			s.mu.Unlock()
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("calibration is unavailable or a scan is already active"))
			return
		}
		ctx, cancel := context.WithCancel(context.Background())
		run := &skillRun{owner: owner, overlayID: overlayID, ctx: ctx, cancel: cancel, state: "running", rows: []skillScanResult{}, heartbeat: time.Now(), resume: make(chan struct{}, 1)}
		s.runs[request.ScanID] = run
		s.active = run
		s.mu.Unlock()
		skillRespond(owner, request.RequestID, map[string]interface{}{"scanId": request.ScanID}, nil)
		go s.execute(run, vision, time.Duration(request.DelayMs)*time.Millisecond)
	case "status":
		s.mu.Lock()
		run := s.runs[request.ScanID]
		if run == nil || run.owner != owner {
			s.mu.Unlock()
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("unknown scan"))
			return
		}
		run.heartbeat = time.Now()
		result := map[string]interface{}{"state": run.state, "stage": run.stage, "page": run.page, "rows": append([]skillScanResult{}, run.rows...), "error": run.err, "diagnostic": run.diagnostic}
		s.mu.Unlock()
		skillRespond(owner, request.RequestID, result, nil)
	case "continue":
		s.mu.Lock()
		run := s.runs[request.ScanID]
		if run == nil || run.owner != owner || run.state != "paused" || run.ctx.Err() != nil {
			s.mu.Unlock()
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("scan is not paused or is unavailable"))
			return
		}
		run.state = "resuming"
		run.resume <- struct{}{}
		s.mu.Unlock()
		skillRespond(owner, request.RequestID, map[string]interface{}{"scanId": request.ScanID}, nil)
	case "cancel":
		s.mu.Lock()
		run := s.runs[request.ScanID]
		if run == nil || run.owner != owner {
			s.mu.Unlock()
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("unknown scan"))
			return
		}
		run.cancel()
		s.mu.Unlock()
		skillRespond(owner, request.RequestID, map[string]interface{}{"scanId": request.ScanID}, nil)
	default:
		skillRespond(owner, request.RequestID, nil, fmt.Errorf("unknown skill scan action"))
	}
}

func (s *skillService) execute(run *skillRun, vision *skillVision, delay time.Duration) {
	done := make(chan struct{})
	go func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-run.ctx.Done():
				return
			case <-ticker.C:
				s.mu.Lock()
				stale := time.Since(run.heartbeat) > 5*time.Second
				s.mu.Unlock()
				if stale {
					run.cancel()
					return
				}
			}
		}
	}()
	report := &skillScanDiagnostic{Stage: "starting"}
	vision.diagnostic = report
	vision.input.diagnostic = report
	ctx := context.WithValue(run.ctx, skillProgressKey{}, func(stage string) { s.mu.Lock(); run.stage = stage; s.mu.Unlock() })
	visibilityCtx := context.WithValue(ctx, skillProgressKey{}, func(string) {})
	env := s.autoEnvironment(visibilityCtx, run.overlayID)
	window, finish, err := beginSkillVisibility(ctx, env, nil)
	if err == nil {
		width, height := window.Bounds.Right-window.Bounds.Left, window.Bounds.Bottom-window.Bounds.Top
		if window.Title != vision.cal.Input.Window.Title || window.Bounds != vision.cal.Input.Window.Bounds || width <= 0 || height <= 0 || int64(width)*int64(height) > 20_000_000 {
			err = fmt.Errorf("saved detection verification failed: game window moved or changed; detect again")
		}
	}
	if err == nil {
		vision.input.withHidden = func(operationCtx context.Context, region skillRect, action func() error) error {
			return guardedSkillOperation(operationCtx, env, window, region, action)
		}
		err = skillWait(ctx, delay)
	}
	if err == nil {
		skillProgress(ctx, "Verifying saved detection")
		report.Stage = "detection verification"
		err = verifySkillBeforeScan(ctx, env, window, vision.cal, report, s.autoCapture, func(ctx context.Context, pageImg image.Image) (int, error) {
			return readSkillPageWithFallback(ctx, pageImg, func(ctx context.Context, input image.Image) (string, error) {
				return recognizeSkillImageRapid(ctx, input, true)
			}, tesseractSkillText)
		})
		if err != nil && ctx.Err() == nil {
			err = fmt.Errorf("saved detection verification failed: %w; detect again", err)
		}
		if err == nil {
			vision.cal.Input.Window = window
			vision.input.cal.Window = window
		}
	}
	if err == nil {
		screen := &resumableSkillScreen{screen: vision, rearm: vision.input.rearm,
			pause: func(ctx context.Context) error {
				s.mu.Lock()
				run.state = "paused"
				run.err = "Pointer moved. Continue when ready."
				s.mu.Unlock()
				select {
				case <-ctx.Done():
					return ctx.Err()
				case <-run.resume:
					return ctx.Err()
				}
			},
			resumed: func() { s.mu.Lock(); run.state = "running"; run.err = ""; s.mu.Unlock() },
		}
		err = traverseSkills(ctx, screen, func(row skillScanResult) { s.mu.Lock(); run.rows = append(run.rows, row); s.mu.Unlock() }, func(page int) { report.Page = page; s.mu.Lock(); run.page = page; s.mu.Unlock() })
	}
	if err == nil && finish != nil {
		if current, inspectErr := env.inspect(window); inspectErr != nil || current != window {
			err = fmt.Errorf("game window or overlays changed during scanning")
		}
	}
	if finish != nil {
		if restoreErr := finish(); restoreErr != nil {
			if err != nil {
				err = fmt.Errorf("%v; could not restore overlays: %w", err, restoreErr)
			} else {
				err = fmt.Errorf("could not restore overlays: %w", restoreErr)
			}
		}
	}
	close(done)
	if err != nil {
		report.Outcome = err.Error()
	} else {
		report.Outcome = "Scan completed"
		report.Stage = "completed"
		report.image = nil
		report.processed = nil
		report.afterRow = nil
		report.afterExtract = nil
		report.afterExtractions = nil
		report.OCR = ""
	}
	diagnostic := persistSkillScanDiagnostic
	if s.saveScanDiagnostic != nil {
		diagnostic = s.saveScanDiagnostic
	}
	saved := diagnostic(*report)
	s.mu.Lock()
	defer s.mu.Unlock()
	run.diagnostic = saved
	if err != nil {
		run.state = "stopped"
		run.err = err.Error()
	} else {
		run.state = "completed"
	}
	if s.active == run {
		s.active = nil
	}
}
