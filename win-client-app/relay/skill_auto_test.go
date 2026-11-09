package main

import (
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	xdraw "golang.org/x/image/draw"
)

func TestSkillCalibrationOverlappingReadingsCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	imagePath, jsonPath := os.Getenv("ENTROPIA_SKILL_OVERLAP_IMAGE"), os.Getenv("ENTROPIA_SKILL_OVERLAP_DIAGNOSTIC")
	if imagePath == "" || jsonPath == "" {
		t.Skip("saved diagnostic not supplied")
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
	data, err := os.ReadFile(jsonPath)
	if err != nil {
		t.Fatal(err)
	}
	var diagnostic struct {
		OCRLines []struct {
			Text   string    `json:"text"`
			Bounds skillRect `json:"bounds"`
		} `json:"ocrLines"`
	}
	if err := json.Unmarshal(data, &diagnostic); err != nil {
		t.Fatal(err)
	}
	var lines []skillOCRLine
	for _, line := range diagnostic.OCRLines {
		lines = append(lines, skillOCRLine{text: line.Text, bounds: line.Bounds})
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	// ============================================================================
	// ACT
	// ============================================================================
	cal, _, err := detectSkillCalibrationFromLines(context.Background(), img, window, &fakeSkillMouse{window: window}, lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if !cal.Maximum.contains(skillPoint{X: 1269, Y: 685}) || cal.Input.Increment.X < 1260 || cal.Input.Increment.X > 1278 || cal.Input.Forbidden.contains(cal.Input.Increment) {
		t.Fatalf("incorrect maximum or increment: %+v", cal)
	}
}

func TestSkillOCRRegionsCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_OVERLAP_IMAGE")
	if path == "" {
		t.Skip("saved diagnostic not supplied")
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
	grid, panel, err := findSkillOCRRegions(img, skillPoint{})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range []skillPoint{{20, 220}, {1045, 177}, {1073, 698}, {80, 685}} {
		if !grid.contains(p) {
			t.Fatalf("grid %+v does not contain %+v", grid, p)
		}
	}
	for _, p := range []skillPoint{{1130, 550}, {1270, 685}, {1440, 755}} {
		if !panel.contains(p) {
			t.Fatalf("panel %+v does not contain %+v", panel, p)
		}
	}
	if grid.contains(skillPoint{1400, 300}) || panel.contains(skillPoint{1073, 698}) {
		t.Fatalf("regions include unrelated controls: grid=%+v panel=%+v", grid, panel)
	}
	covered := image.NewRGBA(img.Bounds())
	draw.Draw(covered, covered.Bounds(), img, img.Bounds().Min, draw.Src)
	draw.Draw(covered, image.Rect(1485, 475, 1512, 800), image.Black, image.Point{}, draw.Src)
	if _, _, err := findSkillOCRRegions(covered, skillPoint{}); err == nil {
		t.Fatal("accepted an extraction panel without a visible right border")
	}
	for _, scale := range []int{75, 150} {
		scaled := image.NewRGBA(image.Rect(0, 0, img.Bounds().Dx()*scale/100, img.Bounds().Dy()*scale/100))
		xdraw.NearestNeighbor.Scale(scaled, scaled.Bounds(), img, img.Bounds(), xdraw.Src, nil)
		origin := skillPoint{50, 100}
		g, p, err := findSkillOCRRegions(scaled, origin)
		if err != nil || !g.contains(skillPoint{origin.X + 1073*scale/100, origin.Y + 698*scale/100}) || !p.contains(skillPoint{origin.X + 1440*scale/100, origin.Y + 755*scale/100}) {
			t.Fatalf("scale %d: grid=%+v panel=%+v error=%v", scale, g, p, err)
		}
	}
}

func TestSkillClippedPanelCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_CLIPPED_IMAGE")
	if path == "" {
		t.Skip("clipped capture not supplied")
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
	grid, panel, err := findSkillOCRRegions(img, skillPoint{})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if !grid.contains(skillPoint{1085, 786}) || !panel.contains(skillPoint{1450, 755}) || panel.Right != img.Bounds().Dx() || panel.contains(skillPoint{1085, 786}) {
		t.Fatalf("incorrect regions: grid=%+v panel=%+v", grid, panel)
	}
}

func TestSkillClippedPanelFullDetection(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_CLIPPED_IMAGE")
	if path == "" {
		t.Skip("clipped capture not supplied")
	}
	requireRapidOCR(t)
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	report := &skillDiagnostic{}
	ctx := context.WithValue(context.Background(), skillDiagnosticKey{}, report)
	// ============================================================================
	// ACT
	// ============================================================================
	cal, _, err := detectAutomaticSkillCalibration(ctx, img, window, &fakeSkillMouse{window: window})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatalf("%v; OCR: %+v", err, report.Lines)
	}
	if !cal.Input.Forbidden.contains(skillPoint{1460, 755}) || cal.Input.Forbidden.contains(cal.Input.Increment) || cal.Input.Forbidden.contains(cal.Input.Extract) || cal.Input.Increment.X < 1270 || cal.Input.Increment.X > 1290 {
		t.Fatalf("incorrect controls: %+v", cal.Input)
	}
}

func TestSkillOCRRegionCoordinateMapping(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img := image.NewRGBA(image.Rect(0, 0, 500, 300))
	origin := skillPoint{100, 200}
	grid, panel := skillRect{110, 210, 390, 450}, skillRect{410, 250, 590, 490}
	packed, gridArea, panelArea, err := packSkillOCRRegions(img, origin, grid, panel)
	if err != nil {
		t.Fatal(err)
	}
	lines := []skillOCRLine{{text: "grid", bounds: skillRect{5, 6, 30, 18}}, {text: "panel", bounds: skillRect{7, panelArea.Top + 8, 40, panelArea.Top + 20}}}
	// ============================================================================
	// ACT
	// ============================================================================
	got, err := restoreSkillOCRCoordinates(lines, grid, panel, gridArea, panelArea)
	_, crossing := restoreSkillOCRCoordinates([]skillOCRLine{{text: "bad", bounds: skillRect{0, gridArea.Bottom - 1, 10, panelArea.Top + 1}}}, grid, panel, gridArea, panelArea)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || crossing == nil || packed.Bounds().Dx() != 280 || got[0].bounds != (skillRect{115, 216, 140, 228}) || got[1].bounds != (skillRect{417, 258, 450, 270}) {
		t.Fatalf("unexpected OCR mapping: %+v, error %v, crossing %v", got, err, crossing)
	}
}

func TestSkillLatestCaptureFullDetection(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_OVERLAP_IMAGE")
	if path == "" {
		t.Skip("saved diagnostic not supplied")
	}
	requireRapidOCR(t)
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	// ============================================================================
	// ACT
	// ============================================================================
	report := &skillDiagnostic{}
	ctx := context.WithValue(context.Background(), skillDiagnosticKey{}, report)
	cal, _, err := detectAutomaticSkillCalibration(ctx, img, window, &fakeSkillMouse{window: window})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatalf("%v; OCR lines: %+v", err, report.Lines)
	}
	if cal.Input.Increment.X < 1262 || cal.Input.Increment.X > 1277 || !cal.Maximum.contains(skillPoint{1269, 685}) || !cal.Input.Forbidden.contains(skillPoint{1440, 755}) || cal.Input.Forbidden.contains(cal.Input.Extract) {
		t.Fatalf("wrong controls: increment=%+v maximum=%+v forbidden=%+v extract=%+v", cal.Input.Increment, cal.Maximum, cal.Input.Forbidden, cal.Input.Extract)
	}
}

func TestSkillCalibrationSelectedNameCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	imagePath, jsonPath := os.Getenv("ENTROPIA_SKILL_SELECTED_IMAGE"), os.Getenv("ENTROPIA_SKILL_SELECTED_DIAGNOSTIC")
	if imagePath == "" || jsonPath == "" {
		t.Skip("saved diagnostic not supplied")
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
	data, err := os.ReadFile(jsonPath)
	if err != nil {
		t.Fatal(err)
	}
	var diagnostic struct {
		OCRLines []struct {
			Text   string    `json:"text"`
			Bounds skillRect `json:"bounds"`
		} `json:"ocrLines"`
	}
	if err := json.Unmarshal(data, &diagnostic); err != nil {
		t.Fatal(err)
	}
	var lines []skillOCRLine
	for _, line := range diagnostic.OCRLines {
		lines = append(lines, skillOCRLine{text: line.Text, bounds: line.Bounds})
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	// ============================================================================
	// ACT
	// ============================================================================
	cal, _, err := detectSkillCalibrationFromLines(context.Background(), img, window, &fakeSkillMouse{window: window}, lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if !cal.SelectedName.contains(skillPoint{X: 100, Y: 645}) || cal.SelectedName.contains(skillPoint{X: 100, Y: 670}) {
		t.Fatalf("wrong selected name area: %+v", cal.SelectedName)
	}
	if cal.RowHeight < 50 || cal.RowHeight > 58 || cal.RowCount < 7 || cal.Points.Right >= cal.Scrollbar.Left || cal.Input.Forbidden.contains(cal.Input.Increment) {
		t.Fatalf("incorrect grid or controls: %+v", cal)
	}
	if disabledPath := os.Getenv("ENTROPIA_SKILL_DISABLED_IMAGE"); disabledPath != "" {
		f, err := os.Open(disabledPath)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		disabled, err := png.Decode(f)
		if err != nil {
			t.Fatal(err)
		}
		r := cal.ExtractButton
		crop := image.NewRGBA(image.Rect(0, 0, r.Right-r.Left, r.Bottom-r.Top))
		draw.Draw(crop, crop.Bounds(), disabled, image.Pt(r.Left, r.Top), draw.Src)
		enabled, err := classifySkillButton(crop, cal.EnabledButton)
		if err != nil || enabled {
			t.Fatalf("saved disabled button: enabled=%t err=%v", enabled, err)
		}
	}
}

func TestDetectSelectedSkillNameRejectsAmbiguousDetail(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	anchors := skillCalibrationAnchors{PanelTitle: skillRect{600, 400, 900, 420}}
	grid := skillGridDetection{Grid: skillRect{0, 0, 500, 500}, Name: skillRect{40, 100, 200, 120}}
	panel := skillPanelDetection{Extract: skillPoint{450, 600}}
	lines := []skillOCRLine{{text: "Select the amount of Agility skill", bounds: anchors.PanelTitle}, {text: "Agility", bounds: skillRect{50, 520, 100, 535}}}
	// ============================================================================
	// ACT
	// ============================================================================
	area, err := detectSelectedSkillName(lines, anchors, grid, panel)
	_, ambiguous := detectSelectedSkillName(append(lines, skillOCRLine{text: "Agility", bounds: skillRect{50, 550, 100, 565}}), anchors, grid, panel)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !area.contains(skillPoint{60, 525}) || ambiguous == nil {
		t.Fatalf("area=%+v err=%v ambiguous=%v", area, err, ambiguous)
	}
}

func TestSkillOCRReportsMissingRapidRuntime(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	dir := t.TempDir()
	t.Setenv("ENTROPIA_RAPIDOCR_EXECUTABLE", filepath.Join(dir, "missing"))
	t.Setenv("ENTROPIA_RAPIDOCR_MODELS", dir)
	t.Setenv("TESSDATA_PREFIX", dir)
	// ============================================================================
	// ACT
	// ============================================================================
	_, err := autoSkillOCR(context.Background(), image.NewRGBA(image.Rect(0, 0, 100, 50)), skillPoint{})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || !strings.Contains(err.Error(), "RapidOCR") {
		t.Fatalf("expected a clear RapidOCR error: %v", err)
	}
}

func TestRapidPageRetryUsesOnlyTheHeaderArea(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	window := skillRect{0, 0, 1512, 846}
	header := skillRect{29, 160, 92, 173}
	points := skillRect{1045, 159, 1078, 174}
	// ============================================================================
	// ACT
	// ============================================================================
	region := rapidSkillPageRetryRegion(window, header, points)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !region.containsRect(skillRect{1032, 114, 1066, 127}) || region.Bottom > header.Top || !window.containsRect(region) {
		t.Fatalf("region=%+v", region)
	}
}

func requireRapidOCR(t *testing.T) {
	t.Helper()
	exe, models, err := rapidSkillPaths()
	if err != nil {
		t.Skip("RapidOCR unavailable")
	}
	if _, err := os.Stat(exe); err != nil {
		t.Skip("RapidOCR executable unavailable")
	}
	if _, err := os.Stat(filepath.Join(models, "ch_PP-OCRv4_rec_infer.onnx")); err != nil {
		t.Skip("RapidOCR models unavailable")
	}
}

func TestSkillPointsOCRReadsSmallOne(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	requireRapidOCR(t)
	f, err := os.Open(filepath.Join("testdata", "skill-points-one.png"))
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
	text, err := recognizeSkillImage(context.Background(), img, true)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || text != "1" {
		t.Fatalf("small points OCR = %q, error %v", text, err)
	}
}

func TestSkillPointsOCRRejectsUncertainSavedDecimal(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	requireRapidOCR(t)
	f, err := os.Open(filepath.Join("testdata", "skill-points-agility.png"))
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
	var readings []string
	for range 2 {
		value, err := recognizeSkillImage(context.Background(), img, true)
		if err != nil {
			t.Fatal(err)
		}
		readings = append(readings, value)
	}
	value, consensusErr := skillPointsConsensus(readings)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if consensusErr == nil && value != "95.19" {
		t.Fatalf("accepted incorrect value %q from %q", value, readings)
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

func TestSkillRapidSavedCaptureReads(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_RAPID_REFERENCE")
	if path == "" {
		t.Skip("RapidOCR saved capture not supplied")
	}
	requireRapidOCR(t)
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	cal, _, err := detectAutomaticSkillCalibration(context.Background(), img, window, &fakeSkillMouse{window: window})
	if err != nil {
		t.Fatal(err)
	}
	crop := func(r skillRect) image.Image {
		return img.(interface {
			SubImage(image.Rectangle) image.Image
		}).SubImage(image.Rect(r.Left, r.Top, r.Right, r.Bottom))
	}
	// ============================================================================
	// ACT
	// ============================================================================
	page, pageErr := readSkillPage(context.Background(), crop(cal.PageIndicator), func(ctx context.Context, input image.Image) (string, error) {
		return recognizeSkillImage(ctx, input, true)
	})
	maximum, maxErr := recognizeSkillImage(context.Background(), crop(cal.Maximum), true)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if pageErr != nil || page != 1 || maxErr != nil || maximum != "001" || cal.Input.Increment.X < 1269 || cal.Input.Increment.X > 1280 {
		t.Fatalf("page=%d %v maximum=%q %v increment=%+v", page, pageErr, maximum, maxErr, cal.Input.Increment)
	}
	for i, want := range []string{"1", "95.19", "5,957.51", "3,445.21", "2,236.04"} {
		value, err := recognizeSkillImage(context.Background(), crop(shiftSkillRect(cal.Points, i*cal.RowHeight)), true)
		if err != nil || value != want {
			t.Fatalf("row %d = %q, %v; want %q", i+1, value, err, want)
		}
	}
}

func TestCurrentIncrementOnSavedCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_CURRENT_IMAGE")
	if path == "" {
		t.Skip("saved capture not supplied")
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
	data, err := os.ReadFile(os.Getenv("ENTROPIA_SKILL_CURRENT_DIAGNOSTIC"))
	if err != nil {
		t.Fatal(err)
	}
	var diagnostic struct {
		OCRLines []struct {
			Text   string    `json:"text"`
			Bounds skillRect `json:"bounds"`
		} `json:"ocrLines"`
	}
	if err := json.Unmarshal(data, &diagnostic); err != nil {
		t.Fatal(err)
	}
	var lines []skillOCRLine
	for _, line := range diagnostic.OCRLines {
		lines = append(lines, skillOCRLine{text: line.Text, bounds: line.Bounds})
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	cal, _, err := detectSkillCalibrationFromLines(context.Background(), img, window, &fakeSkillMouse{window: window}, lines)
	if err != nil {
		t.Fatal(err)
	}
	height := cal.Maximum.Bottom - cal.Maximum.Top
	search := skillRect{max(cal.PanelTitle.Left, cal.Maximum.Left-6*height), max(cal.PanelTitle.Bottom, cal.Input.Increment.Y-2*height), min(window.Bounds.Right, cal.Maximum.Right+6*height), cal.Maximum.Bottom}
	// ============================================================================
	// ACT
	// ============================================================================
	point, _, err := findCurrentSkillIncrement(img, skillPoint{}, search, skillRect{search.Left, cal.Maximum.Top, search.Right, search.Bottom})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || point != cal.Input.Increment {
		t.Fatalf("point=%+v err=%v", point, err)
	}
}

func TestPointsHeaderSavedDiagnosticFullDetection(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	imagePath, diagnosticPath := os.Getenv("ENTROPIA_SKILL_POINTS_IMAGE"), os.Getenv("ENTROPIA_SKILL_POINTS_DIAGNOSTIC")
	if imagePath == "" || diagnosticPath == "" {
		t.Skip("saved capture not supplied")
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
	var diagnostic struct {
		OCRLines []struct {
			Text   string    `json:"text"`
			Bounds skillRect `json:"bounds"`
		} `json:"ocrLines"`
	}
	if err := json.Unmarshal(data, &diagnostic); err != nil {
		t.Fatal(err)
	}
	var lines []skillOCRLine
	for _, line := range diagnostic.OCRLines {
		lines = append(lines, skillOCRLine{text: line.Text, bounds: line.Bounds})
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	// ============================================================================
	// ACT
	// ============================================================================
	cal, _, err := detectSkillCalibrationFromLines(context.Background(), img, window, &fakeSkillMouse{window: window}, lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || cal.RowCount < 2 || cal.Input.Forbidden.contains(cal.Input.Increment) || cal.Input.Forbidden.contains(cal.Input.Extract) {
		t.Fatalf("cal=%+v err=%v", cal, err)
	}
}

func TestSavedCaptureScrollbarIgnoresBackground(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	imagePath, diagnosticPath := os.Getenv("ENTROPIA_SKILL_SCROLL_IMAGE"), os.Getenv("ENTROPIA_SKILL_SCROLL_DIAGNOSTIC")
	if imagePath == "" || diagnosticPath == "" {
		t.Skip("saved capture not supplied")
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
	var diagnostic struct {
		OCRLines []struct {
			Text   string    `json:"text"`
			Bounds skillRect `json:"bounds"`
		} `json:"ocrLines"`
	}
	if err := json.Unmarshal(data, &diagnostic); err != nil {
		t.Fatal(err)
	}
	var lines []skillOCRLine
	for _, line := range diagnostic.OCRLines {
		lines = append(lines, skillOCRLine{text: line.Text, bounds: line.Bounds})
	}
	anchors, err := findSkillCalibrationAnchors(lines)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	grid, err := detectSkillGrid(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || anchors.ScrollbarSearchRight == 0 || anchors.ScrollbarSearchRight > 1119 || grid.Scrollbar.Left != 1100 || grid.Scrollbar.Right > 1113 {
		t.Fatalf("grid=%+v err=%v", grid, err)
	}
}

func TestSavedCalibrationVerificationRejectsChangedControls(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img := image.NewRGBA(image.Rect(0, 0, 100, 100))
	for y := 10; y < 20; y++ {
		for x := 10; x < 30; x++ {
			img.Set(x, y, color.White)
		}
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	patch := skillVerificationPatch{Name: "header", Region: skillRect{10, 10, 30, 20}}
	patch.Pixels, _ = sampleSkillVerificationPatch(img, skillPoint{}, patch.Region)
	cal := skillVisionCalibration{Input: skillInputCalibration{Window: window}, Verification: []skillVerificationPatch{patch}}
	current := window
	current.ID = 2
	// ============================================================================
	// ACT
	// ============================================================================
	validErr := compareSkillVerification(img, current, cal)
	changed := image.NewRGBA(img.Bounds())
	changedErr := compareSkillVerification(changed, current, cal)
	current.Bounds.Right++
	movedErr := compareSkillVerification(img, current, cal)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if validErr != nil || changedErr == nil || movedErr == nil {
		t.Fatalf("valid=%v changed=%v moved=%v", validErr, changedErr, movedErr)
	}
}

func TestSavedCaptureQuickVerification(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	imagePath, diagnosticPath := os.Getenv("ENTROPIA_SKILL_VERIFY_IMAGE"), os.Getenv("ENTROPIA_SKILL_VERIFY_DIAGNOSTIC")
	if imagePath == "" || diagnosticPath == "" {
		t.Skip("saved capture not supplied")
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
	var diagnostic struct {
		OCRLines []struct {
			Text   string    `json:"text"`
			Bounds skillRect `json:"bounds"`
		} `json:"ocrLines"`
	}
	if err := json.Unmarshal(data, &diagnostic); err != nil {
		t.Fatal(err)
	}
	var lines []skillOCRLine
	for _, line := range diagnostic.OCRLines {
		lines = append(lines, skillOCRLine{text: line.Text, bounds: line.Bounds})
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	cal, _, err := detectSkillCalibrationFromLines(context.Background(), img, window, &fakeSkillMouse{window: window}, lines)
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(cal)
	if err != nil {
		t.Fatal(err)
	}
	var restored skillVisionCalibration
	if err := json.Unmarshal(encoded, &restored); err != nil {
		t.Fatal(err)
	}
	current := window
	current.ID = 2
	// ============================================================================
	// ACT
	// ============================================================================
	valid := quickVerifySkillCalibration(context.Background(), img, current, restored, func(context.Context, image.Image) (int, error) { return 1, nil })
	wrongPage := quickVerifySkillCalibration(context.Background(), img, current, restored, func(context.Context, image.Image) (int, error) { return 2, nil })
	env := &fakeCaptureEnv{game: current, current: current}
	guarded := verifySkillBeforeScan(context.Background(), env, current, cal, nil, func(skillRect) (image.Image, error) { return img, nil }, func(context.Context, image.Image) (int, error) { return 2, nil })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if valid != nil || wrongPage == nil || guarded == nil {
		t.Fatalf("valid=%v wrongPage=%v guarded=%v", valid, wrongPage, guarded)
	}
}

func TestSavedDetectionUsesCroppedExtractionFallback(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	imagePath, diagnosticPath := os.Getenv("ENTROPIA_SKILL_PANEL_IMAGE"), os.Getenv("ENTROPIA_SKILL_PANEL_DIAGNOSTIC")
	if imagePath == "" || diagnosticPath == "" {
		t.Skip("saved capture not supplied")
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
	var diagnostic struct {
		OCRLines []struct {
			Text   string    `json:"text"`
			Bounds skillRect `json:"bounds"`
		} `json:"ocrLines"`
	}
	if err := json.Unmarshal(data, &diagnostic); err != nil {
		t.Fatal(err)
	}
	var lines []skillOCRLine
	for _, line := range diagnostic.OCRLines {
		lines = append(lines, skillOCRLine{text: line.Text, bounds: line.Bounds})
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	// ============================================================================
	// ACT
	// ============================================================================
	calls := 0
	cal, _, err := detectSkillCalibrationWithPanelFallback(context.Background(), img, window, &fakeSkillMouse{window: window}, lines, func(ctx context.Context, img image.Image, origin skillPoint, anchors skillCalibrationAnchors) ([]skillOCRLine, error) {
		calls++
		return tesseractSkillPanelLines(ctx, img, origin, anchors)
	})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || calls != 1 || cal.RowCount < 2 || !cal.Maximum.contains(skillPoint{1295, 685}) || cal.Input.Increment.X < 1288 || cal.Input.Increment.X > 1301 || cal.Input.Forbidden.contains(cal.Input.Increment) {
		t.Fatalf("cal=%+v err=%v fallbackCalls=%d", cal, err, calls)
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

func TestSkillCalibrationObservedHeaderCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path, ocrPath := os.Getenv("ENTROPIA_SKILL_OBSERVED_IMAGE"), os.Getenv("ENTROPIA_SKILL_OBSERVED_OCR")
	if path == "" || ocrPath == "" {
		t.Skip("observed capture and OCR not supplied")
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
	if !cal.Name.contains(skillPoint{X: 90, Y: 227}) || !shiftSkillRect(cal.Name, cal.RowHeight).contains(skillPoint{X: 90, Y: 281}) || cal.RowCount < 5 || len(preview.Regions) != 12 || cal.Input.Forbidden.contains(cal.Input.Increment) || cal.Input.Forbidden.contains(cal.Input.Extract) {
		t.Fatalf("invalid observed capture calibration: %+v", cal)
	}
	anchors, err := findSkillCalibrationAnchors(lines)
	if err != nil {
		t.Fatal(err)
	}
	if err := verifySkillCalibration(img, skillPoint{}, lines, anchors, cal); err != nil {
		t.Fatalf("observed capture verification: %v", err)
	}
}

func TestPageIndicatorSavedCrop(t *testing.T) {
	// ARRANGE
	path := os.Getenv("ENTROPIA_SKILL_PAGE_CROP")
	if path == "" {
		t.Skip("saved page crop not supplied")
	}
	file, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	img, err := png.Decode(file)
	if err != nil {
		t.Fatal(err)
	}
	// ACT
	page, err := readSkillPage(context.Background(), img, func(ctx context.Context, input image.Image) (string, error) {
		return recognizeSkillImage(ctx, input, true)
	})
	// ASSERT
	if err != nil || page != 1 {
		t.Fatalf("page=%d error=%v", page, err)
	}
}
