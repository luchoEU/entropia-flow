package main

import (
	"context"
	"image"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestRapidOCRRecognitionTiming(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	output := "dbNetTime(12.000000ms)\nFullDetectTime(123.456000ms)\n"
	// ============================================================================
	// ACT
	// ============================================================================
	timing := rapidSkillRecognitionTime(output)
	missing := rapidSkillRecognitionTime("no timings")
	// ============================================================================
	// ASSERT
	// ============================================================================
	if timing == nil || *timing != 123.456 || missing != nil {
		t.Fatalf("timing=%v missing=%v", timing, missing)
	}
}

func TestRapidOCRRecordsEncodingAndProcessTime(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if runtime.GOOS == "windows" {
		t.Skip("shell fixture requires Unix")
	}
	dir := t.TempDir()
	for _, name := range []string{"ch_PP-OCRv4_det_infer.onnx", "ch_ppocr_mobile_v2.0_cls_infer.onnx", "ch_PP-OCRv4_rec_infer.onnx", "ppocr_keys_v1.txt"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("fixture"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	exe := filepath.Join(dir, "rapid")
	if err := os.WriteFile(exe, []byte("#!/bin/sh\nprintf 'TextBox[0](+padding)[score(0.8),[x: 20, y: 40], [x: 60, y: 40], [x: 60, y: 60], [x: 20, y: 60]]\\ntextLine[0](Skill Name)\\n=====End detect=====\\n'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("ENTROPIA_RAPIDOCR_EXECUTABLE", exe)
	t.Setenv("ENTROPIA_RAPIDOCR_MODELS", dir)
	report := &skillDiagnostic{OCRTiming: &skillOCRTiming{}}
	ctx := context.WithValue(context.Background(), skillDiagnosticKey{}, report)
	// ============================================================================
	// ACT
	// ============================================================================
	_, _, err := runRapidSkillOCR(ctx, image.NewRGBA(image.Rect(0, 0, 200, 200)))
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || len(report.OCRTiming.Processes) != 1 || report.OCRTiming.Processes[0].EncodeMs <= 0 || report.OCRTiming.Processes[0].ProcessMs <= 0 {
		t.Fatalf("err=%v timing=%+v", err, report.OCRTiming)
	}
}

func TestRapidOCRCoordinatesAndText(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	output := "TextBox[0](+padding)[score(0.8),[x: 20, y: 40], [x: 60, y: 40], [x: 60, y: 60], [x: 20, y: 60]]\ntextLine[0](Skill Name)\n=====End detect=====\n"
	// ============================================================================
	// ACT
	// ============================================================================
	lines, err := parseRapidSkillOutput(output)
	_, malformed := parseRapidSkillOutput(strings.Replace(output, "textLine[0]", "textLine[1]", 1))
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || len(lines) != 1 || lines[0].text != "Skill Name" || lines[0].bounds != (skillRect{20, 40, 60, 60}) || malformed == nil {
		t.Fatalf("lines=%+v err=%v malformed=%v", lines, err, malformed)
	}
}

func TestNumericOCRUsesRapidWithoutTesseractFallback(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if runtime.GOOS == "windows" {
		t.Skip("shell fixture requires Unix")
	}
	dir := t.TempDir()
	for _, name := range []string{"ch_PP-OCRv4_det_infer.onnx", "ch_ppocr_mobile_v2.0_cls_infer.onnx", "ch_PP-OCRv4_rec_infer.onnx", "ppocr_keys_v1.txt"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("fixture"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	exe := filepath.Join(dir, "rapid")
	if err := os.WriteFile(exe, []byte("#!/bin/sh\nprintf 'TextBox[0](+padding)[score(0.8),[x: 20, y: 40], [x: 60, y: 40], [x: 60, y: 60], [x: 20, y: 60]]\\ntextLine[0](3,445.59)\\n=====End detect=====\\n'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("ENTROPIA_RAPIDOCR_EXECUTABLE", exe)
	t.Setenv("ENTROPIA_RAPIDOCR_MODELS", dir)
	t.Setenv("ENTROPIA_TESSERACT_EXECUTABLE", filepath.Join(dir, "missing"))
	// ============================================================================
	// ACT
	// ============================================================================
	value, err := recognizeSkillImage(context.Background(), image.NewRGBA(image.Rect(0, 0, 40, 20)), true)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || value != "3,445.59" {
		t.Fatalf("value=%q err=%v", value, err)
	}
}

func TestOverlappingNumericOCRFallsBack(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if runtime.GOOS == "windows" {
		t.Skip("shell fixture requires Unix")
	}
	dir := t.TempDir()
	for _, name := range []string{"ch_PP-OCRv4_det_infer.onnx", "ch_ppocr_mobile_v2.0_cls_infer.onnx", "ch_PP-OCRv4_rec_infer.onnx", "ppocr_keys_v1.txt"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("fixture"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	rapid := filepath.Join(dir, "rapid")
	script := "#!/bin/sh\nprintf 'TextBox[0] [x: 94, y: 19], [x: 163, y: 19], [x: 163, y: 75], [x: 94, y: 75]\\ntextLine[0](95)\\nTextBox[1] [x: 145, y: 19], [x: 236, y: 19], [x: 236, y: 75], [x: 145, y: 75]\\ntextLine[1](5.19)\\n=====End detect=====\\n'\n"
	if err := os.WriteFile(rapid, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "tesseract"), []byte("#!/bin/sh\nprintf '95.19\\n'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("ENTROPIA_RAPIDOCR_EXECUTABLE", rapid)
	t.Setenv("ENTROPIA_RAPIDOCR_MODELS", dir)
	t.Setenv("PATH", dir)
	// ============================================================================
	// ACT
	// ============================================================================
	value, err := recognizeSkillImage(context.Background(), image.NewRGBA(image.Rect(0, 0, 60, 20)), true)
	img := image.NewRGBA(image.Rect(0, 0, 60, 20))
	report := &skillScanDiagnostic{}
	readings, _ := readSkillPointsAttempts(context.Background(), report, func() (string, error) {
		return recognizeSkillImageRapid(context.Background(), img, true)
	})
	scanValue, scanErr := resolveSkillPoints(readings, func() (string, error) {
		return tesseractSkillText(context.Background(), img, true)
	})
	if writeErr := os.WriteFile(filepath.Join(dir, "tesseract"), []byte("#!/bin/sh\nexit 1\n"), 0700); writeErr != nil {
		t.Fatal(writeErr)
	}
	_, fallbackErr := recognizeSkillImage(context.Background(), image.NewRGBA(image.Rect(0, 0, 60, 20)), true)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || value != "95.19" || scanErr != nil || scanValue != "95.19" || fallbackErr == nil || !strings.Contains(report.OCR, "overlapping") {
		t.Fatalf("value=%q err=%v scan=%q scan error=%v fallback error=%v diagnostics=%q", value, err, scanValue, scanErr, fallbackErr, report.OCR)
	}
}

func TestRapidNumericConfidence(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	good := "textLine[0](1/ 14)\ntextScores[0]{0.99,0.95,0.4,0.98,0.99}\n"
	bad := "textLine[0](95)\ntextScores[0]{0.99,0.3}\n"
	// ============================================================================
	// ACT
	// ============================================================================
	accepted, rejected := rapidSkillNumericConfidence(good), rapidSkillNumericConfidence(bad)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !accepted || rejected {
		t.Fatalf("accepted=%v rejected=%v", accepted, rejected)
	}
}
