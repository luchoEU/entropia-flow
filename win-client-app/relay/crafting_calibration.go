package main

import (
	"context"
	"crypto/sha256"
	"fmt"
	"image"
	"image/draw"
	"regexp"

	xdraw "golang.org/x/image/draw"
	"strings"
	"sync"
	"time"
)

type craftingCalibration struct {
	mu                                     sync.Mutex
	display, anchor, blueprint, results    image.Rectangle
	construction                           image.Rectangle
	window                                 *skillWindow
	anchorImage                            image.Image
	anchorHash, blueprintHash, resultsHash [32]byte
	blueprintLines, resultLines            []skillOCRLine
}

// Allow small capture variations without accepting a substantially different anchor.
func craftingAnchorMatches(reference, current image.Image) bool {
	if reference == nil || current == nil || reference.Bounds().Size() != current.Bounds().Size() {
		return false
	}
	a, b := reference.Bounds(), current.Bounds()
	total, changed := 0, 0
	for y := 0; y < a.Dy(); y++ {
		for x := 0; x < a.Dx(); x++ {
			ar, ag, ab, _ := reference.At(a.Min.X+x, a.Min.Y+y).RGBA()
			br, bg, bb, _ := current.At(b.Min.X+x, b.Min.Y+y).RGBA()
			diff := func(v, w uint32) int { return absPanel(int(v>>8) - int(w>>8)) }
			if diff(ar, br)+diff(ag, bg)+diff(ab, bb) > 36 {
				changed++
			}
			total++
		}
	}
	return total > 0 && changed*100 <= total*5
}

func craftingImageHash(img image.Image) [32]byte {
	b := img.Bounds()
	rgba := image.NewRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
	draw.Draw(rgba, rgba.Bounds(), img, b.Min, draw.Src)
	return sha256.Sum256(rgba.Pix)
}
func craftingPadded(r image.Rectangle, x, y int, within image.Rectangle) image.Rectangle {
	return image.Rect(r.Min.X-x, r.Min.Y-y, r.Max.X+x, r.Max.Y+y).Intersect(within)
}
func craftingLineRect(line craftingDiagnosticLine, display craftingDiagnosticDisplay) image.Rectangle {
	if display.OCRSize.X <= 0 || display.OCRSize.Y <= 0 {
		return image.Rectangle{}
	}
	b := line.Bounds
	d := display.Bounds
	return image.Rect(d.Min.X+(b.Left-d.Min.X)*d.Dx()/display.OCRSize.X, d.Min.Y+(b.Top-d.Min.Y)*d.Dy()/display.OCRSize.Y, d.Min.X+(b.Right-d.Min.X)*d.Dx()/display.OCRSize.X, d.Min.Y+(b.Bottom-d.Min.Y)*d.Dy()/display.OCRSize.Y).Intersect(d)
}

// Calibration requires independently recognized window, blueprint, and result headers.
func craftingRegions(display craftingDiagnosticDisplay, reading craftingScreenReading) (*craftingCalibration, error) {
	var lines []craftingDiagnosticLine
	for _, attempt := range display.Attempts {
		if attempt.Reading != nil && attempt.Reading.Blueprint == reading.Blueprint {
			lines = attempt.Lines
		}
	}
	var raw []skillOCRLine
	for _, line := range lines {
		raw = append(raw, skillOCRLine{text: line.Text, bounds: line.Bounds})
	}
	window, windowFound := craftingWindow(raw)
	raw = craftingWindowLines(raw)
	lines = nil
	for _, line := range raw {
		lines = append(lines, craftingDiagnosticLine{Text: line.text, Bounds: line.bounds})
	}
	for _, line := range append(craftingOCRRows(raw), craftingBlueprintCandidates(raw)...) {
		lines = append(lines, craftingDiagnosticLine{Text: line.text, Bounds: line.bounds})
	}
	var anchor, blueprint, results, value image.Rectangle
	for _, line := range lines {
		text := strings.TrimSpace(line.Text)
		lower := strings.ToLower(text)
		r := craftingLineRect(line, display)
		if r.Empty() {
			continue
		}
		if lower == "construction" {
			if !anchor.Empty() && !anchor.Overlaps(r) {
				return nil, fmt.Errorf("ambiguous construction window")
			}
			anchor = r
		}
		if strings.EqualFold(text, reading.Blueprint) {
			if !blueprint.Empty() && !blueprint.Overlaps(r) {
				return nil, fmt.Errorf("ambiguous blueprint region")
			}
			blueprint = r
		}
		if lower == "results" && (results.Empty() || r.Min.Y > results.Min.Y) {
			results = r
		}
		if lower == "value" && (value.Empty() || r.Min.Y > value.Min.Y) {
			value = r
		}
	}
	if anchor.Empty() || blueprint.Empty() || results.Empty() || value.Empty() || value.Min.X <= results.Min.X || results.Min.Y < anchor.Max.Y || blueprint.Min.Y < anchor.Max.Y {
		return nil, fmt.Errorf("construction regions unavailable or ambiguous")
	}
	bounds := display.Bounds
	anchor = craftingPadded(anchor, 8, 6, bounds)
	blueprint = craftingPadded(blueprint, max(120, blueprint.Dx()), max(40, blueprint.Dy()*2), bounds)
	left := max(bounds.Min.X, results.Min.X-max(80, results.Dx()*2))
	right := min(bounds.Max.X, value.Max.X+max(40, value.Dx()))
	bottom := min(bounds.Max.Y, results.Min.Y+bounds.Dy()*2/3)
	results = image.Rect(left, max(bounds.Min.Y, results.Min.Y-8), right, bottom).Intersect(bounds)
	if anchor.Empty() || blueprint.Empty() || results.Empty() {
		return nil, fmt.Errorf("invalid construction regions")
	}
	calibration := &craftingCalibration{display: bounds, anchor: anchor, blueprint: blueprint, results: results}
	if windowFound {
		calibration.construction = craftingLineRect(craftingDiagnosticLine{Bounds: window}, display)
		calibration.blueprint = blueprint.Intersect(calibration.construction)
		calibration.results = results.Intersect(calibration.construction)
	}
	return calibration, nil
}

func (s *skillService) calibrateCrafting(ctx context.Context, owner *directPeer) (craftingScreenReading, craftingDiagnostic, error) {
	locate := s.craftingLocate
	if locate == nil {
		locate = locateCraftingGameWindow
	}
	window, windowErr := locate()
	if windowErr != nil {
		return craftingScreenReading{}, craftingDiagnostic{Time: time.Now().UTC(), Stage: "window", Outcome: "failure", Error: windowErr.Error()}, windowErr
	}
	reading, report, err := s.readCraftingScreenInWindow(ctx, window)
	if err != nil {
		return reading, report, err
	}
	var candidates []*craftingCalibration
	for _, display := range report.Displays {
		if cal, e := craftingRegions(display, reading); e == nil {
			candidates = append(candidates, cal)
		}
	}
	if len(candidates) != 1 {
		err = fmt.Errorf("construction regions unavailable or ambiguous")
		report.Stage, report.Outcome, report.Error = "calibration", "failure", err.Error()
		return craftingScreenReading{}, report, err
	}
	cal := candidates[0]
	cal.window = window
	if window != nil {
		bounds := image.Rect(window.Bounds.Left, window.Bounds.Top, window.Bounds.Right, window.Bounds.Bottom)
		cal.anchor = cal.anchor.Intersect(bounds)
		cal.blueprint = cal.blueprint.Intersect(bounds)
		cal.results = cal.results.Intersect(bounds)
		if cal.anchor.Empty() || cal.blueprint.Empty() || cal.results.Empty() {
			err = fmt.Errorf("construction regions are outside the game window")
			report.Stage, report.Outcome, report.Error = "calibration", "failure", err.Error()
			return craftingScreenReading{}, report, err
		}
	}
	for i := range report.Displays {
		if report.Displays[i].Bounds == cal.display {
			report.Displays[i].Regions = []image.Rectangle{cal.anchor, cal.blueprint, cal.results}
		}
	}
	img, err := s.miningCapture(cal.anchor)
	if err != nil || img == nil || img.Bounds().Size() != cal.anchor.Size() {
		if err == nil {
			err = fmt.Errorf("construction anchor unavailable")
		}
		report.Stage, report.Outcome, report.Error = "calibration", "failure", err.Error()
		return craftingScreenReading{}, report, err
	}
	cal.anchorHash = craftingImageHash(img)
	copyAnchor := image.NewRGBA(image.Rect(0, 0, img.Bounds().Dx(), img.Bounds().Dy()))
	draw.Draw(copyAnchor, copyAnchor.Bounds(), img, img.Bounds().Min, draw.Src)
	cal.anchorImage = copyAnchor
	verify := s.craftingVerify
	if verify == nil {
		verify = verifyCraftingGameWindow
	}
	if err = verify(window); err != nil {
		report.Stage, report.Outcome, report.Error = "calibration", "failure", err.Error()
		return craftingScreenReading{}, report, err
	}
	s.mu.Lock()
	if s.crafting == nil {
		s.crafting = make(map[*directPeer]*craftingCalibration)
	}
	s.crafting[owner] = cal
	s.mu.Unlock()
	return reading, report, nil
}

// Magnify the number column when the normal OCR omits result numbers.
func craftingFocusedNumbers(ctx context.Context, img image.Image, region image.Rectangle, lines []skillOCRLine, ocr func(context.Context, image.Image, skillPoint) ([]skillOCRLine, error)) ([]skillOCRLine, error) {
	var header *skillOCRLine
	outcomes, numbered := 0, 0
	for i := range lines {
		line := &lines[i]
		if strings.EqualFold(strings.TrimSpace(line.text), "RESULTS") && line.bounds.valid() {
			header = line
		}
		t := strings.ToLower(strings.ReplaceAll(strings.TrimSpace(line.text), " ", ""))
		if t == "success" || t == "nearsuccess" || t == "failed" {
			outcomes++
		}
	}
	for _, row := range craftingOCRRows(lines) {
		if craftingResultLine.MatchString(row.text) {
			numbered++
		}
	}
	if header == nil || outcomes == 0 || numbered >= outcomes {
		return nil, nil
	}
	width := header.bounds.Left - region.Min.X - 4
	if width < 8 || width >= region.Dx() {
		return nil, nil
	}
	crop := image.Rect(img.Bounds().Min.X, img.Bounds().Min.Y, img.Bounds().Min.X+width, img.Bounds().Max.Y)
	const scale = 3
	magnified := image.NewRGBA(image.Rect(0, 0, crop.Dx()*scale, crop.Dy()*scale))
	xdraw.CatmullRom.Scale(magnified, magnified.Bounds(), img, crop, draw.Src, nil)
	found, err := ocr(ctx, magnified, skillPoint{})
	if err != nil {
		return nil, err
	}
	var numbers []skillOCRLine
	for _, line := range found {
		if !regexp.MustCompile(`^[0-9]+$`).MatchString(strings.TrimSpace(line.text)) || !line.bounds.valid() {
			continue
		}
		b := line.bounds
		line.bounds = skillRect{Left: region.Min.X + b.Left/scale, Top: region.Min.Y + b.Top/scale, Right: region.Min.X + (b.Right+scale-1)/scale, Bottom: region.Min.Y + (b.Bottom+scale-1)/scale}
		duplicate := false
		for _, existing := range lines {
			if regexp.MustCompile(`^[0-9]+$`).MatchString(strings.TrimSpace(existing.text)) && existing.bounds.valid() && absPanel((existing.bounds.Top+existing.bounds.Bottom)-(line.bounds.Top+line.bounds.Bottom)) <= max(6, line.bounds.Bottom-line.bounds.Top) {
				duplicate = true
				break
			}
		}
		if !duplicate {
			numbers = append(numbers, line)
		}
	}
	return numbers, nil
}

func (s *skillService) readCalibratedCrafting(ctx context.Context, owner *directPeer) (craftingScreenReading, craftingDiagnostic, error) {
	started := time.Now()
	report := craftingDiagnostic{Time: started.UTC(), Stage: "verify", Outcome: "failure"}
	finish := func(result craftingScreenReading, err error) (craftingScreenReading, craftingDiagnostic, error) {
		report.ElapsedMs = float64(time.Since(started).Microseconds()) / 1000
		if err != nil {
			report.Error = err.Error()
			if ctx.Err() != nil {
				report.Outcome = "cancelled"
			}
		} else {
			report.Stage, report.Outcome = "complete", "success"
		}
		return result, report, err
	}
	s.mu.Lock()
	cal := s.crafting[owner]
	s.mu.Unlock()
	if cal == nil {
		return finish(craftingScreenReading{}, fmt.Errorf("construction window is not calibrated"))
	}
	cal.mu.Lock()
	defer cal.mu.Unlock()
	verify := s.craftingVerify
	if verify == nil {
		verify = verifyCraftingGameWindow
	}
	if err := verify(cal.window); err != nil {
		return finish(craftingScreenReading{}, err)
	}
	if ctx.Err() != nil {
		return finish(craftingScreenReading{}, ctx.Err())
	}
	anchor, err := s.miningCapture(cal.anchor)
	anchorReport := craftingDiagnosticDisplay{Bounds: cal.anchor, capture: anchor}
	if anchor != nil {
		anchorReport.OCRSize = anchor.Bounds().Size()
	}
	if err != nil {
		anchorReport.Error = err.Error()
	}
	report.Displays = append(report.Displays, anchorReport)
	if err != nil || anchor == nil || anchor.Bounds().Size() != cal.anchor.Size() || (craftingImageHash(anchor) != cal.anchorHash && !craftingAnchorMatches(cal.anchorImage, anchor)) {
		if craftingOverlaps(cal.anchor, s.ownWindows()) {
			return finish(craftingScreenReading{}, fmt.Errorf(craftingOverlayMessage))
		}
		return finish(craftingScreenReading{}, fmt.Errorf("construction window moved or is obscured"))
	}
	read := func(region image.Rectangle, oldHash *[32]byte, cache *[]skillOCRLine) error {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		img, err := s.miningCapture(region)
		display := craftingDiagnosticDisplay{Bounds: region}
		if err != nil || img == nil || img.Bounds().Size() != region.Size() {
			if err == nil {
				err = fmt.Errorf("incomplete capture")
			}
			display.Error = err.Error()
			report.Displays = append(report.Displays, display)
			return err
		}
		display.capture = img
		display.OCRSize = img.Bounds().Size()
		hash := craftingImageHash(img)
		if *cache != nil && hash == *oldHash {
			attempt := craftingDiagnosticAttempt{Engine: "cached"}
			for _, line := range *cache {
				attempt.Lines = append(attempt.Lines, craftingDiagnosticLine{Text: line.text, Bounds: line.bounds})
			}
			display.Attempts = append(display.Attempts, attempt)
			report.Displays = append(report.Displays, display)
			return nil
		}
		report.Stage = "ocr"
		begin := time.Now()
		lines, err := s.genericOCR(ctx, img, skillPoint{X: region.Min.X, Y: region.Min.Y})
		attempt := craftingDiagnosticAttempt{Engine: "automatic (RapidOCR with Tesseract fallback)", ElapsedMs: float64(time.Since(begin).Microseconds()) / 1000}
		if err == nil && region == cal.results {
			numbers, numberErr := craftingFocusedNumbers(ctx, img, region, lines, s.genericOCR)
			if numberErr != nil && ctx.Err() != nil {
				return ctx.Err()
			}
			if numberErr == nil {
				lines = append(lines, numbers...)
			}
		}
		// These captures are already in screen coordinates.
		lines, ignored := craftingSplitOwnText(lines, s.ownWindows(), craftingDiagnosticDisplay{Bounds: region, OCRSize: region.Size()})
		for _, line := range ignored {
			attempt.Ignored = append(attempt.Ignored, craftingDiagnosticLine{Text: line.text, Bounds: line.bounds})
		}
		for _, line := range lines {
			attempt.Lines = append(attempt.Lines, craftingDiagnosticLine{Text: line.text, Bounds: line.bounds})
		}
		if err != nil {
			attempt.Error = err.Error()
		}
		display.Attempts = append(display.Attempts, attempt)
		report.Displays = append(report.Displays, display)
		if err != nil {
			return err
		}
		*cache = lines
		*oldHash = hash
		return nil
	}
	if err := read(cal.blueprint, &cal.blueprintHash, &cal.blueprintLines); err != nil {
		return finish(craftingScreenReading{}, err)
	}
	if err := read(cal.results, &cal.resultsHash, &cal.resultLines); err != nil {
		return finish(craftingScreenReading{}, err)
	}
	// A wrapped name can extend beyond the region calibrated for the previous
	// selection. Retry across the verified display/window before trusting it.
	clipped := func(lines []skillOCRLine, region image.Rectangle) bool {
		for _, suffix := range lines {
			if !strings.Contains(strings.ToLower(suffix.text), "blueprint") || !suffix.bounds.valid() {
				continue
			}
			for _, line := range lines {
				b := line.bounds
				if b.valid() && b.Bottom <= suffix.bounds.Bottom && b.Top >= suffix.bounds.Top-3*max(20, suffix.bounds.Bottom-suffix.bounds.Top) &&
					(b.Left <= region.Min.X+3 || b.Right >= region.Max.X-3) {
					return true
				}
			}
		}
		return false
	}
	if clipped(cal.blueprintLines, cal.blueprint) {
		wide := image.Rect(cal.display.Min.X, cal.blueprint.Min.Y, cal.display.Max.X, cal.blueprint.Max.Y)
		if cal.window != nil {
			b := cal.window.Bounds
			wide = wide.Intersect(image.Rect(b.Left, b.Top, b.Right, b.Bottom))
		}
		if !cal.construction.Empty() {
			wide = wide.Intersect(cal.construction)
		}
		if wide == cal.blueprint || wide.Empty() {
			return finish(craftingScreenReading{}, fmt.Errorf("blueprint name is clipped"))
		}
		var hash [32]byte
		var expanded []skillOCRLine
		if err := read(wide, &hash, &expanded); err != nil {
			return finish(craftingScreenReading{}, err)
		}
		if clipped(expanded, wide) {
			return finish(craftingScreenReading{}, fmt.Errorf("blueprint name is clipped"))
		}
		cal.blueprint, cal.blueprintHash, cal.blueprintLines = wide, hash, expanded
	}
	lines := []skillOCRLine{{text: "CONSTRUCTION"}, {text: "SESSION"}}
	lines = append(lines, craftingBlueprintCandidates(cal.blueprintLines)...)
	lines = append(lines, cal.resultLines...)
	report.Stage = "validation"
	reading, err := parseCraftingScreen(lines)
	own := s.ownWindows()
	table := craftingDiagnosticDisplay{Bounds: cal.results, OCRSize: cal.results.Size()}
	if craftingResultsCovered(cal.resultLines, own, table, cal.results.Max.Y) || (err != nil && (craftingOverlaps(cal.blueprint, own) || craftingOverlaps(cal.results, own))) {
		reading, err = craftingScreenReading{}, fmt.Errorf(craftingOverlayMessage)
	}
	if err == nil {
		err = verify(cal.window)
	}
	return finish(reading, err)
}
