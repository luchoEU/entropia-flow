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
	"strings"
	"testing"
	"time"
)

type primitivePanelTestMouse struct {
	*twoStageTestMouse
	increments int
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
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-ocr", Region: skillRect{10, 20, 20, 30}})
	read := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-ocr", Region: skillRect{10, 20, 20, 30}, Engine: "tesseract"})
	fallbackRead := skillTestResponse(t, owner)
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
	// ============================================================================
	// ASSERT
	// ============================================================================
	if begin["error"] != nil || foreign["error"] == nil || invalid["error"] == nil || captured["error"] != nil || read["error"] != nil || fallbackRead["error"] != nil || fallbackRead["result"].(map[string]interface{})["lines"].([]interface{})[0].(map[string]interface{})["text"] != "Fallback" || sampled["error"] != nil || components["error"] != nil || len(components["result"].(map[string]interface{})["components"].([]interface{})) != 1 || greenComponents["error"] != nil || len(greenComponents["result"].(map[string]interface{})["components"].([]interface{})) != 1 || decodeErr != nil || len(bytes) != 75 || ended["error"] != nil || before != 0 || env.restores != 1 {
		t.Fatalf("begin=%v foreign=%v invalid=%v capture=%v read=%v end=%v restores=%d/%d", begin, foreign, invalid, captured, read, ended, before, env.restores)
	}
	if saved["error"] != nil || len(reports) < 2 || reports[len(reports)-1].Outcome != "layout observation" || reports[len(reports)-1].Stage != "measured grid" {
		t.Fatalf("explicit diagnostic was overwritten: %+v", reports)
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
	service.saveScanDiagnostic = func(skillScanDiagnostic) string { return "test diagnostic" }
	service.saveDiagnostic = func(image.Image, skillDiagnostic) string { return "test detection" }
	service.newMouse = func() (skillMouse, error) { return mouse, nil }
	service.autoEnvironment = func(context.Context, string) skillCaptureEnvironment { return env }
	service.autoCapture = func(skillRect) (image.Image, error) { return img, nil }
	service.genericOCR = func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error) {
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
	request := skillRPC{RequestID: id, Action: "primitive-click", Point: skillPoint{12, 12}, ProofRegion: proofRegion, Proof: proof, Forbidden: skillRect{80, 60, 99, 79}}
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, request)
	clicked := skillTestResponse(t, owner)
	request.Forbidden = skillRect{10, 10, 15, 15}
	service.handle(owner, request)
	forbidden := skillTestResponse(t, owner)
	request.Forbidden = skillRect{80, 60, 99, 79}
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
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-restore-overlays"})
	skillTestResponse(t, owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if clicked["error"] != nil || forbidden["error"] == nil || changed["error"] == nil || scrolled["error"] != nil || mouse.clicks != 1 || mouse.scrolls != 1 || mouse.pos != (skillPoint{22, 22}) {
		t.Fatalf("click=%v forbidden=%v changed=%v scroll=%v mouse=%+v", clicked, forbidden, changed, scrolled, mouse)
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
	if acceptErr != nil || accepted != valid || rejectErr == nil || wholeErr != nil || whole != window {
		t.Fatalf("accepted=%+v acceptErr=%v rejectErr=%v whole=%+v wholeErr=%v", accepted, acceptErr, rejectErr, whole, wholeErr)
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
	layoutProtection := skillRect{737, 597, 1127, 665}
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
	allowed := verifyPrimitiveTarget(img, window, arrow, arrowProof, arrowPixels, protected, lines, true)
	blocked := verifyPrimitiveTarget(img, window, confirmPoint, confirmProof, confirmPixels, skillRect{0, 0, 5, 5}, lines, true)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if allowed != nil || blocked == nil {
		t.Fatalf("arrow=%v confirm=%v", allowed, blocked)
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
		if origin != (skillPoint{735, 374}) {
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
	region, forbidden := skillRect{735, 374, 1129, 667}, skillRect{737, 597, 1127, 665}
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-click", Point: point, ProofRegion: patch, Proof: proof, Forbidden: forbidden, SafetyRegion: &region})
	clicked := skillTestResponse(t, owner)
	service.handle(owner, skillRPC{RequestID: id, Action: "primitive-restore-overlays", Outcome: "Scan completed"})
	ended := skillTestResponse(t, owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if clicked["error"] != nil || ended["error"] != nil || mouse.clicks != 1 || gotSize != (image.Point{394, 293}) {
		t.Fatalf("click=%v end=%v clicks=%d OCR size=%v", clicked, ended, mouse.clicks, gotSize)
	}
}
