package main

import (
	"context"
	"fmt"
	"image"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"golang.org/x/image/draw"
)

var partialSkillPagePattern = regexp.MustCompile(`^\s*/\s*(\d+)\s*$`)

func runSkillTesseract(ctx context.Context, img image.Image, mode string, numeric, coordinates bool) (string, error) {
	timing := skillOCRProcessTiming{Engine: "tesseract"}
	if report := skillDiagnosticFromContext(ctx); report != nil && report.OCRTiming != nil {
		defer func() { report.OCRTiming.Processes = append(report.OCRTiming.Processes, timing) }()
	}
	dir, err := os.MkdirTemp("", "entropia-skill-tesseract-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(dir)
	path := filepath.Join(dir, "capture.png")
	f, err := os.Create(path)
	if err != nil {
		return "", err
	}
	started := time.Now()
	err = png.Encode(f, img)
	timing.EncodeMs = float64(time.Since(started).Microseconds()) / 1000
	closeErr := f.Close()
	if err != nil {
		return "", err
	}
	if closeErr != nil {
		return "", closeErr
	}
	args := []string{path, "stdout", "--tessdata-dir", tessDataPath(), "-l", "eng", "--psm", mode}
	if numeric {
		args = append(args, "-c", "tessedit_char_whitelist=0123456789,./")
	}
	if coordinates {
		args = append(args, "-c", "tessedit_create_tsv=1")
	}
	cmd := exec.CommandContext(ctx, tesseractPath(), args...)
	configureRapidProcess(cmd)
	started = time.Now()
	output, err := cmd.Output()
	timing.ProcessMs = float64(time.Since(started).Microseconds()) / 1000
	if err != nil {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		return "", fmt.Errorf("Tesseract fallback unavailable or failed: %w", err)
	}
	return strings.TrimSpace(string(output)), nil
}

func tesseractSkillText(ctx context.Context, img image.Image, numeric bool) (string, error) {
	out, err := runSkillTesseract(ctx, prepareRapidSkillCrop(img), "7", numeric, false)
	if numeric {
		out = strings.Join(strings.Fields(out), "")
	}
	return out, err
}

func tesseractSkillPanelLines(ctx context.Context, img image.Image, origin skillPoint, anchors skillCalibrationAnchors) ([]skillOCRLine, error) {
	b := img.Bounds()
	window := skillRect{origin.X, origin.Y, origin.X + b.Dx(), origin.Y + b.Dy()}
	height := anchors.Confirm.Bottom - anchors.Confirm.Top
	region := skillRect{max(window.Left, anchors.PanelTitle.Left), max(anchors.PanelTitle.Bottom, anchors.Confirm.Top-max(100, 10*height)), window.Right, anchors.Confirm.Top}
	if !region.valid() || !window.containsRect(region) {
		return nil, fmt.Errorf("invalid extraction panel fallback region")
	}
	local := image.Rect(b.Min.X+region.Left-origin.X, b.Min.Y+region.Top-origin.Y, b.Min.X+region.Right-origin.X, b.Min.Y+region.Bottom-origin.Y)
	const scale = 4
	resized := image.NewRGBA(image.Rect(0, 0, local.Dx()*scale, local.Dy()*scale))
	started := time.Now()
	draw.CatmullRom.Scale(resized, resized.Bounds(), img, local, draw.Over, nil)
	if report := skillDiagnosticFromContext(ctx); report != nil && report.OCRTiming != nil {
		report.OCRTiming.FallbackResizeMs += float64(time.Since(started).Microseconds()) / 1000
	}
	output, err := runSkillTesseract(ctx, resized, "11", true, true)
	if err != nil {
		return nil, err
	}
	lines, err := parseSkillOCRLines(output, skillPoint{})
	if err != nil {
		return nil, err
	}
	for i := range lines {
		r := &lines[i].bounds
		*r = skillRect{region.Left + r.Left/scale, region.Top + r.Top/scale, region.Left + (r.Right+scale-1)/scale, region.Top + (r.Bottom+scale-1)/scale}
	}
	return lines, nil
}

func acceptSkillFallback(ctx context.Context, img image.Image, numeric bool, prior string, read func(context.Context, image.Image, bool) (string, error)) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	value, err := read(ctx, img, numeric)
	if err != nil {
		return "", err
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	prior = strings.TrimSpace(prior)
	value = strings.TrimSpace(value)
	if value == "" {
		return "", fmt.Errorf("Tesseract fallback could not read the value")
	}
	if numeric {
		partial := partialSkillPagePattern.FindStringSubmatch(prior)
		page := skillPagePattern.FindStringSubmatch(value)
		if partial != nil && page != nil && partial[1] == page[2] {
			return value, nil
		}
	}
	if prior != "" && strings.ReplaceAll(prior, ",", "") != strings.ReplaceAll(value, ",", "") {
		return "", fmt.Errorf("OCR readings disagree: RapidOCR %q, Tesseract %q", prior, value)
	}
	return value, nil
}

func acceptSkillPageFallback(prior, fallback string) (int, error) {
	parts := skillPagePattern.FindStringSubmatch(fallback)
	if parts == nil {
		return 0, fmt.Errorf("could not read page indicator with either OCR engine")
	}
	page, pageErr := strconv.Atoi(parts[1])
	total, totalErr := strconv.Atoi(parts[2])
	if pageErr != nil || totalErr != nil || page < 1 || total < 7 || page > total {
		return 0, fmt.Errorf("invalid fallback page indicator")
	}
	if previous := skillPagePattern.FindStringSubmatch(prior); previous != nil && (previous[1] != parts[1] || previous[2] != parts[2]) {
		return 0, fmt.Errorf("page indicator OCR readings disagree: RapidOCR %q, Tesseract %q", prior, fallback)
	}
	if partial := partialSkillPagePattern.FindStringSubmatch(prior); partial != nil && partial[1] != parts[2] {
		return 0, fmt.Errorf("page indicator OCR readings disagree: RapidOCR %q, Tesseract %q", prior, fallback)
	}
	return page, nil
}

// Only add a Tesseract page when RapidOCR found no complete page and the
// fallback agrees with any nearby partial page. Conflicting pages fail closed.
func completeSkillPage(ctx context.Context, lines []skillOCRLine, read func(context.Context) ([]skillOCRLine, error)) ([]skillOCRLine, error) {
	for _, line := range lines {
		if skillPagePattern.MatchString(strings.TrimSpace(line.text)) {
			return lines, nil
		}
	}
	var headers, points []skillOCRLine
	for _, line := range lines {
		if skillNameHeaderText(line.text) {
			headers = append(headers, line)
		}
		pointText := strings.ToLower(strings.TrimSpace(line.text))
		if pointText == "points" || strings.HasPrefix(pointText, "points ") {
			points = append(points, line)
		}
	}
	if len(headers) != 1 || len(points) != 1 {
		return lines, nil
	}
	fallback, err := read(ctx)
	if err != nil {
		return nil, err
	}
	var candidates []skillOCRLine
	for _, line := range fallback {
		if !skillAutoPagePattern.MatchString(strings.TrimSpace(line.text)) || line.bounds.Bottom >= headers[0].bounds.Top || line.bounds.Left <= headers[0].bounds.Right {
			continue
		}
		if line.bounds.Left < points[0].bounds.Left-200 || line.bounds.Right > points[0].bounds.Right+100 {
			continue
		}
		candidates = append(candidates, line)
	}
	if len(candidates) != 1 {
		return nil, fmt.Errorf("Tesseract could not uniquely read the page indicator")
	}
	candidate := candidates[0]
	parts := skillPagePattern.FindStringSubmatch(strings.TrimSpace(candidate.text))
	for _, line := range lines {
		if line.bounds.Bottom >= headers[0].bounds.Top || line.bounds.Right < candidate.bounds.Left-20 || line.bounds.Left > candidate.bounds.Right+20 {
			continue
		}
		if partial := partialSkillPagePattern.FindStringSubmatch(strings.TrimSpace(line.text)); partial != nil && partial[1] != parts[2] {
			return nil, fmt.Errorf("page indicator OCR readings disagree: RapidOCR %q, Tesseract %q", line.text, candidate.text)
		}
	}
	return append(lines, candidate), nil
}
