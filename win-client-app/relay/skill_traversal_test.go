package main

import (
	"context"
	"fmt"
	"image"
	"image/color"
	"strings"
	"testing"
)

type fakeSkillScreen struct {
	page, view     int
	missingOverlap bool
	advanceCount   int
	disabledName   string
}

type slidingSkillScreen struct {
	fakeSkillScreen
	views []skillViewport
}

func (s *slidingSkillScreen) viewport(context.Context) (skillViewport, error) {
	return s.views[s.view], nil
}
func (s *slidingSkillScreen) scrollDown(context.Context) error { s.view++; return nil }

func TestScrollPastScannedRowsKeepsEveryNewRow(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	view := func(names ...string) skillViewport {
		v := skillViewport{Page: 1}
		for _, name := range names {
			v.Rows = append(v.Rows, skillVisibleRow{Name: name, Points: "1"})
		}
		return v
	}
	screen := &slidingSkillScreen{views: []skillViewport{view("a", "b", "c", "d"), view("b", "c", "d", "e"), view("c", "d", "e", "f"), view("d", "e", "f", "g"), view("e", "f", "g", "h")}}
	seen := map[string]int{"a": 1, "b": 1, "c": 1, "d": 1}
	// ============================================================================
	// ACT
	// ============================================================================
	got, err := scrollPastScannedRows(context.Background(), screen, screen.views[0], seen)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || screen.view != 4 || got.Rows[0].Name != "e" {
		t.Fatalf("view=%d got=%+v err=%v", screen.view, got, err)
	}
}

func TestScrollStopsIfAnUnreadRowDisappears(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	view := func(names ...string) skillViewport {
		v := skillViewport{Page: 1}
		for _, name := range names {
			v.Rows = append(v.Rows, skillVisibleRow{Name: name, Points: "1"})
		}
		return v
	}
	screen := &slidingSkillScreen{views: []skillViewport{view("a", "b", "c", "d"), view("b", "c", "d", "e"), view("f", "g", "h", "i")}}
	seen := map[string]int{"a": 1, "b": 1, "c": 1, "d": 1}
	// ============================================================================
	// ACT
	// ============================================================================
	_, err := scrollPastScannedRows(context.Background(), screen, screen.views[0], seen)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatal("expected an unverified scroll to stop")
	}
}

func TestSkillPointsCaptureIncludesFullRowHeight(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	grid := skillRect{0, 100, 500, 500}
	points := skillRect{400, 125, 480, 145}
	// ============================================================================
	// ACT
	// ============================================================================
	got := fullSkillPointsRegion(points, grid, 50)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if got != (skillRect{400, 110, 480, 160}) {
		t.Fatalf("unexpected points region: %+v", got)
	}
}

func TestUnnamedRowSkipsPointsWithoutShiftingLaterRows(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	var reads []int
	read := func(i int) (string, error) { reads = append(reads, i); return "95.19", nil }
	// ============================================================================
	// ACT
	// ============================================================================
	blankPoints, skipped, blankErr := readNamedSkillPoints(true, 0, read)
	namedPoints, namedSkipped, namedErr := readNamedSkillPoints(false, 1, read)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if blankErr != nil || !skipped || blankPoints != "" || namedErr != nil || namedSkipped || namedPoints != "95.19" || len(reads) != 1 || reads[0] != 1 {
		t.Fatalf("blank=%q/%v/%v named=%q/%v/%v reads=%v", blankPoints, skipped, blankErr, namedPoints, namedSkipped, namedErr, reads)
	}
}

func TestFailedPointsAttemptsKeepReadingsAndErrors(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	report := &skillScanDiagnostic{}
	calls := 0
	read := func() (string, error) {
		calls++
		return "7", fmt.Errorf("OCR readings disagree: RapidOCR %q, Tesseract %q", "7", "1")
	}
	// ============================================================================
	// ACT
	// ============================================================================
	values, err := readSkillPointsAttempts(context.Background(), report, read)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || calls != 2 || len(values) != 2 || !strings.Contains(report.OCR, `RapidOCR "7"`) || !strings.Contains(report.OCR, `Tesseract "1"`) {
		t.Fatalf("values=%v calls=%d OCR=%q err=%v", values, calls, report.OCR, err)
	}
}

func TestConflictingPointsAttemptIsNotSilentlyOverridden(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	attempt := 0
	read := func() (string, error) {
		attempt++
		if attempt == 1 {
			return "7", fmt.Errorf("OCR readings disagree: RapidOCR %q, Tesseract %q", "7", "1")
		}
		return "1", nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	_, err := readSkillPointsAttempts(context.Background(), &skillScanDiagnostic{}, read)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || !strings.Contains(err.Error(), "disagree") {
		t.Fatalf("expected conflict, got %v", err)
	}
}

func TestMaximumStopsWhenValueStopsChanging(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	values := []string{"1", "11", "18", "18"}
	reads, clicks := 0, 0
	read := func() (string, error) { value := values[reads]; reads++; return value, nil }
	// ============================================================================
	// ACT
	// ============================================================================
	value, err := scanSkillMaximum(context.Background(), read, func(int) error { clicks++; return nil })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || value != "18" || clicks != 3 {
		t.Fatalf("value=%q clicks=%d err=%v", value, clicks, err)
	}
}

func TestMaximumRejectsUnconfirmedValueAtClickLimit(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	value, clicks := 0, 0
	read := func() (string, error) { value++; return fmt.Sprint(value), nil }
	// ============================================================================
	// ACT
	// ============================================================================
	_, err := scanSkillMaximum(context.Background(), read, func(int) error { clicks++; return nil })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || clicks != 10 {
		t.Fatalf("clicks=%d err=%v", clicks, err)
	}
}

func (s *fakeSkillScreen) viewport(context.Context) (skillViewport, error) {
	first := skillVisibleRow{Name: fmt.Sprintf("skill-%d-a", s.page), Points: "9,397.31"}
	last := skillVisibleRow{Name: fmt.Sprintf("skill-%d-b", s.page), Points: "1.00"}
	if s.view == 0 {
		return skillViewport{Page: s.page, AtTop: true, Rows: []skillVisibleRow{first, last}}, nil
	}
	if s.missingOverlap {
		last.Name = "wrong"
	}
	return skillViewport{Page: s.page, AtBottom: true, Rows: []skillVisibleRow{last, {Name: fmt.Sprintf("skill-%d-c", s.page), Points: "2.00"}}}, nil
}
func (s *fakeSkillScreen) maximum(_ context.Context, row skillVisibleRow) (string, error) {
	if row.Name == s.disabledName {
		return "", errSkillNotExtractable
	}
	return "16", nil
}
func (s *fakeSkillScreen) scrollDown(context.Context) error { s.view++; return nil }
func (s *fakeSkillScreen) nextPage(context.Context) error {
	s.page++
	s.view = 0
	s.advanceCount++
	return nil
}

func TestSkillTraversalSevenPages(t *testing.T) {
	// ARRANGE
	screen := &fakeSkillScreen{page: 1}
	var rows []skillScanResult
	var pages []int
	// ACT
	err := traverseSkills(context.Background(), screen, func(row skillScanResult) { rows = append(rows, row) }, func(page int) { pages = append(pages, page) })
	// ASSERT
	if err != nil || len(rows) != 21 || len(pages) != 7 || screen.advanceCount != 6 || rows[0].Maximum != "16" {
		t.Fatalf("unexpected results: %v, %d rows, %d pages, %d advances", err, len(rows), len(pages), screen.advanceCount)
	}
}

func TestSkillTraversalRecordsDisabledSkillAndContinues(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	screen := &fakeSkillScreen{page: 1, disabledName: "skill-1-a"}
	var rows []skillScanResult
	// ============================================================================
	// ACT
	// ============================================================================
	err := traverseSkills(context.Background(), screen, func(row skillScanResult) { rows = append(rows, row) }, func(int) {})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || len(rows) != 21 || rows[0].Name != "skill-1-a" || rows[0].Maximum != "" || rows[1].Maximum != "16" || screen.advanceCount != 6 {
		t.Fatalf("err=%v rows=%+v pages=%d", err, rows, screen.advanceCount)
	}
}

func TestSkillTraversalRejectsMissingOverlap(t *testing.T) {
	// ARRANGE
	screen := &fakeSkillScreen{page: 1, missingOverlap: true}
	var rows []skillScanResult
	// ACT
	err := traverseSkills(context.Background(), screen, func(row skillScanResult) { rows = append(rows, row) }, func(int) {})
	// ASSERT
	if err == nil || len(rows) != 2 || screen.advanceCount != 0 {
		t.Fatalf("expected safe stop with partial results: %v %+v", err, rows)
	}
}

func TestSkillThumbAndPanelRecognition(t *testing.T) {
	// ARRANGE
	img := image.NewRGBA(image.Rect(0, 0, 4, 20))
	gray := color.RGBA{R: 160, G: 160, B: 160, A: 255}
	for y := 10; y < 20; y++ {
		for x := 0; x < 4; x++ {
			img.SetRGBA(x, y, gray)
		}
	}
	// ACT
	top, bottom, err := skillThumbBounds(img, gray)
	matched := skillTitleMatches("Select the amount of BLP Weaponry Technology skill you", "BLP Weaponry Technology")
	wrong := skillTitleMatches("Select the amount of Anatomy skill you", "BLP Weaponry Technology")
	// ASSERT
	if err != nil || top || !bottom || !matched || wrong {
		t.Fatalf("unexpected recognition result %v %v %v %v %v", top, bottom, err, matched, wrong)
	}
}

func TestPageIndicatorRetriesAndRejectsAmbiguousReads(t *testing.T) {
	// ARRANGE
	img := image.NewRGBA(image.Rect(0, 0, 30, 9))
	calls := 0
	read := func(_ context.Context, actual image.Image) (string, error) {
		calls++
		if calls == 1 {
			if actual != img {
				t.Fatal("first read must use original crop")
			}
			return "", nil
		}
		if actual.Bounds().Dx() != 90 {
			t.Fatal("retry must enlarge the crop")
		}
		return "1/14", nil
	}
	// ACT
	page, err := readSkillPage(context.Background(), img, read)
	_, ambiguous := readSkillPage(context.Background(), img, func(context.Context, image.Image) (string, error) { return "1/1?", nil })
	// ASSERT
	if err != nil || page != 1 || calls != 2 {
		t.Fatalf("page=%d calls=%d err=%v", page, calls, err)
	}
	if ambiguous == nil {
		t.Fatal("ambiguous indicator must stop the scan")
	}
}
