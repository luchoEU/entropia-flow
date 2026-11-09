package main

import (
	"context"
	"fmt"
	"image"
	"image/color"
	"testing"
)

type fakeSkillScreen struct {
	page, view     int
	missingOverlap bool
	advanceCount   int
	disabledName   string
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
