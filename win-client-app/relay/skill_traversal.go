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

// traverseSkills stops on uncertainty and emits only completed records.
func traverseSkills(ctx context.Context, screen skillScreenReader, emit func(skillScanResult), progress func(int)) error {
	seen := make(map[string]int)
	for page := 1; page <= 7; page++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		progress(page)
		firstView := true
		var previous []string
		for {
			if err := ctx.Err(); err != nil {
				return err
			}
			view, err := screen.viewport(ctx)
			if err != nil {
				return err
			}
			if view.Page != page || (firstView && !view.AtTop) || len(view.Rows) == 0 {
				return fmt.Errorf("unexpected viewport on page %d", page)
			}
			thisView := make(map[string]bool)
			var ordered []string
			for _, row := range view.Rows {
				name := strings.TrimSpace(row.Name)
				if name == "" || !skillPointsPattern.MatchString(row.Points) || thisView[name] {
					return fmt.Errorf("unreadable or duplicate row on page %d", page)
				}
				thisView[name] = true
				ordered = append(ordered, name)
				if otherPage, ok := seen[name]; ok && otherPage != page {
					return fmt.Errorf("skill %q appeared on multiple pages", name)
				}
			}
			if !firstView {
				overlap := false
				for n := 1; n <= len(previous) && n <= len(ordered); n++ {
					if strings.Join(previous[len(previous)-n:], "\x00") == strings.Join(ordered[:n], "\x00") {
						overlap = true
						break
					}
				}
				if !overlap {
					return fmt.Errorf("cannot verify row overlap on page %d", page)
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
			previous = ordered
			firstView = false
			if err := screen.scrollDown(ctx); err != nil {
				return err
			}
		}
		if page < 7 {
			if err := screen.nextPage(ctx); err != nil {
				return err
			}
		}
	}
	return nil
}
