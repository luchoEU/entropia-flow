package main

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestSkillPanelWaitsForMatchingTitle(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	calls := 0
	read := func(context.Context) (string, error) {
		calls++
		if calls < 3 {
			return "", nil
		}
		return "Select the amount of Agility skill", nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	err := waitSkillPanel(context.Background(), "Agility", time.Second, time.Millisecond, read)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || calls != 3 {
		t.Fatalf("calls=%d err=%v", calls, err)
	}
}

func TestSkillPanelWaitTimeoutAndCancellation(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	calls := 0
	read := func(context.Context) (string, error) { calls++; return "Select the amount of Aim skill", nil }
	// ============================================================================
	// ACT
	// ============================================================================
	timeoutErr := waitSkillPanel(context.Background(), "Agility", 5*time.Millisecond, time.Millisecond, read)
	before := calls
	cancelErr := waitSkillPanel(ctx, "Agility", time.Second, time.Millisecond, read)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if timeoutErr == nil || !strings.Contains(timeoutErr.Error(), "timed out") || !errors.Is(cancelErr, context.Canceled) || calls != before {
		t.Fatalf("timeout=%v cancel=%v calls=%d/%d", timeoutErr, cancelErr, before, calls)
	}
}

func TestSkillPanelWaitStopsOnReadError(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	safetyErr := errors.New("game window obstructed")
	// ============================================================================
	// ACT
	// ============================================================================
	err := waitSkillPanel(context.Background(), "Agility", time.Second, time.Millisecond, func(context.Context) (string, error) { return "", safetyErr })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !errors.Is(err, safetyErr) {
		t.Fatalf("got %v", err)
	}
}

func TestSelectedSkillMustMatchBeforeExtraction(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	calls := 0
	read := func(context.Context) (string, error) {
		calls++
		if calls == 1 {
			return "Alertness", nil
		}
		return "Agility", nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	err := waitSelectedSkill(context.Background(), "Agility", time.Second, time.Millisecond, read)
	mismatch := waitSelectedSkill(context.Background(), "Agility", 5*time.Millisecond, time.Millisecond, func(context.Context) (string, error) { return "Alertness", nil })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || calls != 2 || mismatch == nil || !strings.Contains(mismatch.Error(), "select Agility") {
		t.Fatalf("calls=%d err=%v mismatch=%v", calls, err, mismatch)
	}
}
