package main

import (
	"errors"
	"strings"
	"testing"
)

func TestMacSkillActivationReportsDistinctFailures(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	window := skillWindow{ID: 12}
	capture := macSkillCapture{accessibility: func() bool { return false }, activateWindow: func(uintptr) int { t.Fatal("activation called without permission"); return 1 }}
	// ============================================================================
	// ACT
	// ============================================================================
	permissionErr := capture.activate(window)
	capture.accessibility = func() bool { return true }
	capture.activateWindow = func(uintptr) int { return -3 }
	matchErr := capture.activate(window)
	capture.activateWindow = func(uintptr) int { return -4 }
	raiseErr := capture.activate(window)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if permissionErr == nil || !strings.Contains(permissionErr.Error(), "Accessibility access") || matchErr == nil || !strings.Contains(matchErr.Error(), "ambiguous") || raiseErr == nil || !strings.Contains(raiseErr.Error(), "raise") {
		t.Fatalf("permission=%v match=%v raise=%v", permissionErr, matchErr, raiseErr)
	}
}

func TestMacSkillActivationAcceptsFocusedGameOnAnotherDisplay(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	window := skillWindow{ID: 12}
	capture := macSkillCapture{accessibility: func() bool { return true }, activateWindow: func(uintptr) int { return 1 }, focusedWindow: func(id uintptr) bool { return id == window.ID }}
	// ============================================================================
	// ACT
	// ============================================================================
	err := capture.activate(window)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatalf("focused game rejected: %v", err)
	}
}

func TestMacSkillCaptureRejectsMissingPermissionBeforeLocatingWindow(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	located := false
	capture := macSkillCapture{permission: func() bool { return false }, locate: func() (skillWindow, error) { located = true; return skillWindow{}, nil }}
	// ============================================================================
	// ACT
	// ============================================================================
	_, restore, err := capture.prepare()
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || !strings.Contains(err.Error(), "Screen & System Audio Recording") || located || restore != nil {
		t.Fatalf("permission denial did not stop preparation: located=%v restore=%v err=%v", located, restore != nil, err)
	}
}

func TestMacSkillCaptureRejectsChangedOrUnavailableGameWindow(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	expected := skillWindow{ID: 12, Title: "Entropia Universe (Parallels): VM", Bounds: skillRect{0, 0, 600, 500}}
	current := expected
	capture := macSkillCapture{permission: func() bool { return true }, locate: func() (skillWindow, error) { return current, nil }}
	// ============================================================================
	// ACT
	// ============================================================================
	initial, restore, preparationError := capture.prepare()
	same, sameError := capture.inspect(expected)
	current.Title += " changed"
	_, titleError := capture.inspect(expected)
	current = expected
	current.Bounds.Right++
	_, boundsError := capture.inspect(expected)
	current = expected
	current.ID++
	_, idError := capture.inspect(expected)
	capture.locate = func() (skillWindow, error) { return skillWindow{}, errors.New("window unavailable") }
	_, unavailableError := capture.inspect(expected)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if preparationError != nil || restore == nil || initial != expected || sameError != nil || same != expected || titleError == nil || boundsError == nil || idError == nil || unavailableError == nil {
		t.Fatalf("window verification failed: initial=%+v prepare=%v same=%v title=%v bounds=%v id=%v unavailable=%v", initial, preparationError, sameError, titleError, boundsError, idError, unavailableError)
	}
}
