package main

import (
	"context"
	"fmt"
	"image"
	"image/color"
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
	if err := platformSkillTesseractCheck(); err != nil {
		return "", err
	}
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
	err = encodeSkillImage(f, img)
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

func tesseractSkillSingleDigit(ctx context.Context, img image.Image) (string, error) {
	if img == nil || img.Bounds().Dx() < 1 || img.Bounds().Dy() < 1 || img.Bounds().Dx() > 64 || img.Bounds().Dy() > 64 {
		return "", fmt.Errorf("invalid single-digit crop")
	}
	value, err := runSkillTesseract(ctx, img, "10", true, false)
	if err != nil {
		return "", err
	}
	value = strings.TrimSpace(value)
	if len(value) != 1 || value[0] < '0' || value[0] > '9' {
		return "", fmt.Errorf("single digit could not be read")
	}
	return value, nil
}

func recognizeSkillDigit(ctx context.Context, img image.Image) (string, error) {
	if img == nil || img.Bounds().Dx() < 1 || img.Bounds().Dy() < 1 || img.Bounds().Dx() > 64 || img.Bounds().Dy() > 64 {
		return "", fmt.Errorf("invalid extraction digit crop")
	}
	b := img.Bounds()
	greenCount := 0
	classify := func(x, y int) bool {
		r, g, blue, _ := img.At(x, y).RGBA()
		return g > 100*257 && uint64(g)*100 > uint64(r)*120 && uint64(g)*100 > uint64(blue)*110
	}
	for y := b.Min.Y; y < b.Max.Y; y++ {
		for x := b.Min.X; x < b.Max.X; x++ {
			if classify(x, y) {
				greenCount++
			}
		}
	}
	if greenCount < 5 {
		return tesseractSkillSingleDigit(ctx, img)
	}
	const padding, scale = 6, 4
	mask := image.NewRGBA(image.Rect(0, 0, b.Dx()+2*padding, b.Dy()+2*padding))
	draw.Draw(mask, mask.Bounds(), image.NewUniform(color.Black), image.Point{}, draw.Src)
	for y := b.Min.Y; y < b.Max.Y; y++ {
		for x := b.Min.X; x < b.Max.X; x++ {
			if classify(x, y) {
				mask.Set(x-b.Min.X+padding, y-b.Min.Y+padding, color.White)
			}
		}
	}
	resized := image.NewRGBA(image.Rect(0, 0, mask.Bounds().Dx()*scale, mask.Bounds().Dy()*scale))
	draw.NearestNeighbor.Scale(resized, resized.Bounds(), mask, mask.Bounds(), draw.Src, nil)
	value, err := runSkillTesseract(ctx, resized, "10", true, false)
	value = strings.TrimSpace(value)
	if err != nil {
		return "", err
	}
	if len(value) != 1 || value[0] < '0' || value[0] > '9' {
		return "", fmt.Errorf("extraction digit could not be read")
	}
	return value, nil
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
	prior = strings.TrimSpace(prior)
	if prior != "" && ((!numeric) || validSkillNumericReading(prior)) {
		return prior, nil
	}
	value, err := read(ctx, img, numeric)
	if err != nil {
		return "", err
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	value = strings.TrimSpace(value)
	if value == "" {
		return "", fmt.Errorf("Tesseract fallback could not read the value")
	}
	if numeric {
		partial := partialSkillPagePattern.FindStringSubmatch(prior)
		page := skillPagePattern.FindStringSubmatch(value)
		disagrees := partial != nil && page != nil && partial[1] != page[2]
		if (!validSkillNumericReading(value) && (strings.Contains(value, "/") || partial != nil)) || disagrees {
			value, err = read(ctx, enhanceSkillPage(img), true)
			if err != nil {
				return "", err
			}
			if err := ctx.Err(); err != nil {
				return "", err
			}
			value = strings.TrimSpace(value)
		}
		page = skillPagePattern.FindStringSubmatch(value)
		if partial != nil && page != nil && partial[1] != page[2] {
			return "", fmt.Errorf("incomplete page readings disagree")
		}
		if !validSkillNumericReading(value) {
			return "", fmt.Errorf("Tesseract fallback returned an invalid number")
		}
	}
	return value, nil
}

func validSkillNumericReading(value string) bool {
	value = strings.TrimSpace(value)
	if skillPointsPattern.MatchString(value) {
		return true
	}
	parts := skillPagePattern.FindStringSubmatch(value)
	if parts == nil {
		return false
	}
	page, errPage := strconv.Atoi(parts[1])
	total, errTotal := strconv.Atoi(parts[2])
	return errPage == nil && errTotal == nil && page >= 1 && total >= 1 && total <= 1000 && page <= total
}

func acceptSkillPageFallback(prior, fallback string) (int, error) {
	if previous := skillPagePattern.FindStringSubmatch(prior); previous != nil {
		page, errPage := strconv.Atoi(previous[1])
		total, errTotal := strconv.Atoi(previous[2])
		if errPage == nil && errTotal == nil && page >= 1 && total >= 1 && total <= 1000 && page <= total {
			return page, nil
		}
	}
	parts := skillPagePattern.FindStringSubmatch(fallback)
	if parts == nil {
		return 0, fmt.Errorf("could not read page indicator with either OCR engine")
	}
	page, pageErr := strconv.Atoi(parts[1])
	total, totalErr := strconv.Atoi(parts[2])
	if pageErr != nil || totalErr != nil || page < 1 || (total < 1 || total > 1000) || page > total {
		return 0, fmt.Errorf("invalid fallback page indicator")
	}
	if partial := partialSkillPagePattern.FindStringSubmatch(prior); partial != nil && partial[1] != parts[2] {
		return 0, fmt.Errorf("page indicator OCR readings disagree: RapidOCR %q, Tesseract %q", prior, fallback)
	}
	return page, nil
}

// Add a retried page only when it agrees with any nearby partial page.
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
		if skillPointsHeaderText(line.text) {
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
		if !skillPagePattern.MatchString(strings.TrimSpace(line.text)) || line.bounds.Bottom >= headers[0].bounds.Top || line.bounds.Left <= headers[0].bounds.Right {
			continue
		}
		if line.bounds.Left < points[0].bounds.Left-200 || line.bounds.Right > points[0].bounds.Right+100 {
			continue
		}
		candidates = append(candidates, line)
	}
	if len(candidates) != 1 {
		return nil, fmt.Errorf("OCR retry could not uniquely read the page indicator")
	}
	candidate := candidates[0]
	parts := skillPagePattern.FindStringSubmatch(strings.TrimSpace(candidate.text))
	for _, line := range lines {
		if line.bounds.Bottom >= headers[0].bounds.Top || line.bounds.Right < candidate.bounds.Left-20 || line.bounds.Left > candidate.bounds.Right+20 {
			continue
		}
		if partial := partialSkillPagePattern.FindStringSubmatch(strings.TrimSpace(line.text)); partial != nil && partial[1] != parts[2] {
			return nil, fmt.Errorf("page indicator OCR readings disagree: first %q, retry %q", line.text, candidate.text)
		}
	}
	return append(lines, candidate), nil
}
