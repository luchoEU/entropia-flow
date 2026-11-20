package main

import "testing"

func TestLogDestination(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	cases := []struct {
		name    string
		payload interface{}
		want    string
	}{
		{"standalone", map[string]interface{}{"mode": "standalone"}, "entropia-flow-client"},
		{"extension", map[string]interface{}{"mode": "extension"}, "chrome-extension"},
		{"legacy", nil, "chrome-extension"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			// ============================================================================
			// ACT
			// ============================================================================
			got := logDestination(tc.payload)

			// ============================================================================
			// ASSERT
			// ============================================================================
			if got != tc.want {
				t.Fatalf("destination = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestMiningLogLineIdentity(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	line := "2026-01-01 00:00:10 [System] [] You received Ore x (3) Value: 1.00 PED"

	// ============================================================================
	// ACT
	// ============================================================================
	first := miningLogLineID("chat.log", 42, line)
	replayed := miningLogLineID("chat.log", 42, line)
	next := miningLogLineID("chat.log", 42+int64(len(line))+1, line)

	// ============================================================================
	// ASSERT
	// ============================================================================
	if first != replayed || first == next || first == "" {
		t.Fatalf("unexpected line identities: %q %q %q", first, replayed, next)
	}
}
