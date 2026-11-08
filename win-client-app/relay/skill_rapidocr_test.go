package main

import (
	"strings"
	"testing"
)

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
