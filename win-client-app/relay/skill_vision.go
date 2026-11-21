package main

import (
	"context"
	"errors"
	"fmt"
	"image"
	"image/color"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/kbinani/screenshot"
	"golang.org/x/image/draw"
)

type skillVisionCalibration struct {
	Input         skillInputCalibration    `json:"input"`
	Name          skillRect                `json:"name"`
	Points        skillRect                `json:"points"`
	PageIndicator skillRect                `json:"pageIndicator"`
	PanelTitle    skillRect                `json:"panelTitle"`
	SelectedName  skillRect                `json:"selectedName"`
	ExtractButton skillRect                `json:"extractButton"`
	EnabledButton []byte                   `json:"enabledButton"`
	Maximum       skillRect                `json:"maximum"`
	Scrollbar     skillRect                `json:"scrollbar"`
	RowHeight     int                      `json:"rowHeight"`
	RowCount      int                      `json:"rowCount"`
	ScrollPoint   skillPoint               `json:"scrollPoint"`
	ThumbColor    skillColor               `json:"thumbColor"`
	Verification  []skillVerificationPatch `json:"verification,omitempty"`
	PanelClosed   skillVerificationPatch   `json:"panelClosed,omitempty"`
}

type skillColor struct {
	R uint8 `json:"r"`
	G uint8 `json:"g"`
	B uint8 `json:"b"`
}

type skillVision struct {
	input      *skillInput
	cal        skillVisionCalibration
	diagnostic *skillScanDiagnostic
}

func newSkillVision(mouse skillMouse, cal skillVisionCalibration) (*skillVision, error) {
	input, err := newSkillInput(mouse, cal.Input)
	if err != nil {
		return nil, err
	}
	if cal.RowHeight <= 0 || cal.RowCount <= 0 || cal.RowCount > 100 || !cal.Input.Grid.contains(cal.ScrollPoint) {
		return nil, fmt.Errorf("invalid row calibration")
	}
	for _, r := range []skillRect{cal.Name, cal.Points} {
		if r.Bottom-r.Top > cal.RowHeight {
			return nil, fmt.Errorf("row region overlaps adjacent rows")
		}
		last := shiftSkillRect(r, (cal.RowCount-1)*cal.RowHeight)
		if !cal.Input.Grid.containsRect(r) || !cal.Input.Grid.containsRect(last) {
			return nil, fmt.Errorf("row regions must fit inside grid")
		}
	}
	for _, r := range []skillRect{cal.PageIndicator, cal.PanelTitle, cal.SelectedName, cal.Maximum, cal.Scrollbar} {
		if !cal.Input.Window.Bounds.containsRect(r) {
			return nil, fmt.Errorf("recognition region outside game window")
		}
	}
	button := cal.ExtractButton
	if !cal.Input.Window.Bounds.containsRect(button) || !button.contains(cal.Input.Extract) || button.Right-button.Left > 64 || button.Bottom-button.Top > 64 || len(cal.EnabledButton) != (button.Right-button.Left)*(button.Bottom-button.Top) || len(cal.EnabledButton) < 25 {
		return nil, fmt.Errorf("invalid extraction button reference")
	}
	if cal.Scrollbar.Bottom-cal.Scrollbar.Top < 5 {
		return nil, fmt.Errorf("scrollbar track is too small")
	}
	if cal.Input.PanelClose != (skillPoint{}) {
		region := cal.PanelClosed.Region
		area := (region.Right - region.Left) * (region.Bottom - region.Top)
		if !cal.Input.Window.Bounds.containsRect(region) || area < 25 || area > 100000 || len(cal.PanelClosed.Pixels) != area*3 {
			return nil, fmt.Errorf("invalid closed panel reference")
		}
	}
	return &skillVision{input: input, cal: cal}, nil
}

func shiftSkillRect(r skillRect, y int) skillRect {
	return skillRect{r.Left, r.Top + y, r.Right, r.Bottom + y}
}

func (s *skillVision) capture(ctx context.Context, r skillRect) (img *image.RGBA, err error) {
	err = s.input.hidden(ctx, r, func() error {
		img, err = s.captureHidden(ctx, r)
		return err
	})
	if err != nil {
		return nil, err
	}
	return img, nil
}

func (s *skillVision) captureHidden(ctx context.Context, r skillRect) (*image.RGBA, error) {
	if !s.cal.Input.Window.Bounds.containsRect(r) {
		return nil, fmt.Errorf("capture outside game window")
	}
	if err := s.input.check(ctx); err != nil {
		return nil, err
	}
	img, err := screenshot.CaptureRect(image.Rect(r.Left, r.Top, r.Right, r.Bottom))
	if err != nil {
		return nil, err
	}
	if err := s.input.check(ctx); err != nil {
		return nil, err
	}
	return img, nil
}

// Diagnostic screenshots are best effort and never authorize or initiate input.
func (s *skillVision) captureClickDiagnostic(ctx context.Context, stage string) {
	if s.diagnostic == nil {
		return
	}
	img, err := s.capture(ctx, s.cal.Input.Window.Bounds)
	if err != nil {
		if s.diagnostic.CaptureErrors == nil {
			s.diagnostic.CaptureErrors = make(map[string]string)
		}
		key := stage
		if stage == "after-extract" {
			key = fmt.Sprintf("after-extract-%d", len(s.diagnostic.ExtractionAttempts))
			s.diagnostic.afterExtractions = append(s.diagnostic.afterExtractions, nil)
		}
		s.diagnostic.CaptureErrors[key] = err.Error()
		return
	}
	if stage == "after-row" {
		s.diagnostic.afterRow = img
	} else {
		s.diagnostic.afterExtract = img
		s.diagnostic.afterExtractions = append(s.diagnostic.afterExtractions, img)
	}
}

// OCR uses isolated temporary files so concurrent scans cannot overwrite the
// ordinary Scanner's input or one another. Bright text is converted to black.
func (s *skillVision) recognize(ctx context.Context, r skillRect, numeric bool) (string, error) {
	if s.diagnostic != nil {
		s.diagnostic.Region = r
		s.diagnostic.OCR = ""
		s.diagnostic.image = nil
		s.diagnostic.processed = nil
	}
	img, err := s.capture(ctx, r)
	if err != nil {
		return "", err
	}
	if s.diagnostic != nil {
		s.diagnostic.image = img
	}
	if s.diagnostic != nil {
		s.diagnostic.processed = prepareRapidSkillCrop(img)
	}
	return s.recognizeCaptured(ctx, img, numeric)
}

func fullSkillPointsRegion(r, grid skillRect, rowHeight int) skillRect {
	center := (r.Top + r.Bottom) / 2
	r.Top = max(grid.Top, center-rowHeight/2)
	r.Bottom = min(grid.Bottom, r.Top+rowHeight)
	return r
}

func readNamedSkillPoints(blank bool, index int, read func(int) (string, error)) (string, bool, error) {
	if blank {
		return "", true, nil
	}
	points, err := read(index)
	return points, false, err
}

func readSkillPointsAttempts(ctx context.Context, report *skillScanDiagnostic, read func() (string, error)) ([]string, error) {
	var readings, details []string
	var lastErr, conflictErr error
	for range 2 {
		text, err := read()
		if err != nil {
			lastErr = err
			if strings.Contains(err.Error(), "OCR readings disagree") {
				conflictErr = err
			}
			details = append(details, fmt.Sprintf("%q: %v", text, err))
			readings = append(readings, "")
		} else {
			details = append(details, text)
			readings = append(readings, text)
		}
		if report != nil {
			report.OCR = strings.Join(details, " | ")
		}
		if ctx.Err() != nil {
			return readings, ctx.Err()
		}
	}
	if conflictErr != nil {
		return readings, conflictErr
	}
	if readings[0] == "" && readings[1] == "" && lastErr != nil {
		return readings, lastErr
	}
	return readings, nil
}

func resolveSkillPoints(readings []string, fallback func() (string, error)) (string, error) {
	var candidate string
	for _, reading := range readings {
		reading = strings.TrimSpace(reading)
		if !skillPointsPattern.MatchString(reading) {
			continue
		}
		reading = strings.ReplaceAll(reading, ",", "")
		if candidate != "" && candidate != reading {
			return "", fmt.Errorf("RapidOCR points readings disagree")
		}
		candidate = reading
	}
	if candidate != "" {
		return candidate, nil
	}
	value, err := fallback()
	if err != nil {
		return "", err
	}
	if !skillPointsPattern.MatchString(strings.TrimSpace(value)) {
		return "", fmt.Errorf("could not reliably read skill points")
	}
	return strings.ReplaceAll(strings.TrimSpace(value), ",", ""), nil
}

func (s *skillVision) recognizePoints(ctx context.Context, r skillRect) (string, error) {
	r = fullSkillPointsRegion(r, s.cal.Input.Grid, s.cal.RowHeight)
	if s.diagnostic != nil {
		s.diagnostic.Region = r
		s.diagnostic.OCR = ""
		s.diagnostic.image = nil
		s.diagnostic.processed = nil
	}
	img, err := s.capture(ctx, r)
	if err != nil {
		return "", err
	}
	if s.diagnostic != nil {
		s.diagnostic.image = img
	}
	readings, readErr := readSkillPointsAttempts(ctx, s.diagnostic, func() (string, error) {
		if err := s.input.check(ctx); err != nil {
			return "", err
		}
		if s.diagnostic != nil {
			s.diagnostic.processed = prepareRapidSkillCrop(img)
		}
		text, err := recognizeSkillImageRapid(ctx, img, true)
		if err == nil {
			err = s.input.check(ctx)
		}
		return text, err
	})
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	if err := s.input.check(ctx); err != nil {
		return "", err
	}
	if readings[0] == "" && readings[1] == "" && skillNameAreaIsBlank(img) {
		return "", nil
	}
	return resolveSkillPoints(readings, func() (string, error) {
		if err := s.input.check(ctx); err != nil {
			return "", err
		}
		value, err := tesseractSkillText(ctx, img, true)
		if s.diagnostic != nil {
			s.diagnostic.OCR = fmt.Sprintf("%s | Tesseract: %s", s.diagnostic.OCR, value)
			if err != nil {
				s.diagnostic.OCR += ": " + err.Error()
			}
		}
		if err != nil && readErr != nil {
			return "", fmt.Errorf("RapidOCR failed: %v; Tesseract failed: %w", readErr, err)
		}
		if err == nil {
			err = s.input.check(ctx)
		}
		return value, err
	})
}

// recognizeSkillImage recognizes an isolated screen region using RapidOCR.
// recognizeSkillDoubleSize provides independent bounded numeric readings.
func recognizeSkillDoubleSize(ctx context.Context, img image.Image, engine string) (string, error) {
	b := img.Bounds()
	scaled := image.NewRGBA(image.Rect(0, 0, b.Dx()*2, b.Dy()*2))
	draw.CatmullRom.Scale(scaled, scaled.Bounds(), img, b, draw.Over, nil)
	if engine == "rapid-digit" {
		if b.Dx() > 64 || b.Dy() > 64 {
			return "", fmt.Errorf("invalid single-digit crop")
		}
		const padding = 30
		padded := image.NewRGBA(image.Rect(0, 0, scaled.Bounds().Dx()+2*padding, scaled.Bounds().Dy()+2*padding))
		draw.Draw(padded, padded.Bounds(), image.NewUniform(color.Black), image.Point{}, draw.Src)
		draw.Draw(padded, image.Rect(padding, padding, padding+scaled.Bounds().Dx(), padding+scaled.Bounds().Dy()), scaled, image.Point{}, draw.Src)
		scaled = padded
	}
	if engine == "tesseract" {
		value, err := runSkillTesseract(ctx, scaled, "7", true, false)
		return strings.Join(strings.Fields(value), ""), err
	}
	lines, _, err := runRapidSkillOCR(ctx, scaled)
	if err != nil {
		return "", err
	}
	sort.SliceStable(lines, func(i, j int) bool { return lines[i].bounds.Left < lines[j].bounds.Left })
	var values []string
	for i, line := range lines {
		if i > 0 && line.bounds.Left < lines[i-1].bounds.Right && line.bounds.Top < lines[i-1].bounds.Bottom && lines[i-1].bounds.Top < line.bounds.Bottom {
			return "", fmt.Errorf("overlapping RapidOCR numeric readings are uncertain")
		}
		values = append(values, line.text)
	}
	return strings.Join(strings.Fields(strings.Join(values, "")), ""), nil
}

func recognizeSkillImage(ctx context.Context, img image.Image, numeric bool) (string, error) {
	text, err := recognizeSkillImageRapid(ctx, img, numeric)
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	if err != nil || (text == "" && !skillNameAreaIsBlank(img)) || (numeric && text != "" && !validSkillNumericReading(text)) {
		value, fallbackErr := acceptSkillFallback(ctx, img, numeric, text, tesseractSkillText)
		if err != nil && fallbackErr != nil {
			return "", fmt.Errorf("RapidOCR failed: %v; Tesseract failed: %w", err, fallbackErr)
		}
		return value, fallbackErr
	}
	return text, nil
}

func recognizeSkillImageRapid(ctx context.Context, img image.Image, numeric bool) (string, error) {
	lines, _, err := runRapidSkillOCR(ctx, prepareRapidSkillCrop(img))
	if err != nil {
		return "", err
	}
	sort.SliceStable(lines, func(i, j int) bool { return lines[i].bounds.Left < lines[j].bounds.Left })
	if numeric {
		for i, left := range lines {
			for _, right := range lines[i+1:] {
				if right.bounds.Left >= left.bounds.Right {
					break
				}
				if left.bounds.Top < right.bounds.Bottom && right.bounds.Top < left.bounds.Bottom {
					return "", fmt.Errorf("overlapping RapidOCR numeric readings are uncertain")
				}
			}
		}
	}
	var result []string
	for _, line := range lines {
		result = append(result, line.text)
	}
	text := strings.Join(result, " ")
	if numeric {
		text = strings.Join(strings.Fields(text), "")
	}
	return text, nil
}

var skillPagePattern = regexp.MustCompile(`^\s*(\d+)\s*/\s*(\d+)\s*$`)

func (s *skillVision) recognizeCaptured(ctx context.Context, img image.Image, numeric bool) (string, error) {
	if s.diagnostic != nil {
		s.diagnostic.processed = prepareRapidSkillCrop(img)
		s.diagnostic.OCR = ""
	}
	if err := s.input.check(ctx); err != nil {
		return "", err
	}
	text, err := recognizeSkillImage(ctx, img, numeric)
	if err != nil {
		if s.diagnostic != nil {
			s.diagnostic.OCR = fmt.Sprintf("%q: %v", text, err)
		}
		return text, err
	}
	if err := s.input.check(ctx); err != nil {
		return "", err
	}
	if s.diagnostic != nil {
		s.diagnostic.OCR = text
	}
	return text, nil
}

// Preserve dim glyphs when a page crop needs more contrast or size.
func enhanceSkillPage(img image.Image) image.Image {
	b := img.Bounds()
	lowest, highest := uint32(0xffff), uint32(0)
	for y := b.Min.Y; y < b.Max.Y; y++ {
		for x := b.Min.X; x < b.Max.X; x++ {
			r, g, blue, _ := img.At(x, y).RGBA()
			v := (r + g + blue) / 3
			if v < lowest {
				lowest = v
			}
			if v > highest {
				highest = v
			}
		}
	}
	result := image.NewGray(image.Rect(0, 0, b.Dx()*3, b.Dy()*3))
	for y := 0; y < b.Dy(); y++ {
		for x := 0; x < b.Dx(); x++ {
			r, g, blue, _ := img.At(b.Min.X+x, b.Min.Y+y).RGBA()
			v := (r + g + blue) / 3
			level := uint8(v >> 8)
			if highest > lowest {
				level = uint8((v - lowest) * 255 / (highest - lowest))
			}
			for dy := 0; dy < 3; dy++ {
				for dx := 0; dx < 3; dx++ {
					result.SetGray(x*3+dx, y*3+dy, color.Gray{Y: level})
				}
			}
		}
	}
	return result
}

// thresholdSkillPage increases separation of dim page-indicator characters.
func thresholdSkillPage(img image.Image) image.Image {
	b := img.Bounds()
	scaled := image.NewRGBA(image.Rect(0, 0, b.Dx()*6, b.Dy()*6))
	draw.CatmullRom.Scale(scaled, scaled.Bounds(), img, b, draw.Over, nil)
	output := image.NewGray(image.Rect(0, 0, scaled.Bounds().Dx()+40, scaled.Bounds().Dy()+40))
	for y := 0; y < scaled.Bounds().Dy(); y++ {
		for x := 0; x < scaled.Bounds().Dx(); x++ {
			r, g, blue, _ := scaled.At(x, y).RGBA()
			if (r+g+blue)/3 >= 80*257 {
				output.SetGray(x+20, y+20, color.Gray{Y: 255})
			}
		}
	}
	return output
}

func readSkillPage(ctx context.Context, img image.Image, read func(context.Context, image.Image) (string, error)) (int, error) {
	var readErr error
	for attempt := 0; attempt < 2; attempt++ {
		input := img
		if attempt == 1 {
			input = enhanceSkillPage(img)
		}
		text, err := read(ctx, input)
		if err != nil {
			if ctx.Err() != nil {
				return 0, ctx.Err()
			}
			readErr = err
			continue
		}
		parts := skillPagePattern.FindStringSubmatch(text)
		if parts != nil {
			page, pageErr := strconv.Atoi(parts[1])
			total, totalErr := strconv.Atoi(parts[2])
			if pageErr == nil && totalErr == nil && page >= 1 && total >= 1 && total <= 1000 && page <= total {
				return page, nil
			}
		}
	}
	if readErr != nil {
		return 0, fmt.Errorf("could not read page indicator: %w", readErr)
	}
	return 0, fmt.Errorf("could not read page indicator")
}

func readSkillPageWithFallback(ctx context.Context, img image.Image, read func(context.Context, image.Image) (string, error), fallback func(context.Context, image.Image, bool) (string, error)) (int, error) {
	var readings []string
	page, err := readSkillPage(ctx, img, func(ctx context.Context, input image.Image) (string, error) {
		text, err := read(ctx, input)
		readings = append(readings, text)
		return text, err
	})
	if err == nil {
		return page, nil
	}
	if ctx.Err() != nil {
		return 0, ctx.Err()
	}
	value, fallbackErr := fallback(ctx, img, true)
	if fallbackErr != nil {
		return 0, fmt.Errorf("RapidOCR page read failed: %v; Tesseract failed: %w", err, fallbackErr)
	}
	for _, reading := range readings {
		page, fallbackErr = acceptSkillPageFallback(reading, value)
		if fallbackErr != nil {
			return 0, fallbackErr
		}
	}
	if len(readings) == 0 {
		return acceptSkillPageFallback("", value)
	}
	return page, nil
}

func (s *skillVision) page(ctx context.Context) (int, error) {
	if s.diagnostic != nil {
		s.diagnostic.Stage = "page indicator"
		s.diagnostic.Row = 0
		s.diagnostic.Region = s.cal.PageIndicator
		s.diagnostic.OCR = ""
		s.diagnostic.image = nil
		s.diagnostic.processed = nil
	}
	img, err := s.capture(ctx, s.cal.PageIndicator)
	if err != nil {
		return 0, err
	}
	if s.diagnostic != nil {
		s.diagnostic.image = img
	}
	var readings []string
	page, readErr := readSkillPageWithFallback(ctx, img, func(ctx context.Context, input image.Image) (string, error) {
		if err := s.input.check(ctx); err != nil {
			return "", err
		}
		if s.diagnostic != nil {
			s.diagnostic.processed = prepareRapidSkillCrop(input)
		}
		text, err := recognizeSkillImageRapid(ctx, input, true)
		if err == nil {
			err = s.input.check(ctx)
		}
		readings = append(readings, text)
		return text, err
	}, func(ctx context.Context, img image.Image, numeric bool) (string, error) {
		value, err := tesseractSkillText(ctx, img, numeric)
		if s.diagnostic != nil {
			s.diagnostic.OCR = fmt.Sprintf("RapidOCR: %s | Tesseract: %s", strings.Join(readings, " | "), value)
		}
		return value, err
	})
	if readErr == nil {
		return page, nil
	}
	if s.diagnostic != nil && !strings.Contains(s.diagnostic.OCR, "Tesseract:") {
		s.diagnostic.OCR = fmt.Sprintf("RapidOCR: %s", strings.Join(readings, " | "))
	}
	return 0, readErr
}

// The thumb is calibrated from its solid center color. A single contiguous
// run is required; an ambiguous track is an error, never an assumed endpoint.
func skillThumbBounds(img image.Image, sample color.RGBA) (bool, bool, error) {
	b := img.Bounds()
	x := b.Min.X + b.Dx()/2
	start, end, runs := -1, -1, 0
	for y := b.Min.Y; y < b.Max.Y; y++ {
		c := color.RGBAModel.Convert(img.At(x, y)).(color.RGBA)
		diff := func(a, b uint8) int {
			d := int(a) - int(b)
			if d < 0 {
				return -d
			}
			return d
		}
		match := diff(c.R, sample.R) <= 12 && diff(c.G, sample.G) <= 12 && diff(c.B, sample.B) <= 12
		if match {
			if y == b.Min.Y || start < 0 || end != y-1 {
				runs++
			}
			if start < 0 {
				start = y
			}
			end = y
		}
	}
	if runs != 1 || end-start+1 < 3 || (start == b.Min.Y && end == b.Max.Y-1) {
		return false, false, fmt.Errorf("cannot identify scrollbar thumb")
	}
	return start <= b.Min.Y+2, end >= b.Max.Y-3, nil
}

// Ignore long horizontal line artifacts, while retaining isolated or faint ink.
func skillNameAreaIsBlank(img image.Image) bool {
	if img == nil || img.Bounds().Empty() {
		return false
	}
	b := img.Bounds()
	minLine := (b.Dx() - 1) / 3
	if minLine < 12 {
		minLine = 12
	}
	bright := func(x, y int) bool { r, g, b, _ := img.At(x, y).RGBA(); return r > 0x4000 || g > 0x4000 || b > 0x4000 }
	for y := b.Min.Y; y < b.Max.Y; y++ {
		for x := b.Min.X; x < b.Max.X-1; {
			if !bright(x, y) {
				x++
				continue
			}
			start := x
			for x < b.Max.X-1 && bright(x, y) {
				x++
			}
			if x-start < minLine {
				return false
			}
		}
	}
	return true
}

func (s *skillVision) viewport(ctx context.Context) (skillViewport, error) {
	skillProgress(ctx, "Reading page number")
	page, err := s.page(ctx)
	if err != nil {
		return skillViewport{}, err
	}
	skillProgress(ctx, "Checking scroll position")
	track, err := s.capture(ctx, s.cal.Scrollbar)
	if err != nil {
		return skillViewport{}, err
	}
	top, bottom, err := skillThumbBounds(track, color.RGBA{R: s.cal.ThumbColor.R, G: s.cal.ThumbColor.G, B: s.cal.ThumbColor.B, A: 255})
	if err != nil {
		return skillViewport{}, err
	}
	view := skillViewport{Page: page, AtTop: top, AtBottom: bottom}
	for i := 0; i < s.cal.RowCount; i++ {
		skillProgress(ctx, fmt.Sprintf("Reading row %d of %d: name", i+1, s.cal.RowCount))
		if s.diagnostic != nil {
			s.diagnostic.Stage = "skill name"
			s.diagnostic.Row = i + 1
		}
		nameRegion := shiftSkillRect(s.cal.Name, i*s.cal.RowHeight)
		nameImage, err := s.capture(ctx, nameRegion)
		if err != nil {
			return skillViewport{}, err
		}
		nameBlank := skillNameAreaIsBlank(nameImage)
		name := ""
		if !nameBlank {
			if s.diagnostic != nil {
				s.diagnostic.Region = nameRegion
				s.diagnostic.image = nameImage
			}
			name, err = s.recognizeCaptured(ctx, nameImage, false)
			if err != nil {
				return skillViewport{}, err
			}
			name, err = resolveSkillName(name)
			if err != nil {
				if err := s.input.check(ctx); err != nil {
					return skillViewport{}, err
				}
				fallback, fallbackErr := tesseractSkillText(ctx, nameImage, false)
				if fallbackErr != nil {
					return skillViewport{}, fallbackErr
				}
				if err := s.input.check(ctx); err != nil {
					return skillViewport{}, err
				}
				if s.diagnostic != nil {
					s.diagnostic.OCR += " | Tesseract: " + fallback
				}
				name, err = resolveSkillName(fallback)
				if err != nil {
					return skillViewport{}, fmt.Errorf("row %d: %w", i+1, err)
				}
			}
		}
		points, skipped, err := readNamedSkillPoints(nameBlank, i, func(index int) (string, error) {
			if s.diagnostic != nil {
				s.diagnostic.Stage = "skill points"
			}
			skillProgress(ctx, fmt.Sprintf("Reading row %d of %d: points", index+1, s.cal.RowCount))
			return s.recognizePoints(ctx, shiftSkillRect(s.cal.Points, index*s.cal.RowHeight))
		})
		if err != nil {
			return skillViewport{}, err
		}
		if skipped {
			continue
		}
		if name == "" || !skillPointsPattern.MatchString(points) {
			return skillViewport{}, fmt.Errorf("unreadable row %d", i+1)
		}
		r := shiftSkillRect(s.cal.Name, i*s.cal.RowHeight)
		view.Rows = append(view.Rows, skillVisibleRow{Name: name, Points: points, Position: skillPoint{(r.Left + r.Right) / 2, (r.Top + r.Bottom) / 2}, Page: page})
	}
	return view, nil
}

func skillWait(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

type skillPanelTimeout struct{ name string }

func (e *skillPanelTimeout) Error() string {
	return fmt.Sprintf("timed out waiting for the extraction panel for %s", e.name)
}

func waitSkillPanel(ctx context.Context, name string, timeout, interval time.Duration, read func(context.Context) (string, error)) error {
	remaining := timeout
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		if remaining <= 0 || interval <= 0 {
			return &skillPanelTimeout{name: name}
		}
		title, err := read(ctx)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil {
			return err
		}
		if skillTitleMatches(title, name) {
			return nil
		}
		delay := min(interval, remaining)
		if err := skillWait(ctx, delay); err != nil {
			return err
		}
		remaining -= delay
	}
}

func waitSkillExtractionReady(ctx context.Context, expected string, interval time.Duration, read func() (string, bool, error)) error {
	for i := 0; i < 2; i++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		name, enabled, err := read()
		if err != nil {
			return err
		}
		if name != expected || !enabled {
			return fmt.Errorf("selected skill or extraction button changed before click")
		}
		if i == 0 {
			if err := skillWait(ctx, interval); err != nil {
				return err
			}
		}
	}
	return nil
}

func openSkillPanelWithRetry(ctx context.Context, click, wait func() error, recheck func() (bool, error)) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := click(); err != nil {
		return err
	}
	err := wait()
	var timeout *skillPanelTimeout
	if err == nil || !errors.As(err, &timeout) {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	alreadyOpen, err := recheck()
	if err != nil {
		return err
	}
	if alreadyOpen {
		return nil
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := click(); err != nil {
		return err
	}
	return wait()
}

type skillSelectionError struct{ name, last string }

func (e *skillSelectionError) Error() string {
	return fmt.Sprintf("could not select %s; check that the game and row are visible", e.name)
}

func waitSelectedSkill(ctx context.Context, name string, timeout, interval time.Duration, read func(context.Context) (string, error)) error {
	waitCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	last := ""
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		if waitCtx.Err() != nil {
			return &skillSelectionError{name: name, last: last}
		}
		text, err := read(waitCtx)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if waitCtx.Err() != nil {
			return &skillSelectionError{name: name, last: last}
		}
		if err != nil {
			return err
		}
		last = ""
		if selected, err := resolveSkillName(text); err == nil {
			last = selected
			if selected == name {
				return nil
			}
		}
		if err := skillWait(waitCtx, interval); err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return &skillSelectionError{name: name, last: last}
		}
	}
}

func selectSkillWithRetry(ctx context.Context, previous string, click, check, recheck func() error) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := click(); err != nil {
		return err
	}
	err := check()
	var mismatch *skillSelectionError
	if err == nil || !errors.As(err, &mismatch) || previous == "" || mismatch.last != previous {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := recheck(); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := click(); err != nil {
		return err
	}
	return check()
}

func (s *skillVision) readSelectedSkill(ctx context.Context) (string, error) {
	text, err := s.recognize(ctx, s.cal.SelectedName, false)
	if err != nil {
		return "", err
	}
	if selected, matchErr := resolveSkillName(text); matchErr == nil {
		return selected, nil
	}
	img, err := s.capture(ctx, s.cal.SelectedName)
	if err != nil {
		return "", err
	}
	fallback, err := tesseractSkillText(ctx, img, false)
	if s.diagnostic != nil {
		s.diagnostic.OCR = fmt.Sprintf("RapidOCR: %s | Tesseract: %s", text, fallback)
	}
	if err == nil {
		err = s.input.check(ctx)
	}
	return fallback, err
}

func scanSkillMaximum(ctx context.Context, read func() (string, error), click func(int) error) (string, error) {
	previous, err := read()
	if err != nil {
		return "", err
	}
	if !skillMaximumPattern.MatchString(previous) {
		return "", fmt.Errorf("unreadable extraction value")
	}
	for i := 0; i < 10; i++ {
		if err = ctx.Err(); err != nil {
			return "", err
		}
		if err = click(i); err != nil {
			return "", err
		}
		current, err := read()
		if err != nil {
			return "", err
		}
		if !skillMaximumPattern.MatchString(current) {
			return "", fmt.Errorf("unreadable extraction value")
		}
		if strings.TrimLeft(previous, "0") == strings.TrimLeft(current, "0") {
			return current, nil
		}
		previous = current
	}
	return "", fmt.Errorf("extraction maximum was not confirmed after ten clicks")
}

func closeSkillPanelSafely(ctx context.Context, name string, readTitle func(context.Context) (string, error), click func() error, isClosed func(context.Context) (bool, error), markClosed func()) error {
	title, err := readTitle(ctx)
	if err != nil || !skillTitleMatches(title, name) {
		return fmt.Errorf("cannot verify extraction panel before closing")
	}
	if err := click(); err != nil {
		return err
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		closed, err := isClosed(ctx)
		if err != nil {
			return err
		}
		if closed {
			markClosed()
			return nil
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("could not verify extraction panel closed")
		}
		if err := skillWait(ctx, 200*time.Millisecond); err != nil {
			return err
		}
	}
}

func (s *skillVision) maximum(ctx context.Context, row skillVisibleRow) (result string, resultErr error) {
	// Verify that the row still occupies its calibrated position before clicking.
	i := (row.Position.Y - s.cal.Name.Top) / s.cal.RowHeight
	if i < 0 || i >= s.cal.RowCount {
		return "", fmt.Errorf("row moved")
	}
	skillProgress(ctx, fmt.Sprintf("Verifying %s: page", row.Name))
	page, err := s.page(ctx)
	if err != nil {
		return "", err
	}
	if page != row.Page {
		return "", fmt.Errorf("page changed before selection")
	}
	skillProgress(ctx, fmt.Sprintf("Verifying %s: name", row.Name))
	name, err := s.recognize(ctx, shiftSkillRect(s.cal.Name, i*s.cal.RowHeight), false)
	if err != nil {
		return "", err
	}
	name, err = resolveSkillName(name)
	if err != nil || name != row.Name {
		return "", fmt.Errorf("row changed before selection")
	}
	skillProgress(ctx, fmt.Sprintf("Verifying %s: points", row.Name))
	points, err := s.recognizePoints(ctx, shiftSkillRect(s.cal.Points, i*s.cal.RowHeight))
	if err != nil {
		return "", err
	}
	if points != row.Points {
		return "", fmt.Errorf("row points changed before selection")
	}
	skillProgress(ctx, "Checking current selection")
	previousText, err := s.readSelectedSkill(ctx)
	if err != nil {
		return "", err
	}
	previous, err := resolveSkillName(previousText)
	if err != nil {
		return "", fmt.Errorf("could not read the current selected skill")
	}
	skillProgress(ctx, fmt.Sprintf("Selecting %s", row.Name))
	if s.diagnostic != nil {
		s.diagnostic.afterRow, s.diagnostic.afterExtract, s.diagnostic.CaptureErrors = nil, nil, nil
		s.diagnostic.afterExtractions, s.diagnostic.ExtractionAttempts = nil, nil
		s.diagnostic.SelectionAttempts = nil
	}
	if s.diagnostic != nil {
		s.diagnostic.Stage = "selected skill"
		s.diagnostic.Row = i + 1
	}
	click := func() error {
		attempt := skillSelectionAttempt{Position: row.Position}
		if foreground, err := s.input.mouse.foreground(); err == nil {
			attempt.ForegroundBefore = foreground.ID
		}
		if receiver, ok := s.input.mouse.(interface{ targetWindow(skillPoint) uintptr }); ok {
			attempt.ReceivingWindow = receiver.targetWindow(row.Position)
		}
		err := s.input.click(ctx, "row", row.Position)
		if foreground, foregroundErr := s.input.mouse.foreground(); foregroundErr == nil {
			attempt.ForegroundAfter = foreground.ID
		}
		if s.diagnostic != nil {
			s.diagnostic.SelectionAttempts = append(s.diagnostic.SelectionAttempts, attempt)
		}
		if err != nil {
			return err
		}
		if err := skillWait(ctx, 300*time.Millisecond); err != nil {
			return err
		}
		s.captureClickDiagnostic(ctx, "after-row")
		return nil
	}
	check := func() error {
		skillProgress(ctx, fmt.Sprintf("Checking selected skill: %s", row.Name))
		return waitSelectedSkill(ctx, row.Name, 5*time.Second, 200*time.Millisecond, s.readSelectedSkill)
	}
	recheck := func() error {
		skillProgress(ctx, fmt.Sprintf("Rechecking %s before retry", row.Name))
		page, err := s.page(ctx)
		if err != nil {
			return err
		}
		if page != row.Page {
			return fmt.Errorf("page changed before retry")
		}
		name, err := s.recognize(ctx, shiftSkillRect(s.cal.Name, i*s.cal.RowHeight), false)
		if err != nil {
			return err
		}
		name, err = resolveSkillName(name)
		if err != nil || name != row.Name {
			return fmt.Errorf("row changed before retry")
		}
		points, err := s.recognizePoints(ctx, shiftSkillRect(s.cal.Points, i*s.cal.RowHeight))
		if err != nil {
			return err
		}
		if points != row.Points {
			return fmt.Errorf("row points changed before retry")
		}
		selectedText, err := s.readSelectedSkill(ctx)
		if err != nil {
			return err
		}
		selected, err := resolveSkillName(selectedText)
		if err != nil || selected != previous {
			return fmt.Errorf("selected skill changed before retry")
		}
		return nil
	}
	if err := selectSkillWithRetry(ctx, previous, click, check, recheck); err != nil {
		return "", err
	}
	checkButton := func() (bool, error) {
		skillProgress(ctx, "Checking extraction button")
		if s.diagnostic != nil {
			s.diagnostic.Stage = "extraction button"
			s.diagnostic.Region = s.cal.ExtractButton
			s.diagnostic.OCR = ""
			s.diagnostic.processed = nil
		}
		if err := s.input.checkRegion(ctx, s.cal.ExtractButton); err != nil {
			return false, err
		}
		button, err := s.capture(ctx, s.cal.ExtractButton)
		if err != nil {
			return false, err
		}
		if s.diagnostic != nil {
			s.diagnostic.image = button
		}
		if err := s.input.checkRegion(ctx, s.cal.ExtractButton); err != nil {
			return false, err
		}
		return classifySkillButton(button, s.cal.EnabledButton)
	}
	enabled, err := checkButton()
	if err != nil {
		return "", err
	}
	if !enabled {
		return "", errSkillNotExtractable
	}
	readPanel := func(waitCtx context.Context) (string, error) {
		title, err := s.recognize(waitCtx, s.cal.PanelTitle, false)
		if err != nil || skillTitleMatches(title, row.Name) {
			return title, err
		}
		if _, err := skillTitleName(title); err == nil {
			return title, nil
		}
		img, err := s.capture(waitCtx, s.cal.PanelTitle)
		if err != nil {
			return "", err
		}
		fallback, err := tesseractSkillText(waitCtx, img, false)
		if err != nil {
			return "", err
		}
		if err := s.input.check(waitCtx); err != nil {
			return "", err
		}
		if s.diagnostic != nil {
			s.diagnostic.OCR = fmt.Sprintf("RapidOCR: %s | Tesseract: %s", title, fallback)
		}
		return fallback, nil
	}
	clickPanel := func() error {
		skillProgress(ctx, "Waiting for extraction button")
		if err := waitSkillExtractionReady(ctx, row.Name, 200*time.Millisecond, func() (string, bool, error) {
			selectedText, err := s.readSelectedSkill(ctx)
			if err != nil {
				return "", false, err
			}
			selected, err := resolveSkillName(selectedText)
			if err != nil {
				return "", false, err
			}
			enabled, err := checkButton()
			return selected, enabled, err
		}); err != nil {
			return err
		}
		skillProgress(ctx, "Opening extraction panel")
		neutral := skillPoint{X: s.cal.Input.Grid.Left + 2, Y: s.cal.Input.Grid.Top + 2}
		attempt := skillSelectionAttempt{Position: s.cal.Input.Extract}
		if foreground, err := s.input.mouse.foreground(); err == nil {
			attempt.ForegroundBefore = foreground.ID
		}
		if s.diagnostic != nil {
			s.diagnostic.ReceivingWindow = 0
		}
		err := s.input.clickExtractAndPark(ctx, neutral)
		if s.diagnostic != nil {
			attempt.ReceivingWindow = s.diagnostic.ReceivingWindow
		}
		if foreground, foregroundErr := s.input.mouse.foreground(); foregroundErr == nil {
			attempt.ForegroundAfter = foreground.ID
		}
		if s.diagnostic != nil {
			s.diagnostic.ExtractionAttempts = append(s.diagnostic.ExtractionAttempts, attempt)
		}
		if err != nil {
			s.captureClickDiagnostic(ctx, "after-extract")
			return err
		}
		if err := skillWait(ctx, 200*time.Millisecond); err != nil {
			s.captureClickDiagnostic(ctx, "after-extract")
			return err
		}
		s.captureClickDiagnostic(ctx, "after-extract")
		return nil
	}
	waitPanel := func() error {
		if s.diagnostic != nil {
			s.diagnostic.Stage = "extraction panel"
			s.diagnostic.Row = i + 1
		}
		skillProgress(ctx, fmt.Sprintf("Waiting for %s panel", row.Name))
		return waitSkillPanel(ctx, row.Name, 5*time.Second, 200*time.Millisecond, readPanel)
	}
	recheckPanel := func() (bool, error) {
		skillProgress(ctx, "Rechecking extraction before retry")
		selectedText, err := s.readSelectedSkill(ctx)
		if err != nil {
			return false, err
		}
		selected, err := resolveSkillName(selectedText)
		if err != nil || selected != row.Name {
			return false, fmt.Errorf("selected skill changed before extraction retry")
		}
		enabled, err := checkButton()
		if err != nil {
			return false, err
		}
		if !enabled {
			return false, fmt.Errorf("extraction button became disabled before retry")
		}
		if s.diagnostic != nil {
			s.diagnostic.Stage = "extraction panel"
		}
		title, err := readPanel(ctx)
		if err != nil {
			return false, err
		}
		return skillTitleMatches(title, row.Name), nil
	}
	err = openSkillPanelWithRetry(ctx, clickPanel, waitPanel, recheckPanel)
	if err != nil {
		return "", err
	}
	if s.cal.Input.PanelClose != (skillPoint{}) {
		defer func() {
			skillProgress(ctx, "Closing extraction panel")
			closeErr := closeSkillPanelSafely(ctx, row.Name, readPanel, func() error {
				return s.input.click(ctx, "close-panel", skillPoint{})
			}, func(ctx context.Context) (bool, error) {
				patch := s.cal.PanelClosed
				if !patch.Region.valid() || !patch.Region.contains(s.cal.Input.PanelClose) {
					return false, fmt.Errorf("closed panel reference is unavailable")
				}
				img, err := s.capture(ctx, patch.Region)
				if err != nil {
					return false, err
				}
				return skillVerificationPatchMatches(img, skillPoint{patch.Region.Left, patch.Region.Top}, patch)
			}, s.input.confirmPanelClosed)
			if closeErr != nil {
				if resultErr == nil {
					resultErr = closeErr
				} else {
					resultErr = fmt.Errorf("%v; could not close extraction panel: %w", resultErr, closeErr)
				}
			}
		}()
	}
	height := s.cal.Maximum.Bottom - s.cal.Maximum.Top
	window := s.cal.Input.Window.Bounds
	search := skillRect{
		max(s.cal.PanelTitle.Left, s.cal.Maximum.Left-6*height),
		max(s.cal.PanelTitle.Bottom, s.cal.Input.Increment.Y-2*height),
		min(window.Right, s.cal.Maximum.Right+6*height),
		s.cal.Maximum.Bottom,
	}
	digitArea := skillRect{search.Left, s.cal.Maximum.Top, search.Right, search.Bottom}
	arrowArea := skillRect{search.Left, search.Top, search.Right, digitArea.Top}
	var increment skillPoint
	readValue := func() (string, error) {
		skillProgress(ctx, "Reading extraction value")
		img, err := s.capture(ctx, search)
		if err != nil {
			return "", err
		}
		point, valueArea, err := findCurrentSkillIncrement(img, skillPoint{search.Left, search.Top}, search, digitArea)
		if err != nil {
			return "", err
		}
		if !arrowArea.contains(point) || s.cal.Input.Forbidden.contains(point) {
			return "", fmt.Errorf("unsafe detected increment arrow")
		}
		increment = point
		if s.diagnostic != nil {
			s.diagnostic.Stage = "maximum value"
		}
		return s.recognize(ctx, valueArea, true)
	}
	clickIncrement := func(i int) error {
		skillProgress(ctx, fmt.Sprintf("Increasing value: %d of 10", i+1))
		title, err := s.recognize(ctx, s.cal.PanelTitle, false)
		if err != nil {
			return err
		}
		if !skillTitleMatches(title, row.Name) {
			return fmt.Errorf("extraction panel changed before increment")
		}
		if err := s.input.clickDetectedIncrement(ctx, increment, arrowArea); err != nil {
			return err
		}
		return skillWait(ctx, 500*time.Millisecond)
	}
	return scanSkillMaximum(ctx, readValue, clickIncrement)
}

func skillTitleName(title string) (string, error) {
	title = strings.ToLower(strings.Join(strings.Fields(title), " "))
	compact := normalizeSkillName(title)
	if start := strings.Index(compact, "selecttheamountof"); start >= 0 {
		value := compact[start+len("selecttheamountof"):]
		if end := strings.Index(value, "skill"); end > 0 {
			return resolveSkillName(value[:end])
		}
	}
	if match := regexp.MustCompile(`\bof\s+(.+?)\s+sk[i1l]`).FindStringSubmatch(title); len(match) == 2 {
		return resolveSkillName(match[1])
	}
	return "", fmt.Errorf("could not identify extraction panel skill")
}

func skillTitleMatches(title, name string) bool {
	title = strings.ToLower(strings.Join(strings.Fields(title), " "))
	name = strings.ToLower(strings.Join(strings.Fields(name), " "))
	if canonical, err := skillTitleName(title); err == nil && strings.EqualFold(canonical, name) {
		return true
	}
	const prefix = "select the amount of "
	index := strings.Index(title, prefix)
	if index < 0 || len(name) < 3 {
		return false
	}
	actual := strings.TrimSpace(title[index+len(prefix):])
	if ellipsis := strings.Index(actual, "..."); ellipsis >= 0 {
		actual = strings.TrimSpace(actual[:ellipsis])
	}
	if strings.HasPrefix(actual, name) {
		// Require the whole name followed by a word boundary: a clipped
		// common prefix can refer to another skill.
		return len(actual) == len(name) || actual[len(name)] == ' ' || actual[len(name)] == '.'
	}
	return false
}

func (s *skillVision) scrollDown(ctx context.Context) error {
	skillProgress(ctx, "Scrolling")
	if s.diagnostic != nil {
		s.diagnostic.Stage = "scroll"
		s.diagnostic.Row = 0
	}
	if err := s.input.scroll(ctx, s.cal.ScrollPoint, -120); err != nil {
		return err
	}
	return skillWait(ctx, 400*time.Millisecond)
}
func (s *skillVision) nextPage(ctx context.Context) error {
	skillProgress(ctx, "Changing page")
	if s.diagnostic != nil {
		s.diagnostic.Stage = "next page"
		s.diagnostic.Row = 0
	}
	if err := s.input.click(ctx, "next-page", skillPoint{}); err != nil {
		return err
	}
	return skillWait(ctx, 500*time.Millisecond)
}
