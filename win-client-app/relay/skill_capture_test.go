package main

import (
	"context"
	"errors"
	"image"
	"strings"
	"testing"
	"time"
)

type fakeCaptureEnv struct {
	game, current skillWindow
	focused       bool
	restores      int
	restoreErr    error
}

type progressCaptureEnv struct {
	*fakeCaptureEnv
	ctx context.Context
}

type activatingCaptureEnv struct {
	*fakeCaptureEnv
	err       error
	activated int
	change    bool
}

func (e *activatingCaptureEnv) activate(window skillWindow) error {
	e.activated++
	if e.change {
		e.current.ID++
	}
	return e.err
}

func TestSkillVisibilityActivatesGameAndRestoresOnFailure(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	game := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	env := &activatingCaptureEnv{fakeCaptureEnv: &fakeCaptureEnv{game: game, current: game}}
	// ============================================================================
	// ACT
	// ============================================================================
	_, finish, err := beginSkillVisibility(context.Background(), env, nil)
	if err == nil {
		err = finish()
	}
	env.err = errors.New("activation failed")
	_, _, failed := beginSkillVisibility(context.Background(), env, nil)
	env.err, env.change = nil, true
	_, _, changed := beginSkillVisibility(context.Background(), env, nil)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || failed == nil || changed == nil || env.activated != 3 || env.restores != 3 {
		t.Fatalf("success=%v failed=%v changed=%v activations=%d restores=%d", err, failed, changed, env.activated, env.restores)
	}
}

func TestDetectionClickRejectsObstructedOrChangedGame(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	game := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	env := &fakeCaptureEnv{game: game, current: game}
	mouse := &fakeSkillMouse{window: game, covered: true}
	// ============================================================================
	// ACT
	// ============================================================================
	covered := guardedSkillDetectionClick(context.Background(), env, game, mouse, skillPoint{50, 50})
	mouse.covered = false
	env.current.ID = 2
	changed := guardedSkillDetectionClick(context.Background(), env, game, mouse, skillPoint{50, 50})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if covered == nil || changed == nil || mouse.clicks != 0 {
		t.Fatalf("covered=%v changed=%v clicks=%d", covered, changed, mouse.clicks)
	}
}

func TestDetectionClickReportsTheBlockingWindow(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	game := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	env := &fakeCaptureEnv{game: game, current: game}
	mouse := &fakeSkillMouse{window: game, covered: true}
	// ============================================================================
	// ACT
	// ============================================================================
	err := guardedSkillDetectionClick(context.Background(), env, game, mouse, skillPoint{50, 50})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || !strings.Contains(err.Error(), "123") || mouse.clicks != 0 {
		t.Fatalf("err=%v clicks=%d", err, mouse.clicks)
	}
}

func TestDetectionClickStopsWhenCancelledAfterPointerMoves(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	game := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	mouse := &fakeSkillMouse{window: game, afterMove: cancel}
	env := &fakeCaptureEnv{game: game, current: game}
	// ============================================================================
	// ACT
	// ============================================================================
	err := guardedSkillDetectionClick(ctx, env, game, mouse, skillPoint{50, 50})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !errors.Is(err, context.Canceled) || mouse.clicks != 0 {
		t.Fatalf("cancelled input: err=%v clicks=%d", err, mouse.clicks)
	}
}

func (e *progressCaptureEnv) prepare() (skillWindow, func() error, error) {
	skillProgress(e.ctx, "Hiding overlays")
	window, restore, err := e.fakeCaptureEnv.prepare()
	return window, func() error { skillProgress(e.ctx, "Restoring overlays"); return restore() }, err
}

func TestScanProgressRemainsOnActiveStepAfterOverlayRestoration(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	game := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	stage := ""
	ctx := context.WithValue(context.Background(), skillProgressKey{}, func(value string) { stage = value })
	skillProgress(ctx, "Reading page number")
	factory := func(ctx context.Context, _ string) skillCaptureEnvironment {
		return &progressCaptureEnv{fakeCaptureEnv: &fakeCaptureEnv{game: game, current: game}, ctx: ctx}
	}
	// ============================================================================
	// ACT
	// ============================================================================
	err := withSkillScanVisibility(ctx, factory, "overlay", game, func() error { return nil })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || stage != "Reading page number" {
		t.Fatalf("err=%v stage=%q", err, stage)
	}
}

func TestScanOperationRestoresOverlaysAndRejectsChangedWindow(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	game := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	env := &fakeCaptureEnv{game: game, current: game}
	called := 0
	// ============================================================================
	// ACT
	// ============================================================================
	err := withSkillScanOverlaysHidden(context.Background(), env, game, func() error { called++; return nil })
	env.current.ID = 2
	errChanged := withSkillScanOverlaysHidden(context.Background(), env, game, func() error { called++; return nil })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || errChanged == nil || called != 1 || env.restores != 2 {
		t.Fatalf("err=%v changed=%v called=%d restores=%d", err, errChanged, called, env.restores)
	}
}

func TestScanOperationStopsOnRestoreFailure(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	game := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	env := &fakeCaptureEnv{game: game, current: game, restoreErr: errors.New("restore failed")}
	// ============================================================================
	// ACT
	// ============================================================================
	err := withSkillScanOverlaysHidden(context.Background(), env, game, func() error { return nil })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || env.restores != 1 {
		t.Fatalf("err=%v restores=%d", err, env.restores)
	}
}

func (e *fakeCaptureEnv) prepare() (skillWindow, func() error, error) {
	return e.game, func() error { e.restores++; return e.restoreErr }, nil
}
func (e *fakeCaptureEnv) inspect(skillWindow) (skillWindow, error) { return e.current, nil }

func TestSkillCaptureRestoresOverlaysOnSuccessAndFailure(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	game := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	ok := &fakeCaptureEnv{game: game, current: game, focused: true}
	wrong := &fakeCaptureEnv{game: game, current: skillWindow{ID: 2}, focused: false}
	count := 0
	capture := func(skillRect) (image.Image, error) { count++; return image.NewRGBA(image.Rect(0, 0, 100, 100)), nil }
	// ============================================================================
	// ACT
	// ============================================================================
	_, img, err := captureSkillGame(context.Background(), ok, 0, capture)
	_, _, wrongErr := captureSkillGame(context.Background(), wrong, 0, capture)
	cancelled, cancel := context.WithCancel(context.Background())
	cancel()
	_, _, cancelErr := captureSkillGame(cancelled, ok, 0, capture)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || img == nil || wrongErr == nil || !errors.Is(cancelErr, context.Canceled) || ok.restores != 1 || wrong.restores != 1 || count != 1 {
		t.Fatalf("capture/restore failure: %v %v %v, restores %d/%d, captures %d", err, wrongErr, cancelErr, ok.restores, wrong.restores, count)
	}
}

func TestSkillCaptureRestoresWhenCancelledAfterHiding(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	game := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	env := &fakeCaptureEnv{game: game, current: game, focused: false}
	ctx, cancel := context.WithCancel(context.Background())
	cancelAfterPrepare := &cancelCaptureEnv{fakeCaptureEnv: env, cancel: cancel}
	// ============================================================================
	// ACT
	// ============================================================================
	_, _, err := captureSkillGame(ctx, cancelAfterPrepare, time.Second, func(skillRect) (image.Image, error) { t.Error("unexpected capture"); return nil, nil })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !errors.Is(err, context.Canceled) || env.restores != 1 {
		t.Fatalf("cancel did not restore: %v, %d", err, env.restores)
	}
}

func TestSkillCaptureUsesManualFocusFallbackAndReportsRestoreFailure(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	game := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	env := &fakeCaptureEnv{game: game, current: game, focused: false, restoreErr: errors.New("restore failed")}
	// ============================================================================
	// ACT
	// ============================================================================
	_, img, err := captureSkillGame(context.Background(), env, 0, func(skillRect) (image.Image, error) { return image.NewRGBA(image.Rect(0, 0, 100, 100)), nil })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || img != nil || env.restores != 1 {
		t.Fatalf("restore failure was not reported: %v, %d", err, env.restores)
	}
}

type cancelCaptureEnv struct {
	*fakeCaptureEnv
	cancel context.CancelFunc
}

type backgroundCaptureEnv struct{ fakeCaptureEnv }

func (e *backgroundCaptureEnv) foreground() (skillWindow, error) {
	return skillWindow{ID: 2, Title: "Other window"}, nil
}
func (e *backgroundCaptureEnv) inspect(skillWindow) (skillWindow, error) { return e.game, nil }

func TestSkillCaptureDoesNotRequireGameFocus(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	game := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	env := &backgroundCaptureEnv{fakeCaptureEnv{game: game, current: game, focused: false}}
	// ============================================================================
	// ACT
	// ============================================================================
	_, img, err := captureSkillGame(context.Background(), env, 0, func(skillRect) (image.Image, error) { return image.NewRGBA(image.Rect(0, 0, 100, 100)), nil })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || img == nil || env.restores != 1 {
		t.Fatalf("background capture failed: %v", err)
	}
}

func TestSkillCaptureRejectsGameMovedDuringCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	game := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	env := &fakeCaptureEnv{game: game, current: game}
	// ============================================================================
	// ACT
	// ============================================================================
	_, img, err := captureSkillGame(context.Background(), env, 0, func(skillRect) (image.Image, error) {
		env.current.Bounds.Right = 120
		return image.NewRGBA(image.Rect(0, 0, 100, 100)), nil
	})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || img != nil || env.restores != 1 {
		t.Fatalf("changed window was not rejected: %v, %d", err, env.restores)
	}
}

func (e *cancelCaptureEnv) prepare() (skillWindow, func() error, error) {
	window, restore, err := e.fakeCaptureEnv.prepare()
	e.cancel()
	return window, restore, err
}

func TestGuardedClickReportsPointerMovementSeparately(t *testing.T) {
	// ARRANGE
	game := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	mouse := &fakeSkillMouse{window: game}
	mouse.afterMove = func() { mouse.pos = skillPoint{40, 40} }
	env := &fakeCaptureEnv{game: game, current: game}
	// ACT
	err := guardedSkillDetectionClick(context.Background(), env, game, mouse, skillPoint{50, 50})
	// ASSERT
	if !errors.Is(err, errSkillPointerMoved) || mouse.clicks != 0 {
		t.Fatalf("err=%v clicks=%d", err, mouse.clicks)
	}
}

type interruptingBatchMouse struct {
	*fakeSkillMouse
	interruptAfter int
}

func (m *interruptingBatchMouse) click() error {
	if err := m.fakeSkillMouse.click(); err != nil {
		return err
	}
	if m.clicks == m.interruptAfter {
		m.pos = skillPoint{40, 40}
	}
	return nil
}

func TestGuardedClickBatchStopsAndReportsPartialPointerInterruption(t *testing.T) {
	// ARRANGE
	game := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	mouse := &interruptingBatchMouse{fakeSkillMouse: &fakeSkillMouse{window: game}, interruptAfter: 3}
	env := &fakeCaptureEnv{game: game, current: game}
	// ACT
	completed, err := guardedSkillDetectionClicks(context.Background(), env, game, mouse, skillPoint{50, 50}, 10)
	// ASSERT
	if !errors.Is(err, errSkillPointerMoved) || completed != 3 || mouse.clicks != 3 {
		t.Fatalf("completed=%d clicks=%d err=%v", completed, mouse.clicks, err)
	}
}

type coveringBatchMouse struct {
	*fakeSkillMouse
	coverAfter int
}

func (m *coveringBatchMouse) click() error {
	if err := m.fakeSkillMouse.click(); err != nil {
		return err
	}
	if m.clicks == m.coverAfter {
		m.covered = true
	}
	return nil
}

func TestGuardedClickBatchReportsPartialObstruction(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	game := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	mouse := &coveringBatchMouse{fakeSkillMouse: &fakeSkillMouse{window: game}, coverAfter: 3}
	env := &fakeCaptureEnv{game: game, current: game}
	// ============================================================================
	// ACT
	// ============================================================================
	completed, err := guardedSkillDetectionClicks(context.Background(), env, game, mouse, skillPoint{50, 50}, 10)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !errors.Is(err, errSkillTargetObstructed) || completed != 3 || mouse.clicks != 3 {
		t.Fatalf("completed=%d clicks=%d err=%v", completed, mouse.clicks, err)
	}
}

func TestGuardedClickReportsChangedOrCoveredTarget(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	game := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	env := &fakeCaptureEnv{game: game, current: game}
	covered := &fakeSkillMouse{window: game}
	covered.afterMove = func() { covered.covered = true }
	changed := &fakeSkillMouse{window: game}
	changed.afterMove = func() { changed.window.ID = 2 }
	// ============================================================================
	// ACT
	// ============================================================================
	_, coveredErr := guardedSkillDetectionClicks(context.Background(), env, game, covered, skillPoint{50, 50}, 10)
	_, changedErr := guardedSkillDetectionClicks(context.Background(), env, game, changed, skillPoint{50, 50}, 10)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !errors.Is(coveredErr, errSkillTargetObstructed) || !strings.Contains(coveredErr.Error(), "window 123") || changedErr == nil || !strings.Contains(changedErr.Error(), "game window changed") || covered.clicks != 0 || changed.clicks != 0 {
		t.Fatalf("covered=%v changed=%v clicks=%d/%d", coveredErr, changedErr, covered.clicks, changed.clicks)
	}
}

func TestReactivateSkillWindowChecksIdentityBeforeAndAfterActivation(t *testing.T) {
	// ARRANGE
	game := skillWindow{ID: 44, Title: "Entropia Universe", Bounds: skillRect{Left: 0, Top: 0, Right: 100, Bottom: 100}}
	env := &activatingCaptureEnv{fakeCaptureEnv: &fakeCaptureEnv{game: game, current: game, focused: true}}
	// ACT
	err := reactivateSkillWindow(env, game)
	// ASSERT
	if err != nil || env.activated != 1 {
		t.Fatalf("activation failed: %v, %d", err, env.activated)
	}
	env.current.ID++
	if err := reactivateSkillWindow(env, game); err == nil || env.activated != 1 {
		t.Fatalf("changed window accepted: %v, %d", err, env.activated)
	}
}
