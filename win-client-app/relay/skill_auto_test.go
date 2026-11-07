package main

import (
	"context"
	"image"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestSkillOCRWorksWithoutTesseractConfigFiles(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if runtime.GOOS == "windows" {
		t.Skip("isolated TESSDATA_PREFIX test requires the non-Windows adapter")
	}
	if _, err := exec.LookPath("tesseract"); err != nil {
		t.Skip("Tesseract not installed")
	}
	data, err := os.ReadFile(filepath.Join("tessdata", "eng.traineddata"))
	if os.IsNotExist(err) {
		t.Skip("English OCR data unavailable")
	}
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "eng.traineddata"), data, 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("TESSDATA_PREFIX", dir)
	// ============================================================================
	// ACT
	// ============================================================================
	_, err = autoSkillOCR(context.Background(), image.NewRGBA(image.Rect(0, 0, 100, 50)), skillPoint{})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatalf("coordinate OCR needs no external tsv config: %v", err)
	}
}

func TestSkillOCRSmallReferenceHeader(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_SMALL_REFERENCE_IMAGE")
	if path == "" {
		t.Skip("small reference screenshot not supplied")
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
	report := &skillDiagnostic{}
	ctx := context.WithValue(context.Background(), skillDiagnosticKey{}, report)
	// ============================================================================
	// ACT
	// ============================================================================
	lines, err := autoSkillOCR(ctx, img, skillPoint{X: 135, Y: 20})
	match, matchErr := uniqueSkillOCRLine(lines, func(s string) bool { return s == "skill name" }, "skill name")
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || matchErr != nil || report.OCRScale != 2 || match.bounds.Left < 135 || match.bounds.Top < 20 {
		t.Fatalf("small header not detected in screen coordinates: %+v, %v, %v, scale %d", match, err, matchErr, report.OCRScale)
	}
}

func TestSkillAutomaticCalibrationReference(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_REFERENCE_IMAGE")
	if path == "" {
		t.Skip("reference game screenshot not supplied")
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
	b := img.Bounds()
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, b.Dx(), b.Dy()}}
	mouse := &fakeSkillMouse{window: window}
	// ============================================================================
	// ACT
	// ============================================================================
	cal, preview, err := detectAutomaticSkillCalibration(context.Background(), img, window, mouse)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if cal.RowCount < 1 || len(preview.Regions) != 12 || cal.Input.Forbidden.contains(cal.Input.Increment) || cal.Input.Forbidden.contains(cal.Input.Extract) {
		t.Fatalf("invalid detected calibration: %+v", cal)
	}
}

func TestSkillCalibrationPreviewScalesPhysicalCoordinates(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img := image.NewRGBA(image.Rect(0, 0, 2400, 1200))
	region := skillPreviewRegion{Label: "Grid", Left: 200, Top: 100, Right: 600, Bottom: 500}
	// ============================================================================
	// ACT
	// ============================================================================
	preview, err := makeSkillCalibrationPreview(img, skillPoint{100, 50}, []skillPreviewRegion{region})
	_, outside := makeSkillCalibrationPreview(img, skillPoint{100, 50}, []skillPreviewRegion{{Label: "bad", Left: 1, Top: 1, Right: 2, Bottom: 2}})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || preview.Width != 1200 || preview.Height != 600 || !strings.HasPrefix(preview.Image, "data:image/png;base64,") {
		t.Fatalf("invalid preview: %+v, %v", preview, err)
	}
	if preview.Regions[0] != (skillPreviewRegion{Label: "Grid", Left: 50, Top: 25, Right: 250, Bottom: 225}) {
		t.Fatalf("invalid region: %+v", preview.Regions[0])
	}
	if outside == nil {
		t.Fatal("out of bounds region accepted")
	}
}

func TestSkillCalibrationSavedWindowsCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path, ocrPath := os.Getenv("ENTROPIA_SKILL_REFERENCE_IMAGE"), os.Getenv("ENTROPIA_SKILL_OCR_REFERENCE")
	if path == "" || ocrPath == "" {
		t.Skip("saved screenshot and OCR not supplied")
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
	tsv, err := os.ReadFile(ocrPath)
	if err != nil {
		t.Fatal(err)
	}
	lines, err := parseSkillOCRLines(string(tsv), skillPoint{})
	if err != nil {
		t.Fatal(err)
	}
	for i := range lines {
		r := &lines[i].bounds
		*r = skillRect{r.Left / 2, r.Top / 2, (r.Right + 1) / 2, (r.Bottom + 1) / 2}
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	// ============================================================================
	// ACT
	// ============================================================================
	cal, preview, err := detectSkillCalibrationFromLines(context.Background(), img, window, &fakeSkillMouse{window: window}, lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if !cal.Name.contains(skillPoint{X: 90, Y: 210}) || !shiftSkillRect(cal.Name, cal.RowHeight).contains(skillPoint{X: 90, Y: 264}) {
		t.Fatalf("missing first row or Agility: %+v", cal)
	}
	if cal.RowCount < 7 || len(preview.Regions) != 12 || cal.Input.Forbidden.contains(cal.Input.Increment) || cal.Input.Forbidden.contains(cal.Input.Extract) {
		t.Fatalf("invalid calibration: %+v", cal)
	}
	annotated, err := annotateSkillDetection(preview)
	if err != nil || annotated.Bounds().Dx() != preview.Width || annotated.Bounds().Dy() != preview.Height {
		t.Fatalf("annotated reference image: %v", err)
	}
	region := preview.Regions[0]
	red, green, _, _ := annotated.At(region.Left, region.Top).RGBA()
	if red < 0x8000 || green < 0x8000 {
		t.Fatal("annotated reference image is missing the grid outline")
	}

	anchors, err := findSkillCalibrationAnchors(lines)
	if err != nil {
		t.Fatal(err)
	}
	if err := verifySkillCalibration(img, skillPoint{}, lines, anchors, cal); err != nil {
		t.Fatalf("reference verification: %v", err)
	}
	unsafe := cal
	unsafe.Input.Increment = skillPoint{X: cal.Input.Forbidden.Left, Y: cal.Input.Forbidden.Top}
	if err := verifySkillCalibration(img, skillPoint{}, lines, anchors, unsafe); err == nil {
		t.Fatal("unsafe target passed independent verification")
	}
	wrong := cal
	wrong.Input.Extract = skillPoint{X: cal.Input.Extract.X - 100, Y: cal.Input.Extract.Y}
	if err := verifySkillCalibration(img, skillPoint{}, lines, anchors, wrong); err == nil {
		t.Fatal("wrong extraction target passed independent verification")
	}
	missingRows := cal
	missingRows.RowHeight *= 2
	if err := verifySkillCalibration(img, skillPoint{}, lines, anchors, missingRows); err == nil {
		t.Fatal("misaligned rows passed independent verification")
	}

	crop := image.NewRGBA(image.Rect(0, 0, cal.Name.Right-cal.Name.Left, cal.Name.Bottom-cal.Name.Top))
	for y := 0; y < crop.Bounds().Dy(); y++ {
		for x := 0; x < crop.Bounds().Dx(); x++ {
			crop.Set(x, y, img.At(cal.Name.Left+x, cal.Name.Top+y))
		}
	}
	if !skillNameAreaIsBlank(crop) {
		count := 0
		for y := 0; y < crop.Bounds().Dy(); y++ {
			for x := 0; x < crop.Bounds().Dx(); x++ {
				r, g, b, _ := crop.At(x, y).RGBA()
				if r > 0x4000 || g > 0x4000 || b > 0x4000 {
					if count < 8 {
						t.Logf("pixel %d,%d = %d,%d,%d", x, y, r>>8, g>>8, b>>8)
					}
					count++
				}
			}
		}
		t.Fatalf("saved name area not blank: %d bright pixels crop %+v", count, cal.Name)
	}
}
