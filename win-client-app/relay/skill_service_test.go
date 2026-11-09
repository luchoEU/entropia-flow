package main

import (
	"context"
	"encoding/json"
	"errors"
	"image"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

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
