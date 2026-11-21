package main

import (
	"context"
	"fmt"
	"image"
	"time"
)

// A capture session owns only the overlays it hid and restores them before OCR.
type skillCaptureEnvironment interface {
	prepare() (skillWindow, func() error, error)
	inspect(skillWindow) (skillWindow, error)
}

var skillCaptureGate = make(chan struct{}, 1)

// Restore focus only after confirming that the original game window still exists.
func reactivateSkillWindow(env skillCaptureEnvironment, window skillWindow) error {
	if current, err := env.inspect(window); err != nil || current != window {
		return fmt.Errorf("game window changed before activation")
	}
	if activator, ok := env.(interface{ activate(skillWindow) error }); ok {
		if err := activator.activate(window); err != nil {
			return err
		}
		if current, err := env.inspect(window); err != nil || current != window {
			return fmt.Errorf("game window changed after activation")
		}
	}
	return nil
}

// A long-lived operation holds the gate and restores its overlays once.
func beginSkillVisibility(ctx context.Context, env skillCaptureEnvironment, expected *skillWindow) (window skillWindow, finish func() error, err error) {
	select {
	case skillCaptureGate <- struct{}{}:
	case <-ctx.Done():
		return window, nil, ctx.Err()
	}
	if relay, ok := env.(*relaySkillCapture); ok {
		relay.persistent = true
	}
	window, restore, err := env.prepare()
	if err != nil {
		<-skillCaptureGate
		return window, nil, err
	}
	finish = func() error { defer func() { <-skillCaptureGate }(); return restore() }
	if !isSkillGameWindow(window) || expected != nil && window != *expected {
		if restoreErr := finish(); restoreErr != nil {
			return window, nil, fmt.Errorf("game window changed; could not restore overlays: %w", restoreErr)
		}
		return window, nil, fmt.Errorf("game window changed or is unavailable")
	}
	if activator, ok := env.(interface{ activate(skillWindow) error }); ok {
		if activationErr := activator.activate(window); activationErr != nil {
			if restoreErr := finish(); restoreErr != nil {
				return window, nil, fmt.Errorf("%v; could not restore overlays: %w", activationErr, restoreErr)
			}
			return window, nil, activationErr
		}
		if current, inspectErr := env.inspect(window); inspectErr != nil || current != window {
			if restoreErr := finish(); restoreErr != nil {
				return window, nil, fmt.Errorf("game window changed after activation; could not restore overlays: %w", restoreErr)
			}
			return window, nil, fmt.Errorf("game window changed after activation")
		}
	}
	return window, finish, nil
}

func guardedSkillOperation(ctx context.Context, env skillCaptureEnvironment, window skillWindow, region skillRect, action func() error) error {
	if !window.Bounds.containsRect(region) {
		return fmt.Errorf("scan target is outside the game window")
	}
	checked := func() error {
		if current, err := env.inspect(window); err != nil || current != window {
			return fmt.Errorf("game window or overlays changed before scan operation")
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := action(); err != nil {
			return err
		}
		if current, err := env.inspect(window); err != nil || current != window {
			return fmt.Errorf("game window or overlays changed during scan operation")
		}
		return ctx.Err()
	}
	if relay, ok := env.(*relaySkillCapture); ok {
		return relay.guard(ctx, region, checked)
	}
	return checked()
}

// Scan visibility is part of the current scan step, not a new OCR step.
func withSkillScanVisibility(ctx context.Context, environment func(context.Context, string) skillCaptureEnvironment, overlayID string, expected skillWindow, action func() error) error {
	visibilityCtx := context.WithValue(ctx, skillProgressKey{}, func(string) {})
	return withSkillScanOverlaysHidden(ctx, environment(visibilityCtx, overlayID), expected, action)
}

func withSkillScanOverlaysHidden(ctx context.Context, env skillCaptureEnvironment, expected skillWindow, action func() error) (err error) {
	select {
	case skillCaptureGate <- struct{}{}:
	case <-ctx.Done():
		return ctx.Err()
	}
	defer func() { <-skillCaptureGate }()
	window, restore, err := env.prepare()
	if err != nil {
		return err
	}
	defer func() {
		if restoreErr := restore(); restoreErr != nil {
			if err != nil {
				err = fmt.Errorf("%v; could not restore overlays: %w", err, restoreErr)
			} else {
				err = fmt.Errorf("could not restore overlays: %w", restoreErr)
			}
		}
	}()
	if window != expected {
		return fmt.Errorf("game window changed before scan operation")
	}
	if err = ctx.Err(); err != nil {
		return err
	}
	if current, inspectErr := env.inspect(expected); inspectErr != nil || current != expected {
		return fmt.Errorf("game window or overlays changed before scan operation")
	}
	if err = action(); err != nil {
		return err
	}
	if current, inspectErr := env.inspect(expected); inspectErr != nil || current != expected {
		return fmt.Errorf("game window or overlays changed during scan operation")
	}
	return ctx.Err()
}

func captureSkillGame(ctx context.Context, env skillCaptureEnvironment, _ time.Duration, capture func(skillRect) (image.Image, error)) (window skillWindow, img image.Image, err error) {
	if err := ctx.Err(); err != nil {
		return window, nil, err
	}
	select {
	case skillCaptureGate <- struct{}{}:
	case <-ctx.Done():
		return window, nil, ctx.Err()
	}
	defer func() { <-skillCaptureGate }()
	if err := ctx.Err(); err != nil {
		return window, nil, err
	}
	window, restore, err := env.prepare()
	if err != nil {
		return window, nil, err
	}
	defer func() {
		if restoreErr := restore(); restoreErr != nil {
			if err == nil {
				err = fmt.Errorf("could not restore overlays: %w", restoreErr)
			} else {
				err = fmt.Errorf("%v; could not restore overlays: %w", err, restoreErr)
			}
			img = nil
		}
	}()
	if !isSkillGameWindow(window) {
		return window, nil, fmt.Errorf("could not identify the Entropia game window")
	}
	if err = skillWait(ctx, 300*time.Millisecond); err != nil {
		return window, nil, err
	}
	active, inspectErr := env.inspect(window)
	if inspectErr != nil || active != window {
		return window, nil, fmt.Errorf("game window changed or became unavailable before capture")
	}
	w, h := window.Bounds.Right-window.Bounds.Left, window.Bounds.Bottom-window.Bounds.Top
	if w <= 0 || h <= 0 || int64(w)*int64(h) > 20_000_000 {
		return window, nil, fmt.Errorf("unsupported game window dimensions")
	}
	skillProgress(ctx, "Capturing game screen")
	img, err = capture(window.Bounds)
	if err != nil {
		return window, nil, fmt.Errorf("could not capture game window: %w", err)
	}
	active, inspectErr = env.inspect(window)
	if inspectErr != nil || active != window {
		return window, nil, fmt.Errorf("game window changed or became unavailable during capture")
	}
	if err = ctx.Err(); err != nil {
		return window, nil, err
	}
	return window, img, nil
}
