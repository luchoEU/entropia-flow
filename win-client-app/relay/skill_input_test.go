package main

import (
	"context"
	"errors"
	"image"
	"image/color"
	"image/draw"
	"testing"
)

type fakeSkillMouse struct {
	window          skillWindow
	afterMove       func()
	clicks, scrolls int
	pos             skillPoint
	otherForeground bool
	covered         bool
}

func TestOverlappingGridStillProtectsConfirmationTarget(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	window := skillWindow{ID: 1, Bounds: skillRect{0, 0, 1000, 800}}
	mouse := &fakeSkillMouse{window: window}
	cal := skillInputCalibration{Window: window, Grid: skillRect{0, 0, 800, 700}, Forbidden: skillRect{600, 550, 900, 750}, Extract: skillPoint{500, 750}, Increment: skillPoint{700, 500}, NextPage: skillPoint{700, 100}, PanelClose: skillPoint{850, 350}}
	// ============================================================================
	// ACT
	// ============================================================================
	input, err := newSkillInput(mouse, cal)
	if err != nil {
		t.Fatal(err)
	}
	safe := input.click(context.Background(), "row", skillPoint{100, 200})
	unsafe := input.click(context.Background(), "row", skillPoint{700, 600})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if safe != nil || unsafe == nil || mouse.clicks != 1 {
		t.Fatalf("safe=%v unsafe=%v clicks=%d", safe, unsafe, mouse.clicks)
	}
}

func TestPanelMustBeVerifiedClosedBeforeGridInput(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	window := skillWindow{ID: 1, Bounds: skillRect{0, 0, 1000, 800}}
	mouse := &fakeSkillMouse{window: window}
	cal := skillInputCalibration{Window: window, Grid: skillRect{0, 0, 800, 700}, Forbidden: skillRect{600, 550, 900, 750}, Extract: skillPoint{500, 750}, Increment: skillPoint{700, 500}, NextPage: skillPoint{700, 100}, PanelClose: skillPoint{850, 350}}
	input, err := newSkillInput(mouse, cal)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	opened := input.click(context.Background(), "extract", skillPoint{})
	blocked := input.click(context.Background(), "row", skillPoint{100, 200})
	closed := input.click(context.Background(), "close-panel", skillPoint{})
	stillBlocked := input.click(context.Background(), "row", skillPoint{100, 200})
	input.confirmPanelClosed()
	resumed := input.click(context.Background(), "row", skillPoint{100, 200})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if opened != nil || blocked == nil || closed != nil || stillBlocked == nil || resumed != nil || mouse.clicks != 3 {
		t.Fatalf("opened=%v blocked=%v closed=%v stillBlocked=%v resumed=%v clicks=%d", opened, blocked, closed, stillBlocked, resumed, mouse.clicks)
	}
}

func TestCloseSkillPanelRequiresMatchingTitleAndVerifiedClosedImage(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	clicks, marked := 0, 0
	click := func() error { clicks++; return nil }
	verify := func(context.Context) (bool, error) { return true, nil }
	mark := func() { marked++ }
	// ============================================================================
	// ACT
	// ============================================================================
	wrong := closeSkillPanelSafely(context.Background(), "Aim", func(context.Context) (string, error) { return "Select the amount of Agility skill", nil }, click, verify, mark)
	closed := closeSkillPanelSafely(context.Background(), "Aim", func(context.Context) (string, error) { return "Select the amount of Aim skill", nil }, click, verify, mark)
	failedRead := closeSkillPanelSafely(context.Background(), "Aim", func(context.Context) (string, error) { return "Select the amount of Aim skill", nil }, click, func(context.Context) (bool, error) { return false, errors.New("capture failed") }, mark)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if wrong == nil || closed != nil || failedRead == nil || clicks != 2 || marked != 1 {
		t.Fatalf("wrong=%v closed=%v failedRead=%v clicks=%d marked=%d", wrong, closed, failedRead, clicks, marked)
	}
}

func TestClosedPanelReferenceMustDifferFromOpenPanel(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	closed := image.NewRGBA(image.Rect(0, 0, 100, 100))
	open := image.NewRGBA(closed.Bounds())
	draw.Draw(open, image.Rect(45, 45, 56, 56), &image.Uniform{C: color.White}, image.Point{}, draw.Src)
	// ============================================================================
	// ACT
	// ============================================================================
	patch, err := buildClosedPanelReference(closed, open, skillPoint{}, skillPoint{50, 50})
	_, ambiguous := buildClosedPanelReference(closed, closed, skillPoint{}, skillPoint{50, 50})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !patch.Region.contains(skillPoint{50, 50}) || len(patch.Pixels) == 0 || ambiguous == nil {
		t.Fatalf("patch=%+v err=%v ambiguous=%v", patch.Region, err, ambiguous)
	}
}

func TestScanInputHidesOverlaysForClickAndScroll(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	s, mouse := testSkillInput(t)
	calls := 0
	s.withHidden = func(_ context.Context, _ skillRect, action func() error) error { calls++; return action() }
	// ============================================================================
	// ACT
	// ============================================================================
	clickErr := s.click(context.Background(), "row", skillPoint{100, 200})
	scrollErr := s.scroll(context.Background(), skillPoint{100, 200}, 120)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if clickErr != nil || scrollErr != nil || calls != 2 || mouse.clicks != 1 || mouse.scrolls != 1 {
		t.Fatalf("click=%v scroll=%v calls=%d clicks=%d scrolls=%d", clickErr, scrollErr, calls, mouse.clicks, mouse.scrolls)
	}
}

func TestDetectedIncrementRejectsProtectedOrUnverifiedPoints(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	s, mouse := testSkillInput(t)
	allowed := skillRect{590, 580, 620, 600}
	// ============================================================================
	// ACT
	// ============================================================================
	wrong := s.clickDetectedIncrement(context.Background(), skillPoint{100, 100}, allowed)
	protected := s.clickDetectedIncrement(context.Background(), skillPoint{850, 750}, skillRect{800, 700, 950, 780})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if wrong == nil || protected == nil || mouse.clicks != 0 {
		t.Fatalf("wrong=%v protected=%v clicks=%d", wrong, protected, mouse.clicks)
	}
}

func (m *fakeSkillMouse) foreground() (skillWindow, error) {
	if m.otherForeground {
		return skillWindow{ID: 999}, nil
	}
	return m.window, nil
}
func (m *fakeSkillMouse) inspect(skillWindow) (skillWindow, error)      { return m.window, nil }
func (m *fakeSkillMouse) unobstructed(_ skillWindow, _ skillPoint) bool { return !m.covered }
func (m *fakeSkillMouse) move(p skillPoint) error {
	m.pos = p
	if m.afterMove != nil {
		m.afterMove()
	}
	return nil
}
func (m *fakeSkillMouse) position() (skillPoint, error) { return m.pos, nil }
func (m *fakeSkillMouse) click() error                  { m.clicks++; return nil }

func TestSkillClickHoldsBetweenPressAndRelease(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	var steps []string
	// ============================================================================
	// ACT
	// ============================================================================
	err := skillPressRelease(func() error { steps = append(steps, "down"); return nil }, func() { steps = append(steps, "hold") }, func() error { steps = append(steps, "up"); return nil })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || len(steps) != 3 || steps[0] != "down" || steps[1] != "hold" || steps[2] != "up" {
		t.Fatalf("unexpected click sequence: %v, %v", steps, err)
	}
}
func (m *fakeSkillMouse) scroll(int) error                { m.scrolls++; return nil }
func (m *fakeSkillMouse) targetWindow(skillPoint) uintptr { return 123 }

func TestMacWheelStepsPreserveDirectionAndReachTheGame(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	cases := []struct{ delta, want int }{{120, 3}, {-120, -3}, {1, 3}, {-1, -3}, {0, 0}}
	// ============================================================================
	// ACT AND ASSERT
	// ============================================================================
	for _, tc := range cases {
		if got := macSkillScrollLines(tc.delta); got != tc.want {
			t.Errorf("delta %d: got %d lines, want %d", tc.delta, got, tc.want)
		}
	}
}

func TestMacWheelRecoveryUsesSmallerSteps(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	cases := []struct{ delta, want int }{{40, 1}, {-40, -1}, {80, 2}, {-80, -2}}
	// ============================================================================
	// ACT AND ASSERT
	// ============================================================================
	for _, tc := range cases {
		if got := macSkillScrollLines(tc.delta); got != tc.want {
			t.Errorf("delta %d: got %d lines, want %d", tc.delta, got, tc.want)
		}
	}
}

func TestSkillInputRecordsBlockedClick(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	s, mouse := testSkillInput(t)
	mouse.covered = true
	report := &skillScanDiagnostic{}
	s.diagnostic = report
	// ============================================================================
	// ACT
	// ============================================================================
	err := s.click(context.Background(), "row", skillPoint{100, 200})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || mouse.clicks != 0 || report.ClickPosition == nil || *report.ClickPosition != (skillPoint{100, 200}) || report.ReceivingWindow != 123 {
		t.Fatalf("err=%v clicks=%d diagnostic=%+v", err, mouse.clicks, report)
	}
}

func TestSkillInputRejectsCoveredButtonRead(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	s, mouse := testSkillInput(t)
	mouse.covered = true
	// ============================================================================
	// ACT
	// ============================================================================
	err := s.checkRegion(context.Background(), skillRect{590, 590, 610, 610})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || mouse.clicks != 0 {
		t.Fatalf("covered button accepted: %v", err)
	}
}

func TestExtractionClickParksPointerSafely(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	s, mouse := testSkillInput(t)
	neutral := skillPoint{2, 2}
	// ============================================================================
	// ACT
	// ============================================================================
	err := s.clickExtractAndPark(context.Background(), neutral)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || mouse.clicks != 1 || mouse.pos != neutral || s.lastPosition != neutral {
		t.Fatalf("err=%v clicks=%d position=%+v", err, mouse.clicks, mouse.pos)
	}
}

func TestExtractionParkingRejectsUnsafePointAndPointerMovement(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	s, mouse := testSkillInput(t)
	// ============================================================================
	// ACT
	// ============================================================================
	unsafe := s.clickExtractAndPark(context.Background(), skillPoint{850, 720})
	mouse.afterMove = func() {
		if mouse.clicks == 1 {
			mouse.pos = skillPoint{10, 10}
		}
	}
	moved := s.clickExtractAndPark(context.Background(), skillPoint{2, 2})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if unsafe == nil || mouse.clicks != 1 || !errors.Is(moved, errSkillPointerMoved) {
		t.Fatalf("unsafe=%v moved=%v clicks=%d", unsafe, moved, mouse.clicks)
	}
}

func testSkillInput(t *testing.T) (*skillInput, *fakeSkillMouse) {
	t.Helper()
	w := skillWindow{ID: 42, Bounds: skillRect{0, 0, 1000, 800}}
	m := &fakeSkillMouse{window: w}
	s, err := newSkillInput(m, skillInputCalibration{Window: w, Grid: skillRect{0, 0, 500, 500}, Forbidden: skillRect{800, 700, 950, 780}, Extract: skillPoint{600, 600}, Increment: skillPoint{700, 650}, NextPage: skillPoint{490, 40}})
	if err != nil {
		t.Fatal(err)
	}
	return s, m
}

func TestSkillInputWindowChangesAndCancellation(t *testing.T) {
	// ARRANGE
	s, mouse := testSkillInput(t)
	mouse.afterMove = func() { mouse.window.ID = 99 }
	// ACT
	err := s.click(context.Background(), "extract", skillPoint{})
	// ASSERT
	if err == nil || mouse.clicks != 0 {
		t.Fatal("a changed game window must prevent click")
	}

	// ARRANGE
	s, mouse = testSkillInput(t)
	ctx, cancel := context.WithCancel(context.Background())
	mouse.afterMove = cancel
	// ACT
	err = s.scroll(ctx, skillPoint{10, 10}, -120)
	// ASSERT
	if err == nil || mouse.scrolls != 0 {
		t.Fatal("cancellation must prevent scroll")
	}

	// ARRANGE
	s, mouse = testSkillInput(t)
	mouse.afterMove = func() { mouse.pos = skillPoint{900, 750} }
	// ACT
	err = s.click(context.Background(), "increment", skillPoint{})
	// ASSERT
	if err == nil || mouse.clicks != 0 {
		t.Fatal("pointer movement must prevent click")
	}
}

func TestSkillInputRearmTracksPointerBeforeRetry(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	s, mouse := testSkillInput(t)
	if err := s.click(context.Background(), "extract", skillPoint{}); err != nil {
		t.Fatal(err)
	}
	mouse.pos = skillPoint{100, 100}
	// ============================================================================
	// ACT
	// ============================================================================
	moved := s.click(context.Background(), "increment", skillPoint{})
	if err := s.rearm(context.Background()); err != nil {
		t.Fatal(err)
	}
	mouse.pos = skillPoint{110, 110}
	movedAgain := s.click(context.Background(), "increment", skillPoint{})
	if err := s.rearm(context.Background()); err != nil {
		t.Fatal(err)
	}
	resumed := s.click(context.Background(), "increment", skillPoint{})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !errors.Is(moved, errSkillPointerMoved) || !errors.Is(movedAgain, errSkillPointerMoved) || resumed != nil || mouse.clicks != 2 {
		t.Fatalf("moved=%v movedAgain=%v resumed=%v clicks=%d", moved, movedAgain, resumed, mouse.clicks)
	}
}

func TestSkillInputAllowsOnlyCalibratedTargets(t *testing.T) {
	// ARRANGE
	s, mouse := testSkillInput(t)
	// ACT
	err1 := s.click(context.Background(), "row", skillPoint{850, 720})
	err2 := s.click(context.Background(), "confirm", skillPoint{})
	err3 := s.click(context.Background(), "increment", skillPoint{})
	// ASSERT
	if err1 == nil || err2 == nil || err3 != nil || mouse.clicks != 1 {
		t.Fatal("input target restrictions failed")
	}
}

func TestSkillInputRejectsOverlappingCalibration(t *testing.T) {
	// ARRANGE
	w := skillWindow{ID: 1, Bounds: skillRect{0, 0, 100, 100}}
	mouse := &fakeSkillMouse{window: w}
	cal := skillInputCalibration{Window: w, Grid: skillRect{0, 0, 80, 80}, Forbidden: skillRect{70, 70, 90, 90}, Extract: skillPoint{1, 1}, Increment: skillPoint{2, 2}, NextPage: skillPoint{3, 3}}
	// ACT
	_, err := newSkillInput(mouse, cal)
	// ASSERT
	if err == nil {
		t.Fatal("grid overlapping confirmation area must be rejected")
	}
}

func TestSkillInputAllowsUnfocusedGameAndRejectsCoveredTargets(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	s, mouse := testSkillInput(t)
	mouse.otherForeground = true
	// ============================================================================
	// ACT
	// ============================================================================
	unfocused := s.click(context.Background(), "extract", skillPoint{})
	mouse.covered = true
	covered := s.click(context.Background(), "increment", skillPoint{})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if unfocused != nil || covered == nil || mouse.clicks != 1 {
		t.Fatalf("unfocused=%v covered=%v clicks=%d", unfocused, covered, mouse.clicks)
	}
	// A window that becomes covered after pointer movement must also stop.
	s, mouse = testSkillInput(t)
	mouse.afterMove = func() { mouse.covered = true }
	if err := s.click(context.Background(), "extract", skillPoint{}); err == nil || mouse.clicks != 0 {
		t.Fatal("new obstruction must prevent click")
	}
}
