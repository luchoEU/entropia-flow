package main

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"
)

type skillVisibleRow struct {
	Name, Points string
	Position     skillPoint
	Page         int
}
type skillViewport struct {
	Page            int
	AtTop, AtBottom bool
	Rows            []skillVisibleRow
}
type skillScanResult struct {
	Name    string `json:"name"`
	Points  string `json:"points"`
	Maximum string `json:"maximum"`
	Page    int    `json:"page"`
}

// A reader verifies the visible page and rows before returning them. Scroll
// and next must wait for the game's UI to settle before returning.
type skillScreenReader interface {
	viewport(context.Context) (skillViewport, error)
	maximum(context.Context, skillVisibleRow) (string, error)
	scrollDown(context.Context) error
	nextPage(context.Context) error
}

var skillPointsPattern = regexp.MustCompile(`^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$`)
var skillMaximumPattern = regexp.MustCompile(`^\d+$`)
var errSkillNotExtractable = errors.New("skill extraction is unavailable")

// Read each intermediate viewport while scrolling so every transition is checked.
func scrollPastScannedRows(ctx context.Context, screen skillScreenReader, start skillViewport, seen map[string]int) (skillViewport, error) {
	current := start
	for attempts := 0; attempts < 100; attempts++ {
		if err := screen.scrollDown(ctx); err != nil {
			return skillViewport{}, err
		}
		next, err := screen.viewport(ctx)
		if err != nil {
			return skillViewport{}, err
		}
		if next.Page != start.Page || len(next.Rows) == 0 {
			return skillViewport{}, fmt.Errorf("unexpected viewport while scrolling page %d", start.Page)
		}
		overlap := 0
		for n := 1; n <= len(current.Rows) && n <= len(next.Rows); n++ {
			match := true
			for i := 0; i < n; i++ {
				if current.Rows[len(current.Rows)-n+i].Name != next.Rows[i].Name {
					match = false
					break
				}
			}
			if match {
				overlap = n
			}
		}
		if overlap == 0 {
			return skillViewport{}, fmt.Errorf("cannot verify row overlap on page %d", start.Page)
		}
		moved := len(current.Rows) - overlap
		if moved == 0 && !next.AtBottom {
			return skillViewport{}, fmt.Errorf("scroll did not advance on page %d", start.Page)
		}
		for _, row := range current.Rows[:moved] {
			if _, ok := seen[strings.TrimSpace(row.Name)]; !ok {
				return skillViewport{}, fmt.Errorf("unscanned row moved out of view on page %d", start.Page)
			}
		}
		if next.AtBottom {
			return next, nil
		}
		oldVisible := false
		for _, row := range next.Rows {
			if _, ok := seen[strings.TrimSpace(row.Name)]; ok {
				oldVisible = true
				break
			}
		}
		if !oldVisible {
			return next, nil
		}
		// Stop before the next typical wheel step could move an unread row out.
		for i, row := range next.Rows {
			if _, ok := seen[strings.TrimSpace(row.Name)]; !ok && i < moved {
				return next, nil
			}
		}
		current = next
	}
	return skillViewport{}, fmt.Errorf("scroll limit reached on page %d", start.Page)
}

// traverseSkills stops on uncertainty and emits only completed records.
func traverseSkills(ctx context.Context, screen skillScreenReader, emit func(skillScanResult), progress func(int)) error {
	seen := make(map[string]int)
	for page := 1; page <= 7; page++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		progress(page)
		firstView := true
		var pending *skillViewport
		for {
			if err := ctx.Err(); err != nil {
				return err
			}
			var view skillViewport
			if pending != nil {
				view = *pending
				pending = nil
			} else {
				var err error
				view, err = screen.viewport(ctx)
				if err != nil {
					return err
				}
			}
			if view.Page != page || (firstView && !view.AtTop) || len(view.Rows) == 0 {
				return fmt.Errorf("unexpected viewport on page %d", page)
			}
			thisView := make(map[string]bool)
			for _, row := range view.Rows {
				name := strings.TrimSpace(row.Name)
				if name == "" || !skillPointsPattern.MatchString(row.Points) || thisView[name] {
					return fmt.Errorf("unreadable or duplicate row on page %d", page)
				}
				thisView[name] = true
				if otherPage, ok := seen[name]; ok && otherPage != page {
					return fmt.Errorf("skill %q appeared on multiple pages", name)
				}
			}
			newRows := 0
			for _, row := range view.Rows {
				if _, ok := seen[strings.TrimSpace(row.Name)]; ok {
					continue
				}
				if err := ctx.Err(); err != nil {
					return err
				}
				maximum, err := screen.maximum(ctx, row)
				unavailable := errors.Is(err, errSkillNotExtractable)
				if err != nil && !unavailable {
					return err
				}
				if err := ctx.Err(); err != nil {
					return err
				}
				if unavailable {
					maximum = ""
				} else if !skillMaximumPattern.MatchString(maximum) {
					return fmt.Errorf("unreadable maximum for %q", row.Name)
				}
				seen[strings.TrimSpace(row.Name)] = page
				newRows++
				emit(skillScanResult{Name: row.Name, Points: row.Points, Maximum: maximum, Page: page})
			}
			if view.AtBottom {
				break
			}
			if !firstView && newRows == 0 {
				return fmt.Errorf("scroll did not advance on page %d", page)
			}
			firstView = false
			next, err := scrollPastScannedRows(ctx, screen, view, seen)
			if err != nil {
				return err
			}
			pending = &next
		}
		if page < 7 {
			if err := screen.nextPage(ctx); err != nil {
				return err
			}
		}
	}
	return nil
}
