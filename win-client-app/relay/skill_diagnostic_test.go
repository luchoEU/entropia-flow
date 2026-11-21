package main

import (
	"encoding/json"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSkillOCRTimingPartsSeparateWorkerAndFallback(t *testing.T) {
	// ARRANGE
	load, recognition, detection, text := 25.0, 10.0, 6.0, 2.0
	result := &skillOCRTiming{Processes: []skillOCRProcessTiming{{Engine: "rapidocr-worker", EncodeMs: 2, ModelLoadMs: &load, RecognitionMs: &recognition, DetectionMs: &detection, TextRecognitionMs: &text, NativeDetector: true}, {Engine: "rapidocr", EncodeMs: 3}, {Engine: "tesseract", EncodeMs: 4}}}
	// ACT
	parts := skillOCRTimingParts(result)
	// ASSERT
	if parts["ocrWorkerCalls"] != 1 || parts["ocrCommandCalls"] != 1 || parts["ocrTesseractCalls"] != 1 || parts["ocrEncodeMs"] != 9 || parts["ocrModelLoadMs"] != 25 || parts["ocrRecognitionMs"] != 10 || parts["ocrDetectionMs"] != 6 || parts["ocrTextRecognitionMs"] != 2 || parts["ocrNativeDetectorCalls"] != 1 {
		t.Fatalf("parts=%v", parts)
	}
}

func TestSkillOCRTimingPartsNativeDetector(t *testing.T) {
	// ARRANGE
	total, input := 21.5, 2.25
	timing := &skillOCRTiming{Processes: []skillOCRProcessTiming{{Engine: "rapidocr-worker", NativeDetector: true, NativeDetectorMs: &total, NativeDetectorInputMs: &input}}}
	// ACT
	parts := skillOCRTimingParts(timing)
	// ASSERT
	if parts["ocrNativeDetectorMs"] != total || parts["ocrNativeDetectorInputMs"] != input {
		t.Fatalf("parts=%v", parts)
	}
}

func TestSkillDiagnosticRecordsAndReplacesOnlyItsOwnFiles(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	documents := t.TempDir()
	report := skillDiagnostic{Outcome: "could not uniquely identify skill name header", OCR: "ocr raw\n", Lines: []skillOCRLine{{text: "Skill Narn", bounds: skillRect{1, 2, 30, 12}}, {text: "Skill Name", bounds: skillRect{1, 20, 30, 30}}}}
	// ============================================================================
	// ACT
	// ============================================================================
	dir, err := saveSkillDiagnostic(documents, image.NewRGBA(image.Rect(0, 0, 20, 20)), report)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(dir, "detection.json"))
	if err != nil {
		t.Fatal(err)
	}
	var decoded struct {
		Outcome  string `json:"outcome"`
		OCRLines []struct {
			Text string `json:"text"`
		} `json:"ocrLines"`
		HeaderCandidates []struct {
			Decision string `json:"decision"`
		} `json:"headerCandidates"`
	}
	if err := json.Unmarshal(data, &decoded); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "user-file.txt"), []byte("keep"), 0600); err != nil {
		t.Fatal(err)
	}
	_, replaceErr := saveSkillDiagnostic(documents, nil, skillDiagnostic{Outcome: "no capture"})
	_, imageErr := os.Stat(filepath.Join(dir, "game-window.png"))
	_, userErr := os.Stat(filepath.Join(dir, "user-file.txt"))
	// ============================================================================
	// ASSERT
	// ============================================================================
	if decoded.Outcome != report.Outcome || len(decoded.OCRLines) != 2 || len(decoded.HeaderCandidates) != 2 || !strings.Contains(decoded.HeaderCandidates[0].Decision, "Rejected") || !strings.Contains(decoded.HeaderCandidates[1].Decision, "Candidate") {
		t.Fatalf("unexpected diagnostic: %+v", decoded)
	}
	if replaceErr != nil || !os.IsNotExist(imageErr) || userErr != nil {
		t.Fatalf("unsafe replacement: %v %v %v", replaceErr, imageErr, userErr)
	}
}

func TestSkillDiagnosticSavesAndReplacesPanelCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	documents := t.TempDir()
	point := skillPoint{42, 52}
	report := skillDiagnostic{PanelClick: &point, PanelCapture: image.NewRGBA(image.Rect(0, 0, 12, 13)), SelectionClick: &point, SelectionExpected: "Aim", SelectionOCR: []string{"Aim"}, SelectionCapture: image.NewRGBA(image.Rect(0, 0, 9, 10)), PanelAttempts: []skillDetectionClickDiagnostic{{Target: point, ReceivingWindow: 123}}}
	// ============================================================================
	// ACT
	// ============================================================================
	dir, err := saveSkillDiagnostic(documents, nil, report)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(dir, "detection.json"))
	if err != nil {
		t.Fatal(err)
	}
	var decoded struct {
		PanelClick        *skillPoint                     `json:"panelClick"`
		SelectionClick    *skillPoint                     `json:"selectionClick"`
		SelectionExpected string                          `json:"selectionExpected"`
		SelectionOCR      []string                        `json:"selectionOCR"`
		PanelAttempts     []skillDetectionClickDiagnostic `json:"panelAttempts"`
	}
	if err := json.Unmarshal(data, &decoded); err != nil {
		t.Fatal(err)
	}
	f, err := os.Open(filepath.Join(dir, "after-panel-click.png"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "after-selection-click.png")); err != nil {
		t.Fatal(err)
	}
	img, err := png.Decode(f)
	f.Close()
	if err != nil {
		t.Fatal(err)
	}
	_, err = saveSkillDiagnostic(documents, nil, skillDiagnostic{})
	if err != nil {
		t.Fatal(err)
	}
	_, staleErr := os.Stat(filepath.Join(dir, "after-panel-click.png"))
	_, staleSelectionErr := os.Stat(filepath.Join(dir, "after-selection-click.png"))
	// ============================================================================
	// ASSERT
	// ============================================================================
	if decoded.PanelClick == nil || *decoded.PanelClick != point || decoded.SelectionClick == nil || *decoded.SelectionClick != point || decoded.SelectionExpected != "Aim" || len(decoded.SelectionOCR) != 1 || len(decoded.PanelAttempts) != 1 || decoded.PanelAttempts[0].ReceivingWindow != 123 || img.Bounds().Dx() != 12 || !os.IsNotExist(staleErr) || !os.IsNotExist(staleSelectionErr) {
		t.Fatalf("panel diagnostic mismatch: %+v, %v", decoded.PanelClick, staleErr)
	}
}

func TestSkillDiagnosticRecordsOCRTimings(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	report := skillDiagnostic{Outcome: "success", OCRTiming: &skillOCRTiming{ResizeMs: 12.5, Processes: []skillOCRProcessTiming{{Engine: "rapidocr", EncodeMs: 2.5, ProcessMs: 100.0}, {Engine: "tesseract", EncodeMs: 1, ProcessMs: 20}}}}
	// ============================================================================
	// ACT
	// ============================================================================
	dir, err := saveSkillDiagnostic(t.TempDir(), nil, report)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(dir, "detection.json"))
	if err != nil {
		t.Fatal(err)
	}
	var result struct {
		OCRTiming skillOCRTiming `json:"ocrTiming"`
	}
	if err := json.Unmarshal(data, &result); err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if result.OCRTiming.ResizeMs != 12.5 || len(result.OCRTiming.Processes) != 2 || result.OCRTiming.Processes[0].ProcessMs != 100 || result.OCRTiming.Processes[1].Engine != "tesseract" {
		t.Fatalf("unexpected timing: %+v", result.OCRTiming)
	}
}

func TestSkillDiagnosticReportsSaveFailure(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	documents := filepath.Join(t.TempDir(), "not-a-directory")
	if err := os.WriteFile(documents, []byte("file"), 0600); err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	_, err := saveSkillDiagnostic(documents, nil, skillDiagnostic{Outcome: "failed"})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatal("expected a save failure")
	}
}

func TestSkillDiagnosticSavesAnnotatedDetectionAndRemovesStaleImage(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	documents := t.TempDir()
	img := image.NewRGBA(image.Rect(0, 0, 200, 100))
	preview, err := makeSkillCalibrationPreview(img, skillPoint{}, []skillPreviewRegion{{Label: "Grid", Left: 10, Top: 30, Right: 80, Bottom: 80}})
	if err != nil {
		t.Fatal(err)
	}
	report := skillDiagnostic{Outcome: "Detection succeeded", Preview: &preview}
	// ============================================================================
	// ACT
	// ============================================================================
	dir, err := saveSkillDiagnostic(documents, img, report)
	if err != nil {
		t.Fatal(err)
	}
	f, err := os.Open(filepath.Join(dir, "annotated-detection.png"))
	if err != nil {
		t.Fatal(err)
	}
	annotated, err := png.Decode(f)
	f.Close()
	if err != nil {
		t.Fatal(err)
	}
	r, g, _, _ := annotated.At(10, 30).RGBA()
	_, err = saveSkillDiagnostic(documents, img, skillDiagnostic{Outcome: "failed"})
	_, stale := os.Stat(filepath.Join(dir, "annotated-detection.png"))
	// ============================================================================
	// ASSERT
	// ============================================================================
	if r < 0x8000 || g < 0x8000 || err != nil || !os.IsNotExist(stale) {
		t.Fatalf("annotation or cleanup failed: %d %d %v %v", r, g, err, stale)
	}
}

func TestScanDiagnosticKeepsCalibrationAndRecordsPageRead(t *testing.T) {
	// ARRANGE
	documents := t.TempDir()
	calibration, err := saveSkillDiagnostic(documents, nil, skillDiagnostic{Outcome: "calibrated"})
	if err != nil {
		t.Fatal(err)
	}
	img := image.NewRGBA(image.Rect(0, 0, 12, 8))
	report := skillScanDiagnostic{Outcome: "could not read page indicator", Stage: "page indicator", Page: 1, OCR: "114", PanelSearchError: "borders unclear", panelSearchImage: img, SafetyReference: &skillRect{1, 2, 10, 7}, SafetyObserved: &skillRect{1, 2, 9, 7}, safetyImage: img, SelectionAttempts: []skillSelectionAttempt{{Position: skillPoint{10, 20}, ReceivingWindow: 42, ForegroundBefore: 12, ForegroundAfter: 42}}}
	// ACT
	dir, err := saveSkillScanDiagnostic(documents, img, img, report)
	// ASSERT
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(dir, "scan.json"))
	if err != nil {
		t.Fatal(err)
	}
	var actual skillScanDiagnostic
	if err := json.Unmarshal(data, &actual); err != nil {
		t.Fatal(err)
	}
	if actual.OCR != "114" || actual.Stage != "page indicator" || actual.Page != 1 || actual.PanelSearchError != "borders unclear" || actual.SafetyReference == nil || actual.SafetyObserved == nil || actual.SafetyReference.Right != 10 || actual.SafetyObserved.Right != 9 {
		t.Fatalf("unexpected report: %+v", actual)
	}
	if len(actual.SelectionAttempts) != 1 || actual.SelectionAttempts[0].ForegroundBefore != 12 || actual.SelectionAttempts[0].ForegroundAfter != 42 || actual.SelectionAttempts[0].ReceivingWindow != 42 {
		t.Fatalf("missing selection focus diagnostic: %+v", actual.SelectionAttempts)
	}
	for _, path := range []string{filepath.Join(dir, "read.png"), filepath.Join(dir, "safety.png"), filepath.Join(dir, "panel-search.png"), filepath.Join(dir, "ocr-input.png"), filepath.Join(calibration, "detection.json")} {
		if _, err := os.Stat(path); err != nil {
			t.Fatal(err)
		}
	}
}

func TestScanDiagnosticSavesClickCapturesAndClearsOldImages(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	documents := t.TempDir()
	calibration, err := saveSkillDiagnostic(documents, nil, skillDiagnostic{Outcome: "calibrated"})
	if err != nil {
		t.Fatal(err)
	}
	row := image.NewRGBA(image.Rect(0, 0, 4, 3))
	panel := image.NewRGBA(image.Rect(0, 0, 5, 4))
	report := skillScanDiagnostic{Outcome: "panel did not change", afterRow: row, afterExtract: panel}
	// ============================================================================
	// ACT
	// ============================================================================
	dir, err := saveSkillScanDiagnostic(documents, nil, nil, report)
	if err != nil {
		t.Fatal(err)
	}
	for name, size := range map[string]image.Point{"after-row.png": {4, 3}, "after-extract.png": {5, 4}} {
		f, err := os.Open(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		img, err := png.Decode(f)
		f.Close()
		if err != nil || img.Bounds().Size() != size {
			t.Fatalf("%s: %v", name, err)
		}
	}
	_, err = saveSkillScanDiagnostic(documents, nil, nil, skillScanDiagnostic{Outcome: "completed"})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"after-row.png", "after-extract.png"} {
		if _, err := os.Stat(filepath.Join(dir, name)); !os.IsNotExist(err) {
			t.Fatalf("stale %s: %v", name, err)
		}
	}
	if _, err := os.Stat(filepath.Join(calibration, "detection.json")); err != nil {
		t.Fatal(err)
	}
}

func TestScanFailurePreservesFullFrameAlongsideReadCrop(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	documents := t.TempDir()
	window := skillWindow{Bounds: skillRect{10, 20, 110, 100}}
	frame := skillStepFrame{image: image.NewRGBA(image.Rect(0, 0, 100, 80))}
	read := image.NewRGBA(image.Rect(0, 0, 10, 8))
	report := skillScanDiagnostic{Outcome: "Extraction panel did not close after retry", image: read}
	// ============================================================================
	// ACT
	// ============================================================================
	attachSkillFailureFrame(&report, &frame, window)
	dir, err := saveSkillScanDiagnostic(documents, report.image, nil, report)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	for name, want := range map[string]image.Point{"read.png": {10, 8}, "failure-frame.png": {100, 80}} {
		f, err := os.Open(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		got, err := png.Decode(f)
		f.Close()
		if err != nil || got.Bounds().Size() != want {
			t.Fatalf("%s: %v", name, err)
		}
	}
	if report.FailureFrameRegion == nil || *report.FailureFrameRegion != window.Bounds {
		t.Fatalf("region=%v", report.FailureFrameRegion)
	}
	if _, err := saveSkillScanDiagnostic(documents, nil, nil, skillScanDiagnostic{Outcome: "Scan completed"}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "failure-frame.png")); !os.IsNotExist(err) {
		t.Fatalf("stale failure frame: %v", err)
	}
}

func TestScanDiagnosticPreservesBothExtractionAttempts(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	documents := t.TempDir()
	img := image.NewRGBA(image.Rect(0, 0, 4, 3))
	report := skillScanDiagnostic{Outcome: "panel unchanged", ExtractionAttempts: []skillSelectionAttempt{{Position: skillPoint{10, 20}, ReceivingWindow: 42}, {Position: skillPoint{10, 20}, ReceivingWindow: 43}}, afterExtractions: []image.Image{img, img}}
	// ============================================================================
	// ACT
	// ============================================================================
	dir, err := saveSkillScanDiagnostic(documents, nil, nil, report)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"after-extract-1.png", "after-extract-2.png"} {
		if _, err := os.Stat(filepath.Join(dir, name)); err != nil {
			t.Fatal(err)
		}
	}
	data, err := os.ReadFile(filepath.Join(dir, "scan.json"))
	if err != nil {
		t.Fatal(err)
	}
	var actual skillScanDiagnostic
	if err := json.Unmarshal(data, &actual); err != nil || len(actual.ExtractionAttempts) != 2 || actual.ExtractionAttempts[1].ReceivingWindow != 43 {
		t.Fatalf("actual=%+v err=%v", actual, err)
	}
	if _, err := saveSkillScanDiagnostic(documents, nil, nil, skillScanDiagnostic{Outcome: "next scan"}); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"after-extract-1.png", "after-extract-2.png"} {
		if _, err := os.Stat(filepath.Join(dir, name)); !os.IsNotExist(err) {
			t.Fatalf("stale capture %s: %v", name, err)
		}
	}
}
