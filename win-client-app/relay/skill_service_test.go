package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type primitivePanelTestMouse struct {
	*twoStageTestMouse
	increments int
}

func TestReferenceBordersPermitOneDarkQuarterOnly(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	window := skillRect{0, 0, 240, 240}
	ref := skillRect{10, 10, 210, 210}
	title := skillRect{180, 18, 189, 27}
	img := image.NewRGBA(image.Rect(0, 0, 240, 240))
	white := color.RGBA{255, 255, 255, 255}
	for x := ref.Left; x < ref.Right; x++ {
		img.Set(x, ref.Top, white)
		img.Set(x, ref.Bottom-1, white)
	}
	for y := ref.Top; y < ref.Bottom; y++ {
		for x := ref.Left - 5; x < ref.Left; x++ {
			img.Set(x, y, white)
		}
	}
	for y := 60; y < ref.Bottom; y++ {
		for x := ref.Right; x < ref.Right+5; x++ {
			img.Set(x, y, white)
		}
	}
	for i := 0; i < 9; i++ {
		img.Set(title.Left+i, title.Top+i, white)
		img.Set(title.Right-1-i, title.Top+i, white)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	oneDarkQuarter := skillReferenceBordersMatch(img, window, ref, title)
	for y := 60; y < 110; y++ {
		for x := ref.Right; x < ref.Right+5; x++ {
			img.Set(x, y, color.RGBA{})
		}
	}
	twoDarkQuarters := skillReferenceBordersMatch(img, window, ref, title)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !oneDarkQuarter || twoDarkQuarters {
		t.Fatalf("one dark quarter=%v two dark quarters=%v", oneDarkQuarter, twoDarkQuarters)
	}
}

func TestSkillSnapshotsRemainIndependentAndAreBounded(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	store := newSkillSnapshots(2, 256)
	first := image.NewRGBA(image.Rect(0, 0, 4, 4))
	first.Set(1, 1, color.RGBA{R: 255, A: 255})
	region := skillRect{10, 20, 14, 24}
	// ============================================================================
	// ACT
	// ============================================================================
	id, err := store.add(first, region)
	first.Set(1, 1, color.RGBA{B: 255, A: 255})
	crop, cropErr := store.crop(id, skillRect{11, 21, 12, 22})
	_, outsideErr := store.crop(id, skillRect{9, 20, 11, 22})
	secondID, secondErr := store.add(first, skillRect{-4, -8, 0, -4})
	_, negativeErr := store.crop(secondID, skillRect{-3, -7, -2, -6})
	_, limitErr := store.add(first, region)
	store.drop(id)
	_, droppedErr := store.crop(id, region)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || cropErr != nil || secondErr != nil || negativeErr != nil || outsideErr == nil || limitErr == nil || droppedErr == nil {
		t.Fatalf("snapshot errors: add=%v crop=%v second=%v negative=%v outside=%v limit=%v dropped=%v", err, cropErr, secondErr, negativeErr, outsideErr, limitErr, droppedErr)
	}
	r, _, b, _ := crop.At(0, 0).RGBA()
	if r != 0xffff || b != 0 {
		t.Fatalf("snapshot changed with its source: red=%d blue=%d", r, b)
	}
}

func (m *primitivePanelTestMouse) click() error {
	if m.opened && m.pos.X >= 910 && m.pos.X <= 925 && m.pos.Y >= 535 && m.pos.Y <= 545 {
		m.increments++
		return nil
	}
	return m.twoStageTestMouse.click()
}

func TestAutomaticSkillCalibrationBindsSuccessfulCaptureToOwner(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	owner, other := skillTestPeer(), skillTestPeer()
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 1000, 800}}
	mouse := &fakeSkillMouse{window: window}
	service := newSkillService()
	service.newMouse = func() (skillMouse, error) { return mouse, nil }
	env := &fakeCaptureEnv{game: window, current: window, focused: true}
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment {
		return env
	}
	service.autoCapture = func(skillRect) (image.Image, error) { return image.NewRGBA(image.Rect(0, 0, 1000, 800)), nil }
	cal := skillVisionCalibration{
		Input: skillInputCalibration{Window: window, Grid: skillRect{0, 0, 500, 500}, Forbidden: skillRect{800, 700, 950, 780}, Extract: skillPoint{600, 600}, Increment: skillPoint{700, 650}, NextPage: skillPoint{490, 40}},
		Name:  skillRect{10, 10, 100, 30}, Points: skillRect{200, 10, 300, 30}, PageIndicator: skillRect{400, 500, 450, 520}, PanelTitle: skillRect{600, 520, 800, 550}, SelectedName: skillRect{10, 520, 300, 550}, ExtractButton: skillRect{590, 590, 610, 610}, EnabledButton: make([]byte, 400), Maximum: skillRect{650, 600, 700, 620}, Scrollbar: skillRect{480, 0, 490, 500}, RowHeight: 40, RowCount: 5, ScrollPoint: skillPoint{300, 300},
	}
	service.autoDetect = func(context.Context, image.Image, skillWindow, skillMouse) (skillVisionCalibration, skillCalibrationPreview, error) {
		if env.restores != 0 {
			t.Error("overlays restored before detection finished")
		}
		return cal, skillCalibrationPreview{Image: "preview"}, nil
	}
	service.saveDiagnostic = func(img image.Image, report skillDiagnostic) string {
		if img == nil || report.Outcome != "Detection succeeded" || report.Preview == nil {
			t.Error("missing success diagnostic data")
		}
		return "Diagnostic saved at test-directory"
	}
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, skillRPC{RequestID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", Action: "auto-calibrate", DelayMs: 1000, OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	result := skillTestResponse(t, owner)
	service.handle(other, skillRPC{RequestID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", Action: "start", ScanID: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", DelayMs: 3000, Calibration: cal})
	otherResult := skillTestResponse(t, other)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if result["error"] != nil || result["result"] == nil || otherResult["error"] == nil || service.captures[owner] != window || mouse.clicks != 0 || env.restores != 1 {
		t.Fatalf("unexpected calibration or ownership result: %v %v", result, otherResult)
	}
	if !strings.Contains(result["result"].(map[string]interface{})["diagnostic"].(string), "test-directory") {
		t.Fatal("diagnostic status missing")
	}
	service.closeOwner(owner)
}

func TestAutomaticSkillDiagnosticAlwaysReportsFailures(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	owner := skillTestPeer()
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 1000, 800}}
	service := newSkillService()
	service.newMouse = func() (skillMouse, error) { return &fakeSkillMouse{window: window}, nil }
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment {
		return &fakeCaptureEnv{game: window, current: window, focused: true}
	}
	service.autoCapture = func(skillRect) (image.Image, error) { return image.NewRGBA(image.Rect(0, 0, 1000, 800)), nil }
	service.autoDetect = func(ctx context.Context, _ image.Image, _ skillWindow, _ skillMouse) (skillVisionCalibration, skillCalibrationPreview, error) {
		if report := skillDiagnosticFromContext(ctx); report != nil {
			report.OCR = "test ocr"
		}
		return skillVisionCalibration{}, skillCalibrationPreview{}, errors.New("header not found")
	}
	saved := 0
	service.saveDiagnostic = func(img image.Image, report skillDiagnostic) string {
		saved++
		if img == nil || report.OCR != "test ocr" || report.Outcome != "header not found" {
			t.Error("missing failed diagnostic data")
		}
		return "Diagnostic saved at test-directory"
	}
	request := skillRPC{RequestID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", Action: "auto-calibrate", DelayMs: 1000, OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, request)
	without := skillTestResponse(t, owner)
	service.handle(owner, request)
	with := skillTestResponse(t, owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if saved != 2 || !strings.Contains(without["error"].(string), "Diagnostic") || !strings.Contains(with["error"].(string), "Diagnostic saved at test-directory") {
		t.Fatalf("unexpected diagnostic results: %v %v %d", without, with, saved)
	}
	service.closeOwner(owner)
}

func skillTestPeer() *directPeer {
	return &directPeer{queue: make(chan []byte, 32), done: make(chan struct{}), closeConn: func() {}}
}

func TestAuthenticatedSkillCaptureRoute(t *testing.T) {
	// ARRANGE
	service := newSkillService()
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 1000, 800}}
	mouse := &fakeSkillMouse{window: window, pos: skillPoint{50, 70}}
	service.newMouse = func() (skillMouse, error) { return mouse, nil }
	service.readPixel = func(skillPoint) (skillColor, error) { return skillColor{R: 20, G: 30, B: 40}, nil }
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64), skills: service}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	peer := directConnect(t, server.URL, d.token, "overlay-11111111-1111-4111-8111-111111111111")
	// ACT
	if err := peer.WriteJSON(map[string]interface{}{"type": "skill_scan_request", "to": "skill-scanner", "data": map[string]interface{}{"requestId": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "action": "capture", "delayMs": 1000}}); err != nil {
		t.Fatal(err)
	}
	_ = peer.SetReadDeadline(time.Now().Add(3 * time.Second))
	var response struct {
		Type string                 `json:"type"`
		From string                 `json:"from"`
		Data map[string]interface{} `json:"data"`
	}
	err := peer.ReadJSON(&response)
	// ASSERT
	if err != nil || response.Type != "skill_scan_response" || response.From != "relay" || response.Data["error"] != nil || response.Data["result"] == nil {
		t.Fatalf("unexpected response: %+v %v", response, err)
	}
}

func skillTestResponse(t *testing.T, peer *directPeer) map[string]interface{} {
	t.Helper()
	timer := time.NewTimer(2 * time.Second)
	defer timer.Stop()
	for {
		select {
		case data := <-peer.queue:
			var envelope struct {
				Type    string                 `json:"type"`
				Payload map[string]interface{} `json:"data"`
			}
			if err := json.Unmarshal(data, &envelope); err != nil {
				t.Fatal(err)
			}
			if envelope.Type == "skill_scan_response" {
				return envelope.Payload
			}
		case <-timer.C:
			t.Fatal("missing skill response")
			return nil
		}
	}

}

func TestSkillServiceBindsScanToCalibrationOwnerAndCancels(t *testing.T) {
	// ARRANGE
	const requestID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	const scanID = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
	owner, other := skillTestPeer(), skillTestPeer()
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 1000, 800}}
	mouse := &fakeSkillMouse{window: window}
	service := newSkillService()
	service.newMouse = func() (skillMouse, error) { return mouse, nil }
	service.captures[owner] = window
	service.captureOverlays[owner] = "test-overlay"
	cal := skillVisionCalibration{
		Input: skillInputCalibration{Window: window, Grid: skillRect{0, 0, 500, 500}, Forbidden: skillRect{800, 700, 950, 780}, Extract: skillPoint{600, 600}, Increment: skillPoint{700, 650}, NextPage: skillPoint{490, 40}},
		Name:  skillRect{10, 10, 100, 30}, Points: skillRect{200, 10, 300, 30}, PageIndicator: skillRect{400, 500, 450, 520}, PanelTitle: skillRect{600, 520, 800, 550}, SelectedName: skillRect{10, 520, 300, 550}, ExtractButton: skillRect{590, 590, 610, 610}, EnabledButton: make([]byte, 400), Maximum: skillRect{650, 600, 700, 620}, Scrollbar: skillRect{480, 0, 490, 500}, RowHeight: 40, RowCount: 5, ScrollPoint: skillPoint{300, 300},
	}
	// ACT
	service.handle(other, skillRPC{RequestID: requestID, Action: "start", ScanID: scanID, DelayMs: 3000, Calibration: cal})
	otherResult := skillTestResponse(t, other)
	service.handle(owner, skillRPC{RequestID: requestID, Action: "start", ScanID: scanID, DelayMs: 3000, Calibration: cal})
	ownerResult := skillTestResponse(t, owner)
	service.handle(other, skillRPC{RequestID: requestID, Action: "cancel", ScanID: scanID})
	wrongCancel := skillTestResponse(t, other)
	service.handle(owner, skillRPC{RequestID: requestID, Action: "cancel", ScanID: scanID})
	ownerCancel := skillTestResponse(t, owner)
	// ASSERT
	if otherResult["error"] == nil || ownerResult["error"] != nil || wrongCancel["error"] == nil || ownerCancel["error"] != nil || mouse.clicks != 0 {
		t.Fatalf("unexpected owner checks: %v %v %v %v", otherResult, ownerResult, wrongCancel, ownerCancel)
	}
	service.closeOwner(owner)
}

func TestRestoredScanRejectsMissingVerificationBeforeInput(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	owner := skillTestPeer()
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 1000, 800}}
	mouse := &fakeSkillMouse{window: window}
	service := newSkillService()
	service.newMouse = func() (skillMouse, error) { return mouse, nil }
	cal := skillVisionCalibration{
		Input: skillInputCalibration{Window: window, Grid: skillRect{0, 0, 500, 500}, Forbidden: skillRect{800, 700, 950, 780}, Extract: skillPoint{600, 600}, Increment: skillPoint{700, 650}, NextPage: skillPoint{490, 40}},
		Name:  skillRect{10, 10, 100, 30}, Points: skillRect{200, 10, 300, 30}, PageIndicator: skillRect{400, 500, 450, 520}, PanelTitle: skillRect{600, 520, 800, 550}, SelectedName: skillRect{10, 520, 300, 550}, ExtractButton: skillRect{590, 590, 610, 610}, EnabledButton: make([]byte, 400), Maximum: skillRect{650, 600, 700, 620}, Scrollbar: skillRect{480, 0, 490, 500}, RowHeight: 40, RowCount: 5, ScrollPoint: skillPoint{300, 300},
	}
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, skillRPC{RequestID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", Action: "start", ScanID: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", Calibration: cal})
	result := skillTestResponse(t, owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if result["error"] == nil || mouse.clicks != 0 || service.active != nil {
		t.Fatalf("result=%v clicks=%d", result, mouse.clicks)
	}
}

func TestScanRejectsChangedSavedLayoutWithoutClicking(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 1000, 800}}
	mouse := &fakeSkillMouse{window: window}
	cal := skillVisionCalibration{
		Input: skillInputCalibration{Window: window, Grid: skillRect{0, 0, 500, 500}, Forbidden: skillRect{800, 700, 950, 780}, Extract: skillPoint{600, 600}, Increment: skillPoint{700, 650}, NextPage: skillPoint{490, 40}},
		Name:  skillRect{10, 10, 100, 30}, Points: skillRect{200, 10, 300, 30}, PageIndicator: skillRect{400, 500, 450, 520}, PanelTitle: skillRect{600, 520, 800, 550}, SelectedName: skillRect{10, 520, 300, 550}, ExtractButton: skillRect{590, 590, 610, 610}, EnabledButton: make([]byte, 400), Maximum: skillRect{650, 600, 700, 620}, Scrollbar: skillRect{480, 0, 490, 500}, RowHeight: 40, RowCount: 5, ScrollPoint: skillPoint{300, 300},
	}
	img := image.NewRGBA(image.Rect(0, 0, 1000, 800))
	cal.Verification = []skillVerificationPatch{
		{Name: "skill header", Region: skillRect{10, 0, 20, 5}, Pixels: make([]byte, 150)},
		{Name: "points header", Region: skillRect{200, 0, 210, 5}, Pixels: make([]byte, 150)},
		{Name: "page control", Region: skillRect{489, 39, 492, 42}, Pixels: make([]byte, 27)},
		{Name: "extraction panel", Region: skillRect{600, 520, 610, 525}, Pixels: make([]byte, 150)},
	}
	for i := range cal.Verification[0].Pixels {
		cal.Verification[0].Pixels[i] = 255
	}
	vision, err := newSkillVision(mouse, cal)
	if err != nil {
		t.Fatal(err)
	}
	service := newSkillService()
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment {
		return &fakeCaptureEnv{game: window, current: window}
	}
	service.autoCapture = func(skillRect) (image.Image, error) { return img, nil }
	service.saveScanDiagnostic = func(skillScanDiagnostic) string { return "saved" }
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	run := &skillRun{ctx: ctx, cancel: cancel, state: "running", heartbeat: time.Now(), resume: make(chan struct{}, 1)}
	service.active = run
	// ============================================================================
	// ACT
	// ============================================================================
	service.execute(run, vision, 0)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if run.state != "stopped" || !strings.Contains(run.err, "verification failed") || mouse.clicks != 0 || mouse.scrolls != 0 {
		t.Fatalf("state=%s err=%q clicks=%d scrolls=%d", run.state, run.err, mouse.clicks, mouse.scrolls)
	}
}

func TestSkillServiceRejectsNonGameTitles(t *testing.T) {
	// ARRANGE
	bounds := skillRect{0, 0, 100, 100}
	// ACT
	game := isSkillGameWindow(skillWindow{ID: 1, Bounds: bounds, Title: "Entropia Universe"})
	client := isSkillGameWindow(skillWindow{ID: 2, Bounds: bounds, Title: "Entropia Flow"})
	other := isSkillGameWindow(skillWindow{ID: 3, Bounds: bounds, Title: "Browser"})
	// ASSERT
	if !game || client || other {
		t.Fatal("foreground title validation failed")
	}
}

func TestSkillServiceContinueRequiresPausedOwner(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	const requestID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	const scanID = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
	owner, other := skillTestPeer(), skillTestPeer()
	service := newSkillService()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	run := &skillRun{owner: owner, ctx: ctx, cancel: cancel, state: "paused", resume: make(chan struct{}, 1)}
	service.runs[scanID] = run
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(other, skillRPC{RequestID: requestID, Action: "continue", ScanID: scanID})
	wrong := skillTestResponse(t, other)
	service.handle(owner, skillRPC{RequestID: requestID, Action: "continue", ScanID: scanID})
	accepted := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: requestID, Action: "continue", ScanID: scanID})
	repeated := skillTestResponse(t, owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if wrong["error"] == nil || accepted["error"] != nil || repeated["error"] == nil || run.state != "resuming" || len(run.resume) != 1 {
		t.Fatalf("wrong=%v accepted=%v repeated=%v state=%s", wrong, accepted, repeated, run.state)
	}
}

func TestGenericEdgesFindsStrongVerticalAndHorizontalBorders(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img := image.NewRGBA(image.Rect(0, 0, 20, 20))
	for y := 5; y < 15; y++ {
		for x := 5; x < 15; x++ {
			img.Set(x, y, color.White)
		}
	}
	// ============================================================================
	// ACT
	// ============================================================================
	vertical, errV := genericImageEdges(img, skillPoint{100, 200}, "vertical", 50, 80, 1)
	horizontal, errH := genericImageEdges(img, skillPoint{100, 200}, "horizontal", 50, 80, 1)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if errV != nil || errH != nil || len(vertical) != 0 || len(horizontal) != 0 {
		t.Fatalf("partial borders should not meet coverage: %v %v", vertical, horizontal)
	}
	vertical, errV = genericImageEdges(img, skillPoint{100, 200}, "vertical", 50, 50, 1)
	horizontal, errH = genericImageEdges(img, skillPoint{100, 200}, "horizontal", 50, 50, 1)
	if errV != nil || errH != nil || len(vertical) == 0 || len(horizontal) == 0 || vertical[0].Position < 103 || horizontal[0].Position < 203 {
		t.Fatalf("missing translated borders: %v %v", vertical, horizontal)
	}
}

func TestGenericEdgesOnSavedPanelCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_OPEN_PANEL")
	if path == "" {
		t.Skip("diagnostic capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	leftRegion := skillRect{720, 421, 810, 637}
	rightRegion := skillRect{1094, 421, 1140, 637}
	left, err := skillVerificationCrop(img, skillPoint{}, leftRegion)
	if err != nil {
		t.Fatal(err)
	}
	right, err := skillVerificationCrop(img, skillPoint{}, rightRegion)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	leftEdges, err := genericImageEdges(left, skillPoint{leftRegion.Left, leftRegion.Top}, "vertical", 15, 90, 2)
	if err != nil {
		t.Fatal(err)
	}
	rightEdges, err := genericImageEdges(right, skillPoint{rightRegion.Left, rightRegion.Top}, "vertical", 15, 90, 2)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	near := func(edges []genericEdge, value int) bool {
		for _, edge := range edges {
			if edge.Position >= value-4 && edge.Position <= value+4 {
				return true
			}
		}
		return false
	}
	if !near(leftEdges, 738) || !near(rightEdges, 1126) {
		t.Fatalf("panel edges not found: left=%+v right=%+v", leftEdges, rightEdges)
	}
}

func TestPrimitiveCaptureSessionIsBoundedAndRestoresOverlays(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	owner, other := skillTestPeer(), skillTestPeer()
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 80}}
	env := &fakeCaptureEnv{game: window, current: window, focused: true}
	service := newSkillService()
	var reports []skillScanDiagnostic
	service.saveScanDiagnostic = func(report skillScanDiagnostic) string { reports = append(reports, report); return "test diagnostic" }
	service.saveDiagnostic = func(image.Image, skillDiagnostic) string { return "test detection" }
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment { return env }
	service.autoCapture = func(r skillRect) (image.Image, error) {
		img := image.NewRGBA(image.Rect(0, 0, r.Right-r.Left, r.Bottom-r.Top))
		if img.Bounds().Dx() > 3 && img.Bounds().Dy() > 3 {
			img.Set(2, 2, color.RGBA{R: 255, A: 255})
			img.Set(3, 2, color.RGBA{R: 255, A: 255})
			img.Set(2, 3, color.RGBA{R: 50, G: 180, B: 40, A: 255})
		}
		return img, nil
	}
	service.genericOCR = func(_ context.Context, _ image.Image, origin skillPoint) ([]skillOCRLine, error) {
		return []skillOCRLine{{text: "Skill", bounds: skillRect{origin.X, origin.Y, origin.X + 5, origin.Y + 5}}}, nil
	}
	service.genericFallbackOCR = func(_ context.Context, _ image.Image, origin skillPoint) ([]skillOCRLine, error) {
		return []skillOCRLine{{text: "Fallback", bounds: skillRect{origin.X, origin.Y, origin.X + 5, origin.Y + 5}}}, nil
	}
	service.primitiveSingleCharacter = func(_ context.Context, _ image.Image) (string, error) { return "0", nil }
	id := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-begin", OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	begin := skillTestResponse(t, owner)
	service.handle(other, skillRPC{RequestID: id, Action: "primitive-capture", Region: skillRect{0, 0, 10, 10}})
	foreign := skillTestResponse(t, other)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-capture", Region: skillRect{0, 0, 101, 10}})
	invalid := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-capture", Region: skillRect{0, 0, 10, 10}})
	captured := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-capture-frame", Region: skillRect{10, 20, 20, 30}})
	snapshot := skillTestResponse(t, owner)
	frameID := uint64(snapshot["result"].(map[string]interface{})["snapshotId"].(float64))
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-ocr", Region: skillRect{10, 20, 20, 30}})
	read := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-ocr", Region: skillRect{10, 20, 20, 30}, Engine: "tesseract"})
	fallbackRead := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-ocr", Region: skillRect{10, 20, 20, 30}, Engine: "tesseract", Numeric: true, SingleCharacter: true})
	digitRead := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-ocr", Region: skillRect{10, 20, 20, 30}, Engine: "auto", Numeric: true, SingleCharacter: true})
	invalidDigitMode := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-sample", Region: skillRect{0, 0, 10, 10}, Stride: 2})
	sampled := skillTestResponse(t, owner)
	sampleResult, ok := sampled["result"].(map[string]interface{})
	if !ok {
		t.Fatalf("sample failed: %v", sampled)
	}
	bytes, decodeErr := base64.StdEncoding.DecodeString(sampleResult["rgb"].(string))
	componentRequest := skillRPC{RequestID: id, Action: "primitive-components", Region: skillRect{10, 20, 20, 30}}
	componentRequest.ColorFilter.MinRed = 200
	service.handle(owner, componentRequest)
	components := skillTestResponse(t, owner)
	greenRequest := skillRPC{RequestID: id, Action: "primitive-components", Region: skillRect{10, 20, 20, 30}}
	greenRequest.ColorFilter.MinGreen = 100
	greenRequest.ColorFilter.GreenRedPercent = 120
	greenRequest.ColorFilter.GreenBluePercent = 140
	service.handle(owner, greenRequest)
	greenComponents := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-save-diagnostic", Outcome: "layout observation", FailedStage: "measured grid", Page: 1})
	saved := skillTestResponse(t, owner)
	before := env.restores
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-end", Outcome: "Scan completed"})
	ended := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-ocr-frame", SnapshotID: frameID, Region: skillRect{10, 20, 20, 30}})
	offline := skillTestResponse(t, owner)
	componentFrameRequest := skillRPC{RequestID: id, Action: "primitive-components-frame", SnapshotID: frameID, Region: skillRect{10, 20, 20, 30}}
	componentFrameRequest.ColorFilter.MinRed = 200
	service.handle(owner, componentFrameRequest)
	offlineComponents := skillTestResponse(t, owner)
	service.handle(other, skillRPC{RequestID: id, Action: "primitive-ocr-frame", SnapshotID: frameID, Region: skillRect{10, 20, 20, 30}})
	foreignSnapshot := skillTestResponse(t, other)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-drop-frame", SnapshotID: frameID})
	dropped := skillTestResponse(t, owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if begin["error"] != nil || foreign["error"] == nil || invalid["error"] == nil || captured["error"] != nil || read["error"] != nil || fallbackRead["error"] != nil || fallbackRead["result"].(map[string]interface{})["lines"].([]interface{})[0].(map[string]interface{})["text"] != "Fallback" || sampled["error"] != nil || components["error"] != nil || len(components["result"].(map[string]interface{})["components"].([]interface{})) != 1 || greenComponents["error"] != nil || len(greenComponents["result"].(map[string]interface{})["components"].([]interface{})) != 1 || decodeErr != nil || len(bytes) != 75 || ended["error"] != nil || before != 0 || env.restores != 1 {
		t.Fatalf("begin=%v foreign=%v invalid=%v capture=%v read=%v end=%v restores=%d/%d", begin, foreign, invalid, captured, read, ended, before, env.restores)
	}
	if offline["error"] != nil || offlineComponents["error"] != nil || len(offlineComponents["result"].(map[string]interface{})["components"].([]interface{})) != 1 || foreignSnapshot["error"] == nil || dropped["error"] != nil || offline["result"].(map[string]interface{})["lines"].([]interface{})[0].(map[string]interface{})["text"] != "Skill" {
		t.Fatalf("offline=%v components=%v foreign=%v dropped=%v", offline, offlineComponents, foreignSnapshot, dropped)
	}
	if saved["error"] != nil || len(reports) < 2 || reports[len(reports)-1].Outcome != "layout observation" || reports[len(reports)-1].Stage != "measured grid" {
		t.Fatalf("explicit diagnostic was overwritten: %+v", reports)
	}
	if digitRead["error"] != nil || digitRead["result"].(map[string]interface{})["text"] != "0" || invalidDigitMode["error"] == nil {
		t.Fatalf("digit=%v invalid=%v", digitRead, invalidDigitMode)
	}
}

func TestPrimitiveFailureSavesFrameAndLastReadCrop(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	owner := skillTestPeer()
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 80}}
	env := &fakeCaptureEnv{game: window, current: window, focused: true}
	service := newSkillService()
	var saved skillScanDiagnostic
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment { return env }
	service.autoCapture = func(r skillRect) (image.Image, error) {
		return image.NewRGBA(image.Rect(0, 0, r.Right-r.Left, r.Bottom-r.Top)), nil
	}
	service.genericOCR = func(_ context.Context, _ image.Image, _ skillPoint) ([]skillOCRLine, error) { return nil, nil }
	service.saveScanDiagnostic = func(report skillScanDiagnostic) string { saved = report; return "saved" }
	id := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	frame := uint64(1)
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-begin", OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	begin := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-ocr", Region: skillRect{10, 20, 20, 30}, FrameID: &frame})
	read := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-end", Outcome: "Extraction panel did not close after retry", FailedStage: "primitive-ocr"})
	end := skillTestResponse(t, owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if begin["error"] != nil || read["error"] != nil || end["error"] != nil {
		t.Fatalf("begin=%v read=%v end=%v", begin, read, end)
	}
	if saved.image == nil || saved.image.Bounds().Size() != (image.Point{X: 10, Y: 10}) || saved.failureFrame == nil || saved.failureFrame.Bounds().Size() != (image.Point{X: 100, Y: 80}) || saved.FailureFrameRegion == nil || *saved.FailureFrameRegion != window.Bounds {
		t.Fatalf("saved diagnostic missing the last crop or full frame: %+v", saved)
	}
}

func TestPrimitiveDetectionFailureSavesFullWindowCapture(t *testing.T) {
	// ARRANGE
	owner := skillTestPeer()
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 80}}
	env := &fakeCaptureEnv{game: window, current: window, focused: true}
	service := newSkillService()
	var saved image.Image
	service.saveDiagnostic = func(img image.Image, _ skillDiagnostic) string { saved = img; return "test detection" }
	service.saveScanDiagnostic = func(skillScanDiagnostic) string { return "test scan" }
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment { return env }
	service.autoCapture = func(r skillRect) (image.Image, error) {
		return image.NewRGBA(image.Rect(0, 0, r.Right-r.Left, r.Bottom-r.Top)), nil
	}
	id := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	// ACT
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-begin", OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-components", Region: window.Bounds})
	skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-end", Outcome: "Could not identify grid"})
	skillTestResponse(t, owner)
	// ASSERT
	if saved == nil || saved.Bounds().Dx() != 100 || saved.Bounds().Dy() != 80 {
		t.Fatalf("full-window diagnostic capture missing: %v", saved)
	}
}

func TestPrimitiveOpenPanelRequiresVerifiedButton(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_LATEST_GRID_IMAGE")
	if path == "" {
		t.Skip("diagnostic capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	env := &fakeCaptureEnv{game: window, current: window, focused: true}
	mouse, owner := &fakeSkillMouse{window: window}, skillTestPeer()
	service := newSkillService()
	service.saveScanDiagnostic = func(skillScanDiagnostic) string { return "test diagnostic" }
	service.saveDiagnostic = func(image.Image, skillDiagnostic) string { return "test detection" }
	service.newMouse = func() (skillMouse, error) { return mouse, nil }
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment { return env }
	service.autoCapture = func(skillRect) (image.Image, error) { return img, nil }
	id := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-begin", OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	skillTestResponse(t, owner)
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-open-panel"})
	before := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-find-grid"})
	grid := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-scroll"})
	unverifiedScroll := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-next-page"})
	unverifiedNext := skillTestResponse(t, owner)
	service.mu.Lock()
	session := service.primitives[owner]
	service.mu.Unlock()
	session.mu.Lock()
	session.selected = "Aim"
	session.mu.Unlock()
	service.primitiveOCR = func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error) { return nil, nil }
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-open-panel"})
	unverifiedSelection := skillTestResponse(t, owner)
	session.mu.Lock()
	session.selected = ""
	session.mu.Unlock()
	_, button, err := findSkillClosedGridRegion(img, skillPoint{})
	if err != nil {
		t.Fatal(err)
	}
	disabled := image.NewRGBA(img.Bounds())
	draw.Draw(disabled, disabled.Bounds(), img, img.Bounds().Min, draw.Src)
	for y := button.Top; y < button.Bottom; y++ {
		for x := button.Left; x < button.Right; x++ {
			r, g, b, _ := disabled.At(x, y).RGBA()
			disabled.Set(x, y, color.RGBA{uint8(r / 514), uint8(g / 514), uint8(b / 514), 255})
		}
	}
	service.autoCapture = func(skillRect) (image.Image, error) { return disabled, nil }
	session.mu.Lock()
	disabledGridErr := primitiveVerifyGrid(session, disabled, skillPoint{})
	session.mu.Unlock()
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-open-panel"})
	unavailable := skillTestResponse(t, owner)
	service.autoCapture = func(skillRect) (image.Image, error) { return img, nil }
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-open-panel"})
	opened := skillTestResponse(t, owner)
	mouse.pos = skillPoint{100, 100}
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-open-panel"})
	moved := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-end"})
	skillTestResponse(t, owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if before["error"] == nil || grid["error"] != nil || unverifiedScroll["error"] == nil || unverifiedNext["error"] == nil || unverifiedSelection["error"] == nil || disabledGridErr != nil || unavailable["error"] != nil || unavailable["result"].(map[string]interface{})["available"] != false || opened["error"] != nil || moved["error"] == nil || mouse.clicks != 1 || mouse.scrolls != 0 {
		t.Fatalf("before=%v grid=%v scroll=%v next=%v selection=%v disabledGrid=%v unavailable=%v opened=%v moved=%v clicks=%d scrolls=%d", before, grid, unverifiedScroll, unverifiedNext, unverifiedSelection, disabledGridErr, unavailable, opened, moved, mouse.clicks, mouse.scrolls)
	}
}

func TestPrimitiveSessionRestoresOverlaysWhenOwnerDisconnects(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	owner := skillTestPeer()
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 80}}
	env := &fakeCaptureEnv{game: window, current: window, focused: true}
	service := newSkillService()
	service.saveScanDiagnostic = func(skillScanDiagnostic) string { return "test diagnostic" }
	service.saveDiagnostic = func(image.Image, skillDiagnostic) string { return "test detection" }
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment { return env }
	service.handle(owner, skillRPC{RequestID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", Action: "primitive-begin", OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	skillTestResponse(t, owner)
	service.mu.Lock()
	session := service.primitives[owner]
	service.mu.Unlock()
	// ============================================================================
	// ACT
	// ============================================================================
	service.closeOwner(owner)
	select {
	case <-session.done:
	case <-time.After(time.Second):
		t.Fatal("session cleanup did not finish")
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if env.restores != 1 {
		t.Fatalf("overlays restored %d times", env.restores)
	}
}

func TestPrimitiveClickRejectsMovedPointer(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 80}}
	mouse := &fakeSkillMouse{window: window, pos: skillPoint{20, 20}}
	service := newSkillService()
	service.saveScanDiagnostic = func(skillScanDiagnostic) string { return "test diagnostic" }
	service.saveDiagnostic = func(image.Image, skillDiagnostic) string { return "test detection" }
	service.newMouse = func() (skillMouse, error) { return mouse, nil }
	session := &skillPrimitiveSession{ctx: context.Background(), window: window, env: &fakeCaptureEnv{game: window, current: window}, pointer: skillPoint{10, 10}, hasPointer: true}
	// ============================================================================
	// ACT
	// ============================================================================
	_, err := service.primitiveClick(session, skillPoint{30, 30})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !errors.Is(err, errSkillPointerMoved) || mouse.clicks != 0 {
		t.Fatalf("error=%v clicks=%d", err, mouse.clicks)
	}
}

func TestPrimitivePanelCloseVerifiesCapturedPanel(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	gridPath, panelPath := os.Getenv("ENTROPIA_SKILL_OPEN_GRID"), os.Getenv("ENTROPIA_SKILL_OPEN_PANEL")
	if gridPath == "" || panelPath == "" {
		t.Skip("diagnostic captures not supplied")
	}
	read := func(path string) image.Image {
		f, err := os.Open(path)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		img, err := png.Decode(f)
		if err != nil {
			t.Fatal(err)
		}
		return img
	}
	closed, opened := read(gridPath), read(panelPath)
	_, button, err := findSkillClosedGridRegion(closed, skillPoint{})
	if err != nil {
		t.Fatal(err)
	}
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, closed.Bounds().Dx(), closed.Bounds().Dy()}}
	mouse := &primitivePanelTestMouse{twoStageTestMouse: &twoStageTestMouse{fakeSkillMouse: &fakeSkillMouse{window: window}, button: button, closePoint: skillPoint{1103, 383}}}
	env, owner := &fakeCaptureEnv{game: window, current: window, focused: true}, skillTestPeer()
	service := newSkillService()
	service.saveScanDiagnostic = func(skillScanDiagnostic) string { return "test diagnostic" }
	service.saveDiagnostic = func(image.Image, skillDiagnostic) string { return "test detection" }
	service.newMouse = func() (skillMouse, error) { return mouse, nil }
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment { return env }
	service.autoCapture = func(skillRect) (image.Image, error) {
		if mouse.opened {
			return opened, nil
		}
		return closed, nil
	}
	service.primitivePanelOCR = func(context.Context, image.Image, skillPoint, skillRect) ([]skillOCRLine, error) {
		return []skillOCRLine{
			{text: "EXTRACT SKILL", bounds: skillRect{800, 376, 920, 390}}, {text: "X", bounds: skillRect{1097, 376, 1110, 390}},
			{text: "Select the amount of BLP Weaponry Technology skill", bounds: skillRect{750, 418, 1108, 433}}, {text: "CONFIRM", bounds: skillRect{1035, 625, 1100, 639}},
		}, nil
	}
	service.primitiveNumeric = func(context.Context, image.Image, bool) (string, error) { return "01", nil }
	panel, err := findSkillOpenPanelRegion(opened, skillPoint{}, skillRect{0, 0, 1067, 640}, button)
	if err != nil {
		t.Fatal(err)
	}
	lines, err := service.primitivePanelOCR(context.Background(), opened, skillPoint{}, panel)
	if err != nil {
		t.Fatal(err)
	}
	arrow, valueArea, err := primitiveSkillPanelValue(opened, window, panel, lines, "BLP Weaponry Technology")
	if err != nil || arrow.X < 910 || arrow.X > 925 || !valueArea.contains(skillPoint{920, 562}) {
		t.Fatalf("arrow=%+v value=%+v error=%v", arrow, valueArea, err)
	}
	id := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-begin", OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-find-grid"})
	skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-open-panel"})
	first := skillTestResponse(t, owner)
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-read-value"})
	value := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-increment"})
	increment := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-close-panel"})
	result := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-end"})
	skillTestResponse(t, owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if first["error"] != nil || value["error"] != nil || increment["error"] != nil || result["error"] != nil || mouse.opened || mouse.clicks != 2 || mouse.increments != 1 {
		t.Fatalf("open=%v value=%v increment=%v close=%v opened=%v clicks=%d increments=%d", first, value, increment, result, mouse.opened, mouse.clicks, mouse.increments)
	}
}

func TestPrimitiveViewportFromSavedCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	imagePath, diagnosticPath := os.Getenv("ENTROPIA_SKILL_GRID_IMAGE"), os.Getenv("ENTROPIA_SKILL_PANEL_DIAGNOSTIC")
	if imagePath == "" || diagnosticPath == "" {
		t.Skip("diagnostic capture not supplied")
	}
	f, err := os.Open(imagePath)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(diagnosticPath)
	if err != nil {
		t.Fatal(err)
	}
	var report struct {
		Lines []struct {
			Text   string    `json:"text"`
			Bounds skillRect `json:"bounds"`
		} `json:"ocrLines"`
	}
	if err := json.Unmarshal(data, &report); err != nil {
		t.Fatal(err)
	}
	var lines []skillOCRLine
	for _, line := range report.Lines {
		lines = append(lines, skillOCRLine{line.Text, line.Bounds})
	}
	anchors, err := findSkillGridAnchorsMatchingPage(lines, skillPagePattern.MatchString)
	if err != nil {
		t.Fatal(err)
	}
	grid, err := detectSkillGrid(img, skillPoint{}, lines, anchors)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	view, err := primitiveSkillViewport(img, skillPoint{}, grid, lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || view.Page != 1 || len(view.Rows) == 0 || view.Rows[0].Name != "BLP Weaponry Technology" || view.Rows[0].Points != "9,402.52" {
		t.Fatalf("view=%+v error=%v", view, err)
	}
}

func TestLayoutProposedRegionsAcceptDisabledButtonCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_LAYOUT_IMAGE")
	if path == "" {
		t.Skip("diagnostic capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	env, owner := &fakeCaptureEnv{game: window, current: window, focused: true}, skillTestPeer()
	service := newSkillService()
	service.saveScanDiagnostic = func(skillScanDiagnostic) string { return "test diagnostic" }
	service.saveDiagnostic = func(image.Image, skillDiagnostic) string { return "test detection" }
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment { return env }
	service.autoCapture = func(skillRect) (image.Image, error) { return img, nil }
	service.primitiveOCR = func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error) {
		return []skillOCRLine{{"Skill Name", skillRect{41, 198, 101, 210}}, {"Points", skillRect{1008, 198, 1040, 210}}, {"1/14", skillRect{995, 150, 1025, 162}}}, nil
	}
	id := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-begin", OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	skillTestResponse(t, owner)
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-bind-regions", Region: skillRect{0, 0, 1100, 727}, Button: skillRect{1039, 613, 1059, 632}})
	bound := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-end"})
	skillTestResponse(t, owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if bound["error"] != nil {
		t.Fatalf("bind failed: %v", bound)
	}
	result := bound["result"].(map[string]interface{})
	if result["accepted"] != true || result["enabledReference"] != false {
		t.Fatalf("unexpected bind: %v", bound)
	}
}

func TestLayoutRegionsGridFromSavedCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	imagePath, ocrPath := os.Getenv("ENTROPIA_SKILL_LAYOUT_IMAGE"), os.Getenv("ENTROPIA_SKILL_LAYOUT_OCR")
	if imagePath == "" || ocrPath == "" {
		t.Skip("diagnostic capture not supplied")
	}
	f, err := os.Open(imagePath)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	text, err := os.ReadFile(ocrPath)
	if err != nil {
		t.Fatal(err)
	}
	lines, err := parseSkillOCRLines(string(text), skillPoint{})
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	anchors, err := findSkillGridAnchorsMatchingPage(lines, skillPagePattern.MatchString)
	if err != nil {
		t.Fatal(err)
	}
	grid, err := detectSkillGrid(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !grid.Grid.valid() || grid.RowCount < 2 {
		t.Fatalf("grid=%+v error=%v", grid, err)
	}
}

func TestGenericClickRequiresFreshTargetEvidence(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	owner := skillTestPeer()
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 80}}
	env := &fakeCaptureEnv{game: window, current: window, focused: true}
	mouse := &fakeSkillMouse{window: window}
	img := image.NewRGBA(image.Rect(0, 0, 100, 80))
	service := newSkillService()
	gridChecks, ocrCalls := 0, 0
	service.verifyGridReference = func(image.Image, skillRect, skillRect, skillRect) error { gridChecks++; return nil }
	service.saveScanDiagnostic = func(skillScanDiagnostic) string { return "test diagnostic" }
	service.saveDiagnostic = func(image.Image, skillDiagnostic) string { return "test detection" }
	service.newMouse = func() (skillMouse, error) { return mouse, nil }
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment { return env }
	service.autoCapture = func(skillRect) (image.Image, error) { return img, nil }
	service.genericOCR = func(ctx context.Context, _ image.Image, _ skillPoint) ([]skillOCRLine, error) {
		ocrCalls++
		if report := skillDiagnosticFromContext(ctx); report != nil && report.OCRTiming != nil {
			report.OCRTiming.Processes = append(report.OCRTiming.Processes, skillOCRProcessTiming{Engine: "rapidocr-worker"})
		}
		return []skillOCRLine{{"Skill Name", skillRect{5, 20, 25, 25}}, {"Points", skillRect{60, 20, 80, 25}}, {"1/14", skillRect{60, 5, 75, 10}}}, nil
	}
	id := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-hide-overlays", OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	skillTestResponse(t, owner)
	proofRegion := skillRect{10, 10, 15, 15}
	proof, err := sampleSkillVerificationPatch(img, skillPoint{}, proofRegion)
	if err != nil {
		t.Fatal(err)
	}
	safety := skillRect{0, 0, 99, 79}
	request := skillRPC{RequestID: id, Action: "primitive-click", Point: skillPoint{12, 12}, ProofRegion: proofRegion, Proof: proof, Forbidden: skillRect{95, 75, 97, 77}, SafetyRegion: &safety, Reference: safety, Anchor: skillRect{60, 50, 70, 60}}
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, request)
	clicked := skillTestResponse(t, owner)
	service.handle(owner, request)
	cached := skillTestResponse(t, owner)
	img.SetRGBA(90, 70, color.RGBA{R: 1, A: 255})
	service.handle(owner, request)
	pixelChanged := skillTestResponse(t, owner)
	initialOCRCalls, initialGridChecks := ocrCalls, gridChecks
	request.Forbidden = skillRect{10, 10, 15, 15}
	service.handle(owner, request)
	forbidden := skillTestResponse(t, owner)
	request.Forbidden = skillRect{95, 75, 97, 77}
	request.Proof = append([]byte(nil), proof...)
	for i := range request.Proof {
		request.Proof[i] = 255
	}
	service.handle(owner, request)
	changed := skillTestResponse(t, owner)
	scrollRegion := skillRect{20, 20, 25, 25}
	scrollProof, err := sampleSkillVerificationPatch(img, skillPoint{}, scrollRegion)
	if err != nil {
		t.Fatal(err)
	}
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-scroll-at", Point: skillPoint{22, 22}, ProofRegion: scrollRegion, Proof: scrollProof, Forbidden: skillRect{80, 60, 99, 79}, Delta: -120})
	scrolled := skillTestResponse(t, owner)
	mouse.covered = true
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-scroll-at", Point: skillPoint{22, 22}, ProofRegion: scrollRegion, Proof: scrollProof, Forbidden: skillRect{80, 60, 99, 79}, Delta: -120})
	blockedScroll := skillTestResponse(t, owner)
	mouse.covered = false
	service.verifyGridReference = func(image.Image, skillRect, skillRect, skillRect) error { return errors.New("grid rejected") }
	request.Proof = proof
	service.handle(owner, request)
	rejected := skillTestResponse(t, owner)
	session := service.primitives[owner]
	session.mu.Lock()
	report := session.report
	session.mu.Unlock()
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-restore-overlays"})
	skillTestResponse(t, owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if clicked["error"] != nil || forbidden["error"] == nil || changed["error"] == nil || scrolled["error"] != nil || mouse.clicks != 3 || mouse.scrolls != 1 || mouse.pos != (skillPoint{22, 22}) {
		t.Fatalf("click=%v forbidden=%v changed=%v scroll=%v mouse=%+v", clicked, forbidden, changed, scrolled, mouse)
	}
	blocked, ok := blockedScroll["result"].(map[string]interface{})
	if !ok || blocked["ok"] != false || blocked["reason"] != "obstructed" || blocked["completed"] != float64(0) || mouse.scrolls != 1 {
		t.Fatalf("blocked scroll=%v scrolls=%d", blockedScroll, mouse.scrolls)
	}
	if rejected["error"] == nil || report.safetyImage != img || report.ClickPosition == nil || *report.ClickPosition != request.Point || report.SafetyCrop == nil || *report.SafetyCrop != safety || report.SafetyReference == nil || *report.SafetyReference != request.Reference || report.SafetyAnchor == nil || *report.SafetyAnchor != request.Anchor || !strings.Contains(report.SafetyError, "grid rejected") {
		t.Fatalf("missing rejected input evidence: response=%v report=%+v", rejected, report)
	}
	if cached["error"] != nil || pixelChanged["error"] != nil || initialOCRCalls != 2 || initialGridChecks != 3 {
		t.Fatalf("cache=%v changed=%v ocr=%d visual=%d", cached, pixelChanged, initialOCRCalls, initialGridChecks)
	}
	cachedResult, ok := cached["result"].(map[string]interface{})
	if !ok {
		t.Fatalf("missing cached result: %v", cached)
	}
	cachedTimings, ok := cachedResult["timings"].(map[string]interface{})
	if !ok || cachedTimings["safetyCacheHit"] != float64(1) {
		t.Fatalf("missing cache hit timing: %v", cachedResult)
	}
	result, ok := clicked["result"].(map[string]interface{})
	if !ok {
		t.Fatalf("missing click result: %v", clicked)
	}
	timings, ok := result["timings"].(map[string]interface{})
	if !ok || timings["captureMs"] == nil || timings["safetyVisualMs"] == nil || timings["safetyOcrMs"] == nil || timings["inputMs"] == nil || timings["parkMs"] == nil || timings["ocrWorkerCalls"] != float64(1) {
		t.Fatalf("missing click timings: %v", result)
	}
}

func TestGenericClickSafetyRegionMustCoverTargetAndProtectedArea(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	window := skillRect{0, 0, 1000, 800}
	point := skillPoint{700, 500}
	protected := skillRect{600, 600, 900, 750}
	valid := skillRect{550, 350, 950, 780}
	outside := skillRect{550, 350, 850, 780}
	// ============================================================================
	// ACT
	// ============================================================================
	accepted, acceptErr := primitiveSafetyRegion(window, point, protected, &valid)
	_, rejectErr := primitiveSafetyRegion(window, point, protected, &outside)
	whole, wholeErr := primitiveSafetyRegion(window, point, protected, nil)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if acceptErr != nil || accepted != valid || rejectErr == nil || wholeErr == nil || whole != (skillRect{}) {
		t.Fatalf("accepted=%+v acceptErr=%v rejectErr=%v whole=%+v wholeErr=%v", accepted, acceptErr, rejectErr, whole, wholeErr)
	}
}

func TestPrimitivePanelSafetyRequiresWholeVisiblePanel(t *testing.T) {
	// ARRANGE
	window := skillRect{0, 0, 1512, 846}
	grid := skillRect{5, 3, 1067, 638}
	button := skillRect{1030, 577, 1049, 596}
	panel := skillRect{737, 360, 1128, 665}
	protected := skillRect{729, 589, 1135, 673}
	panelCrop := skillRect{727, 356, 1137, 675}
	gridCrop := grid
	img := image.NewRGBA(image.Rect(0, 0, 1512, 846))
	find := func(image.Image, skillPoint, skillRect, skillRect) (skillRect, error) { return panel, nil }
	// ACT
	_, overlapErr := primitivePanelSafety(img, window, grid, button, skillRect{6, 4, 8, 6}, gridCrop, find)
	found, panelErr := primitivePanelSafety(img, window, grid, button, protected, panelCrop, find)
	missing := func(image.Image, skillPoint, skillRect, skillRect) (skillRect, error) {
		return skillRect{}, errSkillPanelNotFound
	}
	ambiguous := func(image.Image, skillPoint, skillRect, skillRect) (skillRect, error) {
		return skillRect{}, errors.New("ambiguous rectangles")
	}
	_, absentErr := primitivePanelSafety(img, window, grid, button, skillRect{6, 4, 8, 6}, gridCrop, missing)
	_, narrowErr := primitivePanelSafety(img, window, grid, button, skillRect{100, 100, 102, 102}, skillRect{90, 90, 300, 200}, missing)
	_, expectedErr := primitivePanelSafety(img, window, grid, button, protected, panelCrop, missing)
	_, ambiguousErr := primitivePanelSafety(img, window, grid, button, skillRect{6, 4, 8, 6}, gridCrop, ambiguous)
	// ASSERT
	if overlapErr == nil || panelErr != nil || !found || absentErr != nil || narrowErr == nil || expectedErr == nil || ambiguousErr == nil {
		t.Fatalf("overlap=%v panel=%v found=%v absent=%v narrow=%v expected=%v ambiguous=%v", overlapErr, panelErr, found, absentErr, narrowErr, expectedErr, ambiguousErr)
	}
}

func TestPanelSafetyExpandsCropToIndependentBorder(t *testing.T) {
	// ARRANGE
	window := skillRect{0, 0, 1512, 846}
	reference := skillRect{0, 3, 1067, 638}
	anchor := skillRect{1030, 577, 1049, 596}
	panel := skillRect{817, 357, 1206, 662}
	forbidden := skillRect{811, 589, 1213, 672}
	crop := skillRect{809, 360, 1215, 674}
	find := func(image.Image, skillPoint, skillRect, skillRect) (skillRect, error) { return panel, nil }
	// ACT
	found, expanded, err := primitivePanelSafetyRegion(image.NewRGBA(image.Rect(0, 0, 1512, 846)), window, reference, anchor, forbidden, crop, find)
	// ASSERT
	if err != nil || !found || expanded.Top != 357 || !expanded.containsRect(panel) || !expanded.containsRect(forbidden) {
		t.Fatalf("found=%v expanded=%+v err=%v", found, expanded, err)
	}
}

func TestPanelSafetyExpandsAroundSavedHandgunPanel(t *testing.T) {
	// ARRANGE
	path := os.Getenv("ENTROPIA_SKILL_HANDGUN_CAPTURE")
	if path == "" {
		t.Skip("handgun capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	window := skillRect{0, 0, 1512, 846}
	reference := skillRect{0, 3, 1067, 638}
	anchor := skillRect{1030, 577, 1049, 596}
	point := skillPoint{1000, 540}
	forbidden := skillRect{809, 589, 1216, 674}
	crop := skillRect{809, 360, 1216, 674}
	find := func(img image.Image, origin skillPoint, grid, button skillRect) (skillRect, error) {
		return findSkillPanelRegionWithFaintFallback(img, origin, grid, button, &point)
	}
	// ACT
	found, expanded, err := primitivePanelSafetyRegion(img, window, reference, anchor, forbidden, crop, find)
	// ASSERT
	if err != nil || !found || expanded.Top > 357 || !expanded.containsRect(forbidden) {
		t.Fatalf("found=%v expanded=%+v err=%v", found, expanded, err)
	}
}

func TestPanelSafetyOCRRetriesUnclearLabelsAtDoubleSize(t *testing.T) {
	// ARRANGE
	service := newSkillService()
	var original []bool
	service.genericOCR = func(ctx context.Context, _ image.Image, _ skillPoint) ([]skillOCRLine, error) {
		isOriginal, _ := ctx.Value(skillPanelSafetyOriginalSizeKey{}).(bool)
		original = append(original, isOriginal)
		if isOriginal {
			return []skillOCRLine{{"unreadable", skillRect{1, 1, 2, 2}}}, nil
		}
		return []skillOCRLine{{"Select the amount of Aim skill", skillRect{1, 1, 20, 10}}, {"Confirm", skillRect{20, 30, 40, 40}}}, nil
	}
	// ACT
	lines, usedOriginal, err := service.readSafetyText(context.Background(), image.NewRGBA(image.Rect(0, 0, 50, 50)), skillPoint{}, true)
	// ASSERT
	if err != nil || usedOriginal || len(lines) != 2 || len(original) != 2 || !original[0] || original[1] {
		t.Fatalf("lines=%v calls=%v err=%v", lines, original, err)
	}
}

func TestPanelSafetyCachesUnchangedRegionsIndependently(t *testing.T) {
	// ARRANGE
	service := newSkillService()
	var calls []skillPoint
	service.genericOCR = func(_ context.Context, _ image.Image, origin skillPoint) ([]skillOCRLine, error) {
		calls = append(calls, origin)
		if origin.Y == 0 {
			return []skillOCRLine{{"Select the amount of Aim skill", skillRect{1, 1, 80, 10}}}, nil
		}
		return []skillOCRLine{{"Confirm", skillRect{60, 80, 90, 90}}}, nil
	}
	img := image.NewRGBA(image.Rect(0, 0, 100, 100))
	forbidden := skillRect{0, 70, 100, 100}
	var cache [2]skillSafetyOCRCache
	initialStats, changedStats := map[string]float64{}, map[string]float64{}
	// ACT
	_, first, firstHits, firstErr := service.readPanelSafetyTextCached(context.Background(), img, skillPoint{}, forbidden, &cache, initialStats)
	img.SetRGBA(10, 50, color.RGBA{R: 255, A: 255})
	_, second, secondHits, secondErr := service.readPanelSafetyTextCached(context.Background(), img, skillPoint{}, forbidden, &cache, changedStats)
	img.SetRGBA(10, 80, color.RGBA{R: 255, A: 255})
	_, third, thirdHits, thirdErr := service.readPanelSafetyTextCached(context.Background(), img, skillPoint{}, forbidden, &cache)
	_, fourth, fourthHits, fourthErr := service.readPanelSafetyTextCached(context.Background(), img, skillPoint{}, skillRect{0, 70, 99, 100}, &cache)
	// ASSERT
	if firstErr != nil || secondErr != nil || thirdErr != nil || fourthErr != nil || !first || !second || !third || !fourth || firstHits != 0 || secondHits != 2 || thirdHits != 1 || fourthHits != 0 || len(calls) != 5 {
		t.Fatalf("calls=%v hits=%d,%d,%d,%d errors=%v,%v,%v,%v", calls, firstHits, secondHits, thirdHits, fourthHits, firstErr, secondErr, thirdErr, fourthErr)
	}
	if initialStats["safetyTitleMiss_empty"] != 1 || initialStats["safetyConfirmMiss_empty"] != 1 || len(changedStats) != 0 {
		t.Fatalf("unexpected cache diagnostics: initial=%v changed=%v", initialStats, changedStats)
	}
}

func TestPanelSafetyCachesValidatedFallbackLabels(t *testing.T) {
	// ARRANGE
	service := newSkillService()
	calls := 0
	service.genericOCR = func(ctx context.Context, _ image.Image, _ skillPoint) ([]skillOCRLine, error) {
		calls++
		if original, _ := ctx.Value(skillPanelSafetyOriginalSizeKey{}).(bool); original {
			return nil, nil
		}
		return []skillOCRLine{{"Select the amount of Aim skill", skillRect{1, 1, 80, 10}}, {"Confirm", skillRect{60, 80, 90, 90}}}, nil
	}
	img := image.NewRGBA(image.Rect(0, 0, 100, 100))
	forbidden := skillRect{0, 70, 100, 100}
	var cache [2]skillSafetyOCRCache
	// ACT
	_, _, _, firstErr := service.readPanelSafetyTextCached(context.Background(), img, skillPoint{}, forbidden, &cache)
	img.SetRGBA(10, 50, color.RGBA{R: 255, A: 255})
	lines, _, hits, secondErr := service.readPanelSafetyTextCached(context.Background(), img, skillPoint{}, forbidden, &cache)
	img.SetRGBA(10, 80, color.RGBA{R: 255, A: 255})
	_, _, changedHits, changedErr := service.readPanelSafetyTextCached(context.Background(), img, skillPoint{}, forbidden, &cache)
	// ASSERT
	if firstErr != nil || secondErr != nil || changedErr != nil || calls != 5 || hits != 2 || changedHits != 0 || len(lines) != 2 {
		t.Fatalf("calls=%d hits=%d,%d lines=%v errors=%v,%v,%v", calls, hits, changedHits, lines, firstErr, secondErr, changedErr)
	}
}

func TestPanelSafetyCachesFallbackLabelsOutsideEstimatedRegions(t *testing.T) {
	// ARRANGE
	service := newSkillService()
	calls := 0
	service.genericOCR = func(ctx context.Context, _ image.Image, _ skillPoint) ([]skillOCRLine, error) {
		calls++
		if original, _ := ctx.Value(skillPanelSafetyOriginalSizeKey{}).(bool); original {
			return nil, nil
		}
		return []skillOCRLine{{"Select the amount of Aim skill", skillRect{10, 32, 80, 42}}, {"Confirm", skillRect{60, 80, 90, 90}}}, nil
	}
	img := image.NewRGBA(image.Rect(0, 0, 100, 100))
	forbidden := skillRect{0, 70, 100, 100}
	var cache [2]skillSafetyOCRCache
	// ACT
	_, _, _, firstErr := service.readPanelSafetyTextCached(context.Background(), img, skillPoint{}, forbidden, &cache)
	img.SetRGBA(10, 55, color.RGBA{R: 255, A: 255})
	_, _, hits, secondErr := service.readPanelSafetyTextCached(context.Background(), img, skillPoint{}, forbidden, &cache)
	img.SetRGBA(65, 85, color.RGBA{R: 255, A: 255})
	_, _, changedHits, changedErr := service.readPanelSafetyTextCached(context.Background(), img, skillPoint{}, forbidden, &cache)
	// ASSERT
	if firstErr != nil || secondErr != nil || changedErr != nil || calls != 6 || hits != 2 || changedHits != 0 {
		t.Fatalf("calls=%d hits=%d,%d errors=%v,%v,%v", calls, hits, changedHits, firstErr, secondErr, changedErr)
	}
}

func TestPanelSafetyReusesConfirmWhenSkillTitleChanges(t *testing.T) {
	// ARRANGE
	service := newSkillService()
	calls := 0
	service.genericOCR = func(ctx context.Context, _ image.Image, origin skillPoint) ([]skillOCRLine, error) {
		calls++
		if calls <= 2 {
			return nil, nil
		}
		if calls == 3 {
			return []skillOCRLine{{"Select the amount of Aim skill", skillRect{10, 32, 80, 42}}, {"Confirm", skillRect{60, 80, 90, 90}}}, nil
		}
		if origin.Y < 50 {
			return []skillOCRLine{{"Select the amount of Rifle skill", skillRect{10, 32, 80, 42}}}, nil
		}
		return nil, nil
	}
	img := image.NewRGBA(image.Rect(0, 0, 100, 100))
	forbidden := skillRect{0, 70, 100, 100}
	var cache [2]skillSafetyOCRCache
	// ACT
	_, _, _, firstErr := service.readPanelSafetyTextCached(context.Background(), img, skillPoint{}, forbidden, &cache)
	img.SetRGBA(20, 35, color.RGBA{R: 255, A: 255})
	stats := map[string]float64{}
	lines, _, hits, secondErr := service.readPanelSafetyTextCached(context.Background(), img, skillPoint{}, forbidden, &cache, stats)
	// ASSERT
	if firstErr != nil || secondErr != nil || calls != 4 || hits != 1 || len(lines) != 2 || stats["safetyTitleActualMiss_pixels"] != 1 {
		t.Fatalf("calls=%d hits=%d lines=%v stats=%v errors=%v,%v", calls, hits, lines, stats, firstErr, secondErr)
	}
}

func TestPanelSafetyTriesOriginalSizeWhenOnlyTitleChanges(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	service := newSkillService()
	calls := 0
	var retryWasOriginal bool
	service.genericOCR = func(ctx context.Context, _ image.Image, _ skillPoint) ([]skillOCRLine, error) {
		calls++
		if calls <= 2 {
			return nil, nil
		}
		if calls == 3 {
			return []skillOCRLine{{"Select the amount of Aim skill", skillRect{10, 32, 80, 42}}, {"Confirm", skillRect{60, 80, 90, 90}}}, nil
		}
		retryWasOriginal, _ = ctx.Value(skillPanelSafetyOriginalSizeKey{}).(bool)
		return []skillOCRLine{{"Select the amount of Aim skill", skillRect{10, 32, 80, 42}}}, nil
	}
	img := image.NewRGBA(image.Rect(0, 0, 100, 100))
	forbidden := skillRect{0, 70, 100, 100}
	var cache [2]skillSafetyOCRCache
	_, _, _, firstErr := service.readPanelSafetyTextCached(context.Background(), img, skillPoint{}, forbidden, &cache)
	img.SetRGBA(20, 35, color.RGBA{R: 255, A: 255})
	// ============================================================================
	// ACT
	// ============================================================================
	_, _, hits, secondErr := service.readPanelSafetyTextCached(context.Background(), img, skillPoint{}, forbidden, &cache)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if firstErr != nil || secondErr != nil || hits != 1 || !retryWasOriginal {
		t.Fatalf("calls=%d hits=%d original=%v errors=%v,%v", calls, hits, retryWasOriginal, firstErr, secondErr)
	}
}

func TestPanelSafetyFallsBackToScaledTitleWhenOriginalMisses(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	service := newSkillService()
	calls := 0
	service.genericOCR = func(ctx context.Context, _ image.Image, _ skillPoint) ([]skillOCRLine, error) {
		calls++
		if calls <= 2 || calls == 4 {
			return nil, nil
		}
		if calls == 3 {
			return []skillOCRLine{{"Select the amount of Aim skill", skillRect{10, 32, 80, 42}}, {"Confirm", skillRect{60, 80, 90, 90}}}, nil
		}
		return []skillOCRLine{{"Select the amount of Aim skill", skillRect{10, 32, 80, 42}}}, nil
	}
	img := image.NewRGBA(image.Rect(0, 0, 100, 100))
	forbidden := skillRect{0, 70, 100, 100}
	var cache [2]skillSafetyOCRCache
	_, _, _, firstErr := service.readPanelSafetyTextCached(context.Background(), img, skillPoint{}, forbidden, &cache)
	img.SetRGBA(20, 35, color.RGBA{R: 255, A: 255})
	// ============================================================================
	// ACT
	// ============================================================================
	_, original, hits, secondErr := service.readPanelSafetyTextCached(context.Background(), img, skillPoint{}, forbidden, &cache)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if firstErr != nil || secondErr != nil || hits != 1 || original || calls != 5 {
		t.Fatalf("calls=%d hits=%d original=%v errors=%v,%v", calls, hits, original, firstErr, secondErr)
	}
}

func TestSkillStepFrameUsesOneCaptureAndRejectsReusedInput(t *testing.T) {
	// ARRANGE
	var frame skillStepFrame
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 40, 30}}
	env := &fakeCaptureEnv{game: window, current: window}
	count := 0
	capture := func(region skillRect) (image.Image, error) {
		count++
		return image.NewRGBA(image.Rect(0, 0, region.Right-region.Left, region.Bottom-region.Top)), nil
	}
	// ACT
	first, firstErr := frame.capture(context.Background(), env, window, 1, skillRect{0, 0, 10, 10}, false, capture)
	second, secondErr := frame.capture(context.Background(), env, window, 1, skillRect{10, 10, 30, 20}, true, capture)
	frame.consume()
	_, reusedErr := frame.capture(context.Background(), env, window, 1, skillRect{0, 0, 10, 10}, false, capture)
	_, nextErr := frame.capture(context.Background(), env, window, 2, skillRect{0, 0, 10, 10}, false, capture)
	_, backwardsErr := frame.capture(context.Background(), env, window, 1, skillRect{0, 0, 10, 10}, false, capture)
	// ASSERT
	if firstErr != nil || secondErr != nil || nextErr != nil || reusedErr == nil || backwardsErr == nil || count != 2 || first.Bounds().Size() != (image.Point{10, 10}) || second.Bounds().Size() != (image.Point{20, 10}) {
		t.Fatalf("first=%v second=%v reused=%v next=%v backwards=%v captures=%d", firstErr, secondErr, reusedErr, nextErr, backwardsErr, count)
	}
}

func TestSkillStepFrameDoesNotRecaptureAfterFailure(t *testing.T) {
	// ARRANGE
	var frame skillStepFrame
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 40, 30}}
	env := &fakeCaptureEnv{game: window, current: window}
	count := 0
	capture := func(skillRect) (image.Image, error) { count++; return nil, errors.New("capture failed") }
	// ACT
	_, first := frame.capture(context.Background(), env, window, 1, window.Bounds, false, capture)
	_, retry := frame.capture(context.Background(), env, window, 1, window.Bounds, false, capture)
	// ASSERT
	if first == nil || retry == nil || count != 1 {
		t.Fatalf("first=%v retry=%v captures=%d", first, retry, count)
	}
}

func TestScannerRequestsShareOneScreenshotPerStep(t *testing.T) {
	// ARRANGE
	owner := skillTestPeer()
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 80}}
	env := &fakeCaptureEnv{game: window, current: window}
	service := newSkillService()
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment { return env }
	service.saveScanDiagnostic = func(skillScanDiagnostic) string { return "diagnostic" }
	service.saveDiagnostic = func(image.Image, skillDiagnostic) string { return "diagnostic" }
	count := 0
	service.autoCapture = func(region skillRect) (image.Image, error) {
		count++
		if region != window.Bounds {
			t.Errorf("capture region=%v", region)
		}
		return image.NewRGBA(image.Rect(0, 0, 100, 80)), nil
	}
	service.genericOCR = func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error) {
		return []skillOCRLine{{"Name", skillRect{10, 10, 30, 20}}}, nil
	}
	id := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-hide-overlays", OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	if response := skillTestResponse(t, owner); response["error"] != nil {
		t.Fatal(response)
	}
	one, two := uint64(1), uint64(2)
	region := skillRect{10, 10, 50, 40}
	// ACT
	responses := []map[string]interface{}{}
	for _, request := range []skillRPC{{RequestID: id, Action: "primitive-sample", Region: region, Stride: 1, FrameID: &one}, {RequestID: id, Action: "primitive-components", Region: region, FrameID: &one}, {RequestID: id, Action: "primitive-ocr", Region: region, FrameID: &one}, {RequestID: id, Action: "primitive-sample", Region: region, Stride: 1, FrameID: &two}} {
		service.handle(owner, request)
		responses = append(responses, skillTestResponse(t, owner))
	}
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-restore-overlays"})
	_ = skillTestResponse(t, owner)
	// ASSERT
	for _, response := range responses {
		if response["error"] != nil {
			t.Fatalf("response=%v", response)
		}
	}
	if count != 2 {
		t.Fatalf("screenshots=%d, want 2 for two steps", count)
	}
}

func TestScannerClickUsesStepCaptureForProofAndSafety(t *testing.T) {
	// ARRANGE
	owner := skillTestPeer()
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 80}}
	env := &fakeCaptureEnv{game: window, current: window, focused: true}
	mouse := &fakeSkillMouse{window: window}
	img := image.NewRGBA(image.Rect(0, 0, 100, 80))
	service := newSkillService()
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment { return env }
	service.newMouse = func() (skillMouse, error) { return mouse, nil }
	service.verifyGridReference = func(image.Image, skillRect, skillRect, skillRect) error { return nil }
	service.saveScanDiagnostic = func(skillScanDiagnostic) string { return "diagnostic" }
	service.saveDiagnostic = func(image.Image, skillDiagnostic) string { return "diagnostic" }
	service.genericOCR = func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error) {
		return []skillOCRLine{{"Skill Name", skillRect{5, 20, 25, 25}}}, nil
	}
	count := 0
	service.autoCapture = func(region skillRect) (image.Image, error) { count++; return img, nil }
	id := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-hide-overlays", OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	if response := skillTestResponse(t, owner); response["error"] != nil {
		t.Fatal(response)
	}
	frame := uint64(1)
	proofRegion := skillRect{10, 10, 15, 15}
	proof, err := sampleSkillVerificationPatch(img, skillPoint{}, proofRegion)
	if err != nil {
		t.Fatal(err)
	}
	safety := skillRect{0, 0, 99, 79}
	// ACT
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-sample", Region: proofRegion, Stride: 1, FrameID: &frame})
	sample := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-click", FrameID: &frame, Point: skillPoint{12, 12}, ProofRegion: proofRegion, Proof: proof, Forbidden: skillRect{95, 75, 97, 77}, SafetyRegion: &safety, Reference: safety, Anchor: skillRect{60, 50, 70, 60}})
	clicked := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-save-diagnostic", FrameID: &frame, Outcome: "stopped"})
	diagnostic := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-restore-overlays"})
	_ = skillTestResponse(t, owner)
	// ASSERT
	if sample["error"] != nil || clicked["error"] != nil || diagnostic["error"] != nil || count != 1 || mouse.clicks != 1 {
		t.Fatalf("sample=%v click=%v diagnostic=%v captures=%d clicks=%d", sample, clicked, diagnostic, count, mouse.clicks)
	}
}

func TestScannerResumeAcceptsPointerOutsideGameAfterContinue(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	owner := skillTestPeer()
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 80}}
	env := &fakeCaptureEnv{game: window, current: window, focused: true}
	mouse := &fakeSkillMouse{window: window, pos: skillPoint{150, 90}}
	img := image.NewRGBA(image.Rect(0, 0, 100, 80))
	service := newSkillService()
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment { return env }
	service.newMouse = func() (skillMouse, error) { return mouse, nil }
	service.verifyGridReference = func(image.Image, skillRect, skillRect, skillRect) error { return nil }
	service.saveScanDiagnostic = func(skillScanDiagnostic) string { return "diagnostic" }
	service.saveDiagnostic = func(image.Image, skillDiagnostic) string { return "diagnostic" }
	service.genericOCR = func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error) {
		return []skillOCRLine{{"Skill Name", skillRect{5, 20, 25, 25}}}, nil
	}
	service.autoCapture = func(skillRect) (image.Image, error) { return img, nil }
	id := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-hide-overlays", OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	if response := skillTestResponse(t, owner); response["error"] != nil {
		t.Fatal(response)
	}
	proofRegion := skillRect{10, 10, 15, 15}
	proof, err := sampleSkillVerificationPatch(img, skillPoint{}, proofRegion)
	if err != nil {
		t.Fatal(err)
	}
	safety := skillRect{0, 0, 99, 79}
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-click", ResumePointer: true, Point: skillPoint{12, 12}, ProofRegion: proofRegion, Proof: proof, Forbidden: skillRect{95, 75, 97, 77}, SafetyRegion: &safety, Reference: safety, Anchor: skillRect{60, 50, 70, 60}})
	result := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-restore-overlays"})
	_ = skillTestResponse(t, owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if result["error"] != nil || mouse.clicks != 1 {
		t.Fatalf("response=%v clicks=%d", result, mouse.clicks)
	}
}

func TestScannerBatchClicksUseOneCapture(t *testing.T) {
	// ARRANGE
	owner := skillTestPeer()
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 80}}
	env := &fakeCaptureEnv{game: window, current: window, focused: true}
	mouse := &fakeSkillMouse{window: window}
	img := image.NewRGBA(image.Rect(0, 0, 100, 80))
	service := newSkillService()
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment { return env }
	service.newMouse = func() (skillMouse, error) { return mouse, nil }
	service.verifyGridReference = func(image.Image, skillRect, skillRect, skillRect) error { return nil }
	service.saveScanDiagnostic = func(skillScanDiagnostic) string { return "diagnostic" }
	service.saveDiagnostic = func(image.Image, skillDiagnostic) string { return "diagnostic" }
	service.genericOCR = func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error) {
		return []skillOCRLine{{"Skill Name", skillRect{5, 20, 25, 25}}}, nil
	}
	count := 0
	service.autoCapture = func(region skillRect) (image.Image, error) { count++; return img, nil }
	id := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-hide-overlays", OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	if response := skillTestResponse(t, owner); response["error"] != nil {
		t.Fatal(response)
	}
	frame := uint64(1)
	proofRegion := skillRect{10, 10, 15, 15}
	proof, err := sampleSkillVerificationPatch(img, skillPoint{}, proofRegion)
	if err != nil {
		t.Fatal(err)
	}
	safety := skillRect{0, 0, 99, 79}
	// ACT
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-sample", Region: proofRegion, Stride: 1, FrameID: &frame})
	sample := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-click", ClickCount: 10, FrameID: &frame, Point: skillPoint{12, 12}, ProofRegion: proofRegion, Proof: proof, Forbidden: skillRect{95, 75, 97, 77}, SafetyRegion: &safety, Reference: safety, Anchor: skillRect{60, 50, 70, 60}})
	clicked := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-save-diagnostic", FrameID: &frame, Outcome: "stopped"})
	diagnostic := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-restore-overlays"})
	_ = skillTestResponse(t, owner)
	// ASSERT
	if sample["error"] != nil || clicked["error"] != nil || diagnostic["error"] != nil || count != 1 || mouse.clicks != 10 {
		t.Fatalf("sample=%v click=%v diagnostic=%v captures=%d clicks=%d", sample, clicked, diagnostic, count, mouse.clicks)
	}
}

func TestSkillStepFrameAllowsOlderCaptureButRejectsChangedWindow(t *testing.T) {
	// ARRANGE
	var frame skillStepFrame
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 40, 30}}
	env := &fakeCaptureEnv{game: window, current: window}
	count := 0
	capture := func(region skillRect) (image.Image, error) {
		count++
		return image.NewRGBA(image.Rect(0, 0, 40, 30)), nil
	}
	_, err := frame.capture(context.Background(), env, window, 1, window.Bounds, false, capture)
	if err != nil {
		t.Fatal(err)
	}
	// ACT
	frame.capturedAt = time.Now().Add(-4 * time.Second)
	_, stale := frame.capture(context.Background(), env, window, 1, window.Bounds, true, capture)
	env.current = skillWindow{ID: 43, Title: window.Title, Bounds: window.Bounds}
	_, changed := frame.capture(context.Background(), env, window, 1, window.Bounds, false, capture)
	// ASSERT
	if stale != nil || changed == nil || count != 1 {
		t.Fatalf("stale=%v changed=%v captures=%d", stale, changed, count)
	}
}

func TestSafetyGridChangeTrackerReportsBands(t *testing.T) {
	// ARRANGE
	var tracker skillSafetyGridChanges
	region := skillRect{10, 20, 110, 420}
	first := image.NewRGBA(image.Rect(0, 0, 100, 400))
	// ACT
	_, _, initial := tracker.observe(first, region)
	changed := image.NewRGBA(first.Bounds())
	changed.SetRGBA(20, 100, color.RGBA{R: 1, A: 255})
	two, four, comparable := tracker.observe(changed, region)
	boundary := image.NewRGBA(changed.Bounds())
	draw.Draw(boundary, boundary.Bounds(), changed, image.Point{}, draw.Src)
	boundary.SetRGBA(20, 200, color.RGBA{R: 2, A: 255})
	boundaryTwo, boundaryFour, boundaryComparable := tracker.observe(boundary, region)
	_, _, moved := tracker.observe(boundary, skillRect{11, 20, 111, 420})
	// ASSERT
	if initial || !comparable || two != 1 || four != 2 || !boundaryComparable || boundaryTwo != 2 || boundaryFour != 2 || moved {
		t.Fatalf("initial=%v changed=%d/%d comparable=%v boundary=%d/%d comparable=%v moved=%v", initial, two, four, comparable, boundaryTwo, boundaryFour, boundaryComparable, moved)
	}
}

func TestSafetyCacheMissReasons(t *testing.T) {
	// ARRANGE
	img := image.NewRGBA(image.Rect(0, 0, 10, 10))
	region, forbidden := skillRect{0, 0, 10, 10}, skillRect{0, 7, 10, 10}
	var cache skillSafetyOCRCache
	// ACT
	empty := cache.missReason(img, region, forbidden, true)
	cache.store(img, region, forbidden, true, []skillOCRLine{{"Confirm", skillRect{1, 1, 5, 5}}})
	hit := cache.missReason(img, region, forbidden, true)
	geometry := cache.missReason(img, region, skillRect{0, 6, 10, 10}, true)
	img.SetRGBA(1, 1, color.RGBA{R: 255, A: 255})
	pixels := cache.missReason(img, region, forbidden, true)
	// ASSERT
	if empty != "empty" || hit != "" || geometry != "geometry" || pixels != "pixels" {
		t.Fatalf("empty=%q hit=%q geometry=%q pixels=%q", empty, hit, geometry, pixels)
	}
}

func TestPanelSafetyOCRUsesOriginalOnlyWhenLabelsAreClear(t *testing.T) {
	// ARRANGE
	service := newSkillService()
	var original []bool
	service.genericOCR = func(ctx context.Context, _ image.Image, _ skillPoint) ([]skillOCRLine, error) {
		value, _ := ctx.Value(skillPanelSafetyOriginalSizeKey{}).(bool)
		original = append(original, value)
		return []skillOCRLine{{"Select the amount of Aim skill", skillRect{1, 1, 20, 10}}, {"Confirm", skillRect{20, 30, 40, 40}}}, nil
	}
	img := image.NewRGBA(image.Rect(0, 0, 50, 50))
	// ACT
	_, panelOriginal, panelErr := service.readSafetyText(context.Background(), img, skillPoint{}, true)
	_, gridOriginal, gridErr := service.readSafetyText(context.Background(), img, skillPoint{}, false)
	// ASSERT
	if panelErr != nil || gridErr != nil || !panelOriginal || gridOriginal || len(original) != 2 || !original[0] || original[1] {
		t.Fatalf("calls=%v panel=%v grid=%v", original, panelErr, gridErr)
	}
}

func TestPanelSafetyOriginalOCRSavedCapture(t *testing.T) {
	// ARRANGE
	path := os.Getenv("ENTROPIA_SKILL_START_OPEN_CAPTURE")
	if path == "" || os.Getenv("ENTROPIA_RAPIDOCR_WORKER") == "" {
		t.Skip("capture and OCR worker not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	region := skillRect{727, 350, 1140, 675}
	crop, err := skillVerificationCrop(img, skillPoint{}, region)
	if err != nil {
		t.Fatal(err)
	}
	service := newSkillService()
	// ACT
	lines, original, err := service.readSafetyText(context.Background(), crop, skillPoint{region.Left, region.Top}, true)
	// ASSERT
	if err != nil || !original {
		t.Fatalf("original=%v err=%v lines=%+v", original, err, lines)
	}
	if _, _, err := findSkillPanelLabels(lines); err != nil {
		t.Fatal(err)
	}
}

func TestPrimitivePanelSafetyWithSavedCaptures(t *testing.T) {
	// ARRANGE
	closedPath, openPath := os.Getenv("ENTROPIA_SKILL_OPEN_GRID"), os.Getenv("ENTROPIA_SKILL_OPEN_PANEL")
	if closedPath == "" || openPath == "" {
		t.Skip("diagnostic captures not supplied")
	}
	load := func(path string) image.Image {
		f, err := os.Open(path)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		img, err := png.Decode(f)
		if err != nil {
			t.Fatal(err)
		}
		return img
	}
	closed, opened := load(closedPath), load(openPath)
	window := skillRect{0, 0, closed.Bounds().Dx(), closed.Bounds().Dy()}
	grid, button := skillRect{5, 3, 1067, 638}, skillRect{1030, 577, 1049, 596}
	protected, crop := skillRect{729, 589, 1135, 673}, skillRect{727, 356, 1137, 675}
	masked := image.NewRGBA(opened.Bounds())
	draw.Draw(masked, masked.Bounds(), opened, opened.Bounds().Min, draw.Src)
	for _, area := range []image.Rectangle{image.Rect(730, 357, 740, 667), image.Rect(1120, 357, 1130, 667), image.Rect(735, 357, 1125, 367), image.Rect(735, 657, 1125, 667), image.Rect(1270, 195, 1465, 360)} {
		draw.Draw(masked, area, image.NewUniform(color.Black), image.Point{}, draw.Src)
	}
	point, patch := skillPoint{1060, 632}, skillRect{1058, 630, 1063, 635}
	proof, proofErr := sampleSkillVerificationPatch(masked, skillPoint{}, patch)
	if proofErr != nil {
		t.Fatal(proofErr)
	}
	dummy, narrow := skillRect{1052, 624, 1054, 626}, skillRect{77, 537, 1067, 638}
	// ACT
	_, closedErr := primitivePanelSafety(closed, window, grid, button, skillRect{6, 4, 8, 6}, grid, findSkillOpenPanelRegion)
	_, overlapErr := primitivePanelSafety(opened, window, grid, button, skillRect{6, 4, 8, 6}, grid, findSkillOpenPanelRegion)
	found, openErr := primitivePanelSafety(opened, window, grid, button, protected, crop, findSkillOpenPanelRegion)
	_, narrowErr := primitivePanelSafety(masked, window, grid, button, dummy, narrow, findSkillOpenPanelRegion)
	_, fullErr := primitivePanelSafety(masked, window, grid, button, dummy, grid, findSkillOpenPanelRegion)
	validRefErr := primitiveVerifyGridReference(closed, window, grid, button)
	forgedRefErr := primitiveVerifyGridReference(masked, window, narrow, button)
	maskedRefErr := primitiveVerifyGridReference(masked, window, grid, button)
	nearPanel, nearPanelErr := findSkillPanelNearPoint(opened, skillPoint{}, grid, button, point)
	textErr := verifyPrimitiveTarget(masked, skillWindow{Bounds: window}, point, patch, proof, dummy, []skillOCRLine{{"Select the amount of BLP Weaponry Technology skill", skillRect{750, 418, 1060, 433}}}, true)
	// ASSERT
	if closedErr != nil || overlapErr == nil || openErr != nil || !found || narrowErr == nil || fullErr != nil || textErr == nil || validRefErr != nil || forgedRefErr == nil || maskedRefErr == nil || nearPanelErr != nil || !nearPanel.contains(point) {
		t.Fatalf("closed=%v overlap=%v open=%v found=%v narrow=%v full=%v text=%v validRef=%v forgedRef=%v maskedRef=%v nearPanel=%v nearPanelErr=%v", closedErr, overlapErr, openErr, found, narrowErr, fullErr, textErr, validRefErr, forgedRefErr, maskedRefErr, nearPanel, nearPanelErr)
	}
}

func TestSafetyPanelCandidatesAroundClick(t *testing.T) {
	// ARRANGE
	path := os.Getenv("ENTROPIA_SKILL_SAFETY_CAPTURE")
	if path == "" {
		t.Skip("diagnostic capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	grid, button := skillRect{0, 3, 1067, 638}, skillRect{1030, 577, 1049, 596}
	// ACT
	_, err = findSkillPanelNearPoint(img, skillPoint{}, grid, button, skillPoint{183, 264})
	// ASSERT
	if !errors.Is(err, errSkillPanelNotFound) {
		t.Fatalf("HUD rectangles near bottom must not block row click: %v", err)
	}
}

func TestOpenPanelCanBeVerifiedWithoutGridButtons(t *testing.T) {
	// ARRANGE
	path := os.Getenv("ENTROPIA_SKILL_START_OPEN_CAPTURE")
	if path == "" {
		t.Skip("open-at-start capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	window := skillRect{0, 0, 1512, 846}
	anchor := skillRect{1099, 377, 1107, 388}
	reference := skillRect{0, 0, 1110, 845}
	point := skillPoint{1103, 382}
	protected := skillRect{729, 589, 1135, 673}
	crop := skillRect{727, 350, 1140, 675}
	// ACT
	found, err := primitivePanelSafety(img, window, reference, anchor, protected, crop, func(img image.Image, origin skillPoint, grid, button skillRect) (skillRect, error) {
		return findSkillPanelNearPoint(img, origin, grid, button, point)
	})
	patch := skillRect{1101, 380, 1106, 385}
	proof, proofErr := sampleSkillVerificationPatch(img, skillPoint{}, patch)
	lines := []skillOCRLine{{"Select the amount of BLP Weaponry Technology skill", skillRect{750, 419, 1098, 433}}, {"Confirm", skillRect{1037, 627, 1098, 637}}}
	clickErr := verifyPrimitiveTarget(img, skillWindow{Bounds: window}, point, patch, proof, protected, lines, true)
	confirmErr := verifyPrimitiveTarget(img, skillWindow{Bounds: window}, skillPoint{1060, 632}, patch, proof, protected, lines, true)
	// ASSERT
	if err != nil || !found || proofErr != nil || clickErr != nil || confirmErr == nil {
		t.Fatalf("open panel verification failed: found=%v err=%v proof=%v click=%v confirm=%v", found, err, proofErr, clickErr, confirmErr)
	}
}

func TestGridReferenceAllowsFaintBorderVariation(t *testing.T) {
	// ARRANGE
	path := os.Getenv("ENTROPIA_SKILL_GRID_VARIATION_CAPTURE")
	if path == "" {
		t.Skip("grid variation capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	window := skillRect{0, 0, 1512, 846}
	anchor := skillRect{1030, 577, 1049, 596}
	valid := skillRect{0, 3, 1067, 638}
	forged := skillRect{77, 3, 1067, 638}
	// ACT
	validErr := primitiveVerifyGridReference(img, window, valid, anchor)
	forgedErr := primitiveVerifyGridReference(img, window, forged, anchor)
	// ASSERT
	if validErr != nil || forgedErr == nil {
		t.Fatalf("valid=%v forged=%v", validErr, forgedErr)
	}
}

func TestPrimitiveOCRRejectsFullWindow(t *testing.T) {
	// ARRANGE
	owner := skillTestPeer()
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 80}}
	service := newSkillService()
	service.newMouse = func() (skillMouse, error) { return &fakeSkillMouse{window: window}, nil }
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment {
		return &fakeCaptureEnv{game: window, current: window}
	}
	service.autoCapture = func(region skillRect) (image.Image, error) {
		return image.NewRGBA(image.Rect(0, 0, region.Right-region.Left, region.Bottom-region.Top)), nil
	}
	service.saveDiagnostic = func(image.Image, skillDiagnostic) string { return "test" }
	service.saveScanDiagnostic = func(skillScanDiagnostic) string { return "test" }
	called := false
	service.genericOCR = func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error) { called = true; return nil, nil }
	id := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-hide-overlays", OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	skillTestResponse(t, owner)
	// ACT
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-ocr", Region: window.Bounds})
	result := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-restore-overlays"})
	skillTestResponse(t, owner)
	// ASSERT
	if result["error"] == nil || called {
		t.Fatalf("result=%v OCR called=%v", result, called)
	}
}

func TestPrimitiveOCRReportsWorkerAndModelTiming(t *testing.T) {
	// ARRANGE
	owner := skillTestPeer()
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 80}}
	service := newSkillService()
	service.newMouse = func() (skillMouse, error) { return &fakeSkillMouse{window: window}, nil }
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment {
		return &fakeCaptureEnv{game: window, current: window}
	}
	service.autoCapture = func(region skillRect) (image.Image, error) {
		return image.NewRGBA(image.Rect(0, 0, region.Right-region.Left, region.Bottom-region.Top)), nil
	}
	service.saveDiagnostic = func(image.Image, skillDiagnostic) string { return "test" }
	service.saveScanDiagnostic = func(skillScanDiagnostic) string { return "test" }
	service.genericOCR = func(ctx context.Context, _ image.Image, _ skillPoint) ([]skillOCRLine, error) {
		load, read := 12.0, 4.0
		report := skillDiagnosticFromContext(ctx)
		report.OCRTiming.Processes = append(report.OCRTiming.Processes, skillOCRProcessTiming{Engine: "rapidocr-worker", ModelLoadMs: &load, RecognitionMs: &read})
		return []skillOCRLine{{"Skill Name", skillRect{10, 10, 30, 20}}}, nil
	}
	id := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-hide-overlays", OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	skillTestResponse(t, owner)
	// ACT
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-ocr", Region: skillRect{0, 0, 50, 40}})
	result := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-restore-overlays"})
	skillTestResponse(t, owner)
	// ASSERT
	payload, ok := result["result"].(map[string]interface{})
	if !ok {
		t.Fatalf("result=%v", result)
	}
	timings, ok := payload["timings"].(map[string]interface{})
	if !ok || timings["ocrWorkerCalls"] != float64(1) || timings["ocrModelLoadMs"] != float64(12) || timings["ocrRecognitionMs"] != float64(4) {
		t.Fatalf("result=%v", result)
	}
}

func TestGenericClickRejectsConfirmationAreaInSavedPanel(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_OPEN_PANEL")
	if path == "" {
		t.Skip("diagnostic capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	lines := []skillOCRLine{{"EXTRACT SKILL", skillRect{800, 376, 920, 390}}, {"X", skillRect{1097, 376, 1110, 390}}, {"Select the amount of BLP Weaponry Technology skill", skillRect{750, 418, 1108, 433}}, {"CONFIRM", skillRect{1035, 625, 1100, 639}}}
	title, confirm, err := findSkillPanelLabels(lines)
	if err != nil {
		t.Fatal(err)
	}
	protected, err := skillPanelProtection(img, skillPoint{}, title.bounds, confirm.bounds)
	if err != nil {
		t.Fatal(err)
	}
	layoutProtection := skillRect{729, 589, 1135, 673}
	if !layoutProtection.containsRect(protected) {
		t.Fatalf("layout protection %+v does not cover independently verified area %+v", layoutProtection, protected)
	}
	arrow := skillPoint{918, 540}
	arrowProof := skillRect{916, 538, 921, 543}
	arrowPixels, err := sampleSkillVerificationPatch(img, skillPoint{}, arrowProof)
	if err != nil {
		t.Fatal(err)
	}
	confirmPoint := skillPoint{1060, 632}
	confirmProof := skillRect{1058, 630, 1063, 635}
	confirmPixels, err := sampleSkillVerificationPatch(img, skillPoint{}, confirmProof)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	allowed := verifyPrimitiveTarget(img, window, arrow, arrowProof, arrowPixels, layoutProtection, lines, true)
	narrow := verifyPrimitiveTarget(img, window, arrow, arrowProof, arrowPixels, skillRect{737, 597, 1123, 660}, lines, true)
	blocked := verifyPrimitiveTarget(img, window, confirmPoint, confirmProof, confirmPixels, skillRect{0, 0, 5, 5}, lines, true)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if allowed != nil || narrow == nil || blocked == nil {
		t.Fatalf("arrow=%v narrow=%v confirm=%v", allowed, narrow, blocked)
	}
}

func TestPanelProtectionDiagnosticsDistinguishFailures(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	protected := skillRect{100, 100, 200, 150}
	// ============================================================================
	// ACT
	// ============================================================================
	boundaryErr := validatePanelProtection(skillRect{}, skillRect{}, skillPoint{}, errors.New("missing border"))
	coverageErr := validatePanelProtection(skillRect{105, 100, 200, 150}, protected, skillPoint{120, 50}, nil)
	targetErr := validatePanelProtection(skillRect{90, 90, 210, 160}, protected, skillPoint{120, 120}, nil)
	allowed := validatePanelProtection(skillRect{90, 90, 210, 160}, protected, skillPoint{120, 50}, nil)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if boundaryErr == nil || !strings.Contains(boundaryErr.Error(), "boundary") || coverageErr == nil || !strings.Contains(coverageErr.Error(), "does not cover") || targetErr == nil || !strings.Contains(targetErr.Error(), "inside") || allowed != nil {
		t.Fatalf("boundary=%v coverage=%v target=%v allowed=%v", boundaryErr, coverageErr, targetErr, allowed)
	}
}

func TestRapidDigitReadsDiagnosticCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_DIGIT_CAPTURE")
	if path == "" {
		t.Skip("diagnostic capture not supplied")
	}
	requireRapidOCR(t)
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	value, err := recognizeSkillDoubleSize(context.Background(), img, "rapid-digit")
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || value != "4" {
		t.Fatalf("value=%q err=%v", value, err)
	}
}

func TestRapidDigitReadsSavedAmbiguityCaptures(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	requireRapidOCR(t)
	cases := []struct {
		name  string
		want  string
		boxes []skillRect
	}{
		{"27", "27", []skillRect{{5, 4, 17, 21}, {35, 4, 47, 20}}},
		{"1006", "1006", []skillRect{{5, 4, 15, 21}, {35, 4, 45, 21}, {65, 4, 75, 21}, {95, 5, 106, 21}}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			file, err := os.Open(filepath.Join("testdata", "skill-ambiguity-"+tc.name+".png"))
			if err != nil {
				t.Fatal(err)
			}
			defer file.Close()
			img, err := png.Decode(file)
			if err != nil {
				t.Fatal(err)
			}
			// ============================================================================
			// ACT
			// ============================================================================
			var got string
			for _, box := range tc.boxes {
				crop, err := skillVerificationCrop(img, skillPoint{}, box)
				if err != nil {
					t.Fatal(err)
				}
				digit, err := recognizeSkillDoubleSize(context.Background(), crop, "rapid-digit")
				if err != nil {
					t.Fatal(err)
				}
				got += digit
			}
			// ============================================================================
			// ASSERT
			// ============================================================================
			if got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
}

func TestGenericPanelClickUsesBoundedSafetyOCR(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_OPEN_PANEL")
	if path == "" {
		t.Skip("diagnostic capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	env := &fakeCaptureEnv{game: window, current: window}
	mouse := &fakeSkillMouse{window: window}
	service := newSkillService()
	service.newMouse = func() (skillMouse, error) { return mouse, nil }
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment { return env }
	service.autoCapture = func(skillRect) (image.Image, error) { return img, nil }
	service.saveDiagnostic = func(image.Image, skillDiagnostic) string { return "detection" }
	service.saveScanDiagnostic = func(skillScanDiagnostic) string { return "scan" }
	var gotSize image.Point
	service.genericOCR = func(_ context.Context, input image.Image, origin skillPoint) ([]skillOCRLine, error) {
		gotSize = input.Bounds().Size()
		if origin != (skillPoint{729, 356}) {
			t.Fatalf("unexpected OCR origin: %+v", origin)
		}
		return []skillOCRLine{{"Select the amount of BLP Weaponry Technology skill", skillRect{750, 418, 1108, 433}}, {"CONFIRM", skillRect{1035, 625, 1100, 639}}}, nil
	}
	owner := skillTestPeer()
	id := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-hide-overlays", OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	if begin := skillTestResponse(t, owner); begin["error"] != nil {
		t.Fatalf("begin: %v", begin)
	}
	point, patch := skillPoint{918, 540}, skillRect{916, 538, 921, 543}
	proof, err := sampleSkillVerificationPatch(img, skillPoint{}, patch)
	if err != nil {
		t.Fatal(err)
	}
	region, forbidden := skillRect{729, 356, 1137, 673}, skillRect{729, 589, 1135, 673}
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-click", Point: point, ProofRegion: patch, Proof: proof, Forbidden: forbidden, SafetyRegion: &region, Reference: skillRect{5, 3, 1067, 638}, Anchor: skillRect{1030, 577, 1049, 596}})
	clicked := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-restore-overlays", Outcome: "Scan completed"})
	ended := skillTestResponse(t, owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if clicked["error"] != nil || ended["error"] != nil || mouse.clicks != 1 || gotSize != (image.Point{408, 317}) {
		t.Fatalf("click=%v end=%v clicks=%d OCR size=%v", clicked, ended, mouse.clicks, gotSize)
	}
}

func TestPanelSafetyOCRReadsSeparateTitleAndProtectedAreas(t *testing.T) {
	// ARRANGE
	service := newSkillService()
	var sizes []image.Rectangle
	service.genericOCR = func(_ context.Context, img image.Image, origin skillPoint) ([]skillOCRLine, error) {
		sizes = append(sizes, img.Bounds())
		if origin.Y == 0 {
			return []skillOCRLine{{"Select the amount of Aim skill", skillRect{5, 10, 80, 20}}}, nil
		}
		return []skillOCRLine{{"Confirm", skillRect{65, 85, 95, 95}}}, nil
	}
	img := image.NewRGBA(image.Rect(0, 0, 100, 100))
	// ACT
	lines, original, err := service.readPanelSafetyText(context.Background(), img, skillPoint{}, skillRect{0, 70, 100, 100})
	// ASSERT
	if err != nil || !original || len(lines) != 2 || len(sizes) != 2 || sizes[0].Dy() != 30 || sizes[1].Dy() != 30 {
		t.Fatalf("lines=%v original=%v sizes=%v err=%v", lines, original, sizes, err)
	}
}

func TestPanelSafetyOCRSplitFallsBackWhenLabelMissing(t *testing.T) {
	// ARRANGE
	service := newSkillService()
	var originalCalls, fallbackCalls int
	service.genericOCR = func(ctx context.Context, _ image.Image, _ skillPoint) ([]skillOCRLine, error) {
		if ctx.Value(skillPanelSafetyOriginalSizeKey{}) == true {
			originalCalls++
			return nil, nil
		}
		fallbackCalls++
		return []skillOCRLine{{"Select the amount of Aim skill", skillRect{5, 10, 80, 20}}, {"Confirm", skillRect{65, 85, 95, 95}}}, nil
	}
	// ACT
	lines, original, err := service.readPanelSafetyText(context.Background(), image.NewRGBA(image.Rect(0, 0, 100, 100)), skillPoint{}, skillRect{0, 70, 100, 100})
	// ASSERT
	if err != nil || original || len(lines) != 2 || originalCalls != 2 || fallbackCalls != 1 {
		t.Fatalf("lines=%v original=%v calls=%d/%d err=%v", lines, original, originalCalls, fallbackCalls, err)
	}
}

func TestPanelSafetySplitOCRSavedHandgunCapture(t *testing.T) {
	// ARRANGE
	path := os.Getenv("ENTROPIA_SKILL_HANDGUN_CAPTURE")
	if path == "" || os.Getenv("ENTROPIA_RAPIDOCR_WORKER") == "" {
		t.Skip("capture and OCR worker not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	region := skillRect{815, 355, 1208, 665}
	crop, err := skillVerificationCrop(img, skillPoint{}, region)
	if err != nil {
		t.Fatal(err)
	}
	// ACT
	lines, original, err := newSkillService().readPanelSafetyText(context.Background(), crop, skillPoint{region.Left, region.Top}, skillRect{815, 590, 1208, 665})
	// ASSERT
	if err != nil || !original {
		t.Fatalf("original=%v lines=%v err=%v", original, lines, err)
	}
	title, confirm, err := findSkillPanelLabels(lines)
	if err != nil {
		t.Fatal(err)
	}
	protected, err := skillPanelProtection(img, skillPoint{}, title.bounds, confirm.bounds)
	if err != nil {
		t.Fatal(err)
	}
	window := skillWindow{Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	arrow := skillPoint{1000, 540}
	arrowProof := skillRect{998, 538, 1003, 543}
	arrowPixels, err := sampleSkillVerificationPatch(img, skillPoint{}, arrowProof)
	if err != nil {
		t.Fatal(err)
	}
	confirmPoint := skillPoint{(confirm.bounds.Left + confirm.bounds.Right) / 2, (confirm.bounds.Top + confirm.bounds.Bottom) / 2}
	confirmProof := skillRect{confirmPoint.X - 2, confirmPoint.Y - 2, confirmPoint.X + 3, confirmPoint.Y + 3}
	confirmPixels, err := sampleSkillVerificationPatch(img, skillPoint{}, confirmProof)
	if err != nil {
		t.Fatal(err)
	}
	if err := verifyPrimitiveTarget(img, window, arrow, arrowProof, arrowPixels, protected, lines, true); err != nil {
		t.Fatalf("safe arrow rejected: %v", err)
	}
	if err := verifyPrimitiveTarget(img, window, confirmPoint, confirmProof, confirmPixels, protected, lines, true); err == nil {
		t.Fatal("Confirm was not protected")
	}
}

func TestSafetyOCRCacheRequiresIdenticalPixelsAndGeometry(t *testing.T) {
	// ARRANGE
	var cache skillSafetyOCRCache
	img := image.NewRGBA(image.Rect(0, 0, 10, 10))
	region, forbidden := skillRect{10, 20, 20, 30}, skillRect{10, 20, 12, 22}
	lines := []skillOCRLine{{"safe", skillRect{11, 21, 15, 24}}}
	// ACT
	cache.store(img, region, forbidden, false, lines)
	_, hit := cache.get(img, region, forbidden, false)
	img.SetRGBA(5, 5, color.RGBA{R: 1, A: 255})
	_, changed := cache.get(img, region, forbidden, false)
	img.SetRGBA(5, 5, color.RGBA{})
	_, differentRegion := cache.get(img, skillRect{11, 20, 21, 30}, forbidden, false)
	_, differentProtection := cache.get(img, region, skillRect{11, 20, 13, 22}, false)
	_, differentMode := cache.get(img, region, forbidden, true)
	// ASSERT
	if !hit || changed || differentRegion || differentProtection || differentMode {
		t.Fatalf("hit=%v changed=%v region=%v protection=%v mode=%v", hit, changed, differentRegion, differentProtection, differentMode)
	}
}

func TestGridSafetyTargetCropIsBoundedAndScaled(t *testing.T) {
	// ARRANGE
	grid := skillRect{0, 0, 1360, 770}
	anchor := skillRect{1307, 693, 1333, 717}
	// ACT
	middle := skillGridSafetyTargetRegion(grid, anchor, skillPoint{600, 300})
	edge := skillGridSafetyTargetRegion(grid, anchor, skillPoint{1320, 705})
	// ASSERT
	if middle != (skillRect{444, 204, 756, 396}) || edge != (skillRect{1164, 609, 1360, 770}) {
		t.Fatalf("middle=%+v edge=%+v", middle, edge)
	}
}

func TestGridSafetyBandKeepsTextDetectionAspectRatio(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	grid := skillRect{0, 0, 1360, 770}
	target := skillRect{1060, 609, 1360, 770}
	// ============================================================================
	// ACT
	// ============================================================================
	band := skillGridSafetyBandRegion(grid, target)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if band != (skillRect{0, 575, 1360, 770}) || !band.containsRect(target) {
		t.Fatalf("unexpected safety band: %+v", band)
	}
}

func TestGridSafetyTextUsesTargetAndFallsBackToBand(t *testing.T) {
	// ARRANGE
	service := newSkillService()
	grid := skillRect{0, 0, 1000, 600}
	anchor := skillRect{900, 500, 920, 520}
	img := image.NewRGBA(image.Rect(0, 0, 1000, 600))
	var regions []image.Rectangle
	timings := map[string]float64{}
	service.genericOCR = func(_ context.Context, image image.Image, _ skillPoint) ([]skillOCRLine, error) {
		regions = append(regions, image.Bounds())
		if len(regions) == 1 {
			return nil, nil
		}
		return []skillOCRLine{{"Confirm", skillRect{400, 300, 460, 320}}}, nil
	}
	// ACT
	lines, err := service.readGridSafetyText(context.Background(), img, grid, anchor, skillPoint{400, 300}, timings)
	// ASSERT
	if err != nil || len(lines) != 1 || len(regions) != 2 || regions[0].Dx() != 240 || regions[0].Dy() != 160 || regions[1].Dx() != 1000 || regions[1].Dy() != 160 {
		t.Fatalf("lines=%v regions=%v err=%v", lines, regions, err)
	}
	if _, ok := timings["safetyGridTargetMs"]; !ok {
		t.Fatalf("missing target timing: %v", timings)
	}
	if _, ok := timings["safetyGridBandMs"]; !ok {
		t.Fatalf("missing band timing: %v", timings)
	}
	if _, ok := timings["safetyGridFullMs"]; ok {
		t.Fatalf("unexpected full grid read: %v", timings)
	}
}

func TestGridSafetyTextFallsBackToGridWhenBandIsEmpty(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	service := newSkillService()
	grid := skillRect{0, 0, 1000, 600}
	anchor := skillRect{900, 500, 920, 520}
	img := image.NewRGBA(image.Rect(0, 0, 1000, 600))
	var regions []image.Rectangle
	timings := map[string]float64{}
	service.genericOCR = func(_ context.Context, image image.Image, _ skillPoint) ([]skillOCRLine, error) {
		regions = append(regions, image.Bounds())
		if len(regions) < 3 {
			return nil, nil
		}
		return []skillOCRLine{{"Confirm", skillRect{400, 300, 460, 320}}}, nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	lines, err := service.readGridSafetyText(context.Background(), img, grid, anchor, skillPoint{400, 300}, timings)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || len(lines) != 1 || len(regions) != 3 || regions[1].Dx() != 1000 || regions[1].Dy() != 160 || regions[2].Dx() != 1000 || regions[2].Dy() != 600 {
		t.Fatalf("lines=%v regions=%v err=%v", lines, regions, err)
	}
	if _, ok := timings["safetyGridFullMs"]; !ok {
		t.Fatalf("missing full grid timing: %v", timings)
	}
}

func TestGridSafetyTargetDetectsConfirmInSavedCapture(t *testing.T) {
	// ARRANGE
	path := os.Getenv("ENTROPIA_SKILL_PANEL_EXTENSION_CAPTURE")
	if path == "" || os.Getenv("ENTROPIA_RAPIDOCR_EXECUTABLE") == "" {
		t.Skip("saved capture and RapidOCR not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	// Place the saved panel over the grid so its Confirm button can overlap a
	// grid click, then use the same grid-bounded image as the live safety check.
	composite := image.NewRGBA(img.Bounds())
	draw.Draw(composite, composite.Bounds(), img, img.Bounds().Min, draw.Src)
	draw.Draw(composite, image.Rect(838, 434, 1332, 799), img, image.Pt(1038, 434), draw.Src)
	grid, anchor, point := skillRect{0, 0, 1360, 770}, skillRect{1307, 693, 1333, 717}, skillPoint{1255, 760}
	gridImage, err := skillVerificationCrop(composite, skillPoint{}, grid)
	if err != nil {
		t.Fatal(err)
	}
	// ACT
	lines, err := newSkillService().readGridSafetyText(context.Background(), gridImage, grid, anchor, point)
	// ASSERT
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range lines {
		if normalizeSkillName(line.text) == "confirm" {
			return
		}
	}
	t.Fatalf("Confirm missing from target OCR: %+v", lines)
}

func TestGridClickStopsWhenTargetTextContainsDialogOK(t *testing.T) {
	// ARRANGE
	img := image.NewRGBA(image.Rect(0, 0, 200, 200))
	window := skillWindow{Bounds: skillRect{0, 0, 200, 200}}
	point := skillPoint{100, 100}
	patch := skillRect{98, 98, 103, 103}
	proof, err := sampleSkillVerificationPatch(img, skillPoint{}, patch)
	if err != nil {
		t.Fatal(err)
	}
	lines := []skillOCRLine{{"OK", skillRect{90, 95, 110, 105}}}
	// ACT
	err = verifyPrimitiveTarget(img, window, point, patch, proof, skillRect{0, 0, 1, 1}, lines, true)
	// ASSERT
	if err == nil || !strings.Contains(err.Error(), "dialog") {
		t.Fatalf("expected a dialog error, got %v", err)
	}
}

func TestSavedPanelHeadingIsStableAcrossSkills(t *testing.T) {
	// ARRANGE
	paths := []string{os.Getenv("ENTROPIA_SKILL_PANEL_FIRST"), os.Getenv("ENTROPIA_SKILL_PANEL_SECOND")}
	if paths[0] == "" || paths[1] == "" {
		t.Skip("two saved panel captures not supplied")
	}
	var captures [2]image.Image
	for i, path := range paths {
		f, err := os.Open(path)
		if err != nil {
			t.Fatal(err)
		}
		captures[i], err = png.Decode(f)
		f.Close()
		if err != nil {
			t.Fatal(err)
		}
	}
	heading := image.Rect(1111, 450, 1515, 471)
	// ACT
	mismatches := 0
	for y := heading.Min.Y; y < heading.Max.Y; y += 3 {
		for x := heading.Min.X; x < heading.Max.X; x += 3 {
			r1, g1, b1, _ := captures[0].At(x, y).RGBA()
			r2, g2, b2, _ := captures[1].At(x, y).RGBA()
			if r1 != r2 || g1 != g2 || b1 != b2 {
				mismatches++
			}
		}
	}
	// ASSERT
	if mismatches != 0 {
		t.Fatalf("fixed panel heading changed at %d sampled pixels", mismatches)
	}
}

func TestSavedPanelTitleReadsSelectedSkill(t *testing.T) {
	// ARRANGE
	paths := []string{os.Getenv("ENTROPIA_SKILL_PANEL_FIRST"), os.Getenv("ENTROPIA_SKILL_PANEL_SECOND")}
	if paths[0] == "" || paths[1] == "" || os.Getenv("ENTROPIA_RAPIDOCR_EXECUTABLE") == "" {
		t.Skip("two saved captures and RapidOCR not supplied")
	}
	want := []string{"blpweaponrytechnology", "anatomy"}
	region := skillRect{1051, 468, 1512, 538}
	for i, path := range paths {
		f, err := os.Open(path)
		if err != nil {
			t.Fatal(err)
		}
		img, err := png.Decode(f)
		f.Close()
		if err != nil {
			t.Fatal(err)
		}
		crop, err := skillVerificationCrop(img, skillPoint{}, region)
		if err != nil {
			t.Fatal(err)
		}
		// ACT
		lines, err := genericSkillOCR(context.Background(), crop, skillPoint{region.Left, region.Top})
		// ASSERT
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, line := range lines {
			if strings.Contains(normalizeSkillName(line.text), want[i]) {
				found = true
			}
		}
		if !found {
			t.Fatalf("skill %s missing from title OCR: %+v", want[i], lines)
		}
	}
}

func TestPanelSafetyLabelRegionsExcludeExplanatoryText(t *testing.T) {
	// ARRANGE
	panel, forbidden := skillRect{1025, 432, 1552, 815}, skillRect{1030, 690, 1540, 805}
	// ACT
	title, confirm := skillPanelSafetyLabelRegions(panel, forbidden)
	// ASSERT
	if title.Top != 432 || title.Bottom > 550 || confirm.Top < 690 || confirm.Bottom != 815 {
		t.Fatalf("title=%+v confirm=%+v", title, confirm)
	}
}

func TestNarrowPanelSafetyOCRWithLatestCapture(t *testing.T) {
	// ARRANGE
	path := os.Getenv("ENTROPIA_SKILL_EXTENDED_EDGE_CAPTURE")
	if path == "" || os.Getenv("ENTROPIA_RAPIDOCR_EXECUTABLE") == "" {
		t.Skip("saved panel and RapidOCR not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	region, forbidden := skillRect{1025, 432, 1552, 815}, skillRect{1030, 690, 1540, 805}
	crop, err := skillVerificationCrop(img, skillPoint{}, region)
	if err != nil {
		t.Fatal(err)
	}
	// ACT
	lines, original, err := newSkillService().readPanelSafetyText(context.Background(), crop, skillPoint{region.Left, region.Top}, forbidden)
	// ASSERT
	if err != nil || !original {
		t.Fatalf("original=%v err=%v lines=%+v", original, err, lines)
	}
	if _, _, err := findSkillPanelLabels(lines); err != nil {
		t.Fatalf("labels: %v; lines=%+v", err, lines)
	}
}

func TestScannerBatchReportsPartialClicksWithoutRecapture(t *testing.T) {
	// ARRANGE
	owner := skillTestPeer()
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 80}}
	env := &fakeCaptureEnv{game: window, current: window, focused: true}
	mouse := &interruptingBatchMouse{fakeSkillMouse: &fakeSkillMouse{window: window}, interruptAfter: 3}
	img := image.NewRGBA(image.Rect(0, 0, 100, 80))
	service := newSkillService()
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment { return env }
	service.newMouse = func() (skillMouse, error) { return mouse, nil }
	service.verifyGridReference = func(image.Image, skillRect, skillRect, skillRect) error { return nil }
	service.genericOCR = func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error) {
		return []skillOCRLine{{"Skill Name", skillRect{5, 20, 25, 25}}}, nil
	}
	captures := 0
	service.autoCapture = func(skillRect) (image.Image, error) { captures++; return img, nil }
	id := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-hide-overlays", OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	if response := skillTestResponse(t, owner); response["error"] != nil {
		t.Fatal(response)
	}
	frame, proofRegion := uint64(1), skillRect{10, 10, 15, 15}
	proof, err := sampleSkillVerificationPatch(img, skillPoint{}, proofRegion)
	if err != nil {
		t.Fatal(err)
	}
	safety := skillRect{0, 0, 99, 79}
	// ACT
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-click", ClickCount: 10, FrameID: &frame, Point: skillPoint{12, 12}, ProofRegion: proofRegion, Proof: proof, Forbidden: skillRect{95, 75, 97, 77}, SafetyRegion: &safety, Reference: safety, Anchor: skillRect{60, 50, 70, 60}})
	response := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-restore-overlays"})
	_ = skillTestResponse(t, owner)
	// ASSERT
	result, ok := response["result"].(map[string]interface{})
	if !ok || result["ok"] != false || result["reason"] != "pointer-moved" || result["completed"] != float64(3) || captures != 1 || mouse.clicks != 3 {
		t.Fatalf("response=%v captures=%d clicks=%d", response, captures, mouse.clicks)
	}
}

func TestScannerBatchReportsObstructionWithCompletedClicks(t *testing.T) {
	// ARRANGE
	owner := skillTestPeer()
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 80}}
	env := &fakeCaptureEnv{game: window, current: window, focused: true}
	mouse := &coveringBatchMouse{fakeSkillMouse: &fakeSkillMouse{window: window}, coverAfter: 3}
	img := image.NewRGBA(image.Rect(0, 0, 100, 80))
	service := newSkillService()
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment { return env }
	service.newMouse = func() (skillMouse, error) { return mouse, nil }
	service.verifyGridReference = func(image.Image, skillRect, skillRect, skillRect) error { return nil }
	service.genericOCR = func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error) {
		return []skillOCRLine{{"Skill Name", skillRect{5, 20, 25, 25}}}, nil
	}
	captures := 0
	service.autoCapture = func(skillRect) (image.Image, error) { captures++; return img, nil }
	id := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-hide-overlays", OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	if response := skillTestResponse(t, owner); response["error"] != nil {
		t.Fatal(response)
	}
	frame, proofRegion := uint64(1), skillRect{10, 10, 15, 15}
	proof, err := sampleSkillVerificationPatch(img, skillPoint{}, proofRegion)
	if err != nil {
		t.Fatal(err)
	}
	safety := skillRect{0, 0, 99, 79}
	// ACT
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-click", ClickCount: 10, FrameID: &frame, Point: skillPoint{12, 12}, ProofRegion: proofRegion, Proof: proof, Forbidden: skillRect{95, 75, 97, 77}, SafetyRegion: &safety, Reference: safety, Anchor: skillRect{60, 50, 70, 60}})
	response := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-restore-overlays"})
	_ = skillTestResponse(t, owner)
	// ASSERT
	result, ok := response["result"].(map[string]interface{})
	if !ok || result["ok"] != false || result["reason"] != "obstructed" || result["completed"] != float64(3) || captures != 1 || mouse.clicks != 3 {
		t.Fatalf("response=%v captures=%d clicks=%d", response, captures, mouse.clicks)
	}
}

func TestGridSafetyUsesCompactVisualTextCandidateBeforeWideBand(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	service := newSkillService()
	grid := skillRect{0, 0, 1000, 600}
	anchor := skillRect{900, 500, 920, 520}
	img := image.NewRGBA(image.Rect(0, 0, 1000, 600))
	for i := 0; i < 6; i++ {
		draw.Draw(img, image.Rect(230+i*10, 287, 234+i*10, 300), image.NewUniform(color.White), image.Point{}, draw.Src)
	}
	var regions []image.Rectangle
	timings := map[string]float64{}
	service.genericOCR = func(_ context.Context, crop image.Image, _ skillPoint) ([]skillOCRLine, error) {
		regions = append(regions, crop.Bounds())
		if len(regions) == 1 {
			return nil, nil
		}
		return []skillOCRLine{{"visible text", skillRect{230, 287, 285, 300}}}, nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	lines, err := service.readGridSafetyText(context.Background(), img, grid, anchor, skillPoint{800, 300}, timings)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || len(lines) != 1 || len(regions) != 2 || regions[1].Dx() >= 500 || regions[1].Dy() >= 160 {
		t.Fatalf("lines=%v regions=%v err=%v", lines, regions, err)
	}
	if _, ok := timings["safetyGridCandidateMs"]; !ok {
		t.Fatalf("missing candidate timing: %v", timings)
	}
	if timings["safetyGridCandidateMsWidth"] != float64(regions[1].Dx()) || timings["safetyGridCandidateMsHeight"] != float64(regions[1].Dy()) {
		t.Fatalf("incorrect candidate dimensions: %v", timings)
	}
}

func TestGridSafetyVisualCandidateWithSavedGameCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	file := os.Getenv("ENTROPIA_GRID_SAFETY_CAPTURE")
	if file == "" {
		t.Skip("saved game capture not supplied")
	}
	f, err := os.Open(file)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	grid, anchor, point := skillRect{4, 0, 1292, 730}, skillRect{1243, 657, 1266, 680}, skillPoint{1255, 669}
	target := skillGridSafetyTargetRegion(grid, anchor, point)
	band := skillGridSafetyBandRegion(grid, target)
	// ============================================================================
	// ACT
	// ============================================================================
	candidate, found := skillGridSafetyTextCandidate(img, skillPoint{}, band, point)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !found || !band.containsRect(candidate) || candidate == band {
		t.Fatalf("candidate=%+v band=%+v found=%v", candidate, band, found)
	}
	t.Logf("target=%+v candidate=%+v band=%+v", target, candidate, band)
	if os.Getenv("ENTROPIA_TEST_TESSERACT") != "" {
		crop, cropErr := skillVerificationCrop(img, skillPoint{}, candidate)
		if cropErr != nil {
			t.Fatal(cropErr)
		}
		lines, ocrErr := genericSkillOCRForEngine(context.Background(), crop, skillPoint{candidate.Left, candidate.Top}, "tesseract")
		if ocrErr != nil {
			t.Fatal(ocrErr)
		}
		t.Logf("candidate OCR=%+v", lines)
	}
}

func TestGridSafetyFallsBackWhenVisualCandidateHasNoText(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	service := newSkillService()
	grid, anchor, point := skillRect{0, 0, 1000, 600}, skillRect{900, 500, 920, 520}, skillPoint{800, 300}
	img := image.NewRGBA(image.Rect(0, 0, 1000, 600))
	for i := 0; i < 6; i++ {
		draw.Draw(img, image.Rect(230+i*10, 287, 234+i*10, 300), image.NewUniform(color.White), image.Point{}, draw.Src)
	}
	var regions []image.Rectangle
	service.genericOCR = func(_ context.Context, crop image.Image, _ skillPoint) ([]skillOCRLine, error) {
		regions = append(regions, crop.Bounds())
		if len(regions) < 3 {
			return nil, nil
		}
		return []skillOCRLine{{"OK", skillRect{790, 290, 810, 310}}}, nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	lines, err := service.readGridSafetyText(context.Background(), img, grid, anchor, point)
	patch := skillRect{798, 298, 803, 303}
	proof, proofErr := sampleSkillVerificationPatch(img, skillPoint{}, patch)
	check := verifyPrimitiveTarget(img, skillWindow{Bounds: grid}, point, patch, proof, skillRect{0, 0, 1, 1}, lines, true)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || proofErr != nil || len(regions) != 3 || regions[2].Dx() != 1000 || check == nil || !strings.Contains(check.Error(), "dialog") {
		t.Fatalf("regions=%v read=%v proof=%v check=%v", regions, err, proofErr, check)
	}
}

func TestPanelSafetyAllowsOnlyBoundedAmbiguousLabelVerification(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	window := skillRect{0, 0, 1920, 1017}
	grid := skillRect{0, 0, 1292, 730}
	anchor := skillRect{1243, 658, 1267, 680}
	forbidden := skillRect{995, 731, 1478, 815}
	crop := skillRect{900, 390, 1555, 860}
	ambiguous := errors.New("could not uniquely identify extraction panel borders")
	// ============================================================================
	// ACT
	// ============================================================================
	valid := primitiveCanVerifyAmbiguousPanel(window, grid, anchor, forbidden, crop, ambiguous)
	missing := primitiveCanVerifyAmbiguousPanel(window, grid, anchor, forbidden, crop, errSkillPanelNotFound)
	expectedMissing := primitiveCanVerifyAmbiguousPanel(window, grid, anchor, forbidden, crop, errors.New("confirmation area could not be verified"))
	whole := primitiveCanVerifyAmbiguousPanel(window, grid, anchor, forbidden, window, ambiguous)
	unprotected := primitiveCanVerifyAmbiguousPanel(window, grid, anchor, skillRect{1, 1, 2, 2}, crop, ambiguous)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !valid || missing || !expectedMissing || whole || unprotected {
		t.Fatalf("valid=%v missing=%v expectedMissing=%v whole=%v unprotected=%v", valid, missing, expectedMissing, whole, unprotected)
	}
}

func TestAmbiguousPanelNeverClicksWithoutVerifiedLabelsOnSavedCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_LATEST_PANEL_CAPTURE")
	if path == "" {
		t.Skip("latest panel capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	owner := skillTestPeer()
	window := skillWindow{ID: 42, Title: "Entropia Universe", Bounds: skillRect{0, 0, 1920, 1017}}
	env := &fakeCaptureEnv{game: window, current: window, focused: true}
	mouse := &fakeSkillMouse{window: window}
	service := newSkillService()
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment { return env }
	service.newMouse = func() (skillMouse, error) { return mouse, nil }
	service.autoCapture = func(skillRect) (image.Image, error) { return img, nil }
	service.genericOCR = func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error) { return nil, nil }
	service.saveScanDiagnostic = func(skillScanDiagnostic) string { return "diagnostic" }
	id := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-hide-overlays", OverlayID: "overlay-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	if response := skillTestResponse(t, owner); response["error"] != nil {
		t.Fatal(response)
	}
	point, patch := (skillPoint{1222, 668}), (skillRect{1220, 666, 1225, 671})
	proof, err := sampleSkillVerificationPatch(img, skillPoint{}, patch)
	if err != nil {
		t.Fatal(err)
	}
	crop := skillRect{857, 348, 1653, 902}
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-click", Point: point, ProofRegion: patch, Proof: proof, Forbidden: skillRect{995, 731, 1478, 815}, SafetyRegion: &crop, Reference: skillRect{0, 0, 1292, 730}, Anchor: skillRect{1243, 658, 1267, 680}})
	response := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-restore-overlays"})
	_ = skillTestResponse(t, owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if response["error"] == nil || mouse.clicks != 0 {
		t.Fatalf("response=%v clicks=%d", response, mouse.clicks)
	}
}

func TestMapDataDirectoryReportsTheAutomaticArchiveDirectory(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	service := newSkillService()
	peer := skillTestPeer()
	archives, discoveryErr := mapArchives("")
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(peer, skillRPC{RequestID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", Action: "map-data-directory", MapDirectory: "ignored-override"})
	response := skillTestResponse(t, peer)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if discoveryErr != nil {
		if response["error"] == nil {
			t.Fatalf("expected unavailable result: %v", response)
		}
	} else if response["result"] != filepath.Dir(archives[0]) {
		t.Fatalf("unexpected automatic directory: %v", response)
	}
}
