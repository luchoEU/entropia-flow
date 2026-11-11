package main

import (
	"os"
	"strings"
	"testing"
)

func TestSkillDiagnosticReferenceHeader(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_OCR_REFERENCE")
	if path == "" {
		t.Skip("diagnostic OCR reference not supplied")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	lines, err := parseSkillOCRLines(string(data), skillPoint{})
	if err != nil {
		t.Fatal(err)
	}
	_, err = findSkillCalibrationAnchors(lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || !strings.Contains(err.Error(), "extraction panel title") {
		t.Fatalf("expected header recognition followed by the missing panel error, got %v", err)
	}
}

func TestSkillOCRCoordinatesAndAmbiguousLabels(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	tsv := "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n" +
		"5\t1\t1\t1\t1\t1\t10\t20\t25\t10\t90\tSkill\n" +
		"5\t1\t1\t1\t1\t2\t40\t20\t30\t10\t90\tName\n" +
		"5\t1\t2\t1\t1\t1\t10\t40\t30\t10\t90\t\"quoted\"\n"
	// ============================================================================
	// ACT
	// ============================================================================
	lines, err := parseSkillOCRLines(tsv, skillPoint{X: 100, Y: 200})
	line, matchErr := uniqueSkillOCRLine(lines, func(text string) bool { return text == "skill name" }, "skill name")
	_, duplicateErr := uniqueSkillOCRLine(append(lines, lines...), func(text string) bool { return text == "skill name" }, "skill name")
	_, missingErr := uniqueSkillOCRLine(lines, func(text string) bool { return text == "confirm" }, "Confirm")
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || matchErr != nil || line.text != "Skill Name" || line.bounds != (skillRect{110, 220, 170, 230}) {
		t.Fatalf("unexpected OCR line: %+v, %v, %v", line, err, matchErr)
	}
	if duplicateErr == nil || missingErr == nil || !strings.Contains(missingErr.Error(), "Confirm") {
		t.Fatal("missing or duplicate labels must be rejected")
	}
}

func TestSkillCalibrationAnchorsRejectAmbiguity(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := []skillOCRLine{
		{"Skill Name", skillRect{20, 100, 90, 110}},
		{"Points 4", skillRect{400, 100, 450, 110}},
		{"1 / 14", skillRect{400, 60, 450, 70}},
		{"Select the amount of Example", skillRect{500, 400, 700, 415}},
		{"CONFIRM", skillRect{700, 600, 750, 615}},
	}
	// ============================================================================
	// ACT
	// ============================================================================
	anchors, err := findSkillCalibrationAnchors(lines)
	_, ambiguous := findSkillCalibrationAnchors(append(lines, lines[4]))
	_, missing := findSkillCalibrationAnchors(lines[:4])
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || anchors.Confirm != lines[4].bounds {
		t.Fatalf("unexpected anchors: %+v %v", anchors, err)
	}
	if ambiguous == nil || missing == nil {
		t.Fatal("ambiguous and missing anchors must fail")
	}
}

func TestSkillGridAnchorsDoNotRequireAnOpenPanel(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := []skillOCRLine{
		{"Skill Name", skillRect{20, 100, 90, 110}},
		{"Points", skillRect{400, 100, 450, 110}},
		{"1 / 14", skillRect{400, 60, 450, 70}},
	}
	// ============================================================================
	// ACT
	// ============================================================================
	anchors, err := findSkillGridAnchors(lines)
	_, duplicate := findSkillGridAnchors(append(lines, lines[0]))
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || anchors.NameHeader != lines[0].bounds || anchors.PointsHeader != lines[1].bounds || duplicate == nil {
		t.Fatalf("anchors=%+v err=%v duplicate=%v", anchors, err, duplicate)
	}
}

func TestSkillCalibrationRecognizesObservedHeaderMisread(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := []skillOCRLine{
		{"Sidll Name", skillRect{20, 100, 90, 110}},
		{"Points", skillRect{400, 100, 450, 110}},
		{"1 / 14", skillRect{400, 60, 450, 70}},
		{"Select the amount of Example", skillRect{500, 400, 700, 415}},
		{"CONFIRM", skillRect{700, 600, 750, 615}},
	}
	// ============================================================================
	// ACT
	// ============================================================================
	anchors, err := findSkillCalibrationAnchors(lines)
	_, ambiguous := findSkillCalibrationAnchors(append(lines, lines[0]))
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || anchors.NameHeader != lines[0].bounds {
		t.Fatalf("header was not detected: %+v %v", anchors, err)
	}
	if ambiguous == nil {
		t.Fatal("ambiguous matching headers must be rejected")
	}
}

func TestSkillCalibrationRecognizesPointsOCRAndRejectsAmbiguity(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := []skillOCRLine{
		{"Skill Name", skillRect{20, 100, 90, 110}},
		{"Polnts", skillRect{400, 100, 450, 110}},
		{"1 / 14", skillRect{400, 60, 450, 70}},
		{"Select the amount of Example", skillRect{500, 400, 700, 415}},
		{"CONFIRM", skillRect{700, 600, 750, 615}},
	}
	// ============================================================================
	// ACT
	// ============================================================================
	anchors, err := findSkillCalibrationAnchors(lines)
	_, ambiguous := findSkillCalibrationAnchors(append(lines, skillOCRLine{"Points", skillRect{460, 100, 510, 110}}))
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || anchors.PointsHeader != lines[1].bounds || ambiguous == nil {
		t.Fatalf("anchors=%+v err=%v ambiguous=%v", anchors, err, ambiguous)
	}
}

func TestSkillOCRRejectsPlainTextWithoutCoordinates(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	plain := "Skill Name\nPoints\n"
	// ============================================================================
	// ACT
	// ============================================================================
	_, err := parseSkillOCRLines(plain, skillPoint{})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || !strings.Contains(err.Error(), "coordinate") {
		t.Fatalf("expected a coordinate OCR error, got %v", err)
	}
}

func TestSkillNameHeaderAcceptsObservedShallOCR(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	text := "Shall Name"
	// ============================================================================
	// ACT
	// ============================================================================
	matched := skillNameHeaderText(text)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !matched {
		t.Fatal("expected S*ll Name to match")
	}
}

func TestSkillNameHeaderToleratesOCRVariations(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	accepted := []string{"Skilt Name", "Skitt Name", "Shall Name", "Sidll Name", "Skill Nane", "Shill Name T", "Skill Name 个", "Skill Name个"}
	rejected := []string{"Skill Points", "Skill Name additional", "Select Name"}
	// ============================================================================
	// ACT AND ASSERT
	// ============================================================================
	for _, text := range accepted {
		if !skillNameHeaderText(text) {
			t.Errorf("rejected %q", text)
		}
	}
	for _, text := range rejected {
		if skillNameHeaderText(text) {
			t.Errorf("accepted %q", text)
		}
	}
}

func TestSkillLatestSavedHeader(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_LATEST_OCR")
	if path == "" {
		t.Skip("latest saved OCR not supplied")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	lines, err := parseSkillOCRLines(string(data), skillPoint{})
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	anchors, err := findSkillCalibrationAnchors(lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !anchors.NameHeader.valid() || !anchors.PointsHeader.valid() {
		t.Fatalf("anchors=%+v error=%v", anchors, err)
	}
}

func TestSkillHeaderWithSortArrowArtifact(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := []skillOCRLine{{"Skill Name 1", skillRect{20, 100, 90, 110}}, {"Points", skillRect{400, 100, 450, 110}}, {"1 / 14", skillRect{400, 60, 450, 70}}, {"Select the amount of Example", skillRect{500, 400, 700, 415}}, {"CONFIRM", skillRect{700, 600, 750, 615}}}
	// ============================================================================
	// ACT
	// ============================================================================
	anchors, err := findSkillCalibrationAnchors(lines)
	_, ambiguous := findSkillCalibrationAnchors(append(lines, lines[0]))
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || anchors.NameHeader != lines[0].bounds || ambiguous == nil || skillNameHeaderText("Skill Name 1 extra") {
		t.Fatalf("unexpected header result: %+v %v %v", anchors, err, ambiguous)
	}
}

func TestSkillHeaderWithObservedSortArrowT(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := []skillOCRLine{{"Shill Name T", skillRect{34, 181, 94, 188}}, {"Points", skillRect{1052, 180, 1079, 188}}, {"1/14", skillRect{1038, 134, 1068, 144}}, {"Select the amount of Angling", skillRect{1117, 554, 1441, 570}}, {"CONFIRM", skillRect{1404, 762, 1465, 772}}}
	// ============================================================================
	// ACT
	// ============================================================================
	anchors, err := findSkillCalibrationAnchors(lines)
	_, ambiguous := findSkillCalibrationAnchors(append(lines, lines[0]))
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || anchors.NameHeader != lines[0].bounds || ambiguous == nil {
		t.Fatalf("unexpected header result: %+v %v %v", anchors, err, ambiguous)
	}
}

func TestSkillGridAnchorsSupportLaterScanPages(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	lines := []skillOCRLine{{"Skill Name", skillRect{20, 100, 90, 110}}, {"Points", skillRect{400, 100, 450, 110}}, {"2 / 14", skillRect{400, 60, 450, 70}}}
	// ============================================================================
	// ACT
	// ============================================================================
	anchors, err := findSkillGridAnchorsMatchingPage(lines, skillPagePattern.MatchString)
	_, detectionErr := findSkillGridAnchors(lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || anchors.PageIndicator != lines[2].bounds || detectionErr == nil {
		t.Fatalf("anchors=%+v error=%v detection=%v", anchors, err, detectionErr)
	}
}
