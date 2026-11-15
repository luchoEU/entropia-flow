package main

import (
	"context"
	"fmt"
	"image"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"golang.org/x/image/draw"
)

type craftingScreenResult struct {
	Number  int     `json:"number"`
	Outcome string  `json:"outcome"`
	Value   float64 `json:"value"`
}
type craftingScreenReading struct {
	Blueprint string                 `json:"blueprint"`
	Results   []craftingScreenResult `json:"results"`
}

var craftingBlueprintLine = regexp.MustCompile(`(?i)^([\p{L}\p{N}][\p{L}\p{N}' .\-]*\s+Blueprint(?:\s*\(L\))?)$`)
var craftingResultLine = regexp.MustCompile(`(?i)^\s*(\d+)\s+(Near\s+Success|Success|Failed)\s+(\d+(?:\.\d+)?)\b`)

// Require the construction screen and a unique blueprint before trusting OCR.
func parseCraftingScreen(lines []skillOCRLine) (craftingScreenReading, error) {
	construction, session, results := false, false, false
	names := map[string]bool{}
	rows := map[int]craftingScreenResult{}
	for _, line := range append(lines, craftingOCRRows(lines)...) {
		text := strings.TrimSpace(line.text)
		lower := strings.ToLower(text)
		construction = construction || strings.Contains(lower, "construction")
		session = session || strings.Contains(lower, "session")
		results = results || strings.Contains(lower, "results")
		if match := craftingBlueprintLine.FindStringSubmatch(text); match != nil {
			names[strings.TrimSpace(match[1])] = true
		}
		if match := craftingResultLine.FindStringSubmatch(text); match != nil {
			number, err := strconv.Atoi(match[1])
			if err != nil || number < 1 {
				continue
			}
			outcome := strings.ToLower(strings.Join(strings.Fields(match[2]), " "))
			value, err := strconv.ParseFloat(match[3], 64)
			if err != nil {
				continue
			}
			row := craftingScreenResult{number, outcome, value}
			if old, exists := rows[number]; exists && old != row {
				return craftingScreenReading{}, fmt.Errorf("ambiguous crafting result")
			}
			rows[number] = row
		}
	}
	if !construction || !session || !results || len(names) != 1 {
		return craftingScreenReading{}, fmt.Errorf("construction session is not clearly visible")
	}
	reading := craftingScreenReading{Results: []craftingScreenResult{}}
	for name := range names {
		reading.Blueprint = name
	}
	for _, row := range rows {
		reading.Results = append(reading.Results, row)
	}
	sort.Slice(reading.Results, func(i, j int) bool { return reading.Results[i].Number < reading.Results[j].Number })
	return reading, nil
}

// OCR can return a table's number, outcome, and value as separate text boxes.
func craftingOCRRows(lines []skillOCRLine) []skillOCRLine {
	boxes := make([]skillOCRLine, 0, len(lines))
	for _, line := range lines {
		if line.bounds.valid() {
			boxes = append(boxes, line)
		}
	}
	sort.Slice(boxes, func(i, j int) bool { return boxes[i].bounds.Top < boxes[j].bounds.Top })
	var groups [][]skillOCRLine
	for _, box := range boxes {
		center := (box.bounds.Top + box.bounds.Bottom) / 2
		if len(groups) == 0 {
			groups = append(groups, []skillOCRLine{box})
			continue
		}
		group := groups[len(groups)-1]
		first := group[0].bounds
		tolerance := max(3, min(first.Bottom-first.Top, box.bounds.Bottom-box.bounds.Top)/2)
		if absPanel(center-(first.Top+first.Bottom)/2) > tolerance {
			groups = append(groups, []skillOCRLine{box})
		} else {
			groups[len(groups)-1] = append(group, box)
		}
	}
	var rows []skillOCRLine
	for _, group := range groups {
		if len(group) < 2 {
			continue
		}
		sort.Slice(group, func(i, j int) bool { return group[i].bounds.Left < group[j].bounds.Left })
		parts := make([]string, 0, len(group))
		for _, item := range group {
			parts = append(parts, item.text)
		}
		rows = append(rows, skillOCRLine{text: strings.Join(parts, " ")})
	}
	return rows
}

func (s *skillService) handleCraftingRead(owner *directPeer, request skillRPC) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() {
		select {
		case <-owner.done:
			cancel()
		case <-ctx.Done():
		}
	}()
	var matches []craftingScreenReading
	for _, bounds := range s.miningDisplays() {
		if ctx.Err() != nil {
			return
		}
		img, err := s.miningCapture(bounds)
		if err != nil || img == nil {
			continue
		}
		img = craftingOCRImage(img)
		lines, err := s.genericOCR(ctx, img, skillPoint{X: bounds.Min.X, Y: bounds.Min.Y})
		var reading craftingScreenReading
		if err == nil {
			reading, err = parseCraftingScreen(lines)
		}
		if err != nil && s.genericFallbackOCR != nil {
			lines, err = s.genericFallbackOCR(ctx, img, skillPoint{X: bounds.Min.X, Y: bounds.Min.Y})
			if err == nil {
				reading, err = parseCraftingScreen(lines)
			}
		}
		if err == nil {
			matches = append(matches, reading)
		}
	}
	if ctx.Err() != nil {
		return
	}
	if len(matches) != 1 {
		skillRespond(owner, request.RequestID, nil, fmt.Errorf("construction session is unavailable or ambiguous"))
		return
	}
	skillRespond(owner, request.RequestID, matches[0], nil)
}

// Keep high-resolution displays within the OCR engine's input limit.
func craftingOCRImage(img image.Image) image.Image {
	b := img.Bounds()
	area := float64(b.Dx()) * float64(b.Dy())
	if area <= 4_000_000 || area == 0 {
		return img
	}
	scale := math.Sqrt(4_000_000 / area)
	w, h := max(1, int(float64(b.Dx())*scale)), max(1, int(float64(b.Dy())*scale))
	resized := image.NewRGBA(image.Rect(0, 0, w, h))
	draw.CatmullRom.Scale(resized, resized.Bounds(), img, b, draw.Src, nil)
	return resized
}
