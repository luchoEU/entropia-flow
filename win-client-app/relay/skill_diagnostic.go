package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"golang.org/x/image/font"
	"golang.org/x/image/font/basicfont"
	"golang.org/x/image/math/fixed"
)

type skillDiagnosticKey struct{}
type skillOCRProcessTiming struct {
	Engine                string   `json:"engine"`
	EncodeMs              float64  `json:"encodeMs,omitempty"`
	ProcessMs             float64  `json:"processMs,omitempty"`
	ModelLoadMs           *float64 `json:"modelLoadMs"`
	RecognitionMs         *float64 `json:"recognitionMs"`
	DetectionMs           *float64 `json:"detectionMs"`
	TextRecognitionMs     *float64 `json:"textRecognitionMs"`
	NativeDetector        bool     `json:"nativeDetector,omitempty"`
	NativeDetectorMs      *float64 `json:"nativeDetectorMs"`
	NativeDetectorInputMs *float64 `json:"nativeDetectorInputMs"`
}
type skillOCRTiming struct {
	ResizeMs         float64                 `json:"resizeMs,omitempty"`
	FallbackResizeMs float64                 `json:"fallbackResizeMs,omitempty"`
	Processes        []skillOCRProcessTiming `json:"processes,omitempty"`
}

func skillOCRTimingParts(timing *skillOCRTiming) map[string]float64 {
	parts := map[string]float64{"ocrWorkerCalls": 0, "ocrCommandCalls": 0, "ocrWorkerFallbacks": 0, "ocrTesseractCalls": 0, "ocrEncodeMs": 0, "ocrProcessMs": 0}
	if timing == nil {
		return parts
	}
	for _, process := range timing.Processes {
		switch process.Engine {
		case "rapidocr-worker":
			parts["ocrWorkerCalls"]++
		case "rapidocr":
			parts["ocrCommandCalls"]++
		case "rapidocr-command-after-worker":
			parts["ocrCommandCalls"]++
			parts["ocrWorkerFallbacks"]++
		case "tesseract":
			parts["ocrTesseractCalls"]++
		}
		parts["ocrEncodeMs"] += process.EncodeMs
		parts["ocrProcessMs"] += process.ProcessMs
		if process.NativeDetector {
			parts["ocrNativeDetectorCalls"]++
		}
		if process.NativeDetectorMs != nil {
			parts["ocrNativeDetectorMs"] += *process.NativeDetectorMs
		}
		if process.NativeDetectorInputMs != nil {
			parts["ocrNativeDetectorInputMs"] += *process.NativeDetectorInputMs
		}
		if process.ModelLoadMs != nil {
			parts["ocrModelLoadMs"] += *process.ModelLoadMs
		}
		if process.RecognitionMs != nil {
			parts["ocrRecognitionMs"] += *process.RecognitionMs
		}
		if process.DetectionMs != nil {
			parts["ocrDetectionMs"] += *process.DetectionMs
		}
		if process.TextRecognitionMs != nil {
			parts["ocrTextRecognitionMs"] += *process.TextRecognitionMs
		}
	}
	return parts
}

type skillDiagnostic struct {
	Window            skillWindow
	OCR               string
	OCRScale          int
	Lines             []skillOCRLine
	Outcome           string
	Fallback          string
	Preview           *skillCalibrationPreview
	OCRTiming         *skillOCRTiming
	PanelCapture      image.Image
	PanelClick        *skillPoint
	SelectionCapture  image.Image
	SelectionClick    *skillPoint
	SelectionExpected string
	SelectionObserved string
	SelectionOCR      []string
	PanelAttempts     []skillDetectionClickDiagnostic
}

type skillDetectionClickDiagnostic struct {
	Target           skillPoint   `json:"target"`
	ReceivingWindow  uintptr      `json:"receivingWindow"`
	ForegroundBefore *skillWindow `json:"foregroundBefore,omitempty"`
	ForegroundAfter  *skillWindow `json:"foregroundAfter,omitempty"`
	Error            string       `json:"error,omitempty"`
}

func skillDiagnosticFromContext(ctx context.Context) *skillDiagnostic {
	report, _ := ctx.Value(skillDiagnosticKey{}).(*skillDiagnostic)
	return report
}

var skillDiagnosticMu sync.Mutex

// annotateSkillDetection renders the same labeled regions previously displayed
// in the scanner, directly from the validated detection preview.
func annotateSkillDetection(preview skillCalibrationPreview) (image.Image, error) {
	const prefix = "data:image/png;base64,"
	if !strings.HasPrefix(preview.Image, prefix) || len(preview.Image) > 4_000_000 || preview.Width <= 0 || preview.Height <= 0 || preview.Width > 1200 || preview.Height > 4096 {
		return nil, fmt.Errorf("invalid diagnostic preview")
	}
	data, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(preview.Image, prefix))
	if err != nil {
		return nil, err
	}
	source, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	if source.Bounds().Dx() != preview.Width || source.Bounds().Dy() != preview.Height {
		return nil, fmt.Errorf("preview size mismatch")
	}
	out := image.NewRGBA(image.Rect(0, 0, preview.Width, preview.Height))
	draw.Draw(out, out.Bounds(), source, source.Bounds().Min, draw.Src)
	yellow := image.NewUniform(color.RGBA{255, 219, 54, 255})
	for _, region := range preview.Regions {
		if region.Label == "" || region.Left < 0 || region.Top < 0 || region.Right > preview.Width || region.Bottom > preview.Height || region.Right <= region.Left || region.Bottom <= region.Top {
			return nil, fmt.Errorf("invalid diagnostic region")
		}
		r := image.Rect(region.Left, region.Top, region.Right, region.Bottom)
		for width := 0; width < 2; width++ {
			draw.Draw(out, image.Rect(r.Min.X, r.Min.Y+width, r.Max.X, r.Min.Y+width+1), yellow, image.Point{}, draw.Src)
			draw.Draw(out, image.Rect(r.Min.X, r.Max.Y-1-width, r.Max.X, r.Max.Y-width), yellow, image.Point{}, draw.Src)
			draw.Draw(out, image.Rect(r.Min.X+width, r.Min.Y, r.Min.X+width+1, r.Max.Y), yellow, image.Point{}, draw.Src)
			draw.Draw(out, image.Rect(r.Max.X-1-width, r.Min.Y, r.Max.X-width, r.Max.Y), yellow, image.Point{}, draw.Src)
		}
		x := min(region.Left+2, max(0, preview.Width-len(region.Label)*7))
		baseline := max(12, region.Top-3)
		background := image.Rect(x, baseline-11, min(preview.Width, x+len(region.Label)*7), baseline+2)
		draw.Draw(out, background, image.NewUniform(color.RGBA{0, 0, 0, 220}), image.Point{}, draw.Over)
		d := font.Drawer{Dst: out, Src: image.White, Face: basicfont.Face7x13, Dot: fixed.P(x, baseline)}
		d.DrawString(region.Label)
	}
	return out, nil
}

// Only fixed, application-owned diagnostic files are replaced; other user
// documents are never removed. Every automatic detection records a diagnostic.
func skillDiagnosticRoot(documents string) string {
	if root := os.Getenv("ENTROPIA_FLOW_DIAGNOSTICS_DIR"); root != "" {
		return root
	}
	return filepath.Join(documents, "Entropia Flow", "diagnostics")
}

func saveSkillDiagnostic(documents string, img image.Image, report skillDiagnostic) (string, error) {
	skillDiagnosticMu.Lock()
	defer skillDiagnosticMu.Unlock()
	dir := filepath.Join(skillDiagnosticRoot(documents), "skill-calibration")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	imagePath := filepath.Join(dir, "game-window.png")
	reportPath := filepath.Join(dir, "detection.json")
	ocrPath := filepath.Join(dir, "ocr.tsv")
	annotatedPath := filepath.Join(dir, "annotated-detection.png")
	panelPath := filepath.Join(dir, "after-panel-click.png")
	selectionPath := filepath.Join(dir, "after-selection-click.png")
	for _, path := range []string{imagePath, reportPath, ocrPath, annotatedPath, panelPath, selectionPath} {
		if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
			return "", err
		}
	}
	if report.SelectionCapture != nil {
		f, err := os.OpenFile(selectionPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return "", err
		}
		err = png.Encode(f, report.SelectionCapture)
		closeErr := f.Close()
		if err != nil {
			return "", err
		}
		if closeErr != nil {
			return "", closeErr
		}
	}
	if img != nil {
		f, err := os.OpenFile(imagePath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return "", err
		}
		err = png.Encode(f, img)
		closeErr := f.Close()
		if err != nil {
			return "", err
		}
		if closeErr != nil {
			return "", closeErr
		}
	}
	if report.PanelCapture != nil {
		f, err := os.OpenFile(panelPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return "", err
		}
		err = png.Encode(f, report.PanelCapture)
		closeErr := f.Close()
		if err != nil {
			return "", err
		}
		if closeErr != nil {
			return "", closeErr
		}
	}
	if report.Preview != nil {
		annotated, err := annotateSkillDetection(*report.Preview)
		if err != nil {
			return "", err
		}
		f, err := os.OpenFile(annotatedPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return "", err
		}
		err = png.Encode(f, annotated)
		closeErr := f.Close()
		if err != nil {
			return "", err
		}
		if closeErr != nil {
			return "", closeErr
		}
	}
	type line struct {
		Text   string    `json:"text"`
		Bounds skillRect `json:"bounds"`
	}
	type candidate struct {
		Text     string    `json:"text"`
		Bounds   skillRect `json:"bounds"`
		Decision string    `json:"decision"`
	}
	lines := make([]line, 0, len(report.Lines))
	candidates := []candidate{}
	for _, l := range report.Lines {
		lines = append(lines, line{l.text, l.bounds})
		normalized := strings.ToLower(strings.Join(strings.Fields(l.text), " "))
		if strings.Contains(normalized, "skill") || strings.Contains(normalized, "name") {
			decision := "Rejected: text does not match the skill name header."
			if skillNameHeaderText(l.text) {
				decision = "Candidate: header text matches; uniqueness and nearby points evidence are required."
			}
			candidates = append(candidates, candidate{l.text, l.bounds, decision})
		}
	}
	data, err := json.MarshalIndent(struct {
		Window            skillWindow                     `json:"window"`
		Outcome           string                          `json:"outcome"`
		OCRScale          int                             `json:"ocrScale"`
		OCRLines          []line                          `json:"ocrLines"`
		HeaderCandidates  []candidate                     `json:"headerCandidates"`
		Fallback          string                          `json:"fallback,omitempty"`
		OCRTiming         *skillOCRTiming                 `json:"ocrTiming,omitempty"`
		PanelClick        *skillPoint                     `json:"panelClick,omitempty"`
		SelectionClick    *skillPoint                     `json:"selectionClick,omitempty"`
		SelectionExpected string                          `json:"selectionExpected,omitempty"`
		SelectionObserved string                          `json:"selectionObserved,omitempty"`
		SelectionOCR      []string                        `json:"selectionOCR,omitempty"`
		PanelAttempts     []skillDetectionClickDiagnostic `json:"panelAttempts,omitempty"`
	}{report.Window, report.Outcome, report.OCRScale, lines, candidates, report.Fallback, report.OCRTiming, report.PanelClick, report.SelectionClick, report.SelectionExpected, report.SelectionObserved, report.SelectionOCR, report.PanelAttempts}, "", "  ")
	if err != nil {
		return "", err
	}
	if err := os.WriteFile(reportPath, data, 0600); err != nil {
		return "", err
	}
	if err := os.WriteFile(ocrPath, []byte(report.OCR), 0600); err != nil {
		return "", err
	}
	return dir, nil
}

func persistSkillDiagnostic(img image.Image, report skillDiagnostic) string {
	documents, err := getMyDocumentsFolder()
	if err != nil {
		return fmt.Sprintf("Diagnostic could not be saved: %v", err)
	}
	path, err := saveSkillDiagnostic(documents, img, report)
	if err != nil {
		return fmt.Sprintf("Diagnostic could not be saved: %v", err)
	}
	return "Diagnostic saved at " + path
}

type skillSelectionAttempt struct {
	Position         skillPoint `json:"position"`
	ReceivingWindow  uintptr    `json:"receivingWindow,omitempty"`
	ForegroundBefore uintptr    `json:"foregroundBefore,omitempty"`
	ForegroundAfter  uintptr    `json:"foregroundAfter,omitempty"`
}

type skillScanDiagnostic struct {
	Outcome            string                  `json:"outcome"`
	Stage              string                  `json:"stage,omitempty"`
	Page               int                     `json:"page,omitempty"`
	Row                int                     `json:"row,omitempty"`
	Region             skillRect               `json:"region,omitempty"`
	FailureFrameRegion *skillRect              `json:"failureFrameRegion,omitempty"`
	OCR                string                  `json:"ocr,omitempty"`
	ClickPosition      *skillPoint             `json:"clickPosition,omitempty"`
	SafetyReference    *skillRect              `json:"safetyReference,omitempty"`
	SafetyCrop         *skillRect              `json:"safetyCrop,omitempty"`
	SafetyAnchor       *skillRect              `json:"safetyAnchor,omitempty"`
	SafetyObserved     *skillRect              `json:"safetyObserved,omitempty"`
	SafetyError        string                  `json:"safetyError,omitempty"`
	PanelSearchError   string                  `json:"panelSearchError,omitempty"`
	ReceivingWindow    uintptr                 `json:"receivingWindow,omitempty"`
	SelectionAttempts  []skillSelectionAttempt `json:"selectionAttempts,omitempty"`
	ExtractionAttempts []skillSelectionAttempt `json:"extractionAttempts,omitempty"`
	CaptureErrors      map[string]string       `json:"captureErrors,omitempty"`
	image              image.Image
	failureFrame       image.Image
	safetyImage        image.Image
	panelSearchImage   image.Image
	processed          image.Image
	afterRow           image.Image
	afterExtract       image.Image
	afterExtractions   []image.Image
}

func saveSkillScanDiagnostic(documents string, img, processed image.Image, report skillScanDiagnostic) (string, error) {
	skillDiagnosticMu.Lock()
	defer skillDiagnosticMu.Unlock()
	dir := filepath.Join(skillDiagnosticRoot(documents), "skill-scan")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	items := []struct {
		name string
		img  image.Image
	}{{"read.png", img}, {"failure-frame.png", report.failureFrame}, {"safety.png", report.safetyImage}, {"panel-search.png", report.panelSearchImage}, {"ocr-input.png", processed}, {"after-row.png", report.afterRow}, {"after-extract.png", report.afterExtract}}
	for i := 0; i < 2; i++ {
		var capture image.Image
		if i < len(report.afterExtractions) {
			capture = report.afterExtractions[i]
		}
		items = append(items, struct {
			name string
			img  image.Image
		}{fmt.Sprintf("after-extract-%d.png", i+1), capture})
	}
	for _, item := range items {
		path := filepath.Join(dir, item.name)
		if item.img == nil {
			if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
				return "", err
			}
			continue
		}
		file, err := os.Create(path)
		if err != nil {
			return "", err
		}
		encodeErr := png.Encode(file, item.img)
		closeErr := file.Close()
		if encodeErr != nil {
			return "", encodeErr
		}
		if closeErr != nil {
			return "", closeErr
		}
	}
	data, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		return "", err
	}
	if err := os.WriteFile(filepath.Join(dir, "scan.json"), data, 0600); err != nil {
		return "", err
	}
	return dir, nil
}

func persistSkillScanDiagnostic(report skillScanDiagnostic) string {
	documents, err := getMyDocumentsFolder()
	if err == nil {
		var path string
		path, err = saveSkillScanDiagnostic(documents, report.image, report.processed, report)
		if err == nil {
			return "Scan diagnostic saved at " + path
		}
	}
	return fmt.Sprintf("Scan diagnostic could not be saved: %v", err)
}
