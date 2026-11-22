package main

import (
	"context"
	"errors"
	"image"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestEnhancedPageReadsExtractReference(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_EXTRACT_PAGE_REFERENCE")
	if path == "" {
		t.Skip("saved Extract Skill page reference not supplied")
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
	// ============================================================================
	// ACT
	// ============================================================================
	value, err := tesseractSkillText(context.Background(), enhanceSkillPage(img), true)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || value != "1/14" {
		t.Fatalf("enhanced page reading = %q, %v", value, err)
	}
}

func TestThresholdedPageReadsDimReference(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if _, err := exec.LookPath(tesseractPath()); err != nil {
		t.Skip("Tesseract is not available")
	}
	path := filepath.Join("testdata", "skill-page-dim.png")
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
	value, err := runSkillTesseract(context.Background(), thresholdSkillPage(img), "7", true, false)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || value != "1/14" {
		t.Fatalf("thresholded page reading = %q, %v", value, err)
	}
}

func TestSingleDigitsReadExtractValueReference(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_EXTRACT_VALUE_REFERENCE")
	if path == "" {
		t.Skip("saved extraction value reference not supplied")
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
	parts, ok := img.(interface {
		SubImage(image.Rectangle) image.Image
	})
	if !ok {
		t.Fatal("reference does not support cropping")
	}
	// ============================================================================
	// ACT
	// ============================================================================
	first, firstErr := tesseractSkillSingleDigit(context.Background(), parts.SubImage(image.Rect(0, 0, 25, 23)))
	second, secondErr := tesseractSkillSingleDigit(context.Background(), parts.SubImage(image.Rect(25, 0, 50, 23)))
	// ============================================================================
	// ASSERT
	// ============================================================================
	if firstErr != nil || secondErr != nil || first+second != "10" {
		t.Fatalf("digit readings = %q, %q; errors: %v, %v", first, second, firstErr, secondErr)
	}
}

func TestOriginalSizeSingleDigitReadsSavedZero(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if _, err := exec.LookPath("tesseract"); err != nil {
		t.Skip("Tesseract is not available")
	}
	f, err := os.Open(filepath.Join("testdata", "skill-extraction-zero.png"))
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
	value, err := tesseractSkillSingleDigit(context.Background(), img)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || value != "0" {
		t.Fatalf("value=%q err=%v", value, err)
	}
}

func TestSkillPageFallbackDoesNotGuess(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	partial := []skillOCRLine{{"Skill Name", skillRect{10, 100, 80, 110}}, {"Points ↓", skillRect{400, 100, 450, 110}}, {"/14", skillRect{400, 60, 430, 70}}}
	calls := 0
	fallback := func(context.Context) ([]skillOCRLine, error) {
		calls++
		return []skillOCRLine{{"1/14", skillRect{390, 60, 430, 70}}}, nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	lines, err := completeSkillPage(context.Background(), partial, fallback)
	conflict := append([]skillOCRLine(nil), partial...)
	conflict[2].text = "/13"
	_, conflictErr := completeSkillPage(context.Background(), conflict, fallback)
	full := append([]skillOCRLine(nil), partial...)
	full[2].text = "2/14"
	before := calls
	same, sameErr := completeSkillPage(context.Background(), full, fallback)
	later, laterErr := completeSkillPage(context.Background(), partial, func(context.Context) ([]skillOCRLine, error) {
		return []skillOCRLine{{"2/14", skillRect{390, 60, 430, 70}}}, nil
	})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || len(lines) != 4 || lines[3].text != "1/14" || conflictErr == nil || sameErr != nil || len(same) != 3 || calls != before || laterErr != nil || len(later) != 4 || later[3].text != "2/14" {
		t.Fatalf("lines=%+v err=%v conflict=%v calls=%d/%d", lines, err, conflictErr, before, calls)
	}
}

func TestTesseractReadsSavedPage(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if _, err := exec.LookPath(tesseractPath()); err != nil {
		t.Skip("Tesseract unavailable")
	}
	f, err := os.Open(filepath.Join("testdata", "skill-page-one.png"))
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
	value, err := tesseractSkillText(context.Background(), img, true)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || value != "1/14" {
		t.Fatalf("value=%q error=%v", value, err)
	}
}

func TestExtractionValueOCRReadsAmbiguousCaptures(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if _, err := exec.LookPath(tesseractPath()); err != nil {
		t.Skip("Tesseract unavailable")
	}
	for _, expected := range []string{"441", "473", "1714"} {
		t.Run(expected, func(t *testing.T) {
			f, err := os.Open(filepath.Join("testdata", "skill-ambiguity-"+expected+".png"))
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
			var value string
			boxes := map[string][]skillRect{
				"441":  {{7, 6, 14, 17}, {37, 6, 45, 17}, {68, 5, 75, 18}},
				"473":  {{7, 6, 14, 17}, {37, 5, 45, 17}, {67, 5, 75, 18}},
				"1714": {{7, 6, 13, 19}, {36, 6, 44, 18}, {67, 6, 74, 19}, {97, 7, 105, 18}},
			}
			for i := 0; i < len(expected); i++ {
				box := boxes[expected][i]
				crop, cropErr := skillVerificationCrop(img, skillPoint{}, skillRect{box.Left - 2, box.Top - 2, box.Right + 2, box.Bottom + 2})
				if cropErr != nil {
					t.Fatal(cropErr)
				}
				digit, digitErr := recognizeSkillDigit(context.Background(), crop)
				if digitErr != nil {
					t.Fatalf("digit %d: %v", i, digitErr)
				}
				value += digit
			}
			// ============================================================================
			// ASSERT
			// ============================================================================
			if err != nil || value != expected {
				t.Fatalf("value=%q, want %q, error=%v", value, expected, err)
			}
		})
	}
}

func TestExtractionDigitOCRReadsWhiteDigitAndRejectsBlank(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if _, err := exec.LookPath(tesseractPath()); err != nil {
		t.Skip("Tesseract unavailable")
	}
	f, err := os.Open(filepath.Join("testdata", "skill-extraction-zero.png"))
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
	value, readErr := recognizeSkillDigit(context.Background(), img)
	_, blankErr := recognizeSkillDigit(context.Background(), image.NewRGBA(image.Rect(0, 0, 12, 16)))
	// ============================================================================
	// ASSERT
	// ============================================================================
	if readErr != nil || value != "0" || blankErr == nil {
		t.Fatalf("white digit=%q error=%v blank=%v", value, readErr, blankErr)
	}
}

func TestExtractionDigitOCRSupportsMixedColors(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if _, err := exec.LookPath(tesseractPath()); err != nil {
		t.Skip("Tesseract unavailable")
	}
	read := func(name string) image.Image {
		f, err := os.Open(filepath.Join("testdata", name))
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
	green := read("skill-ambiguity-441.png")
	greenCrop, err := skillVerificationCrop(green, skillPoint{}, skillRect{5, 4, 16, 19})
	if err != nil {
		t.Fatal(err)
	}
	white := read("skill-extraction-zero.png")
	// ============================================================================
	// ACT
	// ============================================================================
	first, firstErr := recognizeSkillDigit(context.Background(), greenCrop)
	second, secondErr := recognizeSkillDigit(context.Background(), white)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if firstErr != nil || secondErr != nil || first+second != "40" {
		t.Fatalf("mixed digits=%q%q errors=%v/%v", first, second, firstErr, secondErr)
	}
}

func TestTesseractReadsIsolatedDimPreviousPageDigit(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if _, err := exec.LookPath(tesseractPath()); err != nil {
		t.Skip("Tesseract unavailable")
	}
	f, err := os.Open(filepath.Join("testdata", "skill-page-two-dim.png"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	crop, err := skillVerificationCrop(img, skillPoint{}, skillRect{0, 0, 15, 23})
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	value, err := tesseractSkillSingleDigit(context.Background(), crop)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || value != "2" {
		t.Fatalf("value=%q error=%v", value, err)
	}
}

func TestPointsFallbackPrefersUnambiguousRapid(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	calls := 0
	fallback := func() (string, error) { calls++; return "3,645.59", nil }
	// ============================================================================
	// ACT
	// ============================================================================
	preferred, err := resolveSkillPoints([]string{"3,445.59", ""}, fallback)
	fallbackValue, fallbackErr := resolveSkillPoints([]string{"", "?"}, fallback)
	_, ambiguous := resolveSkillPoints([]string{"3,445.59", "3,545.59"}, fallback)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || preferred != "3445.59" || fallbackErr != nil || fallbackValue != "3645.59" || ambiguous == nil || calls != 1 {
		t.Fatalf("preferred=%q err=%v fallback=%q fallbackErr=%v ambiguous=%v calls=%d", preferred, err, fallbackValue, fallbackErr, ambiguous, calls)
	}
}

func TestPageReadFallsBackOnlyWhenRapidIsIncomplete(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img := image.NewRGBA(image.Rect(0, 0, 20, 10))
	calls := 0
	fallback := func(context.Context, image.Image, bool) (string, error) { calls++; return "1/14", nil }
	// ============================================================================
	// ACT
	// ============================================================================
	rapid, rapidErr := readSkillPageWithFallback(context.Background(), img, func(context.Context, image.Image) (string, error) { return "2/14", nil }, fallback)
	usedFallback, fallbackErr := readSkillPageWithFallback(context.Background(), img, func(context.Context, image.Image) (string, error) { return "/14", nil }, fallback)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if rapidErr != nil || rapid != 2 || fallbackErr != nil || usedFallback != 1 || calls != 1 {
		t.Fatalf("rapid=%d/%v fallback=%d/%v calls=%d", rapid, rapidErr, usedFallback, fallbackErr, calls)
	}
}

func TestFallbackReadPrefersRapidAndHonorsCancellation(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img := image.NewRGBA(image.Rect(0, 0, 10, 10))
	calls := 0
	fallback := func(context.Context, image.Image, bool) (string, error) { calls++; return "95.19", nil }
	// ============================================================================
	// ACT
	// ============================================================================
	got, err := acceptSkillFallback(context.Background(), img, true, "", fallback)
	preferred, conflict := acceptSkillFallback(context.Background(), img, true, "93.19", fallback)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	before := calls
	_, cancelErr := acceptSkillFallback(ctx, img, true, "", fallback)
	page, pageErr := acceptSkillFallback(context.Background(), img, true, "/14", func(context.Context, image.Image, bool) (string, error) { return "1/14", nil })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || got != "95.19" || conflict != nil || preferred != "93.19" || !errors.Is(cancelErr, context.Canceled) || calls != before || pageErr != nil || page != "1/14" {
		t.Fatalf("got=%q err=%v preferred=%q conflict=%v canceled=%v", got, err, preferred, conflict, cancelErr)
	}
}

func TestPageFallbackRequiresAgreement(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	partial, fallback := "/14", "1/14"
	// ============================================================================
	// ACT
	// ============================================================================
	page, err := acceptSkillPageFallback(partial, fallback)
	_, conflict := acceptSkillPageFallback("/13", fallback)
	_, missing := acceptSkillPageFallback(partial, "/14")
	preferred, wrongPage := acceptSkillPageFallback("2/14", fallback)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || page != 1 || conflict == nil || missing == nil || wrongPage != nil || preferred != 2 {
		t.Fatalf("page=%d err=%v conflict=%v missing=%v preferred=%d wrong=%v", page, err, conflict, missing, preferred, wrongPage)
	}
}

func TestSkillPageReadingAcceptsVariablePageCounts(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	cases := map[string]bool{"1/1": true, "8/14": true, "1/1001": false, "2/1": false}
	// ============================================================================
	// ACT & ASSERT
	// ============================================================================
	for value, expected := range cases {
		if got := validSkillNumericReading(value); got != expected {
			t.Errorf("validSkillNumericReading(%q) = %t, want %t", value, got, expected)
		}
	}
}

func TestFullDetectionWithSavedFallbackCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_FALLBACK_REFERENCE")
	if path == "" {
		t.Skip("saved fallback capture not supplied")
	}
	requireRapidOCR(t)
	if _, err := exec.LookPath(tesseractPath()); err != nil {
		t.Skip("Tesseract unavailable")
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
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{111, 52, 111 + img.Bounds().Dx(), 52 + img.Bounds().Dy()}}
	report := &skillDiagnostic{}
	ctx := context.WithValue(context.Background(), skillDiagnosticKey{}, report)
	// ============================================================================
	// ACT
	// ============================================================================
	cal, _, err := detectAutomaticSkillCalibration(ctx, img, window, &fakeSkillMouse{window: window})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !strings.Contains(report.Fallback, "page indicator") || !strings.Contains(report.Fallback, "extraction value") || !cal.PageIndicator.contains(skillPoint{X: 1005, Y: 193}) || cal.Input.Increment.X < 1195 || cal.Input.Increment.X > 1208 {
		t.Fatalf("cal=%+v fallback=%q err=%v", cal, report.Fallback, err)
	}
}

func TestSkillFallbackRetriesInvalidPageWithEnhancedImage(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img := image.NewRGBA(image.Rect(0, 0, 51, 28))
	attempts := 0
	read := func(_ context.Context, input image.Image, _ bool) (string, error) {
		attempts++
		if input.Bounds().Dx() == img.Bounds().Dx() {
			return "1/4", nil
		}
		return "1/14", nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := acceptSkillFallback(context.Background(), img, true, "/14", read)
	_, conflict := acceptSkillFallback(context.Background(), img, true, "/13", read)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || result != "1/14" || attempts != 4 || conflict == nil {
		t.Fatalf("result=%q err=%v attempts=%d conflicting=%v", result, err, attempts, conflict)
	}
}

func TestSkillPageFallbackOnLiveMacCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_PAGE_CROP")
	if path == "" {
		t.Skip("live page capture not supplied")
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
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := acceptSkillFallback(context.Background(), img, true, "", tesseractSkillText)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || result != "1/14" {
		t.Fatalf("result=%q err=%v", result, err)
	}
}
