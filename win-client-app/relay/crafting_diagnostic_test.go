package main

import (
	"context"
	"errors"
	"fmt"
	"image"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestCraftingDiagnosticSavesAndPreservesFailure(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	root := t.TempDir()
	t.Setenv("ENTROPIA_FLOW_DIAGNOSTICS_DIR", root)
	report := craftingDiagnostic{Time: time.Now(), Stage: "ocr", Outcome: "failure", Error: "unreadable", Displays: []craftingDiagnosticDisplay{{Bounds: image.Rect(0, 0, 20, 20), OCRSize: image.Pt(20, 20), capture: image.NewRGBA(image.Rect(0, 0, 20, 20)), Attempts: []craftingDiagnosticAttempt{{Engine: "test", Lines: []craftingDiagnosticLine{{Text: "Blueprint", Bounds: skillRect{Left: 1, Top: 1, Right: 10, Bottom: 10}}}}}}}}
	// ============================================================================
	// ACT
	// ============================================================================
	dir, err := saveCraftingDiagnostic("", report)
	report.Outcome, report.Error = "success", ""
	_, nextErr := saveCraftingDiagnostic("", report)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || nextErr != nil {
		t.Fatalf("save: %v / %v", err, nextErr)
	}
	for _, file := range []string{"capture-0.png", "annotated-0.png", "diagnostic.json"} {
		if _, err := os.Stat(filepath.Join(dir, file)); err != nil {
			t.Fatal(err)
		}
	}
	data, err := os.ReadFile(filepath.Join(root, "crafting-scan-failure", "diagnostic.json"))
	if err != nil || !strings.Contains(string(data), "unreadable") {
		t.Fatalf("failure report %s, %v", data, err)
	}
}

func TestCraftingScanReportsOCRErrorsAndCancellation(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	service := &skillService{miningDisplays: func() []image.Rectangle { return []image.Rectangle{image.Rect(0, 0, 10, 10)} }, miningCapture: func(image.Rectangle) (image.Image, error) { return image.NewRGBA(image.Rect(0, 0, 10, 10)), nil }, genericOCR: func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error) {
		return nil, errors.New("OCR unavailable")
	}}
	// ============================================================================
	// ACT
	// ============================================================================
	_, report, err := service.readCraftingScreen(context.Background())
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, cancelled, cancelErr := service.readCraftingScreen(ctx)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || len(report.Displays) != 1 || len(report.Displays[0].Attempts) != 1 || report.Displays[0].Attempts[0].Error != "OCR unavailable" {
		t.Fatalf("report %#v error %v", report, err)
	}
	if cancelErr == nil || cancelled.Outcome != "cancelled" {
		t.Fatalf("cancelled %#v error %v", cancelled, cancelErr)
	}
}

func TestCraftingScanReportsCaptureFailureInsteadOfMissingConstruction(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	service := &skillService{miningDisplays: func() []image.Rectangle { return []image.Rectangle{image.Rect(0, 0, 10, 10)} }, miningCapture: func(image.Rectangle) (image.Image, error) { return nil, errors.New("cannot capture display") }}
	// ============================================================================
	// ACT
	// ============================================================================
	_, report, err := service.readCraftingScreen(context.Background())
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || !strings.Contains(err.Error(), "screen") || !strings.Contains(err.Error(), "permission") || report.Stage != "capture" {
		t.Fatalf("expected actionable capture error, report %#v, error %v", report, err)
	}
}

func TestCraftingScanReportsUnavailableOCR(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	service := &skillService{miningDisplays: func() []image.Rectangle { return []image.Rectangle{image.Rect(0, 0, 10, 10)} }, miningCapture: func(image.Rectangle) (image.Image, error) { return image.NewRGBA(image.Rect(0, 0, 10, 10)), nil }, genericOCR: func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error) {
		return nil, errors.New("OCR unavailable")
	}}
	// ============================================================================
	// ACT
	// ============================================================================
	_, report, err := service.readCraftingScreen(context.Background())
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || !strings.Contains(err.Error(), "OCR unavailable") || report.Stage != "ocr" {
		t.Fatalf("expected OCR error, report %#v, error %v", report, err)
	}
}

func TestCraftingDiagnosticFailureDoesNotDiscardReading(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	reading := craftingScreenReading{Blueprint: "Widget Blueprint"}
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := finishCraftingDiagnostic(reading, craftingDiagnostic{Outcome: "success"}, nil, func(craftingDiagnostic) (string, error) { return "", errors.New("disk unavailable") })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || result.Blueprint != reading.Blueprint || !strings.Contains(result.DiagnosticError, "disk unavailable") {
		t.Fatalf("result %#v, error %v", result, err)
	}
}

func TestCraftingDiagnosticRecordsMultipleDisplays(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	displays := []image.Rectangle{image.Rect(0, 0, 10, 10), image.Rect(10, 0, 20, 10)}
	service := &skillService{
		miningDisplays: func() []image.Rectangle { return displays },
		miningCapture: func(r image.Rectangle) (image.Image, error) {
			if r.Min.X == 0 {
				return nil, errors.New("display unavailable")
			}
			return image.NewRGBA(image.Rect(0, 0, 10, 10)), nil
		},
		genericOCR: func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error) {
			return []skillOCRLine{{text: "CONSTRUCTION"}, {text: "SESSION"}, {text: "RESULTS"}, {text: "Widget Blueprint"}}, nil
		},
	}
	// ============================================================================
	// ACT
	// ============================================================================
	reading, report, err := service.readCraftingScreen(context.Background())
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || reading.Blueprint != "Widget Blueprint" || len(report.Displays) != 2 || report.Displays[0].Error != "display unavailable" || report.Displays[1].Attempts[0].Reading == nil {
		t.Fatalf("reading %#v report %#v error %v", reading, report, err)
	}
}

func TestCraftingDiagnosticKeepsLatestFailureOfEachError(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	root := t.TempDir()
	t.Setenv("ENTROPIA_FLOW_DIAGNOSTICS_DIR", root)
	save := func(outcome, message string) {
		if _, err := saveCraftingDiagnostic("", craftingDiagnostic{Time: time.Now(), Stage: "validation", Outcome: outcome, Error: message}); err != nil {
			t.Fatal(err)
		}
	}
	errorsDir := filepath.Join(root, "crafting-scan-errors")
	// ============================================================================
	// ACT
	// ============================================================================
	save("failure", "ambiguous crafting result")
	save("failure", "construction session is not clearly visible")
	save("success", "")
	save("cancelled", "context canceled")
	kept, err := os.ReadFile(filepath.Join(errorsDir, "ambiguous-crafting-result", "diagnostic.json"))
	for i := 0; i < 12; i++ {
		time.Sleep(5 * time.Millisecond)
		save("failure", fmt.Sprintf("error %d", i))
	}
	entries, listErr := os.ReadDir(errorsDir)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !strings.Contains(string(kept), "ambiguous crafting result") {
		t.Fatalf("earlier error %s, %v", kept, err)
	}
	if listErr != nil || len(entries) != 10 {
		t.Fatalf("kept %d, %v", len(entries), listErr)
	}
	if _, err := os.Stat(filepath.Join(errorsDir, "error-11")); err != nil {
		t.Fatal(err)
	}
}
