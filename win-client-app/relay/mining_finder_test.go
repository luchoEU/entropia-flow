package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	xdraw "golang.org/x/image/draw"
)

func TestMiningFinderLiveSampling(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if os.Getenv("ENTROPIA_MINING_FINDER_LIVE_TEST") != "1" {
		t.Skip("live finder sampling is opt-in")
	}
	if runtime.GOOS != "windows" && runtime.GOOS != "darwin" {
		t.Skip("finder monitoring is supported on Windows and macOS")
	}
	seconds := 30
	if value := os.Getenv("ENTROPIA_MINING_SAMPLE_SECONDS"); value != "" {
		parsed, err := strconv.Atoi(value)
		if err != nil || parsed < 1 || parsed > 300 {
			t.Fatal("ENTROPIA_MINING_SAMPLE_SECONDS must be between 1 and 300")
		}
		seconds = parsed
	}
	expected := -1
	if value := os.Getenv("ENTROPIA_MINING_EXPECTED_PROBES"); value != "" {
		parsed, err := strconv.Atoi(value)
		if err != nil || parsed < 0 {
			t.Fatal("ENTROPIA_MINING_EXPECTED_PROBES must be a nonnegative integer")
		}
		expected = parsed
	}
	service := newSkillService()
	service.saveMiningDiagnostic = nil
	owner := skillTestPeer()
	defer service.closeOwner(owner)
	service.handleMining(owner, skillRPC{Action: "mining-calibrate", RequestID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"})
	var message struct {
		Payload map[string]interface{} `json:"data"`
	}
	select {
	case payload := <-owner.queue:
		if err := json.Unmarshal(payload, &message); err != nil {
			t.Fatal(err)
		}
	case <-time.After(90 * time.Second):
		t.Fatal("live calibration timed out")
	}
	if message.Payload["error"] != nil {
		t.Fatalf("live calibration failed: %v", message.Payload["error"])
	}
	calibration, ok := service.mining[owner]
	if !ok {
		t.Fatal("live calibration was not saved")
	}
	deadline := time.Now().Add(time.Duration(seconds) * time.Second)
	var lastCapture time.Time
	var active bool
	var samples, validFinder, validState, probes int
	gate := &miningResultGate{done: owner.done}
	// ============================================================================
	// ACT
	// ============================================================================
	for time.Now().Before(deadline) {
		started := time.Now()
		ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
		reading, err := service.readMiningCalibration(context.WithValue(ctx, miningResultGateKey{}, gate), calibration)
		cancel()
		if err != nil {
			t.Fatalf("live reading %d failed: %v", samples+1, err)
		}
		captureStart, err := time.Parse(time.RFC3339Nano, reading["captureStart"])
		if err != nil {
			t.Fatalf("reading lacks a capture start: %v", err)
		}
		captureEnd, err := time.Parse(time.RFC3339Nano, reading["captureEnd"])
		if err != nil || captureEnd.Before(captureStart) {
			t.Fatalf("reading has an invalid capture interval: %v", err)
		}
		gap := time.Duration(0)
		if !lastCapture.IsZero() {
			gap = captureStart.Sub(lastCapture)
		}
		lastCapture = captureStart
		name, identity, state := reading["finderName"], reading["finderIdentity"], reading["probeState"]
		if name != "" {
			validFinder++
		}
		if name != "" && identity != "" && state != "" {
			validState++
		}
		if name != "" && state == "sending" && !active {
			probes++
			active = true
		}
		if state == "empty" || state == "found" {
			active = false
		}
		samples++
		t.Logf("sample %d: capture=%s, interval since previous capture=%s, total read=%s, finder=%t, state=%q, observed probes=%d", samples, captureEnd.Sub(captureStart), gap, time.Since(started), name != "", state, probes)
		if wait, remaining := 500*time.Millisecond-time.Since(started), time.Until(deadline); wait > 0 && remaining > 0 {
			time.Sleep(min(wait, remaining))
		}
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if validFinder == 0 {
		t.Fatal("no finder window was recognized during the live check")
	}
	if validState == 0 {
		t.Fatal("the finder was found, but no status was recognized during the live check")
	}
	if expected < 0 {
		t.Logf("observed %d probes; missed transitions were not measured because no expected count was provided", probes)
		return
	}
	missed := max(0, expected-probes)
	t.Logf("expected %d probes, observed %d; missed %d", expected, probes, missed)
	if probes != expected {
		t.Fatalf("observed probe count differs from the tester's count")
	}
}

func TestMiningFinderHeader(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := []skillOCRLine{
		{text: "TerraMaster 5 (L)", bounds: skillRect{Left: 40, Top: 15, Right: 190, Bottom: 35}},
		{text: "RANGE", bounds: skillRect{Left: 250, Top: 20, Right: 310, Bottom: 40}},
		{text: "DEPTH", bounds: skillRect{Left: 250, Top: 55, Right: 310, Bottom: 75}},
		{text: "TYPE", bounds: skillRect{Left: 250, Top: 90, Right: 300, Bottom: 110}},
	}
	ocr := func(context.Context, image.Image) ([]skillOCRLine, string, error) { return lines, "", nil }
	window := image.NewRGBA(image.Rect(0, 0, 495, 345))
	// ============================================================================
	// ACT
	// ============================================================================
	name, err := recognizeMiningFinderHeader(context.Background(), window, ocr)
	lines = lines[:3]
	_, incomplete := recognizeMiningFinderHeader(context.Background(), window, ocr)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || name != "TerraMaster 5 (L)" || incomplete == nil {
		t.Fatalf("name=%q, err=%v, incomplete=%v", name, err, incomplete)
	}
}

func TestMiningFinderDiagnosticsContainBoundedEvidence(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	reference, err := png.Decode(bytes.NewReader(miningSendingReference))
	if err != nil {
		t.Fatal(err)
	}
	screen := image.NewRGBA(image.Rect(0, 0, 900, 650))
	draw.Draw(screen, screen.Bounds(), image.NewUniform(color.RGBA{130, 95, 65, 255}), image.Point{}, draw.Src)
	draw.Draw(screen, reference.Bounds().Add(image.Pt(200, 120)), reference, reference.Bounds().Min, draw.Src)
	report := &miningDiagnostic{}
	ctx := context.WithValue(context.Background(), miningDiagnosticKey{}, report)
	ocr := func(context.Context, image.Image) ([]skillOCRLine, string, error) {
		return []skillOCRLine{
			{text: "TerraMaster 5 (L)", bounds: skillRect{Left: 40, Top: 15, Right: 190, Bottom: 35}},
			{text: "RANGE", bounds: skillRect{Left: 250, Top: 20, Right: 310, Bottom: 40}},
			{text: "DEPTH", bounds: skillRect{Left: 250, Top: 55, Right: 310, Bottom: 75}},
			{text: "TYPE", bounds: skillRect{Left: 250, Top: 90, Right: 300, Bottom: 110}},
		}, "raw finder header", nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	observation := observeMiningFinder(ctx, screen, image.Point{}, ocr)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if observation.State != "sending" || report.OCR["finderHeaderRapidOCR"] != "raw finder header" {
		t.Fatalf("observation=%+v OCR=%v", observation, report.OCR)
	}
	if report.Finder == nil || report.Finder.Outcome != "recognized" || report.Finder.State != "sending" || len(report.Finder.Candidates) != 1 {
		t.Fatalf("finder diagnostics=%+v", report.Finder)
	}
	if len(report.Captures) != 1 || report.Captures[0].Name != "finder-candidate-1" || report.Captures[0].Bounds.Dx() >= screen.Bounds().Dx() || report.Captures[0].Bounds.Dy() >= screen.Bounds().Dy() {
		t.Fatalf("captures=%+v", report.Captures)
	}
	dir := t.TempDir()
	if _, err := writeMiningDiagnostic(dir, *report); err != nil {
		t.Fatal(err)
	}
	annotatedFile, err := os.Open(filepath.Join(dir, "annotated-0.png"))
	if err != nil {
		t.Fatal(err)
	}
	defer annotatedFile.Close()
	annotated, err := png.Decode(annotatedFile)
	if err != nil {
		t.Fatal(err)
	}
	r, g, b, _ := annotated.At(0, 0).RGBA()
	if r != 0xffff || g != 0xffff || b != 0xffff {
		t.Fatal("finder bounds were not annotated in white")
	}
}

func TestMiningFinderDiagnosticsRetainSingleUnreadableCandidate(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	reference, err := png.Decode(bytes.NewReader(miningSendingReference))
	if err != nil {
		t.Fatal(err)
	}
	screen := image.NewRGBA(image.Rect(0, 0, 900, 650))
	draw.Draw(screen, screen.Bounds(), image.NewUniform(color.RGBA{130, 95, 65, 255}), image.Point{}, draw.Src)
	draw.Draw(screen, reference.Bounds().Add(image.Pt(200, 120)), reference, reference.Bounds().Min, draw.Src)
	report := &miningDiagnostic{}
	ctx := context.WithValue(context.Background(), miningDiagnosticKey{}, report)
	ocr := func(context.Context, image.Image) ([]skillOCRLine, string, error) {
		return nil, "unreadable finder header", nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	observation := observeMiningFinder(ctx, screen, image.Point{}, ocr)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if observation.Name != "" || observation.State != "" {
		t.Fatalf("unreadable finder was accepted: %+v", observation)
	}
	if report.Finder == nil || report.Finder.Outcome != "unavailable" || len(report.Finder.Candidates) != 1 || report.Finder.Candidates[0].Error == "" {
		t.Fatalf("finder diagnostics=%+v", report.Finder)
	}
	if report.OCR["finderHeaderRapidOCR"] != "unreadable finder header" || len(report.Captures) != 1 || report.Captures[0].Name != "finder-candidate-1" {
		t.Fatalf("OCR=%v captures=%+v", report.OCR, report.Captures)
	}
	if report.Captures[0].Bounds.Dx() >= screen.Bounds().Dx() || report.Captures[0].Bounds.Dy() >= screen.Bounds().Dy() {
		t.Fatal("finder diagnostics captured the whole display")
	}
}

func TestMiningFinderClaimWithJoinedWordsAndMisreadSizeLabel(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	finder := image.NewRGBA(image.Rect(0, 0, 474, 351))
	lines := []skillOCRLine{
		{text: "754m", bounds: skillRect{Left: 168, Top: 61, Right: 222, Bottom: 82}},
		{text: "CinnabarOre", bounds: skillRect{Left: 111, Top: 96, Right: 220, Bottom: 114}},
		{text: "You have foundaresource.", bounds: skillRect{Left: 11, Top: 143, Right: 180, Bottom: 157}},
		{text: "Follow the arrows toits location.", bounds: skillRect{Left: 10, Top: 163, Right: 219, Bottom: 179}},
		{text: "Estlmated slze:Conslderable", bounds: skillRect{Left: 11, Top: 183, Right: 193, Bottom: 197}},
		{text: "(10)", bounds: skillRect{Left: 9, Top: 203, Right: 38, Bottom: 220}},
	}
	ocr := func(context.Context, image.Image) ([]skillOCRLine, string, error) { return lines, "", nil }
	// ============================================================================
	// ACT
	// ============================================================================
	claim, state := recognizeMiningFinderResult(context.Background(), finder, ocr)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if state != "found" || !claim.Active || claim.Depth != "754 m" || claim.Type != "CinnabarOre" || claim.Size != "Conslderable (10)" {
		t.Fatalf("state=%q claim=%+v", state, claim)
	}
}

func TestMiningFinderDoesNotTreatUnrelatedTextAsClaim(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	finder := image.NewRGBA(image.Rect(0, 0, 474, 351))
	ocr := func(context.Context, image.Image) ([]skillOCRLine, string, error) {
		return []skillOCRLine{{text: "No resource found nearby", bounds: skillRect{Left: 11, Top: 143, Right: 200, Bottom: 157}}}, "", nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	claim, state := recognizeMiningFinderResult(context.Background(), finder, ocr)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if state != "" || claim.Active {
		t.Fatalf("state=%q claim=%+v", state, claim)
	}
}

func TestMiningFinderClaimFields(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	window := image.NewRGBA(image.Rect(0, 0, 495, 345))
	lines := []skillOCRLine{
		{text: "627 m", bounds: skillRect{Left: 155, Top: 58, Right: 220, Bottom: 75}},
		{text: "Petonium", bounds: skillRect{Left: 155, Top: 91, Right: 225, Bottom: 103}},
		{text: "Stone", bounds: skillRect{Left: 165, Top: 104, Right: 220, Bottom: 116}},
		{text: "You have found a resource.", bounds: skillRect{Left: 5, Top: 140, Right: 200, Bottom: 152}},
		{text: "Estimated size: Abundant", bounds: skillRect{Left: 5, Top: 180, Right: 210, Bottom: 193}},
		{text: "(13)", bounds: skillRect{Left: 5, Top: 194, Right: 40, Bottom: 205}},
	}
	ocr := func(context.Context, image.Image) ([]skillOCRLine, string, error) { return lines, "", nil }
	// ============================================================================
	// ACT
	// ============================================================================
	claim := recognizeMiningFinderClaim(context.Background(), window, ocr)
	lines = lines[3:]
	partial := recognizeMiningFinderClaim(context.Background(), window, ocr)
	lines = lines[:0]
	missing := recognizeMiningFinderClaim(context.Background(), window, ocr)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !claim.Active || claim.Depth != "627 m" || claim.Type != "Petonium Stone" || claim.Size != "Abundant (13)" || !partial.Active || partial.Depth != "" || partial.Type != "" || missing.Active {
		t.Fatalf("claim=%+v partial=%+v missing=%+v", claim, partial, missing)
	}
}

// The opt-in crop comes from https://enjargames.com/entropia-universe-d-class-amp-mining-on-foma.
func TestMiningFinderClaimReferenceRapidOCR(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_MINING_CLAIM_FRAME")
	if path == "" {
		t.Skip("no claim reference supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	frame, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	claim := recognizeMiningFinderClaim(context.Background(), frame, runRapidSkillOCR)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !claim.Active || claim.Depth != "627 m" || claim.Type != "Petonium Stone" || claim.Size != "Abundant (13)" {
		t.Fatalf("claim=%+v", claim)
	}
}

func TestMiningFinderReferenceRapidOCR(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if os.Getenv("ENTROPIA_MINING_FINDER_OCR_TEST") == "" {
		t.Skip("RapidOCR reference check is opt-in")
	}
	reference, err := png.Decode(bytes.NewReader(miningSendingReference))
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	name, err := recognizeMiningFinderHeader(context.Background(), reference, runRapidSkillOCR)
	scaled := image.NewRGBA(image.Rect(0, 0, 396, 276))
	xdraw.CatmullRom.Scale(scaled, scaled.Bounds(), reference, reference.Bounds(), draw.Src, nil)
	scaledName, scaledErr := recognizeMiningFinderHeader(context.Background(), scaled, runRapidSkillOCR)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || name != "TerraMaster 5 (L)" || scaledErr != nil || scaledName != name {
		t.Fatalf("name=%q err=%v scaled=%q scaledErr=%v", name, err, scaledName, scaledErr)
	}
}

func TestMiningFinderAndRadarUseSameFrame(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	radar, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	finder, err := png.Decode(bytes.NewReader(miningSendingReference))
	if err != nil {
		t.Fatal(err)
	}
	bounds := image.Rect(0, 0, 1400, 800)
	base := image.NewRGBA(bounds)
	draw.Draw(base, bounds, image.NewUniform(color.RGBA{130, 95, 65, 255}), image.Point{}, draw.Src)
	draw.Draw(base, radar.Bounds().Add(image.Pt(40, 40)), radar, radar.Bounds().Min, draw.Src)
	window := finder.Bounds().Add(image.Pt(800, 150))
	draw.Draw(base, window, finder, finder.Bounds().Min, draw.Src)
	regions, err := findMiningRadar(base)
	if err != nil {
		t.Fatal(err)
	}
	count := 0
	capture := func(region image.Rectangle) (image.Image, error) {
		count++
		frame := image.NewRGBA(bounds)
		draw.Draw(frame, bounds, base, bounds.Min, draw.Src)
		if count > 1 {
			draw.Draw(frame, window, image.NewUniform(color.RGBA{130, 95, 65, 255}), image.Point{}, draw.Src)
		}
		crop := image.NewRGBA(image.Rect(0, 0, region.Dx(), region.Dy()))
		draw.Draw(crop, crop.Bounds(), frame, region.Min, draw.Src)
		return crop, nil
	}
	headerOCR := func(context.Context, image.Image) ([]skillOCRLine, string, error) {
		return []skillOCRLine{
			{text: "TerraMaster 5 (L)", bounds: skillRect{Left: 40, Top: 15, Right: 190, Bottom: 35}},
			{text: "RANGE", bounds: skillRect{Left: 250, Top: 20, Right: 310, Bottom: 40}},
			{text: "DEPTH", bounds: skillRect{Left: 250, Top: 55, Right: 310, Bottom: 75}},
			{text: "TYPE", bounds: skillRect{Left: 250, Top: 90, Right: 300, Bottom: 110}},
		}, "", nil
	}
	radarOCR := func(_ context.Context, _ image.Image, i, _, _ int) (string, error) {
		return []string{"Calypso", "LON 72021", "LAT 71120"}[i], nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	reading, err := readMiningWithFinder(context.Background(), miningCalibration{Regions: regions}, bounds, capture, radarOCR, headerOCR)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if reading["finderName"] != "TerraMaster 5 (L)" || reading["probeState"] != "sending" || reading["longitude"] != "LON 72021" || count != 2 {
		t.Fatalf("reading=%v captures=%d", reading, count)
	}
	start, startErr := time.Parse(time.RFC3339Nano, reading["captureStart"])
	end, endErr := time.Parse(time.RFC3339Nano, reading["captureEnd"])
	if startErr != nil || endErr != nil || end.Before(start) {
		t.Fatalf("invalid capture interval: %v, %v", startErr, endErr)
	}
}

func TestMiningServiceCapturesDisplayForFinder(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	bounds := image.Rect(0, 0, 1400, 800)
	var captured image.Rectangle
	service := &skillService{miningDisplays: func() []image.Rectangle { return []image.Rectangle{bounds} }, miningCapture: func(region image.Rectangle) (image.Image, error) {
		captured = region
		return nil, fmt.Errorf("stop after capture")
	}}
	// ============================================================================
	// ACT
	// ============================================================================
	_, err := service.readMiningCalibration(context.Background(), miningCalibration{Regions: miningRegions{Radar: image.Rect(10, 10, 100, 100)}})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || captured != bounds {
		t.Fatalf("capture=%v, error=%v", captured, err)
	}
}

func TestMiningFinderIdleReference(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-finder-idle.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	frame, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	candidates := findMiningFinderCandidates(frame)
	found := false
	obscuredAccepted := false
	for _, candidate := range candidates {
		crop := image.NewRGBA(image.Rect(0, 0, candidate.Dx(), candidate.Dy()))
		draw.Draw(crop, crop.Bounds(), frame, candidate.Min, draw.Src)
		if miningFinderStatus(crop) != "idle" {
			continue
		}
		found = true
		w, h := crop.Bounds().Dx(), crop.Bounds().Dy()
		draw.Draw(crop, image.Rect(w*49/100, h*39/100, w*95/100, h*54/100), image.NewUniform(color.RGBA{15, 16, 9, 255}), image.Point{}, draw.Src)
		obscuredAccepted = obscuredAccepted || miningFinderStatus(crop) != ""
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !found {
		t.Fatalf("idle finder not found among %v", candidates)
	}
	if obscuredAccepted {
		t.Fatal("finder with its status obscured was accepted")
	}
}

func TestMiningFinderFullFrame(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_MINING_FINDER_FRAME")
	if path == "" {
		t.Skip("no full finder frame supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	frame, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	candidates := findMiningFinderCandidates(frame)
	// ============================================================================
	// ASSERT
	// ============================================================================
	found := false
	for _, candidate := range candidates {
		crop := image.NewRGBA(image.Rect(0, 0, candidate.Dx(), candidate.Dy()))
		draw.Draw(crop, crop.Bounds(), frame, candidate.Min, draw.Src)
		found = found || miningSendingSignature(crop)
	}
	if !found {
		t.Fatalf("sending finder not found among %v", candidates)
	}
	if os.Getenv("ENTROPIA_MINING_FINDER_OCR_TEST") != "" {
		observation := observeMiningFinder(context.Background(), frame, image.Point{}, runRapidSkillOCR)
		if observation.Name != "TerraMaster 5 (L)" || observation.State != "sending" {
			t.Fatalf("observation=%+v", observation)
		}
	}
}

func TestFindMiningFinderCandidate(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	reference, err := png.Decode(bytes.NewReader(miningSendingReference))
	if err != nil {
		t.Fatal(err)
	}
	screen := image.NewRGBA(image.Rect(0, 0, 900, 650))
	draw.Draw(screen, screen.Bounds(), image.NewUniform(color.RGBA{130, 95, 65, 255}), image.Point{}, draw.Src)
	window := image.Rect(200, 120, 200+reference.Bounds().Dx(), 120+reference.Bounds().Dy())
	draw.Draw(screen, window, reference, reference.Bounds().Min, draw.Src)
	// ============================================================================
	// ACT
	// ============================================================================
	got := findMiningFinderCandidates(screen)
	abs := func(n int) int {
		if n < 0 {
			return -n
		}
		return n
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if len(got) != 1 {
		t.Fatalf("got %v", got)
	}
	if abs(got[0].Min.X-window.Min.X) > 8 || abs(got[0].Min.Y-window.Min.Y) > 8 || abs(got[0].Max.X-window.Max.X) > 8 || abs(got[0].Max.Y-window.Max.Y) > 8 {
		t.Fatalf("got %v, want %v", got[0], window)
	}
}

func TestFindMiningFinderAgainstDarkBackground(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	reference, err := png.Decode(bytes.NewReader(miningSendingReference))
	if err != nil {
		t.Fatal(err)
	}
	screen := image.NewRGBA(image.Rect(0, 0, 900, 650))
	draw.Draw(screen, screen.Bounds(), image.NewUniform(color.RGBA{8, 8, 8, 255}), image.Point{}, draw.Src)
	window := reference.Bounds().Add(image.Pt(200, 120))
	draw.Draw(screen, window, reference, reference.Bounds().Min, draw.Src)
	// ============================================================================
	// ACT
	// ============================================================================
	candidates := findMiningFinderCandidates(screen)
	// ============================================================================
	// ASSERT
	// ============================================================================
	found := false
	for _, rect := range candidates {
		if rect.Overlaps(window) && rect.Dx() < window.Dx()+15 && rect.Dy() < window.Dy()+15 {
			crop := image.NewRGBA(image.Rect(0, 0, rect.Dx(), rect.Dy()))
			draw.Draw(crop, crop.Bounds(), screen, rect.Min, draw.Src)
			found = miningSendingSignature(crop)
		}
	}
	if !found {
		t.Fatalf("finder not located against dark background: %v", candidates)
	}
}

func TestMiningFinderBoundsStableAcrossBackgroundChanges(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	reference, err := png.Decode(bytes.NewReader(miningSendingReference))
	if err != nil {
		t.Fatal(err)
	}
	var bounds []image.Rectangle
	// ============================================================================
	// ACT
	// ============================================================================
	for _, background := range []color.RGBA{{130, 95, 65, 255}, {8, 8, 8, 255}} {
		screen := image.NewRGBA(image.Rect(0, 0, 900, 650))
		draw.Draw(screen, screen.Bounds(), image.NewUniform(background), image.Point{}, draw.Src)
		draw.Draw(screen, reference.Bounds().Add(image.Pt(200, 120)), reference, reference.Bounds().Min, draw.Src)
		for _, rect := range findMiningFinderCandidates(screen) {
			crop := image.NewRGBA(image.Rect(0, 0, rect.Dx(), rect.Dy()))
			draw.Draw(crop, crop.Bounds(), screen, rect.Min, draw.Src)
			if miningSendingSignature(crop) {
				bounds = append(bounds, rect)
			}
		}
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if len(bounds) != 2 || bounds[0] != bounds[1] {
		t.Fatalf("finder bounds changed with the background: %v", bounds)
	}
}

func TestMiningFinderRejectsAmbiguousWindows(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	reference, err := png.Decode(bytes.NewReader(miningSendingReference))
	if err != nil {
		t.Fatal(err)
	}
	screen := image.NewRGBA(image.Rect(0, 0, 1200, 500))
	draw.Draw(screen, screen.Bounds(), image.NewUniform(color.RGBA{130, 95, 65, 255}), image.Point{}, draw.Src)
	for _, offset := range []image.Point{{50, 50}, {650, 50}} {
		draw.Draw(screen, reference.Bounds().Add(offset), reference, reference.Bounds().Min, draw.Src)
	}
	ocr := func(context.Context, image.Image) ([]skillOCRLine, string, error) {
		return []skillOCRLine{
			{text: "Finder", bounds: skillRect{Left: 40, Top: 15, Right: 190, Bottom: 35}},
			{text: "RANGE", bounds: skillRect{Left: 250, Top: 20, Right: 310, Bottom: 40}},
			{text: "DEPTH", bounds: skillRect{Left: 250, Top: 55, Right: 310, Bottom: 75}},
			{text: "TYPE", bounds: skillRect{Left: 250, Top: 90, Right: 300, Bottom: 110}},
		}, "", nil
	}
	report := &miningDiagnostic{}
	// ============================================================================
	// ACT
	// ============================================================================
	observation := observeMiningFinder(context.WithValue(context.Background(), miningDiagnosticKey{}, report), screen, image.Point{}, ocr)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if observation.Name != "" || observation.State != "" {
		t.Fatalf("ambiguous finder accepted: %+v", observation)
	}
	if report.Finder == nil || report.Finder.Outcome != "ambiguous" || len(report.Finder.Candidates) != 2 || len(report.Captures) != 2 {
		t.Fatalf("unexpected ambiguity diagnostics: %+v", report.Finder)
	}
}

func TestMiningSendingSignature(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	reference, err := png.Decode(bytes.NewReader(miningSendingReference))
	if err != nil {
		t.Fatal(err)
	}
	cleared := image.NewRGBA(reference.Bounds())
	draw.Draw(cleared, cleared.Bounds(), reference, reference.Bounds().Min, draw.Src)
	draw.Draw(cleared, image.Rect(244, 134, 390, 160), image.NewUniform(color.RGBA{15, 16, 9, 255}), image.Point{}, draw.Src)
	obscured := image.NewRGBA(reference.Bounds())
	draw.Draw(obscured, obscured.Bounds(), reference, reference.Bounds().Min, draw.Src)
	draw.Draw(obscured, image.Rect(244, 134, 300, 160), image.NewUniform(color.RGBA{15, 16, 9, 255}), image.Point{}, draw.Src)
	// ============================================================================
	// ACT
	// ============================================================================
	sending := miningSendingSignature(reference)
	missing := miningSendingSignature(cleared)
	clearedStatus := miningFinderStatus(cleared)
	obscuredStatus := miningFinderStatus(obscured)
	scaled := image.NewRGBA(image.Rect(0, 0, 742, 517))
	xdraw.CatmullRom.Scale(scaled, scaled.Bounds(), reference, reference.Bounds(), draw.Src, nil)
	scaledSending := miningSendingSignature(scaled)
	smaller := image.NewRGBA(image.Rect(0, 0, 396, 276))
	xdraw.CatmullRom.Scale(smaller, smaller.Bounds(), reference, reference.Bounds(), draw.Src, nil)
	smallerSending := miningSendingSignature(smaller)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !sending || missing || clearedStatus != "" || obscuredStatus != "" || !scaledSending || !smallerSending {
		t.Fatalf("sending=%v, cleared=%v, cleared status=%q, obscured status=%q, scaled=%v, smaller=%v", sending, missing, clearedStatus, obscuredStatus, scaledSending, smallerSending)
	}
}

func TestMiningFinderRecognizesSearchAndEmptyResults(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	finder := image.NewRGBA(image.Rect(0, 0, 500, 350))
	for _, test := range []struct{ text, state string }{{"Searching...", "searching"}, {"No resources found. Try again", "empty"}} {
		ocr := func(context.Context, image.Image) ([]skillOCRLine, string, error) {
			return []skillOCRLine{{text: test.text, bounds: skillRect{Left: 10, Top: 150, Right: 200, Bottom: 170}}}, "", nil
		}
		// ============================================================================
		// ACT
		// ============================================================================
		claim, state := recognizeMiningFinderResult(context.Background(), finder, ocr)
		// ============================================================================
		// ASSERT
		// ============================================================================
		if state != test.state || claim.Active {
			t.Fatalf("text=%q state=%q claim=%+v", test.text, state, claim)
		}
	}
}

func TestMiningResultOCRRunsOnlyDuringObservedAttempt(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	reference, err := png.Decode(bytes.NewReader(miningSendingReference))
	if err != nil {
		t.Fatal(err)
	}
	makeFrame := func(sending bool) image.Image {
		screen := image.NewRGBA(image.Rect(0, 0, 900, 650))
		draw.Draw(screen, screen.Bounds(), image.NewUniform(color.RGBA{130, 95, 65, 255}), image.Point{}, draw.Src)
		window := image.NewRGBA(reference.Bounds())
		draw.Draw(window, window.Bounds(), reference, reference.Bounds().Min, draw.Src)
		if !sending {
			draw.Draw(window, image.Rect(244, 134, 390, 160), image.NewUniform(color.RGBA{15, 16, 9, 255}), image.Point{}, draw.Src)
		}
		draw.Draw(screen, window.Bounds().Add(image.Pt(200, 120)), window, window.Bounds().Min, draw.Src)
		return screen
	}
	var resultCalls atomic.Int32
	ocr := func(_ context.Context, img image.Image) ([]skillOCRLine, string, error) {
		if img.Bounds().Dx() < 400 {
			resultCalls.Add(1)
			return []skillOCRLine{{text: "No resources found. Try again", bounds: skillRect{Left: 10, Top: 140, Right: 180, Bottom: 155}}}, "", nil
		}
		return []skillOCRLine{{text: "Finder", bounds: skillRect{Left: 40, Top: 15, Right: 190, Bottom: 35}}, {text: "RANGE", bounds: skillRect{Left: 250, Top: 20, Right: 310, Bottom: 40}}, {text: "DEPTH", bounds: skillRect{Left: 250, Top: 55, Right: 310, Bottom: 75}}, {text: "TYPE", bounds: skillRect{Left: 250, Top: 90, Right: 300, Bottom: 110}}}, "", nil
	}
	gate := &miningResultGate{}
	ctx := context.WithValue(context.Background(), miningResultGateKey{}, gate)
	// ============================================================================
	// ACT
	// ============================================================================
	before := observeMiningFinder(ctx, makeFrame(false), image.Point{}, ocr)
	sending := observeMiningFinder(ctx, makeFrame(true), image.Point{}, ocr)
	readResult := func() miningFinderObservation {
		deadline := time.Now().Add(2 * time.Second)
		for time.Now().Before(deadline) {
			observation := observeMiningFinder(ctx, makeFrame(false), image.Point{}, ocr)
			if observation.State == "empty" {
				return observation
			}
			time.Sleep(time.Millisecond)
		}
		return miningFinderObservation{}
	}
	result := readResult()
	gate.finish(result.Identity, result.State)
	after := observeMiningFinder(ctx, makeFrame(false), image.Point{}, ocr)
	secondSending := observeMiningFinder(ctx, makeFrame(true), image.Point{}, ocr)
	secondResult := readResult()
	gate.finish(secondResult.Identity, secondResult.State)
	gate.mu.Lock()
	var stages []string
	for _, event := range gate.attempt.Events {
		stages = append(stages, event.Stage)
	}
	resultImage := gate.attempt.FinderImage
	gate.mu.Unlock()
	// ============================================================================
	// ASSERT
	// ============================================================================
	if resultImage == nil || !reflect.DeepEqual(stages, []string{"sending-detected", "result-ocr-scheduled", "result-ocr-completed", "result-recognized"}) {
		t.Fatalf("attempt events=%v image present=%v", stages, resultImage != nil)
	}
	if before.State == "empty" || sending.State != "sending" || result.State != "empty" || after.State == "empty" || secondSending.State != "sending" || secondResult.State != "empty" || resultCalls.Load() != 2 {
		t.Fatalf("before=%+v sending=%+v result=%+v after=%+v second=%+v/%+v result calls=%d", before, sending, result, after, secondSending, secondResult, resultCalls.Load())
	}
}

func TestMiningFinderReusesVerifiedNameWhileInspectingEveryFrame(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	reference, err := png.Decode(bytes.NewReader(miningSendingReference))
	if err != nil {
		t.Fatal(err)
	}
	screen := image.NewRGBA(image.Rect(0, 0, 900, 650))
	draw.Draw(screen, screen.Bounds(), image.NewUniform(color.RGBA{130, 95, 65, 255}), image.Point{}, draw.Src)
	draw.Draw(screen, reference.Bounds().Add(image.Pt(200, 120)), reference, reference.Bounds().Min, draw.Src)
	calls := 0
	ocr := func(context.Context, image.Image) ([]skillOCRLine, string, error) {
		calls++
		return []skillOCRLine{{text: "Finder", bounds: skillRect{Left: 40, Top: 15, Right: 190, Bottom: 35}}, {text: "RANGE", bounds: skillRect{Left: 250, Top: 20, Right: 310, Bottom: 40}}, {text: "DEPTH", bounds: skillRect{Left: 250, Top: 55, Right: 310, Bottom: 75}}, {text: "TYPE", bounds: skillRect{Left: 250, Top: 90, Right: 300, Bottom: 110}}}, "", nil
	}
	ctx := context.WithValue(context.Background(), miningResultGateKey{}, &miningResultGate{})
	// ============================================================================
	// ACT
	// ============================================================================
	first := observeMiningFinder(ctx, screen, image.Point{}, ocr)
	second := observeMiningFinder(ctx, screen, image.Point{}, ocr)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if first.Name != "Finder" || second.Name != "Finder" || first.State != "sending" || second.State != "sending" || calls != 1 {
		t.Fatalf("first=%+v second=%+v OCR calls=%d", first, second, calls)
	}
}

func TestMiningResultOCRDoesNotBlockFrameInspection(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	gate := &miningResultGate{}
	gate.observe("finder", "sending")
	started := make(chan struct{})
	release := make(chan struct{})
	ocr := func(ctx context.Context, _ image.Image) ([]skillOCRLine, string, error) {
		close(started)
		select {
		case <-release:
		case <-ctx.Done():
			return nil, "", ctx.Err()
		}
		return []skillOCRLine{{text: "No resources found", bounds: skillRect{Left: 10, Top: 140, Right: 180, Bottom: 155}}}, "", nil
	}
	crop := image.NewRGBA(image.Rect(0, 0, 500, 350))
	// ============================================================================
	// ACT
	// ============================================================================
	gate.scheduleResult("finder", crop, ocr)
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("result OCR did not start")
	}
	ready := make(chan bool, 1)
	go func() { ready <- gate.observe("finder", "") }()
	var allowed bool
	select {
	case allowed = <-ready:
	case <-time.After(time.Second):
		close(release)
		t.Fatal("frame inspection blocked on OCR")
	}
	close(release)
	deadline := time.Now().Add(time.Second)
	var result *miningFinderAsyncResult
	for time.Now().Before(deadline) {
		if result = gate.takeResult("finder"); result != nil {
			break
		}
		time.Sleep(time.Millisecond)
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !allowed || result == nil || result.state != "empty" {
		t.Fatalf("allowed=%v result=%+v", allowed, result)
	}
}

func TestMiningFinderRefreshDoesNotBlockProbeInspection(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	reference, err := png.Decode(bytes.NewReader(miningSendingReference))
	if err != nil {
		t.Fatal(err)
	}
	screen := image.NewRGBA(image.Rect(0, 0, 900, 650))
	draw.Draw(screen, screen.Bounds(), image.NewUniform(color.RGBA{130, 95, 65, 255}), image.Point{}, draw.Src)
	draw.Draw(screen, reference.Bounds().Add(image.Pt(200, 120)), reference, reference.Bounds().Min, draw.Src)
	var calls atomic.Int32
	started, release := make(chan struct{}), make(chan struct{})
	ocr := func(ctx context.Context, _ image.Image) ([]skillOCRLine, string, error) {
		if calls.Add(1) > 1 {
			close(started)
			select {
			case <-release:
			case <-ctx.Done():
				return nil, "", ctx.Err()
			}
		}
		return []skillOCRLine{{text: "Finder", bounds: skillRect{Left: 40, Top: 15, Right: 190, Bottom: 35}}, {text: "RANGE", bounds: skillRect{Left: 250, Top: 20, Right: 310, Bottom: 40}}, {text: "DEPTH", bounds: skillRect{Left: 250, Top: 55, Right: 310, Bottom: 75}}, {text: "TYPE", bounds: skillRect{Left: 250, Top: 90, Right: 300, Bottom: 110}}}, "", nil
	}
	gate := &miningResultGate{}
	ctx := context.WithValue(context.Background(), miningResultGateKey{}, gate)
	first := observeMiningFinder(ctx, screen, image.Point{}, ocr)
	gate.mu.Lock()
	gate.finderNext = time.Now().Add(-time.Second)
	gate.mu.Unlock()
	// ============================================================================
	// ACT
	// ============================================================================
	second := observeMiningFinder(ctx, screen, image.Point{}, ocr)
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("refresh did not start")
	}
	third := observeMiningFinder(ctx, screen, image.Point{}, ocr)
	close(release)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if first.State != "sending" || second.State != "sending" || third.State != "sending" || calls.Load() != 2 {
		t.Fatalf("states=%s/%s/%s OCR=%d", first.State, second.State, third.State, calls.Load())
	}
}

func TestMiningRecordedFrameSampling(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_MINING_SAMPLE_FRAME")
	if path == "" {
		t.Skip("recorded-frame sampling is opt-in")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	frame, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	candidates, err := findMiningRadarCandidates(ctx, frame)
	if err != nil {
		t.Fatal(err)
	}
	var matches []miningRegions
	for _, candidate := range candidates {
		regions, regionErr := miningRegionsForRadar(frame.Bounds(), candidate)
		if regionErr != nil {
			continue
		}
		regions, regionErr = calibrateMiningCandidate(ctx, frame, regions, runRapidSkillOCR, nil)
		if regionErr == nil {
			matches = append(matches, regions)
		}
	}
	if len(matches) != 1 {
		t.Fatalf("calibrated %d radar candidates of %d", len(matches), len(candidates))
	}
	regions := matches[0]
	bounds := frame.Bounds()
	capture := func(region image.Rectangle) (image.Image, error) {
		if !region.In(bounds) {
			return nil, fmt.Errorf("capture outside frame")
		}
		out := image.NewRGBA(image.Rect(0, 0, region.Dx(), region.Dy()))
		draw.Draw(out, out.Bounds(), frame, region.Min, draw.Src)
		return out, nil
	}
	service := &skillService{miningDisplays: func() []image.Rectangle { return []image.Rectangle{bounds} }, miningCapture: capture, miningBatchOCR: runRapidSkillOCR}
	gate := &miningResultGate{}
	ctx = context.WithValue(ctx, miningResultGateKey{}, gate)
	var times []time.Duration
	// ============================================================================
	// ACT
	// ============================================================================
	for i := 0; i < 5; i++ {
		start := time.Now()
		reading, err := service.readMiningCalibration(ctx, miningCalibration{Regions: regions})
		if err != nil {
			t.Fatal(err)
		}
		if reading["probeState"] != "sending" {
			t.Fatalf("finder state: %v", reading)
		}
		times = append(times, time.Since(start))
		if wait := 500*time.Millisecond - time.Since(start); wait > 0 {
			time.Sleep(wait)
		}
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if len(times) != 5 {
		t.Fatal("missing frame samples")
	}
	t.Logf("recorded frame processing durations (including initial acquisition): %v", times)
}

func TestMiningFinderLossDiscardsPendingResult(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	gate := &miningResultGate{}
	gate.observe("finder", "sending")
	started, release, finished := make(chan struct{}), make(chan struct{}), make(chan struct{})
	ocr := func(ctx context.Context, _ image.Image) ([]skillOCRLine, string, error) {
		close(started)
		defer close(finished)
		select {
		case <-release:
		case <-ctx.Done():
			return nil, "", ctx.Err()
		}
		return []skillOCRLine{{text: "No resources found", bounds: skillRect{Left: 10, Top: 140, Right: 180, Bottom: 155}}}, "", nil
	}
	gate.scheduleResult("finder", image.NewRGBA(image.Rect(0, 0, 500, 350)), ocr)
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("result OCR did not start")
	}
	// ============================================================================
	// ACT
	// ============================================================================
	gate.invalidateFinder()
	close(release)
	<-finished
	gate.observe("finder", "sending")
	result := gate.takeResult("finder")
	// ============================================================================
	// ASSERT
	// ============================================================================
	if result != nil {
		t.Fatalf("a result from before finder loss was reused: %+v", result)
	}
}

func TestMiningAttemptDiagnosticRecordsResultAndFinderLoss(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	gate := &miningResultGate{}
	// ============================================================================
	// ACT
	// ============================================================================
	gate.observe("finder", "sending")
	gate.invalidateFinder()
	// ============================================================================
	// ASSERT
	// ============================================================================
	if gate.attempt == nil || len(gate.attempt.Events) < 2 || gate.attempt.Events[len(gate.attempt.Events)-1].Stage != "finder-unavailable" {
		t.Fatalf("missing finder-loss diagnostic: %+v", gate.attempt)
	}
}

func TestMiningAttemptDiagnosticRetainsLatestResult(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	documents := t.TempDir()
	attempt := miningAttemptDiagnostic{Started: time.Now().UTC(), Events: []miningAttemptEvent{{Stage: "result-ocr-completed", Detail: "found"}}, OCR: "Crude Oil", FinderImage: image.NewRGBA(image.Rect(0, 0, 8, 8))}
	// ============================================================================
	// ACT
	// ============================================================================
	err := saveMiningAttemptDiagnostic(documents, attempt)
	dir := filepath.Join(skillDiagnosticRoot(documents), "mining-attempt")
	data, readErr := os.ReadFile(filepath.Join(dir, "diagnostic.json"))
	_, imageErr := os.Stat(filepath.Join(dir, "finder-result.png"))
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || readErr != nil || imageErr != nil || !bytes.Contains(data, []byte("Crude Oil")) || !bytes.Contains(data, []byte("result-ocr-completed")) {
		t.Fatalf("save=%v read=%v image=%v data=%s", err, readErr, imageErr, data)
	}
}

func TestMiningAttemptPreservesFinderLossFrame(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	documents := t.TempDir()
	gate := &miningResultGate{}
	gate.observe("finder", "sending")
	frame := image.NewRGBA(image.Rect(0, 0, 50, 40))
	frame.Set(12, 9, color.RGBA{R: 255, A: 255})
	ctx := context.WithValue(context.Background(), miningResultGateKey{}, gate)
	ocr := func(context.Context, image.Image) ([]skillOCRLine, string, error) { return nil, "", nil }
	// ============================================================================
	// ACT
	// ============================================================================
	observeMiningFinder(ctx, frame, image.Pt(-50, -40), ocr)
	err := saveMiningAttemptDiagnostic(documents, *gate.attempt)
	dir := filepath.Join(skillDiagnosticRoot(documents), "mining-attempt")
	data, readErr := os.ReadFile(filepath.Join(dir, "diagnostic.json"))
	f, imageErr := os.Open(filepath.Join(dir, "finder-failure.png"))
	var captured image.Image
	if imageErr == nil {
		captured, imageErr = png.Decode(f)
		f.Close()
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || readErr != nil || imageErr != nil || captured == nil || captured.Bounds() != frame.Bounds() || color.RGBAModel.Convert(captured.At(12, 9)) != color.RGBAModel.Convert(frame.At(12, 9)) || !bytes.Contains(data, []byte("finder candidate missing")) || !bytes.Contains(data, []byte("failureFrameBounds")) {
		t.Fatalf("save=%v read=%v image=%v data=%s", err, readErr, imageErr, data)
	}
}

func TestMiningFinderLossEvidenceSurvivesLaterObservations(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	frame := image.NewRGBA(image.Rect(0, 0, 30, 20))
	bounds := image.Rect(-30, -20, 0, 0)
	candidate := image.Rect(-25, -18, -3, -2)
	gate := &miningResultGate{}
	gate.observe("old", "sending")
	gate.observationFrame, gate.observationBounds = frame, bounds
	gate.observationCandidates = []image.Rectangle{candidate}
	// ============================================================================
	// ACT
	// ============================================================================
	gate.observe("different", "idle")
	gate.observationFrame = image.NewRGBA(image.Rect(0, 0, 2, 2))
	gate.observationCandidates = nil
	dir := t.TempDir()
	err := saveMiningAttemptDiagnostic(dir, *gate.attempt)
	data, readErr := os.ReadFile(filepath.Join(skillDiagnosticRoot(dir), "mining-attempt", "diagnostic.json"))
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || readErr != nil || gate.attempt.FailureImage != frame || gate.attempt.FailureFrameBounds == nil || *gate.attempt.FailureFrameBounds != bounds || len(gate.attempt.FailureCandidates) != 1 || gate.attempt.FailureCandidates[0] != candidate || !bytes.Contains(data, []byte("previous=old current=different")) {
		t.Fatalf("save=%v read=%v attempt=%+v data=%s", err, readErr, gate.attempt, data)
	}
}

func TestMiningFinderIdentityToleratesSmallBoundsVariation(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	mask := make([]bool, 200)
	for i := 0; i < 30; i++ {
		mask[i] = true
	}
	gate := &miningResultGate{finderIdentity: "-558,-750,-81,-417", finderName: "Finder", finderMask: mask}
	gate.observe(gate.finderIdentity, "sending")
	// ============================================================================
	// ACT
	// ============================================================================
	stable := gate.stableFinderIdentity("-557,-750,-81,-417", mask)
	changed := gate.stableFinderIdentity("-500,-750,-81,-417", mask)
	other := gate.stableFinderIdentity("-557,-750,-81,-417", make([]bool, 200))
	// ============================================================================
	// ASSERT
	// ============================================================================
	if stable != "-558,-750,-81,-417" || changed != "-500,-750,-81,-417" || other != "-557,-750,-81,-417" {
		t.Fatalf("stable=%q changed=%q other=%q", stable, changed, other)
	}
	if !gate.observe(stable, "searching") {
		t.Fatal("attempt did not survive bounds variation")
	}
}

func TestMiningAttemptIdentitySurvivesCacheRefreshAndNameFormatting(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	mask := make([]bool, 200)
	for i := 0; i < 30; i++ {
		mask[i] = true
	}
	old := "-558,-750,-81,-417"
	current := "-557,-750,-83,-419"
	gate := &miningResultGate{finderIdentity: old, finderName: "Adventurer's Finder (L)", finderMask: mask}
	gate.observe(old, "sending")
	gate.setFinder(current, "Adventurers Finder(L)", mask, false)
	// ============================================================================
	// ACT
	// ============================================================================
	stable := gate.stableFinderIdentity(current, mask)
	byName := gate.stableFinderIdentityByName(current, "Adventurers Finder(L)")
	allowed := gate.observe(byName, "searching")
	gate.finish(byName, "found")
	// ============================================================================
	// ASSERT
	// ============================================================================
	if stable != old || byName != old || !allowed || gate.active || gate.attempt.Events[len(gate.attempt.Events)-1].Detail != "found" {
		t.Fatalf("stable=%s byName=%s allowed=%v attempt=%+v", stable, byName, allowed, gate.attempt)
	}
}

func TestMiningIdentityFailureExplainsComparison(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	mask := make([]bool, 200)
	for i := 0; i < 30; i++ {
		mask[i] = true
	}
	old, current := "1,2,301,202", "2,2,302,202"
	gate := &miningResultGate{finderIdentity: old, finderName: "Finder A", finderMask: mask}
	gate.observe(old, "sending")
	// ============================================================================
	// ACT
	// ============================================================================
	gate.stableFinderIdentity(current, make([]bool, 200))
	identity := gate.stableFinderIdentityByName(current, "Finder B")
	gate.observe(identity, "")
	data, err := json.Marshal(gate.attempt)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || gate.active || !bytes.Contains(data, []byte(`"activeName":"Finder A"`)) || !bytes.Contains(data, []byte(`"recognizedName":"Finder B"`)) || !bytes.Contains(data, []byte(`"maskMatches":false`)) || !bytes.Contains(data, []byte(`"nameMatches":false`)) {
		t.Fatalf("err=%v data=%s", err, data)
	}
}

func TestMiningSearchingSurvivesChangedHeaderMask(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	old := "-557,-750,-83,-419"
	current := "-558,-750,-81,-417"
	mask := make([]bool, 200)
	for i := 0; i < 30; i++ {
		mask[i] = true
	}
	gate := &miningResultGate{finderIdentity: old, finderName: "Adventurer's Finder (L)", finderMask: mask}
	gate.observe(old, "sending")
	gate.observe(old, "searching")
	// ============================================================================
	// ACT
	// ============================================================================
	gate.cachedFinder(current, make([]bool, 200))
	identity := gate.stableFinderIdentityByName(current, "Adventurer's Finder (L)")
	otherName := gate.stableFinderIdentityByName(current, "Different Finder")
	moved := gate.stableFinderIdentityByName("-500,-750,-81,-417", "Adventurer's Finder (L)")
	allowed := gate.observe(identity, "")
	gate.finish(identity, "empty")
	// ============================================================================
	// ASSERT
	// ============================================================================
	if identity != old || otherName != current || moved != "-500,-750,-81,-417" || !allowed || gate.active {
		t.Fatalf("identity=%q other=%q moved=%q allowed=%v active=%v", identity, otherName, moved, allowed, gate.active)
	}
	if gate.attempt.Events[len(gate.attempt.Events)-1].Detail != "empty" {
		t.Fatalf("events=%+v", gate.attempt.Events)
	}
}

func TestMiningResultRetriesAfterSearching(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	gate := &miningResultGate{}
	gate.observe("finder", "sending")
	crop := image.NewRGBA(image.Rect(0, 0, 500, 350))
	ocr := func(text string) miningSingleOCR {
		return func(context.Context, image.Image) ([]skillOCRLine, string, error) {
			return []skillOCRLine{{text: text, bounds: skillRect{Left: 10, Top: 150, Right: 200, Bottom: 170}}}, text, nil
		}
	}
	wait := func() {
		t.Helper()
		deadline := time.Now().Add(time.Second)
		for time.Now().Before(deadline) {
			gate.mu.Lock()
			running := gate.resultRunning
			gate.mu.Unlock()
			if !running {
				return
			}
			time.Sleep(time.Millisecond)
		}
		t.Fatal("result OCR did not finish")
	}
	// ============================================================================
	// ACT
	// ============================================================================
	gate.scheduleResult("finder", crop, ocr("Searching..."))
	wait()
	searchResult := gate.takeResult("finder")
	gate.scheduleResult("finder", crop, ocr("No resources found. Try again"))
	wait()
	result := gate.takeResult("finder")
	// ============================================================================
	// ASSERT
	// ============================================================================
	if searchResult != nil || result == nil || result.state != "empty" {
		t.Fatalf("search=%+v result=%+v", searchResult, result)
	}
}

func TestMiningResultFailureEvidenceSurvivesRetry(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	gate := &miningResultGate{}
	gate.observe("finder", "sending")
	crop := image.NewRGBA(image.Rect(0, 0, 500, 350))
	failed := func(context.Context, image.Image) ([]skillOCRLine, string, error) {
		return nil, "unreadable text", fmt.Errorf("worker failed")
	}
	success := func(context.Context, image.Image) ([]skillOCRLine, string, error) {
		return []skillOCRLine{{text: "You have found a resource", bounds: skillRect{Left: 10, Top: 150, Right: 200, Bottom: 170}}}, "found", nil
	}
	wait := func() {
		t.Helper()
		deadline := time.Now().Add(time.Second)
		for time.Now().Before(deadline) {
			gate.mu.Lock()
			running := gate.resultRunning
			gate.mu.Unlock()
			if !running {
				return
			}
			time.Sleep(time.Millisecond)
		}
		t.Fatal("OCR did not finish")
	}
	// ============================================================================
	// ACT
	// ============================================================================
	gate.scheduleResult("finder", crop, failed)
	wait()
	gate.scheduleResult("finder", crop, success)
	wait()
	dir := t.TempDir()
	err := saveMiningAttemptDiagnostic(dir, *gate.attempt)
	data, readErr := os.ReadFile(filepath.Join(skillDiagnosticRoot(dir), "mining-attempt", "diagnostic.json"))
	_, imageErr := os.Stat(filepath.Join(skillDiagnosticRoot(dir), "mining-attempt", "result-ocr-failure.png"))
	// ============================================================================
	// ASSERT
	// ============================================================================
	result := gate.takeResult("finder")
	if err != nil || readErr != nil || imageErr != nil || !bytes.Contains(data, []byte("worker failed")) || !bytes.Contains(data, []byte("unreadable text")) || result == nil || result.state != "found" {
		t.Fatalf("save=%v read=%v image=%v data=%s", err, readErr, imageErr, data)
	}
}
