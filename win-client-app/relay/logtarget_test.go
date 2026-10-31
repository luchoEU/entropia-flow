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
