package main

import (
	"context"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"runtime"
	"strings"
	"time"

	xdraw "golang.org/x/image/draw"
)

type miningSingleOCRKey struct{}
type miningSingleOCR func(context.Context, image.Image) ([]skillOCRLine, string, error)

func miningPlatformOCR() miningSingleOCR {
	if runtime.GOOS == "windows" {
		return runRapidSkillOCR
	}
	return nil
}

// Read the three bounded crops in one invocation while keeping their coordinates separate.
func recognizeMiningRegions(ctx context.Context, crops []image.Image, center, tolerance int, ocr miningSingleOCR) ([]string, error) {
	if len(crops) != 3 {
		return nil, fmt.Errorf("invalid mining crop count")
	}
	const scale, pad = 2, 24
	width, height := 0, pad
	var bands [3]image.Rectangle
	for i, crop := range crops {
		if crop == nil || crop.Bounds().Empty() {
			return nil, fmt.Errorf("empty mining crop")
		}
		w, h := crop.Bounds().Dx()*scale, crop.Bounds().Dy()*scale
		bands[i] = image.Rect(pad, height, pad+w, height+h)
		width = max(width, w+2*pad)
		height += h + pad
	}
	sheet := image.NewRGBA(image.Rect(0, 0, width, height))
	draw.Draw(sheet, sheet.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
	for i, crop := range crops {
		xdraw.CatmullRom.Scale(sheet, bands[i], crop, crop.Bounds(), draw.Src, nil)
	}
	started := time.Now()
	lines, raw, err := ocr(ctx, sheet)
	if report := miningReport(ctx); report != nil {
		report.OCR = map[string]string{"rapidOCR": raw, "elapsedMs": fmt.Sprintf("%.1f", float64(time.Since(started).Microseconds())/1000)}
		report.capture("ocr-input", sheet.Bounds(), sheet)
	}
	if err != nil {
		return nil, err
	}
	var grouped [3][]skillOCRLine
	for _, line := range lines {
		x, y := (line.bounds.Left+line.bounds.Right)/2, (line.bounds.Top+line.bounds.Bottom)/2
		for i, band := range bands {
			if image.Pt(x, y).In(band) {
				line.bounds = skillRect{(line.bounds.Left - band.Min.X) / scale, (line.bounds.Top - band.Min.Y) / scale, (line.bounds.Right - band.Min.X) / scale, (line.bounds.Bottom - band.Min.Y) / scale}
				grouped[i] = append(grouped[i], line)
				break
			}
		}
	}
	location, err := selectMiningLocation(grouped[0], crops[0].Bounds().Dx(), center, tolerance)
	if err != nil {
		return nil, err
	}
	values := []string{location}
	for i := 1; i < 3; i++ {
		groups := combineMiningLocationLines(grouped[i], crops[i].Bounds().Dx())
		var value string
		for _, line := range groups {
			if validMiningCoordinate(line.text, i) {
				if value != "" {
					return nil, fmt.Errorf("coordinate text is ambiguous")
				}
				parts := strings.Fields(line.text)
				value = strings.ToUpper(parts[0]) + " " + parts[1]
			}
		}
		if value == "" {
			return nil, fmt.Errorf("coordinate text is unclear")
		}
		values = append(values, value)
	}
	return values, nil
}
