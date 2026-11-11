package main

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

// skillOCRLine is a line of Tesseract TSV words in physical screen coordinates.
type skillOCRLine struct {
	text   string
	bounds skillRect
}

type skillCalibrationAnchors struct {
	NameHeader, PointsHeader, PageIndicator, PanelTitle, Confirm skillRect
	ScrollbarSearchRight                                         int
}

var skillAutoPagePattern = regexp.MustCompile(`^1\s*/\s*\d+$`)

// Allow limited OCR errors while requiring matching Points and geometry separately.
func skillNameHeaderText(text string) bool {
	words := strings.Fields(strings.ToLower(text))
	if len(words) == 3 {
		switch words[2] {
		case "1", "l", "i", "t", "|", "^", "v", "↑", "↓", "个":
			words = words[:2]
		default:
			return false
		}
	}
	return len(words) == 2 && strings.HasPrefix(words[0], "s") && skillEditDistance(words[0], "skill") <= 2 && skillEditDistance(words[1], "name") <= 1
}

func skillPointsHeaderText(text string) bool {
	words := strings.Fields(strings.ToLower(text))
	return len(words) > 0 && strings.HasPrefix(words[0], "p") && skillEditDistance(words[0], "points") <= 1
}

// findSkillCalibrationAnchors detects only textual anchors. It does not infer
// button locations or authorize input; missing and ambiguous anchors fail closed.
func findSkillGridAnchors(lines []skillOCRLine) (skillCalibrationAnchors, error) {
	return findSkillGridAnchorsMatchingPage(lines, skillAutoPagePattern.MatchString)
}

func findSkillGridAnchorsMatchingPage(lines []skillOCRLine, pageMatches func(string) bool) (skillCalibrationAnchors, error) {
	var names, pointsMatches []skillOCRLine
	for _, name := range lines {
		if !skillNameHeaderText(name.text) {
			continue
		}
		var headers []skillOCRLine
		for _, line := range lines {
			if line.bounds.Top >= name.bounds.Top-20 && line.bounds.Top <= name.bounds.Bottom+20 && line.bounds.Left > name.bounds.Right {
				headers = append(headers, line)
			}
		}
		points, err := uniqueSkillOCRLine(headers, skillPointsHeaderText, "points header")
		if err == nil {
			names = append(names, name)
			pointsMatches = append(pointsMatches, points)
		}
	}
	if len(names) != 1 {
		return skillCalibrationAnchors{}, fmt.Errorf("could not uniquely identify skill name header and adjacent points header")
	}
	name, points := names[0], pointsMatches[0]
	page, err := uniqueSkillOCRLine(lines, pageMatches, "page indicator")
	if err != nil {
		return skillCalibrationAnchors{}, err
	}
	if page.bounds.Bottom >= name.bounds.Top {
		return skillCalibrationAnchors{}, fmt.Errorf("detected labels have an unexpected arrangement")
	}
	anchors := skillCalibrationAnchors{NameHeader: name.bounds, PointsHeader: points.bounds, PageIndicator: page.bounds}
	// An unambiguous close glyph above and just right of Points bounds the
	// useful interior of the skill window; background pixels beyond it must
	// not become scrollbar candidates.
	var closeCandidates []skillRect
	headerHeight := points.bounds.Bottom - points.bounds.Top
	for _, line := range lines {
		b := line.bounds
		if strings.EqualFold(strings.TrimSpace(line.text), "x") && b.Left >= points.bounds.Right && b.Left <= points.bounds.Right+headerHeight*8 && b.Bottom < name.bounds.Top && b.valid() {
			closeCandidates = append(closeCandidates, b)
		}
	}
	if len(closeCandidates) == 1 {
		anchors.ScrollbarSearchRight = closeCandidates[0].Right + max(headerHeight, closeCandidates[0].Bottom-closeCandidates[0].Top)
	}
	return anchors, nil
}

func findSkillCalibrationAnchors(lines []skillOCRLine) (skillCalibrationAnchors, error) {
	anchors, err := findSkillGridAnchors(lines)
	if err != nil {
		return skillCalibrationAnchors{}, err
	}
	panel, confirm, err := findSkillPanelLabels(lines)
	if err != nil {
		return skillCalibrationAnchors{}, err
	}
	if panel.bounds.Top <= anchors.NameHeader.Bottom || confirm.bounds.Top <= panel.bounds.Bottom {
		return skillCalibrationAnchors{}, fmt.Errorf("detected labels have an unexpected arrangement")
	}
	anchors.PanelTitle, anchors.Confirm = panel.bounds, confirm.bounds
	return anchors, nil
}

func findSkillPanelLabels(lines []skillOCRLine) (skillOCRLine, skillOCRLine, error) {
	panel, err := uniqueSkillOCRLine(lines, func(s string) bool { return strings.HasPrefix(normalizeSkillName(s), "selecttheamountof") }, "extraction panel title")
	if err != nil {
		return skillOCRLine{}, skillOCRLine{}, err
	}
	confirm, err := uniqueSkillOCRLine(lines, func(s string) bool { return s == "confirm" }, "Confirm button")
	if err != nil {
		return skillOCRLine{}, skillOCRLine{}, err
	}
	return panel, confirm, nil
}

func parseSkillOCRLines(data string, origin skillPoint) ([]skillOCRLine, error) {
	if !strings.HasPrefix(strings.TrimPrefix(data, "\ufeff"), "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext") {
		return nil, fmt.Errorf("OCR did not return coordinate data; check the Tesseract installation")
	}
	lines := []skillOCRLine{}
	lastKey := ""
	for _, row := range strings.Split(data, "\n") {
		record := strings.SplitN(strings.TrimSuffix(row, "\r"), "\t", 12)
		if len(record) < 12 || record[0] != "5" || strings.TrimSpace(record[11]) == "" {
			continue
		}
		values := [4]int{}
		for i := range values {
			value, err := strconv.Atoi(record[6+i])
			if err != nil {
				return nil, fmt.Errorf("invalid OCR coordinates")
			}
			values[i] = value
		}
		if values[2] <= 0 || values[3] <= 0 {
			return nil, fmt.Errorf("invalid OCR bounds")
		}
		bounds := skillRect{origin.X + values[0], origin.Y + values[1], origin.X + values[0] + values[2], origin.Y + values[1] + values[3]}
		key := strings.Join(record[1:5], ":")
		if key != lastKey {
			lines = append(lines, skillOCRLine{text: record[11], bounds: bounds})
			lastKey = key
		} else {
			line := &lines[len(lines)-1]
			line.text += " " + record[11]
			if bounds.Left < line.bounds.Left {
				line.bounds.Left = bounds.Left
			}
			if bounds.Top < line.bounds.Top {
				line.bounds.Top = bounds.Top
			}
			if bounds.Right > line.bounds.Right {
				line.bounds.Right = bounds.Right
			}
			if bounds.Bottom > line.bounds.Bottom {
				line.bounds.Bottom = bounds.Bottom
			}
		}
	}
	return lines, nil
}

// A missing or repeated label is ambiguous and must never produce a target.
func uniqueSkillOCRLine(lines []skillOCRLine, predicate func(string) bool, label string) (skillOCRLine, error) {
	var found skillOCRLine
	matches := 0
	for _, line := range lines {
		if predicate(strings.ToLower(strings.Join(strings.Fields(line.text), " "))) {
			found = line
			matches++
		}
	}
	if matches != 1 {
		return skillOCRLine{}, fmt.Errorf("could not uniquely identify %s", label)
	}
	return found, nil
}
