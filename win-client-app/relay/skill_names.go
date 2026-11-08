package main

import (
	_ "embed"
	"fmt"
	"strings"
	"unicode"
)

// Catalog sourced from Entropia Central skills database, 2026-11-08.
//
//go:embed skill_names.txt
var skillNamesText string

func normalizeSkillName(s string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(s) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func skillEditDistance(a, b string) int {
	x, y := []rune(a), []rune(b)
	prior := make([]int, len(y)+1)
	for j := range prior {
		prior[j] = j
	}
	for i, ra := range x {
		current := make([]int, len(y)+1)
		current[0] = i + 1
		for j, rb := range y {
			cost := 0
			if ra != rb {
				cost = 1
			}
			current[j+1] = min(prior[j+1]+1, current[j]+1, prior[j]+cost)
		}
		prior = current
	}
	return prior[len(y)]
}

func resolveSkillName(text string) (string, error) {
	input := normalizeSkillName(text)
	if len(input) < 3 {
		return "", fmt.Errorf("unrecognized skill name")
	}
	best, bestDistance, tied := "", int(^uint(0)>>1), false
	for _, name := range strings.Split(strings.TrimSpace(skillNamesText), "\n") {
		name = strings.TrimSpace(name)
		target := normalizeSkillName(name)
		distance := skillEditDistance(input, target)
		if distance < bestDistance {
			best, bestDistance, tied = name, distance, false
		} else if distance == bestDistance {
			tied = true
		}
	}
	limit := len(input) / 2
	if limit > 4 {
		limit = 4
	}
	if len(input) <= 3 {
		limit = 0
	}
	if best == "" || tied || bestDistance > limit || (bestDistance > 2 && !strings.HasPrefix(normalizeSkillName(best), input[:min(3, len(input))])) {
		return "", fmt.Errorf("unknown or ambiguous skill name")
	}
	return best, nil
}

func skillPointsConsensus(readings []string) (string, error) {
	if len(readings) < 2 {
		return "", fmt.Errorf("insufficient skill points readings")
	}
	canonical := ""
	for _, reading := range readings {
		reading = strings.TrimSpace(reading)
		if !skillPointsPattern.MatchString(reading) {
			return "", fmt.Errorf("unreadable skill points")
		}
		reading = strings.ReplaceAll(reading, ",", "")
		if canonical != "" && reading != canonical {
			return "", fmt.Errorf("conflicting skill points readings")
		}
		canonical = reading
	}
	return canonical, nil
}
