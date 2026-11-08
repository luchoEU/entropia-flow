package main

import (
	"context"
	"errors"
	"fmt"
	"reflect"
)

// Retry an interrupted action only after the user continues and the viewport
// still exactly matches the one on which the action was based.
type resumableSkillScreen struct {
	screen  skillScreenReader
	pause   func(context.Context) error
	rearm   func(context.Context) error
	resumed func()
	view    skillViewport
	hasView bool
}

func (s *resumableSkillScreen) viewport(ctx context.Context) (skillViewport, error) {
	view, err := s.screen.viewport(ctx)
	if err == nil {
		s.view = view
		s.hasView = true
	}
	return view, err
}
func (s *resumableSkillScreen) retry(ctx context.Context, action func() error) error {
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		err := action()
		if !errors.Is(err, errSkillPointerMoved) {
			return err
		}
		if !s.hasView {
			return fmt.Errorf("cannot safely resume without a verified viewport")
		}
		if err = s.pause(ctx); err != nil {
			return err
		}
		if err = ctx.Err(); err != nil {
			return err
		}
		if err = s.rearm(ctx); err != nil {
			return err
		}
		view, err := s.screen.viewport(ctx)
		if err != nil {
			return err
		}
		if !reflect.DeepEqual(view, s.view) {
			return fmt.Errorf("game page or visible rows changed while paused")
		}
		s.resumed()
	}
}
func (s *resumableSkillScreen) maximum(ctx context.Context, row skillVisibleRow) (string, error) {
	var value string
	err := s.retry(ctx, func() error { var err error; value, err = s.screen.maximum(ctx, row); return err })
	return value, err
}
func (s *resumableSkillScreen) scrollDown(ctx context.Context) error {
	return s.retry(ctx, func() error { return s.screen.scrollDown(ctx) })
}
func (s *resumableSkillScreen) nextPage(ctx context.Context) error {
	return s.retry(ctx, func() error { return s.screen.nextPage(ctx) })
}
