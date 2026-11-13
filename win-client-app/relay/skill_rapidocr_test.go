package main

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestSkillImageEncodingPreservesPixels(t *testing.T) {
	// ARRANGE
	source := image.NewNRGBA(image.Rect(0, 0, 2, 1))
	source.SetNRGBA(0, 0, color.NRGBA{R: 200, G: 100, B: 50, A: 128})
	source.SetNRGBA(1, 0, color.NRGBA{R: 10, G: 20, B: 30, A: 255})
	var encoded bytes.Buffer
	// ACT
	err := encodeSkillImage(&encoded, source)
	decoded, decodeErr := png.Decode(&encoded)
	// ASSERT
	if err != nil || decodeErr != nil || decoded.Bounds() != source.Bounds() {
		t.Fatalf("encode=%v decode=%v", err, decodeErr)
	}
	for x := 0; x < 2; x++ {
		if color.NRGBAModel.Convert(decoded.At(x, 0)) != color.NRGBAModel.Convert(source.At(x, 0)) {
			t.Fatalf("pixel %d changed", x)
		}
	}
}

func TestRapidNumericCropPreservesContentAndBlackPadding(t *testing.T) {
	// ARRANGE
	source := image.NewRGBA(image.Rect(0, 0, 1, 1))
	source.SetRGBA(0, 0, color.RGBA{R: 255, G: 255, B: 255, A: 255})
	// ACT
	result := prepareRapidSkillCrop(source)
	// ASSERT
	if result.Bounds() != image.Rect(0, 0, 36, 36) || color.RGBAModel.Convert(result.At(0, 0)) != (color.RGBA{A: 255}) || color.RGBAModel.Convert(result.At(17, 17)) != (color.RGBA{R: 255, G: 255, B: 255, A: 255}) {
		t.Fatalf("bounds=%v corner=%v center=%v", result.Bounds(), result.At(0, 0), result.At(17, 17))
	}
}

func TestRapidWorkerReusesAndRestartsAfterCancellation(t *testing.T) {
	// ARRANGE
	if runtime.GOOS == "windows" {
		t.Skip("shell fixture requires Unix")
	}
	dir := t.TempDir()
	exe, starts := filepath.Join(dir, "worker"), filepath.Join(dir, "starts")
	script := "#!/bin/sh\necho start >> \"$2\"\nwhile IFS= read -r image; do\ncase \"$image\" in hang) while :; do :; done;; esac\nprintf '@@EFBEGIN\\nTextBox[0](+padding)[score(0.8),[x: 1, y: 2], [x: 5, y: 2], [x: 5, y: 6], [x: 1, y: 6]]\\ntextLine[0](A)\\n=====End detect=====\\n@@EFEND\\n'\ndone\n"
	if err := os.WriteFile(exe, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	w := newRapidWorker(exe, starts)
	defer w.close()
	// ACT
	first, err1 := w.read(context.Background(), "first")
	second, err2 := w.read(context.Background(), "second")
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	_, cancelled := w.read(ctx, "hang")
	cancel()
	third, err3 := w.read(context.Background(), "third")
	count, err := os.ReadFile(starts)
	// ASSERT
	if err != nil || err1 != nil || err2 != nil || err3 != nil || cancelled == nil || first != second || second != third || strings.Count(string(count), "start\n") != 2 {
		t.Fatalf("first=%v second=%v cancelled=%v third=%v starts=%q read=%v", err1, err2, cancelled, err3, count, err)
	}
	if lines, err := parseRapidSkillOutput(third); err != nil || len(lines) != 1 || lines[0].text != "A" {
		t.Fatalf("output=%q lines=%v err=%v", third, lines, err)
	}
}

func TestRapidWorkerPrewarmsAndReusesProcess(t *testing.T) {
	// ARRANGE
	if runtime.GOOS == "windows" {
		t.Skip("shell fixture requires Unix")
	}
	dir := t.TempDir()
	exe, starts := filepath.Join(dir, "worker"), filepath.Join(dir, "starts")
	script := "#!/bin/sh\necho start >> \"$2\"\nwhile IFS= read -r image; do printf '@@EFBEGIN\\n=====End detect=====\\n@@EFEND\\n'; done\n"
	if err := os.WriteFile(exe, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	w := newRapidWorker(exe, starts)
	defer w.close()
	// ACT
	warmErr := w.prewarm(context.Background())
	secondWarmErr := w.prewarm(context.Background())
	_, readErr := w.read(context.Background(), "image")
	count, err := os.ReadFile(starts)
	cancelled, cancel := context.WithCancel(context.Background())
	cancel()
	other := newRapidWorker(exe, starts)
	defer other.close()
	cancelErr := other.prewarm(cancelled)
	// ASSERT
	if warmErr != nil || secondWarmErr != nil || readErr != nil || err != nil || strings.Count(string(count), "start\n") != 1 || cancelErr == nil || other.cmd != nil {
		t.Fatalf("warm=%v second=%v read=%v starts=%q cancelled=%v", warmErr, secondWarmErr, readErr, count, cancelErr)
	}
}

func TestRapidOCRFallsBackWhenWorkerProducesMalformedOutput(t *testing.T) {
	// ARRANGE
	if runtime.GOOS == "windows" {
		t.Skip("shell fixture requires Unix")
	}
	dir := t.TempDir()
	for _, name := range []string{"ch_PP-OCRv4_det_infer.onnx", "ch_ppocr_mobile_v2.0_cls_infer.onnx", "ch_PP-OCRv4_rec_infer.onnx", "ppocr_keys_v1.txt"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("fixture"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	worker, command := filepath.Join(dir, "worker"), filepath.Join(dir, "command")
	if err := os.WriteFile(worker, []byte("#!/bin/sh\nread image\necho attempted > \"$2/used\"\nprintf '@@EFBEGIN\\ninvalid\\n@@EFEND\\n'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(command, []byte("#!/bin/sh\nprintf 'TextBox[0](+padding)[score(0.8),[x: 1, y: 2], [x: 5, y: 2], [x: 5, y: 6], [x: 1, y: 6]]\\ntextLine[0](A)\\n=====End detect=====\\n'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("ENTROPIA_RAPIDOCR_EXECUTABLE", command)
	t.Setenv("ENTROPIA_RAPIDOCR_MODELS", dir)
	t.Setenv("ENTROPIA_RAPIDOCR_WORKER", worker)
	defer sharedRapidWorker(worker, dir).close()
	// ACT
	lines, _, err := runRapidSkillOCR(context.Background(), image.NewRGBA(image.Rect(0, 0, 10, 10)))
	// ASSERT
	_, workerErr := os.Stat(filepath.Join(dir, "used"))
	if err != nil || len(lines) != 1 || lines[0].text != "A" || workerErr != nil {
		t.Fatalf("lines=%v error=%v worker=%v", lines, err, workerErr)
	}
}

func TestRapidWorkerMatchesPackagedCommandOnSavedCapture(t *testing.T) {
	// ARRANGE
	path, worker := os.Getenv("ENTROPIA_SKILL_WORKER_IMAGE"), os.Getenv("ENTROPIA_RAPIDOCR_WORKER")
	if path == "" || worker == "" {
		t.Skip("OCR worker and capture not supplied")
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
	command := os.Getenv("ENTROPIA_RAPIDOCR_EXECUTABLE")
	models := os.Getenv("ENTROPIA_RAPIDOCR_MODELS")
	if command == "" || models == "" {
		t.Fatal("OCR command and models not supplied")
	}
	failedCommand := filepath.Join(t.TempDir(), "fail-command")
	if err := os.WriteFile(failedCommand, []byte("#!/bin/sh\nexit 1\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("ENTROPIA_RAPIDOCR_EXECUTABLE", failedCommand)
	defer sharedRapidWorker(worker, models).close()
	// ACT
	report := &skillDiagnostic{OCRTiming: &skillOCRTiming{}}
	ctx := context.WithValue(context.Background(), skillDiagnosticKey{}, report)
	first, workerOutput, workerErr := runRapidSkillOCR(ctx, img)
	t.Setenv("ENTROPIA_RAPIDOCR_EXECUTABLE", command)
	t.Setenv("ENTROPIA_RAPIDOCR_WORKER", filepath.Join(t.TempDir(), "missing"))
	second, commandOutput, commandErr := runRapidSkillOCR(context.Background(), img)
	// ASSERT
	if workerErr != nil || commandErr != nil || !reflect.DeepEqual(first, second) || rapidSkillNumericConfidence(workerOutput) != rapidSkillNumericConfidence(commandOutput) || len(report.OCRTiming.Processes) != 1 || report.OCRTiming.Processes[0].Engine != "rapidocr-worker" || report.OCRTiming.Processes[0].ModelLoadMs == nil {
		t.Fatalf("worker=%v command=%v first=%v second=%v", workerErr, commandErr, first, second)
	}
}

func TestNativeDetectorMatchesFallbackOnSmallSavedCapture(t *testing.T) {
	// ARRANGE
	imagePath := os.Getenv("ENTROPIA_SMALL_DETECTOR_FIXTURE")
	workerPath := os.Getenv("ENTROPIA_RAPIDOCR_WORKER")
	models := os.Getenv("ENTROPIA_RAPIDOCR_MODELS")
	if imagePath == "" || workerPath == "" || models == "" {
		t.Skip("small native detector fixture not supplied")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	// ACT
	t.Setenv("ENTROPIA_EXPERIMENTAL_ARM_DETECTOR", "0")
	baselineWorker := newRapidWorker(workerPath, models)
	baseline, baselineErr := baselineWorker.read(ctx, imagePath)
	baselineWorker.close()
	t.Setenv("ENTROPIA_EXPERIMENTAL_ARM_DETECTOR", "1")
	nativeWorker := newRapidWorker(workerPath, models)
	native, nativeErr := nativeWorker.read(ctx, imagePath)
	nativeWorker.close()
	baseLines, baseErr := parseRapidSkillOutput(baseline)
	nativeLines, parseErr := parseRapidSkillOutput(native)
	// ASSERT
	if baselineErr != nil || nativeErr != nil || baseErr != nil || parseErr != nil || strings.Contains(baseline, "NativeDetectorUsed(1)") || !strings.Contains(native, "NativeDetectorUsed(1)") || !reflect.DeepEqual(baseLines, nativeLines) {
		t.Fatalf("baseline=%v native=%v parse=%v/%v nativeUsed=%v lines=%d/%d", baselineErr, nativeErr, baseErr, parseErr, strings.Contains(native, "NativeDetectorUsed(1)"), len(baseLines), len(nativeLines))
	}
}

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

func TestRapidOCRSeparateDetectionAndTextTimings(t *testing.T) {
	// ARRANGE
	output := "DetectionTime(12.5ms)\nTextRecognitionTime(3.75ms)\nFullDetectTime(20ms)\n"
	// ACT
	detection, recognition := rapidSkillStageTimings(output)
	missingDetection, missingRecognition := rapidSkillStageTimings("FullDetectTime(20ms)")
	// ASSERT
	if detection == nil || *detection != 12.5 || recognition == nil || *recognition != 3.75 || missingDetection != nil || missingRecognition != nil {
		t.Fatalf("detection=%v recognition=%v missing=%v/%v", detection, recognition, missingDetection, missingRecognition)
	}
}

func TestRapidOCRNativeDetectorTimings(t *testing.T) {
	// ARRANGE
	output := "NativeDetectorTime(12.5ms)\nNativeDetectorInputTime(3.75ms)\n"
	// ACT
	total, input := rapidNativeDetectorTimings(output)
	missingTotal, missingInput := rapidNativeDetectorTimings("DetectionTime(9ms)")
	// ASSERT
	if total == nil || *total != 12.5 || input == nil || *input != 3.75 || missingTotal != nil || missingInput != nil {
		t.Fatalf("total=%v input=%v missing=%v/%v", total, input, missingTotal, missingInput)
	}
}

func TestRapidWorkerModelLoadTiming(t *testing.T) {
	// ARRANGE
	output := "ModelLoadTime(123.456ms)\nFullDetectTime(42ms)\n"
	// ACT
	load := rapidSkillModelLoadTime(output)
	missing := rapidSkillModelLoadTime("FullDetectTime(42ms)")
	// ASSERT
	if load == nil || *load != 123.456 || missing != nil {
		t.Fatalf("load=%v missing=%v", load, missing)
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
