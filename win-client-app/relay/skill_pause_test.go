package main

import (
	"context"
	"errors"
	"testing"
)

type pausedTestScreen struct {
	view     skillViewport
	attempts int
	changed  bool
}

func (s *pausedTestScreen) viewport(context.Context) (skillViewport, error) {
	v := s.view
	if s.changed {
		v.Page++
	}
	return v, nil
}
func (s *pausedTestScreen) maximum(context.Context, skillVisibleRow) (string, error) {
	s.attempts++
	if s.attempts == 1 {
		return "", errSkillPointerMoved
	}
	return "16", nil
}
func (s *pausedTestScreen) scrollDown(context.Context) error { return nil }
func (s *pausedTestScreen) nextPage(context.Context) error   { return nil }

func TestPointerPauseResumesInterruptedRow(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	row := skillVisibleRow{Name: "Aim", Points: "1", Page: 1}
	screen := &pausedTestScreen{view: skillViewport{Page: 1, AtTop: true, Rows: []skillVisibleRow{row}}}
	paused, rearmed, resumed := 0, 0, 0
	wrapper := resumableSkillScreen{screen: screen, pause: func(context.Context) error { paused++; return nil }, rearm: func(context.Context) error { rearmed++; return nil }, resumed: func() { resumed++ }}
	_, _ = wrapper.viewport(context.Background())
	// ============================================================================
	// ACT
	// ============================================================================
	value, err := wrapper.maximum(context.Background(), row)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || value != "16" || screen.attempts != 2 || paused != 1 || rearmed != 1 || resumed != 1 {
		t.Fatalf("value=%q err=%v attempts=%d paused=%d rearmed=%d resumed=%d", value, err, screen.attempts, paused, rearmed, resumed)
	}
}

func TestPointerPauseRejectsChangedViewportAndCancellation(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	row := skillVisibleRow{Name: "Aim", Points: "1", Page: 1}
	screen := &pausedTestScreen{view: skillViewport{Page: 1, Rows: []skillVisibleRow{row}}}
	rearmed := 0
	wrapper := resumableSkillScreen{screen: screen, pause: func(context.Context) error { screen.changed = true; return nil }, rearm: func(context.Context) error { rearmed++; return nil }, resumed: func() {}}
	_, _ = wrapper.viewport(context.Background())
	// ============================================================================
	// ACT
	// ============================================================================
	_, changedErr := wrapper.maximum(context.Background(), row)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	screen.attempts = 0
	wrapper.pause = func(ctx context.Context) error { return ctx.Err() }
	_, cancelErr := wrapper.maximum(ctx, row)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if changedErr == nil || rearmed != 1 || screen.attempts != 0 || !errors.Is(cancelErr, context.Canceled) {
		t.Fatalf("changed=%v rearmed=%d canceled=%v", changedErr, rearmed, cancelErr)
	}
}
