package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"image"
	"image/png"
	"strings"
	"time"

	"golang.org/x/image/draw"
)

type skillPreviewRegion struct {
	Label  string `json:"label"`
	Left   int    `json:"left"`
	Top    int    `json:"top"`
	Right  int    `json:"right"`
	Bottom int    `json:"bottom"`
}
type skillCalibrationPreview struct {
	Image   string               `json:"image"`
	Width   int                  `json:"width"`
	Height  int                  `json:"height"`
	Regions []skillPreviewRegion `json:"regions"`
}

// findSkillOCRRegions locates the visible skill window and extraction panel
// using their borders and the aligned extraction buttons, before reading text.
func findSkillOCRRegions(img image.Image, origin skillPoint) (skillRect, skillRect, error) {
	b := img.Bounds()
	w := skillRect{origin.X, origin.Y, origin.X + b.Dx(), origin.Y + b.Dy()}
	components, err := skillPanelComponents(img, origin, w, skillPanelPurple)
	if err != nil {
		return skillRect{}, skillRect{}, err
	}
	var buttons []skillRect
	for _, c := range components {
		cw, ch := c.box.Right-c.box.Left, c.box.Bottom-c.box.Top
		if cw >= 8 && ch >= 8 && cw <= 120 && ch <= 120 && cw*2 >= ch && ch*2 >= cw && c.pixels >= cw*ch/4 {
			buttons = append(buttons, c.box)
		}
	}
	var pairs [][2]skillRect
	for _, a := range buttons {
		for _, b := range buttons {
			aw, ah, bw, bh := a.Right-a.Left, a.Bottom-a.Top, b.Right-b.Left, b.Bottom-b.Top
			if b.Left > a.Right && b.Left-a.Right <= 3*aw && absPanel(aw-bw) <= aw/2 && absPanel(ah-bh) <= ah/2 && absPanel(skillPanelCenter(a).Y-skillPanelCenter(b).Y) <= ah/2 {
				pairs = append(pairs, [2]skillRect{a, b})
			}
		}
	}
	if len(pairs) != 1 {
		return skillRect{}, skillRect{}, fmt.Errorf("could not uniquely identify extraction buttons before OCR")
	}
	button := pairs[0][1]
	buttonWidth, buttonHeight := button.Right-button.Left, button.Bottom-button.Top
	centerY := skillPanelCenter(button).Y
	gray := func(x, y int) int {
		r, g, b, _ := img.At(img.Bounds().Min.X+x-origin.X, img.Bounds().Min.Y+y-origin.Y).RGBA()
		return int((r + g + b) / (3 * 257))
	}
	vedge := func(x, y int) bool { return x-2 >= w.Left && x+2 < w.Right && absPanel(gray(x+2, y)-gray(x-2, y)) > 15 }
	hedge := func(x, y int) bool { return y-2 >= w.Top && y+2 < w.Bottom && absPanel(gray(x, y+2)-gray(x, y-2)) > 15 }
	// Find an edge run crossing the selected button, allowing short breaks.
	run := func(x int) (int, int) {
		start := -1
		for y := max(w.Top, centerY-8); y < min(w.Bottom, centerY+9); y++ {
			if vedge(x, y) {
				start = y
				break
			}
		}
		if start < 0 {
			return 0, 0
		}
		lo, hi, gap := start, start+1, 0
		for y := start - 1; y >= w.Top; y-- {
			if vedge(x, y) {
				lo = y
				gap = 0
			} else {
				gap++
				if gap > max(8, buttonHeight) {
					break
				}
			}
		}
		gap = 0
		for y := start + 1; y < w.Bottom; y++ {
			if vedge(x, y) {
				hi = y + 1
				gap = 0
			} else {
				gap++
				if gap > max(8, buttonHeight) {
					break
				}
			}
		}
		return lo, hi
	}
	gridRight, gridTop, gridEnd := -1, 0, 0
	for x := button.Right; x < min(w.Right-2, button.Right+5*buttonWidth); x++ {
		top, end := run(x)
		if end-top > gridEnd-gridTop {
			gridRight, gridTop, gridEnd = x, top, end
		}
	}
	if gridRight < 0 || gridEnd-gridTop < 8*buttonHeight {
		return skillRect{}, skillRect{}, fmt.Errorf("could not identify skill window border")
	}
	panelLeft, panelTop, panelEnd := -1, 0, 0
	for x := gridRight + 4; x < min(w.Right-2, gridRight+5*buttonWidth); x++ {
		top, end := run(x)
		if end-top > panelEnd-panelTop && end-top >= 6*buttonHeight {
			panelLeft, panelTop, panelEnd = x, top, end
		}
	}
	if panelLeft < 0 {
		return skillRect{}, skillRect{}, fmt.Errorf("could not identify extraction panel border")
	}
	panelRight := -1
	for x := panelLeft + 4*buttonWidth; x < w.Right-2; x++ {
		matches := 0
		for y := panelTop; y < panelEnd; y++ {
			if vedge(x, y) {
				matches++
			}
		}
		if matches*10 >= (panelEnd-panelTop)*9 {
			if panelRight >= 0 && x-panelRight > max(8, buttonWidth/2) {
				return skillRect{}, skillRect{}, fmt.Errorf("ambiguous extraction panel borders")
			}
			if panelRight < 0 {
				panelRight = x
			}
		}
	}
	clipped := panelRight < 0
	if clipped {
		panelRight = w.Right
	}
	panelEdge := func(expected int) int {
		best, distance := -1, 2*buttonHeight+1
		for y := max(w.Top+2, expected-2*buttonHeight); y < min(w.Bottom-2, expected+2*buttonHeight+1); y++ {
			matches := 0
			for x := panelLeft; x < panelRight; x++ {
				if hedge(x, y) {
					matches++
				}
			}
			if matches*10 >= (panelRight-panelLeft)*9 && absPanel(y-expected) < distance {
				best, distance = y, absPanel(y-expected)
			}
		}
		return best
	}
	panelTopEdge, panelBottomEdge := panelEdge(panelTop), panelEdge(panelEnd)
	if clipped {
		// A panel clipped at the screen edge has no right border. Its horizontal
		// edges must reach that edge and its left edge must join them.
		panelBottomEdge = panelEdge(centerY)
		panelTopEdge = -1
		if panelBottomEdge >= 0 {
			for y := w.Top + 2; y < panelBottomEdge-6*buttonHeight; y++ {
				matches := 0
				for x := panelLeft; x < panelRight; x++ {
					if hedge(x, y) {
						matches++
					}
				}
				if matches*10 < (panelRight-panelLeft)*9 {
					continue
				}
				matches = 0
				for py := y; py < panelBottomEdge; py++ {
					if vedge(panelLeft, py) {
						matches++
					}
				}
				if matches*10 >= (panelBottomEdge-y)*9 {
					panelTopEdge = y
					break
				}
			}
		}
	}
	if panelTopEdge < 0 || panelBottomEdge <= panelTopEdge || centerY <= panelTopEdge || (!clipped && centerY >= panelBottomEdge) {
		return skillRect{}, skillRect{}, fmt.Errorf("could not identify extraction panel top and bottom")
	}
	// The grid's lower edge spans its footer; the vertical edge may continue
	// into game controls below, so use the widest horizontal edge instead.
	bestLeft, bottom, bestWidth := 0, -1, 0
	for y := button.Bottom; y < min(w.Bottom-2, gridEnd); y++ {
		last, gap := gridRight, 0
		for x := gridRight - 1; x >= w.Left; x-- {
			if hedge(x, y) {
				last = x
				gap = 0
			} else {
				gap++
				if gap > 8 {
					break
				}
			}
		}
		if gridRight-last > bestWidth {
			bestLeft, bottom, bestWidth = last, y, gridRight-last
		}
	}
	if bottom < 0 || bestWidth < 8*buttonWidth {
		return skillRect{}, skillRect{}, fmt.Errorf("could not identify skill window bottom")
	}
	top := -1
	for y := max(w.Top+2, gridTop-3*buttonHeight); y < min(bottom, gridTop+3*buttonHeight); y++ {
		matches := 0
		for x := bestLeft; x < gridRight; x++ {
			if hedge(x, y) {
				matches++
			}
		}
		if matches*10 >= bestWidth*8 {
			top = y
			break
		}
	}
	if top < 0 {
		return skillRect{}, skillRect{}, fmt.Errorf("could not identify skill window top")
	}
	grid := skillRect{bestLeft, top, gridRight, bottom + 1}
	panel := skillRect{panelLeft, panelTopEdge, panelRight, panelBottomEdge + 1}
	if !grid.containsRect(button) || !w.containsRect(panel) || panel.Right-panel.Left < 4*buttonWidth {
		return skillRect{}, skillRect{}, fmt.Errorf("invalid detected window regions")
	}
	return grid, panel, nil
}

func rapidSkillPageRetryRegion(window, header, points skillRect) skillRect {
	height := points.Bottom - points.Top
	return skillRect{max(window.Left, points.Left-3*height), max(window.Top, header.Top-6*height), min(window.Right, points.Right+3*height), min(window.Bottom, header.Top)}
}

// Pack only the detected windows into one image so the OCR model is loaded once.
func packSkillOCRRegions(img image.Image, origin skillPoint, grid, panel skillRect) (*image.RGBA, skillRect, skillRect, error) {
	b := img.Bounds()
	window := skillRect{origin.X, origin.Y, origin.X + b.Dx(), origin.Y + b.Dy()}
	if !window.containsRect(grid) || !window.containsRect(panel) || grid.Left >= grid.Right || grid.Top >= grid.Bottom || panel.Left >= panel.Right || panel.Top >= panel.Bottom {
		return nil, skillRect{}, skillRect{}, fmt.Errorf("invalid OCR regions")
	}
	gw, gh := grid.Right-grid.Left, grid.Bottom-grid.Top
	pw, ph := panel.Right-panel.Left, panel.Bottom-panel.Top
	packed := image.NewRGBA(image.Rect(0, 0, max(gw, pw), gh+32+ph))
	draw.Draw(packed, packed.Bounds(), image.Black, image.Point{}, draw.Src)
	gridArea := skillRect{0, 0, gw, gh}
	panelArea := skillRect{0, gh + 32, pw, gh + 32 + ph}
	draw.Draw(packed, image.Rect(gridArea.Left, gridArea.Top, gridArea.Right, gridArea.Bottom), img, image.Pt(b.Min.X+grid.Left-origin.X, b.Min.Y+grid.Top-origin.Y), draw.Src)
	draw.Draw(packed, image.Rect(panelArea.Left, panelArea.Top, panelArea.Right, panelArea.Bottom), img, image.Pt(b.Min.X+panel.Left-origin.X, b.Min.Y+panel.Top-origin.Y), draw.Src)
	return packed, gridArea, panelArea, nil
}

func restoreSkillOCRCoordinates(lines []skillOCRLine, grid, panel, gridArea, panelArea skillRect) ([]skillOCRLine, error) {
	result := make([]skillOCRLine, 0, len(lines))
	for _, line := range lines {
		var source, area skillRect
		switch {
		case gridArea.containsRect(line.bounds):
			source, area = grid, gridArea
		case panelArea.containsRect(line.bounds):
			source, area = panel, panelArea
		default:
			return nil, fmt.Errorf("OCR text crossed detected window boundaries")
		}
		line.bounds.Left += source.Left - area.Left
		line.bounds.Right += source.Left - area.Left
		line.bounds.Top += source.Top - area.Top
		line.bounds.Bottom += source.Top - area.Top
		result = append(result, line)
	}
	return result, nil
}

// OCR the captured game image in a private temporary directory. Cancellation
// also terminates the OCR process when the requesting overlay disconnects.
func autoSkillOCR(ctx context.Context, img image.Image, origin skillPoint) ([]skillOCRLine, error) {
	if report := skillDiagnosticFromContext(ctx); report != nil {
		report.OCRTiming = &skillOCRTiming{}
	}
	run := func(source image.Image, scale int) ([]skillOCRLine, error) {
		lines, _, err := runRapidSkillOCR(ctx, source)
		fullFallback := false
		if err != nil {
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			output, fallbackErr := runSkillTesseract(ctx, source, "11", false, true)
			if fallbackErr != nil {
				return nil, fmt.Errorf("automatic calibration RapidOCR failed: %v; Tesseract failed: %w", err, fallbackErr)
			}
			lines, fallbackErr = parseSkillOCRLines(output, skillPoint{})
			if fallbackErr != nil {
				return nil, fallbackErr
			}
			fullFallback = true
		}
		var tsv strings.Builder
		tsv.WriteString("level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n")
		for i, l := range lines {
			fmt.Fprintf(&tsv, "5\t1\t%d\t1\t1\t1\t%d\t%d\t%d\t%d\t0\t%s\n", i+1, l.bounds.Left, l.bounds.Top, l.bounds.Right-l.bounds.Left, l.bounds.Bottom-l.bounds.Top, strings.ReplaceAll(l.text, "\t", " "))
		}
		for i := range lines {
			r := &lines[i].bounds
			*r = skillRect{origin.X + r.Left/scale, origin.Y + r.Top/scale, origin.X + (r.Right+scale-1)/scale, origin.Y + (r.Bottom+scale-1)/scale}
		}
		retried, pageFallback := false, false
		originalLines := lines
		lines, err = completeSkillPage(ctx, lines, func(ctx context.Context) ([]skillOCRLine, error) {
			retried = true
			var header, points skillRect
			for _, line := range lines {
				if skillNameHeaderText(line.text) {
					header = line.bounds
				}
				if skillPointsHeaderText(line.text) {
					points = line.bounds
				}
			}
			window := skillRect{origin.X, origin.Y, origin.X + img.Bounds().Dx(), origin.Y + img.Bounds().Dy()}
			region := rapidSkillPageRetryRegion(window, header, points)
			crop, err := skillVerificationCrop(img, origin, region)
			if err != nil {
				return nil, err
			}
			resized := enhanceSkillPage(crop)
			retry, _, rapidErr := runRapidSkillOCR(ctx, resized)
			valid := false
			for _, line := range retry {
				if skillPagePattern.MatchString(strings.TrimSpace(line.text)) && validSkillNumericReading(line.text) {
					valid = true
				}
			}
			if rapidErr != nil || !valid {
				if ctx.Err() != nil {
					return nil, ctx.Err()
				}
				output, fallbackErr := runSkillTesseract(ctx, resized, "11", true, true)
				if fallbackErr != nil {
					return nil, fallbackErr
				}
				retry, fallbackErr = parseSkillOCRLines(output, skillPoint{})
				if fallbackErr != nil {
					return nil, fallbackErr
				}
				pageFallback = true
			}
			for i := range retry {
				b := &retry[i].bounds
				*b = skillRect{region.Left + b.Left/3, region.Top + b.Top/3, region.Left + (b.Right+2)/3, region.Top + (b.Bottom+2)/3}
			}
			return retry, nil
		})
		if report := skillDiagnosticFromContext(ctx); report != nil {
			report.OCR = tsv.String()
			report.OCRScale = scale
			if err != nil {
				report.Lines = originalLines
			} else {
				report.Lines = lines
			}
			if fullFallback {
				report.Fallback = "Tesseract full-screen fallback"
			}
			if retried {
				if report.Fallback != "" {
					report.Fallback += "; "
				}
				if pageFallback {
					report.Fallback += "Tesseract page indicator fallback"
				} else {
					report.Fallback += "RapidOCR page indicator retry"
				}
				if err != nil {
					report.Fallback += ": " + err.Error()
				}
			}
		}
		if err != nil {
			return nil, err
		}
		return lines, nil
	}
	skillProgress(ctx, "Reading text")
	b := img.Bounds()
	if int64(b.Dx())*int64(b.Dy()) > 5_000_000 {
		return nil, fmt.Errorf("game screenshot is too large for double-size OCR")
	}
	scaled := image.NewRGBA(image.Rect(0, 0, b.Dx()*2, b.Dy()*2))
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	started := time.Now()
	draw.CatmullRom.Scale(scaled, scaled.Bounds(), img, b, draw.Over, nil)
	if report := skillDiagnosticFromContext(ctx); report != nil && report.OCRTiming != nil {
		report.OCRTiming.ResizeMs = float64(time.Since(started).Microseconds()) / 1000
	}
	return run(scaled, 2)
}

// Preview coordinates are relative to the scaled image; no game input is sent.
func makeSkillCalibrationPreview(img image.Image, origin skillPoint, regions []skillPreviewRegion) (skillCalibrationPreview, error) {
	b := img.Bounds()
	width, height := b.Dx(), b.Dy()
	if width <= 0 || height <= 0 {
		return skillCalibrationPreview{}, fmt.Errorf("empty game screenshot")
	}
	if width > 1200 {
		height = height * 1200 / width
		width = 1200
	}
	if height <= 0 || height > 4000 {
		return skillCalibrationPreview{}, fmt.Errorf("unsupported game screenshot dimensions")
	}
	thumb := image.NewRGBA(image.Rect(0, 0, width, height))
	for y := 0; y < height; y++ {
		for x := 0; x < width; x++ {
			thumb.Set(x, y, img.At(b.Min.X+x*b.Dx()/width, b.Min.Y+y*b.Dy()/height))
		}
	}
	previewRegions := make([]skillPreviewRegion, 0, len(regions))
	for _, r := range regions {
		if r.Left < origin.X || r.Top < origin.Y || r.Right > origin.X+b.Dx() || r.Bottom > origin.Y+b.Dy() || r.Left >= r.Right || r.Top >= r.Bottom {
			return skillCalibrationPreview{}, fmt.Errorf("preview region %s is outside the game window", r.Label)
		}
		previewRegions = append(previewRegions, skillPreviewRegion{Label: r.Label, Left: (r.Left - origin.X) * width / b.Dx(), Top: (r.Top - origin.Y) * height / b.Dy(), Right: ((r.Right-origin.X)*width + b.Dx() - 1) / b.Dx(), Bottom: ((r.Bottom-origin.Y)*height + b.Dy() - 1) / b.Dy()})
	}
	var encoded bytes.Buffer
	if err := png.Encode(&encoded, thumb); err != nil {
		return skillCalibrationPreview{}, err
	}
	if encoded.Len() > 2_900_000 {
		return skillCalibrationPreview{}, fmt.Errorf("game preview is too large")
	}
	return skillCalibrationPreview{Image: "data:image/png;base64," + base64.StdEncoding.EncodeToString(encoded.Bytes()), Width: width, Height: height, Regions: previewRegions}, nil
}

func skillPreviewBox(label string, r skillRect) skillPreviewRegion {
	return skillPreviewRegion{Label: label, Left: r.Left, Top: r.Top, Right: r.Right, Bottom: r.Bottom}
}

func skillPreviewPoint(label string, p skillPoint, bounds skillRect) skillPreviewRegion {
	return skillPreviewBox(label, skillRect{max(bounds.Left, p.X-6), max(bounds.Top, p.Y-6), min(bounds.Right, p.X+7), min(bounds.Bottom, p.Y+7)})
}

// A candidate is returned only after every control has been detected and the
// existing input and vision safety checks accept the resulting geometry.
func detectAutomaticSkillCalibration(ctx context.Context, img image.Image, window skillWindow, mouse skillMouse) (skillVisionCalibration, skillCalibrationPreview, error) {
	origin := skillPoint{window.Bounds.Left, window.Bounds.Top}
	grid, panel, err := findSkillOCRRegions(img, origin)
	if err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, err
	}
	packed, gridArea, panelArea, err := packSkillOCRRegions(img, origin, grid, panel)
	if err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, err
	}
	lines, ocrErr := autoSkillOCR(ctx, packed, skillPoint{})
	if report := skillDiagnosticFromContext(ctx); report != nil && len(report.Lines) > 0 {
		if restored, e := restoreSkillOCRCoordinates(report.Lines, grid, panel, gridArea, panelArea); e == nil {
			report.Lines = restored
			var tsv strings.Builder
			tsv.WriteString("level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n")
			for i, line := range restored {
				r, scale := line.bounds, report.OCRScale
				fmt.Fprintf(&tsv, "5\t1\t%d\t1\t1\t1\t%d\t%d\t%d\t%d\t0\t%s\n", i+1, (r.Left-origin.X)*scale, (r.Top-origin.Y)*scale, (r.Right-r.Left)*scale, (r.Bottom-r.Top)*scale, strings.ReplaceAll(line.text, "\t", " "))
			}
			report.OCR = tsv.String()
		}
	}
	if ocrErr != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, ocrErr
	}
	lines, err = restoreSkillOCRCoordinates(lines, grid, panel, gridArea, panelArea)
	if err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, err
	}
	if report := skillDiagnosticFromContext(ctx); report != nil {
		report.Lines = lines
	}
	return detectSkillCalibrationWithPanelFallback(ctx, img, window, mouse, lines, tesseractSkillPanelLines)
}

func detectSkillCalibrationWithPanelFallback(ctx context.Context, img image.Image, window skillWindow, mouse skillMouse, lines []skillOCRLine, read func(context.Context, image.Image, skillPoint, skillCalibrationAnchors) ([]skillOCRLine, error)) (skillVisionCalibration, skillCalibrationPreview, error) {
	origin := skillPoint{window.Bounds.Left, window.Bounds.Top}
	cal, preview, err := detectSkillCalibrationFromLines(ctx, img, window, mouse, lines)
	if err == nil || err.Error() != "could not uniquely identify the extraction value" {
		return cal, preview, err
	}
	anchors, anchorErr := findSkillCalibrationAnchors(lines)
	if anchorErr != nil {
		return cal, preview, err
	}
	fallback, fallbackErr := read(ctx, img, origin, anchors)
	if report := skillDiagnosticFromContext(ctx); report != nil {
		if report.Fallback != "" {
			report.Fallback += "; "
		}
		report.Fallback += "Tesseract extraction-value fallback"
		if fallbackErr != nil {
			report.Fallback += ": " + fallbackErr.Error()
		}
	}
	if fallbackErr != nil {
		return cal, preview, fallbackErr
	}
	lines = append(lines, fallback...)
	if report := skillDiagnosticFromContext(ctx); report != nil {
		report.Lines = lines
	}
	return detectSkillCalibrationFromLines(ctx, img, window, mouse, lines)
}

// Run the complete control detection and safety validation on coordinate OCR.
func detectSelectedSkillName(lines []skillOCRLine, anchors skillCalibrationAnchors, grid skillGridDetection, panel skillPanelDetection) (skillRect, error) {
	var expected string
	for _, line := range lines {
		if line.bounds == anchors.PanelTitle {
			expected, _ = skillTitleName(line.text)
			break
		}
	}
	if expected == "" {
		return skillRect{}, fmt.Errorf("could not identify the selected skill in the extraction panel")
	}
	var matches []skillOCRLine
	for _, line := range lines {
		if line.bounds.Top < grid.Grid.Bottom || line.bounds.Bottom > panel.Extract.Y || line.bounds.Left < grid.Name.Left-20 || line.bounds.Left > grid.Name.Right {
			continue
		}
		name, err := resolveSkillName(line.text)
		if err == nil && name == expected {
			matches = append(matches, line)
		}
	}
	if len(matches) != 1 {
		return skillRect{}, fmt.Errorf("could not uniquely identify selected skill detail")
	}
	b := matches[0].bounds
	return skillRect{max(grid.Grid.Left, b.Left-4), max(grid.Grid.Bottom, b.Top-4), min(grid.Grid.Right, b.Left+max(400, 2*(grid.Name.Right-grid.Name.Left))), min(panel.Extract.Y, b.Bottom+4)}, nil
}

func detectSkillCalibrationFromLines(ctx context.Context, img image.Image, window skillWindow, mouse skillMouse, lines []skillOCRLine) (skillVisionCalibration, skillCalibrationPreview, error) {
	origin := skillPoint{window.Bounds.Left, window.Bounds.Top}
	skillProgress(ctx, "Locating controls")
	anchors, err := findSkillCalibrationAnchors(lines)
	if err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, err
	}
	grid, err := detectSkillGrid(img, origin, lines, anchors)
	if err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, err
	}
	panel, err := detectSkillPanel(img, origin, lines, anchors)
	if err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, err
	}
	selected, err := detectSelectedSkillName(lines, anchors, grid, panel)
	if err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, err
	}
	button := image.NewRGBA(image.Rect(0, 0, panel.ExtractBounds.Right-panel.ExtractBounds.Left, panel.ExtractBounds.Bottom-panel.ExtractBounds.Top))
	for y := 0; y < button.Bounds().Dy(); y++ {
		for x := 0; x < button.Bounds().Dx(); x++ {
			button.Set(x, y, img.At(img.Bounds().Min.X+panel.ExtractBounds.Left-origin.X+x, img.Bounds().Min.Y+panel.ExtractBounds.Top-origin.Y+y))
		}
	}
	reference := skillButtonPixels(button)
	if enabled, err := classifySkillButton(button, reference); err != nil || !enabled {
		return skillVisionCalibration{}, skillCalibrationPreview{}, fmt.Errorf("could not verify enabled extraction button")
	}
	cal := skillVisionCalibration{
		Input: skillInputCalibration{Window: window, Grid: grid.Grid, Forbidden: panel.Forbidden, Extract: panel.Extract, Increment: panel.Increment, NextPage: grid.NextPage},
		Name:  grid.Name, Points: grid.Points, PageIndicator: grid.PageIndicator, PanelTitle: panel.PanelTitle, SelectedName: selected, ExtractButton: panel.ExtractBounds, EnabledButton: reference, Maximum: panel.Maximum, Scrollbar: grid.Scrollbar,
		RowHeight: grid.RowHeight, RowCount: grid.RowCount, ScrollPoint: grid.ScrollPoint, ThumbColor: grid.ThumbColor,
	}
	if _, err = newSkillVision(mouse, cal); err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, fmt.Errorf("detected controls failed safety checks: %w", err)
	}
	if err = verifySkillCalibration(img, origin, lines, anchors, cal); err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, fmt.Errorf("automatic verification failed: %w", err)
	}
	cal.Verification, err = buildSkillVerification(img, anchors, cal)
	if err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, fmt.Errorf("could not save verification data: %w", err)
	}
	if err = validateSkillVerificationGeometry(cal); err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, err
	}
	regions := []skillPreviewRegion{
		skillPreviewBox("Grid", cal.Input.Grid), skillPreviewBox("Skill name", cal.Name), skillPreviewBox("Points", cal.Points),
		skillPreviewBox("Page indicator", cal.PageIndicator), skillPreviewBox("Scrollbar", cal.Scrollbar), skillPreviewPoint("Scroll point", cal.ScrollPoint, window.Bounds),
		skillPreviewPoint("Next page", cal.Input.NextPage, window.Bounds), skillPreviewPoint("Extract button", cal.Input.Extract, window.Bounds),
		skillPreviewBox("Panel title", cal.PanelTitle), skillPreviewPoint("Increment arrow", cal.Input.Increment, window.Bounds),
		skillPreviewBox("Maximum value", cal.Maximum), skillPreviewBox("Confirm protected area", cal.Input.Forbidden),
	}
	skillProgress(ctx, "Preparing detection")
	preview, err := makeSkillCalibrationPreview(img, origin, regions)
	if err != nil {
		return skillVisionCalibration{}, skillCalibrationPreview{}, err
	}
	return cal, preview, nil
}
