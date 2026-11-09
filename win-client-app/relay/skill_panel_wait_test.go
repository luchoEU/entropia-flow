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

func TestSkillPanelAllowsSlowOCRToFinish(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	read := func(ctx context.Context) (string, error) {
		if err := skillWait(ctx, 30*time.Millisecond); err != nil {
			return "", err
		}
		return "Select the amount of Aim skill", nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	err := waitSkillPanel(context.Background(), "Aim", 5*time.Millisecond, time.Millisecond, read)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatalf("slow OCR should finish: %v", err)
	}
}

func TestExtractionReadinessRequiresStableSelectionAndButton(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	checks := 0
	read := func() (string, bool, error) { checks++; return "Aim", true, nil }
	// ============================================================================
	// ACT
	// ============================================================================
	err := waitSkillExtractionReady(context.Background(), "Aim", time.Millisecond, read)
	bad := waitSkillExtractionReady(context.Background(), "Aim", time.Millisecond, func() (string, bool, error) { return "Alertness", true, nil })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || checks != 2 || bad == nil {
		t.Fatalf("err=%v checks=%d wrong=%v", err, checks, bad)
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

func TestExtractionPanelRetriesOnceAfterTimeout(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	clicks, checks, waits := 0, 0, 0
	click := func() error { clicks++; return nil }
	wait := func() error {
		waits++
		if waits == 1 {
			return &skillPanelTimeout{name: "Alertness"}
		}
		return nil
	}
	recheck := func() (bool, error) { checks++; return false, nil }
	// ============================================================================
	// ACT
	// ============================================================================
	err := openSkillPanelWithRetry(context.Background(), click, wait, recheck)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || clicks != 2 || waits != 2 || checks != 1 {
		t.Fatalf("err=%v clicks=%d waits=%d checks=%d", err, clicks, waits, checks)
	}
}

func TestExtractionPanelRetryStopsOnUnsafeOrAlreadyOpen(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	clicks := 0
	click := func() error { clicks++; return nil }
	wait := func() error { return &skillPanelTimeout{name: "Alertness"} }
	unsafe := errors.New("target obstructed")
	// ============================================================================
	// ACT
	// ============================================================================
	err := openSkillPanelWithRetry(context.Background(), click, wait, func() (bool, error) { return false, unsafe })
	alreadyOpen := openSkillPanelWithRetry(context.Background(), click, wait, func() (bool, error) { return true, nil })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !errors.Is(err, unsafe) || alreadyOpen != nil || clicks != 2 {
		t.Fatalf("err=%v alreadyOpen=%v clicks=%d", err, alreadyOpen, clicks)
	}
}

func TestExtractionPanelStopsAfterSecondTimeoutOrCancellation(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	clicks := 0
	click := func() error { clicks++; return nil }
	wait := func() error { return &skillPanelTimeout{name: "Alertness"} }
	ctx, cancel := context.WithCancel(context.Background())
	// ============================================================================
	// ACT
	// ============================================================================
	err := openSkillPanelWithRetry(context.Background(), click, wait, func() (bool, error) { return false, nil })
	cancelErr := openSkillPanelWithRetry(ctx, click, wait, func() (bool, error) { cancel(); return false, nil })
	ocrError := errors.New("OCR failed")
	readErr := openSkillPanelWithRetry(context.Background(), click, func() error { return ocrError }, func() (bool, error) { t.Fatal("retried after OCR error"); return false, nil })
	// ============================================================================
	// ASSERT
	// ============================================================================
	var timeout *skillPanelTimeout
	if !errors.As(err, &timeout) || !errors.Is(cancelErr, context.Canceled) || !errors.Is(readErr, ocrError) || clicks != 4 {
		t.Fatalf("err=%v cancel=%v read=%v clicks=%d", err, cancelErr, readErr, clicks)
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

func TestSelectionRetriesOnlyOnceWhenUnchanged(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	clicks, checks := 0, 0
	click := func() error { clicks++; return nil }
	check := func() error {
		checks++
		if checks == 1 {
			return &skillSelectionError{name: "Agility", last: "Analysis"}
		}
		return nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	err := selectSkillWithRetry(context.Background(), "Analysis", click, check, func() error { return nil })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || clicks != 2 || checks != 2 {
		t.Fatalf("err=%v clicks=%d checks=%d", err, clicks, checks)
	}
}

func TestSelectionDoesNotRetryUnknownOrUnsafeState(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	clicks := 0
	click := func() error { clicks++; return nil }
	unchanged := func() error { return &skillSelectionError{name: "Agility", last: "Analysis"} }
	unsafe := errors.New("target obstructed")
	// ============================================================================
	// ACT
	// ============================================================================
	err := selectSkillWithRetry(context.Background(), "Analysis", click, unchanged, func() error { return unsafe })
	other := selectSkillWithRetry(context.Background(), "Analysis", click, func() error { return &skillSelectionError{name: "Agility", last: "Aim"} }, func() error { return nil })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !errors.Is(err, unsafe) || other == nil || clicks != 2 {
		t.Fatalf("err=%v other=%v clicks=%d", err, other, clicks)
	}
}

func TestSelectionStopsAfterSecondFailureOrCancellation(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	clicks := 0
	click := func() error { clicks++; return nil }
	check := func() error { return &skillSelectionError{name: "Agility", last: "Analysis"} }
	ctx, cancel := context.WithCancel(context.Background())
	// ============================================================================
	// ACT
	// ============================================================================
	err := selectSkillWithRetry(context.Background(), "Analysis", click, check, func() error { return nil })
	cancelErr := selectSkillWithRetry(ctx, "Analysis", click, check, func() error { cancel(); return nil })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || !errors.Is(cancelErr, context.Canceled) || clicks != 3 {
		t.Fatalf("err=%v cancel=%v clicks=%d", err, cancelErr, clicks)
	}
}
