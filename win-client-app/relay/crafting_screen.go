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
	"time"
	"unicode"

	"golang.org/x/image/draw"
)

type craftingScreenResult struct {
	Number  int     `json:"number"`
	Outcome string  `json:"outcome"`
	Value   float64 `json:"value"`
}
type craftingScreenReading struct {
	Blueprint       string                 `json:"blueprint"`
	Results         []craftingScreenResult `json:"results"`
	Diagnostic      string                 `json:"diagnostic,omitempty"`
	DiagnosticError string                 `json:"diagnosticError,omitempty"`
}

var craftingBlueprintLine = regexp.MustCompile(`(?i)^([\p{L}\p{N}][\p{L}\p{N}' .\-()]*\s+Blueprint(?:\s*\(L\))?)$`)
var craftingBlueprintPart = regexp.MustCompile(`^[\p{L}\p{N}][\p{L}\p{N}' .\-()]*$`)
var craftingResultLine = regexp.MustCompile(`(?i)^\s*(\d+)\s+(Near\s*Success|Success|Failed)\s+(\d+(?:\.\d+)?)\b`)

// Require the construction screen and a unique blueprint before trusting OCR.
func parseCraftingScreen(lines []skillOCRLine) (craftingScreenReading, error) {
	construction, session, results := false, false, false
	names := map[string]bool{}
	rows := map[int]craftingScreenResult{}
	lines = craftingWindowLines(lines)
	for _, line := range append(lines, craftingOCRRows(lines)...) {
		text := strings.TrimSpace(line.text)
		lower := strings.ToLower(text)
		construction = construction || strings.Contains(lower, "construction")
		session = session || strings.Contains(lower, "session")
		results = results || strings.Contains(lower, "results")
		if match := craftingResultLine.FindStringSubmatch(text); match != nil {
			number, err := strconv.Atoi(match[1])
			if err != nil || number < 1 {
				continue
			}
			outcome := strings.ToLower(strings.Join(strings.Fields(match[2]), " "))
			if outcome == "nearsuccess" {
				outcome = "near success"
			}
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
	for _, candidate := range craftingBlueprintCandidates(lines) {
		names[candidate.text] = true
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

// Recover word boundaries lost by OCR without guessing catalog spelling.
func craftingRestoreSpaces(text string) string {
	var result strings.Builder
	var previous rune
	for _, current := range text {
		if (unicode.IsDigit(previous) && unicode.IsLetter(current)) || (unicode.IsLower(previous) && unicode.IsUpper(current)) {
			result.WriteByte(' ')
		}
		result.WriteRune(current)
		previous = current
	}
	return result.String()
}

// Blueprint names may wrap into adjacent, aligned OCR rows. Keep their union
// so calibration and subsequent bounded reads use the same complete candidate.
func craftingBlueprintCandidates(lines []skillOCRLine) []skillOCRLine {
	boxes := append([]skillOCRLine{}, lines...)
	for _, row := range craftingOCRRows(lines) {
		var parts []skillOCRLine
		for _, line := range lines {
			b, r := line.bounds, row.bounds
			if b.valid() && b.Left >= r.Left && b.Right <= r.Right && b.Top >= r.Top && b.Bottom <= r.Bottom {
				parts = append(parts, line)
			}
		}
		sort.Slice(parts, func(i, j int) bool { return parts[i].bounds.Left < parts[j].bounds.Left })
		coherent := len(parts) > 1
		for i := 1; i < len(parts); i++ {
			previous, current := parts[i-1].bounds, parts[i].bounds
			if current.Left < previous.Right || current.Left-previous.Right > max(20, 2*max(previous.Bottom-previous.Top, current.Bottom-current.Top)) {
				coherent = false
			}
		}
		if coherent {
			boxes = append(boxes, row)
		}
	}
	var candidates []skillOCRLine
	var extend func(skillOCRLine, map[int]bool, int)
	extend = func(current skillOCRLine, used map[int]bool, depth int) {
		var previous []int
		if current.bounds.valid() && depth < 3 {
			for i, line := range boxes {
				b, c := line.bounds, current.bounds
				text := strings.TrimSpace(line.text)
				if used[i] || !b.valid() || b.Top >= c.Top || b.Bottom-c.Top > min(b.Bottom-b.Top, c.Bottom-c.Top)/3 || c.Top-b.Bottom > max(6, b.Bottom-b.Top) ||
					min(b.Right, c.Right) <= max(b.Left, c.Left) || (absPanel(b.Left-c.Left) > max(12, b.Bottom-b.Top) && absPanel((b.Left+b.Right)-(c.Left+c.Right)) > 2*max(12, b.Bottom-b.Top)) ||
					!craftingBlueprintPart.MatchString(text) {
					continue
				}
				lower := strings.ToLower(text)
				if lower == "construction" || lower == "session" || lower == "results" || lower == "value" || strings.Contains(lower, "blueprint") {
					continue
				}
				previous = append(previous, i)
			}
		}
		if len(previous) == 0 {
			current.text = craftingRestoreSpaces(strings.Join(strings.Fields(current.text), " "))
			if craftingBlueprintLine.MatchString(current.text) {
				candidates = append(candidates, current)
			}
			return
		}
		for _, i := range previous {
			line := boxes[i]
			next := skillOCRLine{text: strings.TrimSpace(line.text) + " " + current.text, bounds: skillRect{Left: min(line.bounds.Left, current.bounds.Left), Top: line.bounds.Top, Right: max(line.bounds.Right, current.bounds.Right), Bottom: current.bounds.Bottom}}
			used[i] = true
			extend(next, used, depth+1)
			delete(used, i)
		}
	}
	for i, line := range boxes {
		text := strings.Join(strings.Fields(line.text), " ")
		if !strings.HasSuffix(strings.ToLower(text), "blueprint") && !strings.HasSuffix(strings.ToLower(text), "blueprint (l)") {
			continue
		}
		line.text = text
		extend(line, map[int]bool{i: true}, 1)
	}
	return candidates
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
		bounds := group[0].bounds
		for _, item := range group {
			parts = append(parts, item.text)
			bounds.Left = min(bounds.Left, item.bounds.Left)
			bounds.Top = min(bounds.Top, item.bounds.Top)
			bounds.Right = max(bounds.Right, item.bounds.Right)
			bounds.Bottom = max(bounds.Bottom, item.bounds.Bottom)
		}
		rows = append(rows, skillOCRLine{text: strings.Join(parts, " "), bounds: bounds})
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
	var reading craftingScreenReading
	var report craftingDiagnostic
	var err error
	if request.Action == "crafting-calibrate" {
		reading, report, err = s.calibrateCrafting(ctx, owner)
	} else {
		reading, report, err = s.readCalibratedCrafting(ctx, owner)
	}
	reading, err = finishCraftingDiagnostic(reading, report, err, s.saveCraftingDiagnostic)
	if ctx.Err() != nil {
		return
	}
	skillRespond(owner, request.RequestID, reading, err)
}

func finishCraftingDiagnostic(reading craftingScreenReading, report craftingDiagnostic, err error, save func(craftingDiagnostic) (string, error)) (craftingScreenReading, error) {
	var location string
	var saveErr error
	if save != nil {
		location, saveErr = save(report)
	}
	if err != nil {
		if saveErr != nil {
			err = fmt.Errorf("%w. Diagnostic could not be saved: %v", err, saveErr)
		} else if location != "" {
			err = fmt.Errorf("%w. Diagnostic saved at %s", err, location)
		}
		return reading, err
	}
	reading.Diagnostic = location
	if saveErr != nil {
		reading.DiagnosticError = fmt.Sprintf("Diagnostic could not be saved: %v", saveErr)
	}
	return reading, nil
}

func (s *skillService) readCraftingScreen(ctx context.Context) (craftingScreenReading, craftingDiagnostic, error) {
	return s.readCraftingScreenInWindow(ctx, nil)
}

func (s *skillService) readCraftingScreenInWindow(ctx context.Context, window *skillWindow) (craftingScreenReading, craftingDiagnostic, error) {
	started := time.Now()
	report := craftingDiagnostic{Time: started.UTC(), Stage: "capture", Outcome: "failure"}
	finish := func(reading craftingScreenReading, err error) (craftingScreenReading, craftingDiagnostic, error) {
		report.ElapsedMs = float64(time.Since(started).Microseconds()) / 1000
		if err != nil {
			report.Error = err.Error()
			if ctx.Err() != nil {
				report.Outcome = "cancelled"
			}
		} else {
			report.Stage, report.Outcome = "complete", "success"
		}
		return reading, report, err
	}
	var matches []craftingScreenReading
	captured, recognized := 0, 0
	var captureErr, ocrErr error
	own, covered := s.ownWindows(), false
	for _, bounds := range s.miningDisplays() {
		if window != nil {
			bounds = bounds.Intersect(image.Rect(window.Bounds.Left, window.Bounds.Top, window.Bounds.Right, window.Bounds.Bottom))
			if bounds.Empty() {
				continue
			}
		}
		if ctx.Err() != nil {
			return finish(craftingScreenReading{}, ctx.Err())
		}
		report.Stage = "capture"
		display := craftingDiagnosticDisplay{Bounds: bounds}
		img, err := s.miningCapture(bounds)
		if err != nil || img == nil {
			if err != nil {
				display.Error = err.Error()
			} else {
				display.Error = "Empty capture"
			}
			captureErr = fmt.Errorf("%s", display.Error)
			report.Displays = append(report.Displays, display)
			continue
		}
		captured++
		display.capture = img
		img = craftingOCRImage(img)
		display.OCRSize = img.Bounds().Size()
		report.Stage = "ocr"
		read := func(engine string, recognize func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error)) (craftingScreenReading, error) {
			begin := time.Now()
			lines, readErr := recognize(ctx, img, skillPoint{X: bounds.Min.X, Y: bounds.Min.Y})
			if readErr != nil {
				ocrErr = readErr
			} else {
				recognized++
			}
			attempt := craftingDiagnosticAttempt{Engine: engine, ElapsedMs: float64(time.Since(begin).Microseconds()) / 1000}
			lines, ignored := craftingSplitOwnText(lines, own, display)
			for _, line := range ignored {
				attempt.Ignored = append(attempt.Ignored, craftingDiagnosticLine{Text: line.text, Bounds: line.bounds})
			}
			for _, line := range lines {
				attempt.Lines = append(attempt.Lines, craftingDiagnosticLine{Text: line.text, Bounds: line.bounds})
			}
			var value craftingScreenReading
			if readErr == nil {
				value, readErr = parseCraftingScreen(lines)
				area := craftingWindowArea(lines, display)
				if !area.Empty() && (craftingResultsCovered(lines, own, display, area.Max.Y) || (readErr != nil && craftingOverlaps(area, own))) {
					covered, readErr = true, fmt.Errorf(craftingOverlayMessage)
				}
			}
			if readErr != nil {
				attempt.Error = readErr.Error()
			} else {
				attempt.Reading = &value
			}
			display.Attempts = append(display.Attempts, attempt)
			return value, readErr
		}
		reading, err := read("automatic (RapidOCR with Tesseract fallback)", s.genericOCR)
		if err != nil && s.genericFallbackOCR != nil && ctx.Err() == nil {
			reading, err = read("Tesseract", s.genericFallbackOCR)
		}
		report.Displays = append(report.Displays, display)
		if err == nil {
			matches = append(matches, reading)
		}
	}
	if ctx.Err() != nil {
		return finish(craftingScreenReading{}, ctx.Err())
	}
	if captured == 0 {
		report.Stage = "capture"
		if captureErr == nil {
			captureErr = fmt.Errorf("no displays available")
		}
		return finish(craftingScreenReading{}, fmt.Errorf("screen capture failed: %v; check screen recording permission and display availability", captureErr))
	}
	if recognized == 0 && ocrErr != nil {
		report.Stage = "ocr"
		return finish(craftingScreenReading{}, fmt.Errorf("crafting OCR unavailable: %w", ocrErr))
	}
	report.Stage = "validation"
	if len(matches) == 0 && covered {
		return finish(craftingScreenReading{}, fmt.Errorf(craftingOverlayMessage))
	}
	if len(matches) != 1 {
		return finish(craftingScreenReading{}, fmt.Errorf("construction session is unavailable or ambiguous"))
	}
	return finish(matches[0], nil)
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
