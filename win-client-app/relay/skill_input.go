package main

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"
)

// SkillInput is deliberately independent of relay routing. Callers must first
// verify the game screen and calibration; arbitrary relay messages cannot drive it.
type skillPoint struct {
	X int `json:"x"`
	Y int `json:"y"`
}
type skillRect struct {
	Left   int `json:"left"`
	Top    int `json:"top"`
	Right  int `json:"right"`
	Bottom int `json:"bottom"`
}

func translateSkillRect(rect skillRect, x, y int) skillRect {
	return skillRect{rect.Left + x, rect.Top + y, rect.Right + x, rect.Bottom + y}
}

func (r skillRect) valid() bool { return r.Right > r.Left && r.Bottom > r.Top }
func (r skillRect) contains(p skillPoint) bool {
	return p.X >= r.Left && p.X < r.Right && p.Y >= r.Top && p.Y < r.Bottom
}
func (r skillRect) containsRect(other skillRect) bool {
	return r.valid() && other.valid() && other.Left >= r.Left && other.Top >= r.Top && other.Right <= r.Right && other.Bottom <= r.Bottom
}

type skillWindow struct {
	ID     uintptr   `json:"id"`
	Bounds skillRect `json:"bounds"`
	Title  string    `json:"title"`
}
type skillMouse interface {
	foreground() (skillWindow, error)
	inspect(skillWindow) (skillWindow, error)
	unobstructed(skillWindow, skillPoint) bool
	move(skillPoint) error
	position() (skillPoint, error)
	click() error
	scroll(int) error
}

func macSkillScrollLines(delta int) int {
	if delta == 0 {
		return 0
	}
	sign, magnitude := 1, delta
	if magnitude < 0 {
		sign, magnitude = -1, -magnitude
	}
	lines := 3
	if magnitude >= 40 && magnitude < 120 {
		lines = (magnitude + 39) / 40
	}
	return sign * lines
}

func skillPressRelease(down func() error, hold func(), up func() error) error {
	if err := down(); err != nil {
		return err
	}
	hold()
	return up()
}

type skillInputCalibration struct {
	Window     skillWindow `json:"window"`
	Grid       skillRect   `json:"grid"`
	Forbidden  skillRect   `json:"forbidden"`
	Extract    skillPoint  `json:"extract"`
	Increment  skillPoint  `json:"increment"`
	NextPage   skillPoint  `json:"nextPage"`
	PanelClose skillPoint  `json:"panelClose,omitempty"`
}

type skillInput struct {
	mu              sync.Mutex
	mouse           skillMouse
	cal             skillInputCalibration
	lastPosition    skillPoint
	hasLastPosition bool
	panelOpen       bool
	diagnostic      *skillScanDiagnostic
	withHidden      func(context.Context, skillRect, func() error) error
}

func (s *skillInput) hidden(ctx context.Context, region skillRect, action func() error) error {
	if s.withHidden != nil {
		return s.withHidden(ctx, region, action)
	}
	return action()
}

var errSkillPointerMoved = errors.New("pointer moved during scan")

func (s *skillInput) rearm(ctx context.Context) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.check(ctx); err != nil {
		return err
	}
	position, err := s.mouse.position()
	if err != nil {
		return err
	}
	s.lastPosition, s.hasLastPosition = position, true
	return nil
}

func newSkillInput(mouse skillMouse, cal skillInputCalibration) (*skillInput, error) {
	if mouse == nil || cal.Window.ID == 0 || !cal.Window.Bounds.containsRect(cal.Grid) || !cal.Window.Bounds.containsRect(cal.Forbidden) {
		return nil, errors.New("invalid game window or calibration bounds")
	}
	for _, p := range []skillPoint{cal.Extract, cal.Increment, cal.NextPage} {
		if !cal.Window.Bounds.contains(p) || cal.Forbidden.contains(p) {
			return nil, errors.New("unsafe calibrated control")
		}
	}
	if cal.PanelClose != (skillPoint{}) && (!cal.Window.Bounds.contains(cal.PanelClose) || cal.Forbidden.contains(cal.PanelClose)) {
		return nil, errors.New("unsafe panel close target")
	}
	if cal.Grid.Left < cal.Forbidden.Right && cal.Grid.Right > cal.Forbidden.Left && cal.Grid.Top < cal.Forbidden.Bottom && cal.Grid.Bottom > cal.Forbidden.Top && (!cal.Window.Bounds.contains(cal.PanelClose) || cal.Forbidden.contains(cal.PanelClose) || cal.PanelClose == (skillPoint{})) {
		return nil, errors.New("grid overlaps confirmation area")
	}
	return &skillInput{mouse: mouse, cal: cal}, nil
}

// Called only after the caller has verified the panel is no longer visible.
func (s *skillInput) confirmPanelClosed() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.panelOpen = false
}

func (s *skillInput) check(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	current, err := s.mouse.inspect(s.cal.Window)
	if err != nil {
		return err
	}
	if current != s.cal.Window {
		return errors.New("game window is unavailable or its bounds changed")
	}
	return nil
}

func (s *skillInput) checkRegion(ctx context.Context, r skillRect) error {
	return s.hidden(ctx, r, func() error { return s.checkRegionHidden(ctx, r) })
}

func (s *skillInput) checkRegionHidden(ctx context.Context, r skillRect) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.cal.Window.Bounds.containsRect(r) {
		return errors.New("invalid scan region")
	}
	if err := s.check(ctx); err != nil {
		return err
	}
	if s.hasLastPosition {
		actual, err := s.mouse.position()
		if err != nil {
			return err
		}
		if actual != s.lastPosition {
			return errSkillPointerMoved
		}
	}
	points := []skillPoint{{r.Left, r.Top}, {r.Right - 1, r.Top}, {r.Left, r.Bottom - 1}, {r.Right - 1, r.Bottom - 1}, {(r.Left + r.Right) / 2, (r.Top + r.Bottom) / 2}}
	for _, p := range points {
		if !s.mouse.unobstructed(s.cal.Window, p) {
			return errors.New("game window is obstructed at the scan target; move any covering overlay")
		}
	}
	return s.check(ctx)
}

func (s *skillInput) move(ctx context.Context, p skillPoint) error {
	if err := s.check(ctx); err != nil {
		return err
	}
	if s.hasLastPosition {
		actual, err := s.mouse.position()
		if err != nil {
			return err
		}
		if actual != s.lastPosition {
			return errSkillPointerMoved
		}
	}
	if !s.mouse.unobstructed(s.cal.Window, p) {
		return errors.New("game window is obstructed at the scan target; move any covering overlay")
	}
	if err := s.mouse.move(p); err != nil {
		return err
	}
	s.lastPosition, s.hasLastPosition = p, true
	if err := s.check(ctx); err != nil {
		return err
	}
	if actual, err := s.mouse.position(); err != nil {
		return err
	} else if actual != p {
		return errSkillPointerMoved
	}
	if err := s.check(ctx); err != nil {
		return err
	}
	if !s.mouse.unobstructed(s.cal.Window, p) {
		return errors.New("game window is obstructed at the scan target; move any covering overlay")
	}
	return nil
}

// Only named calibrated controls and points inside the calibrated grid are accepted.
func (s *skillInput) click(ctx context.Context, target string, row skillPoint) error {
	var p skillPoint
	switch target {
	case "row":
		p = row
	case "extract":
		p = s.cal.Extract
	case "increment":
		p = s.cal.Increment
	case "next-page":
		p = s.cal.NextPage
	case "close-panel":
		p = s.cal.PanelClose
		if p == (skillPoint{}) || !s.cal.Window.Bounds.contains(p) {
			return errors.New("panel close target is not calibrated")
		}
	default:
		return fmt.Errorf("unknown scan target %q", target)
	}
	return s.hidden(ctx, skillRect{p.X, p.Y, p.X + 1, p.Y + 1}, func() error { return s.clickHidden(ctx, target, row) })
}

func (s *skillInput) clickHidden(ctx context.Context, target string, row skillPoint) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	var p skillPoint
	switch target {
	case "row":
		p = row
		if s.panelOpen && s.cal.PanelClose != (skillPoint{}) {
			return errors.New("close the extraction panel before selecting another row")
		}
		if !s.cal.Grid.contains(p) {
			return errors.New("row is outside calibrated grid")
		}
	case "extract":
		p = s.cal.Extract
	case "increment":
		p = s.cal.Increment
	case "next-page":
		p = s.cal.NextPage
		if s.panelOpen && s.cal.PanelClose != (skillPoint{}) {
			return errors.New("close the extraction panel before changing page")
		}
	case "close-panel":
		p = s.cal.PanelClose
		if p == (skillPoint{}) || !s.cal.Window.Bounds.contains(p) || !s.panelOpen {
			return errors.New("panel close target is unavailable")
		}
	default:
		return fmt.Errorf("unknown scan target %q", target)
	}
	if s.cal.Forbidden.contains(p) {
		return errors.New("target is in confirmation area")
	}
	if s.diagnostic != nil {
		s.diagnostic.ClickPosition = &skillPoint{X: p.X, Y: p.Y}
		s.diagnostic.ReceivingWindow = 0
		if receiver, ok := s.mouse.(interface{ targetWindow(skillPoint) uintptr }); ok {
			s.diagnostic.ReceivingWindow = receiver.targetWindow(p)
		}
	}
	if err := s.move(ctx, p); err != nil {
		return err
	}
	// Allow the game to process pointer movement before pressing a control.
	if target == "extract" {
		if err := skillWait(ctx, 200*time.Millisecond); err != nil {
			return err
		}
		if actual, err := s.mouse.position(); err != nil || actual != p || !s.mouse.unobstructed(s.cal.Window, p) {
			return errors.New("pointer or extraction target changed before click")
		}
	}
	if s.diagnostic != nil {
		if receiver, ok := s.mouse.(interface{ targetWindow(skillPoint) uintptr }); ok {
			s.diagnostic.ReceivingWindow = receiver.targetWindow(p)
		}
	}
	if err := s.mouse.click(); err != nil {
		return err
	}
	if target == "extract" && s.cal.PanelClose != (skillPoint{}) {
		s.panelOpen = true
	}
	return nil
}

func (s *skillInput) clickExtractAndPark(ctx context.Context, neutral skillPoint) error {
	if !s.cal.Grid.contains(neutral) || s.cal.Forbidden.contains(neutral) {
		return errors.New("unsafe neutral pointer position")
	}
	if err := s.checkRegion(ctx, skillRect{neutral.X, neutral.Y, neutral.X + 1, neutral.Y + 1}); err != nil {
		return err
	}
	if err := s.click(ctx, "extract", skillPoint{}); err != nil {
		return err
	}
	return s.hidden(ctx, skillRect{neutral.X, neutral.Y, neutral.X + 1, neutral.Y + 1}, func() error {
		s.mu.Lock()
		defer s.mu.Unlock()
		return s.move(ctx, neutral)
	})
}

func (s *skillInput) clickDetectedIncrement(ctx context.Context, p skillPoint, area skillRect) error {
	return s.hidden(ctx, skillRect{p.X, p.Y, p.X + 1, p.Y + 1}, func() error {
		s.mu.Lock()
		defer s.mu.Unlock()
		if !s.cal.Window.Bounds.containsRect(area) || !area.contains(p) || s.cal.Forbidden.contains(p) {
			return errors.New("unsafe detected increment arrow")
		}
		if s.diagnostic != nil {
			s.diagnostic.ClickPosition = &skillPoint{X: p.X, Y: p.Y}
		}
		if err := s.move(ctx, p); err != nil {
			return err
		}
		return s.mouse.click()
	})
}

func (s *skillInput) scroll(ctx context.Context, p skillPoint, delta int) error {
	return s.hidden(ctx, skillRect{p.X, p.Y, p.X + 1, p.Y + 1}, func() error { return s.scrollHidden(ctx, p, delta) })
}

func (s *skillInput) scrollHidden(ctx context.Context, p skillPoint, delta int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.panelOpen && s.cal.PanelClose != (skillPoint{}) {
		return errors.New("close the extraction panel before scrolling")
	}
	if !s.cal.Grid.contains(p) || s.cal.Forbidden.contains(p) || delta == 0 || delta > 120 || delta < -120 {
		return errors.New("unsafe scroll")
	}
	if err := s.move(ctx, p); err != nil {
		return err
	}
	return s.mouse.scroll(delta)
}
