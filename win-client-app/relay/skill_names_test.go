package main

import "testing"

func TestSkillNameMatching(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	cases := map[string]string{"Agil ty": "Agility", "Aralysis": "Analysis", "Alerinaga": "Alertness", "Aim": "Aim"}
	// ============================================================================
	// ACT AND ASSERT
	// ============================================================================
	for input, want := range cases {
		got, err := resolveSkillName(input)
		if err != nil || got != want {
			t.Errorf("%q: got %q, %v; want %q", input, got, err, want)
		}
	}
	if _, err := resolveSkillName("rs"); err == nil {
		t.Fatal("accepted artifact")
	}
	if !skillTitleMatches("Select the amaunt of Aleriness ski.l vou wosh to eetrect.", "Alertness") {
		t.Error("failed to match panel")
	}
}

func TestSkillPointsConsensus(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	matching := []string{"5,957.51", "5957.51"}
	conflicting := []string{"95.19", "93.19"}
	// ============================================================================
	// ACT
	// ============================================================================
	value, err := skillPointsConsensus(matching)
	_, conflict := skillPointsConsensus(conflicting)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || value != "5957.51" || conflict == nil {
		t.Fatalf("%q %v %v", value, err, conflict)
	}
}
