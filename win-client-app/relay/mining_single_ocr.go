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
type miningNumberOCRKey struct{}
type miningLabeledCoordinatesKey struct{}
type miningSingleOCR func(context.Context, image.Image) ([]skillOCRLine, string, error)

func miningPlatformOCR() miningSingleOCR {
	if runtime.GOOS == "windows" || runtime.GOOS == "darwin" {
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
		if report.OCR == nil {
			report.OCR = map[string]string{}
		}
		report.OCR["rapidOCR"] = raw
		report.OCR["elapsedMs"] = fmt.Sprintf("%.1f", float64(time.Since(started).Microseconds())/1000)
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
				value = normalizeMiningCoordinate(line.text, i)
			}
		}
		if value == "" {
			// A complete coordinate may be adjacent to an unrelated speed label.
			// Use an unambiguous complete OCR line when grouping joined them.
			for _, line := range grouped[i] {
				if candidate := normalizeMiningCoordinate(line.text, i); candidate != "" {
					if value != "" {
						return nil, fmt.Errorf("coordinate text is ambiguous")
					}
					value = candidate
				}
			}
		}
		if value == "" {
			return nil, fmt.Errorf("coordinate text is unclear")
		}
		values = append(values, value)
	}
	return values, nil
}

// Locate the gap after the calibrated three-letter coordinate label.
func miningCoordinateDigits(img image.Image, region image.Rectangle, text string) (image.Rectangle, error) {
	result, err := miningCoordinateDigitsInBand(img, region, text)
	if err == nil {
		return result, nil
	}
	return miningCoordinateDigitsFallback(img, region, text)
}

func miningCoordinateDigitsFallback(img image.Image, region image.Rectangle, text string) (image.Rectangle, error) {
	err := fmt.Errorf("coordinate digits cannot be separated")
	if region.Empty() || !region.In(img.Bounds()) {
		return image.Rectangle{}, err
	}
	// Borders and the radar rim can join otherwise separate glyphs. Find the
	// densest text-height band while ignoring long horizontal box borders.
	bestY, bestScore := -1, 0
	bandHeight := max(5, region.Dy()/6)
	for y := region.Min.Y; y+bandHeight <= region.Max.Y; y++ {
		score := 0
		for yy := y; yy < y+bandHeight; yy++ {
			count := 0
			for x := region.Min.X; x < region.Max.X; x++ {
				r, g, b, _ := img.At(x, yy).RGBA()
				if r > 35000 && g > 35000 && b > 35000 {
					count++
				}
			}
			if count < region.Dx()/3 {
				score += count
			}
		}
		if score > bestScore {
			bestY, bestScore = y, score
		}
	}
	if bestY < 0 {
		return image.Rectangle{}, err
	}
	band := image.Rect(region.Min.X, bestY, region.Max.X, bestY+bandHeight)
	result, fallbackErr := miningCoordinateDigitsInBand(img, band, text)
	if fallbackErr != nil {
		return image.Rectangle{}, err
	}
	// Keep nearby characters but exclude a separate centered speed label.
	last, gap := result.Min.X, 0
	seen := false
	for x := result.Min.X; x < region.Max.X; x++ {
		count := 0
		for y := band.Min.Y; y < band.Max.Y; y++ {
			r, g, b, _ := img.At(x, y).RGBA()
			if r > 35000 && g > 35000 && b > 35000 {
				count++
			}
		}
		if count >= 2 {
			seen = true
			last = x
			gap = 0
		} else if seen {
			gap++
			if gap > max(8, region.Dx()/12) {
				break
			}
		}
	}
	if seen {
		result.Max.X = min(region.Max.X, last+max(8, bandHeight))
	}
	result.Min.Y, result.Max.Y = max(region.Min.Y, band.Min.Y-2*bandHeight/3), min(region.Max.Y, band.Max.Y+2*bandHeight/3)
	return result, nil
}

func miningCoordinateDigitsInBand(img image.Image, region image.Rectangle, text string) (image.Rectangle, error) {
	if region.Empty() || !region.In(img.Bounds()) {
		return image.Rectangle{}, fmt.Errorf("coordinate region unavailable")
	}
	normalized := normalizeMiningCoordinate(text, 1)
	if normalized == "" {
		normalized = normalizeMiningCoordinate(text, 2)
	}
	if normalized == "" {
		return image.Rectangle{}, fmt.Errorf("coordinate label unclear")
	}
	digits := len(normalized) - 4
	type run struct{ left, right int }
	var runs []run
	for x := region.Min.X; x < region.Max.X; x++ {
		count := 0
		for y := region.Min.Y; y < region.Max.Y; y++ {
			r, g, b, _ := img.At(x, y).RGBA()
			if r > 35000 && g > 35000 && b > 35000 {
				count++
			}
		}
		if count >= 2 {
			if len(runs) == 0 || runs[len(runs)-1].right < x {
				runs = append(runs, run{x, x + 1})
			} else {
				runs[len(runs)-1].right = x + 1
			}
		}
	}
	if len(runs) < 2 {
		return image.Rectangle{}, fmt.Errorf("coordinate digits cannot be separated")
	}
	first, last := runs[0].left, runs[len(runs)-1].right
	target := float64(first) + float64(last-first)*3/float64(3+digits)
	best, bestScore := -1, -1.0
	for i := 1; i < len(runs); i++ {
		gap := runs[i].left - runs[i-1].right
		mid := float64(runs[i].left+runs[i-1].right) / 2
		dist := mid - target
		if dist < 0 {
			dist = -dist
		}
		if gap < 2 || dist > float64(last-first)*.2 {
			continue
		}
		score := float64(gap) / (1 + dist)
		if score > bestScore {
			best, bestScore = i, score
		}
	}
	if best < 0 {
		return image.Rectangle{}, fmt.Errorf("coordinate digits cannot be separated")
	}
	start := (runs[best-1].right + runs[best].left) / 2
	return image.Rect(start, region.Min.Y, region.Max.X, region.Max.Y), nil
}

// Read each calibrated field independently from the same captured frame.
func recognizeMiningReading(ctx context.Context, crops []image.Image, center, tolerance int, ocr miningSingleOCR) ([]string, error) {
	if len(crops) != 3 {
		return nil, fmt.Errorf("invalid mining crop count")
	}
	const scale, pad = 2, 24
	values := make([]string, 0, 3)
	for i, crop := range crops {
		if crop == nil || crop.Bounds().Empty() {
			return nil, fmt.Errorf("empty mining crop")
		}
		var locationMask []bool
		gate, _ := ctx.Value(miningResultGateKey{}).(*miningResultGate)
		if i == 0 && gate != nil {
			locationMask = miningLocationMask(crop)
			if cached, refresh := gate.cachedLocation(locationMask); cached != "" {
				values = append(values, cached)
				if refresh {
					go func() {
						refreshCtx, cancel := gate.backgroundContext("mining-names")
						defer cancel()
						name, _ := recognizeMiningLocationCrop(refreshCtx, crop, center, tolerance, ocr)
						gate.setLocation(name, locationMask, true)
					}()
				}
				continue
			}
		}
		bounds := image.Rect(0, 0, crop.Bounds().Dx()*scale+2*pad, crop.Bounds().Dy()*scale+2*pad)
		sheet := image.NewRGBA(bounds)
		draw.Draw(sheet, bounds, image.NewUniform(color.White), image.Point{}, draw.Src)
		xdraw.CatmullRom.Scale(sheet, image.Rect(pad, pad, bounds.Max.X-pad, bounds.Max.Y-pad), crop, crop.Bounds(), draw.Src, nil)
		started := time.Now()
		lines, raw, err := ocr(ctx, sheet)
		if report := miningReport(ctx); report != nil {
			if report.OCR == nil {
				report.OCR = map[string]string{}
			}
			name := []string{"location", "longitude", "latitude"}[i]
			report.OCR[name+"RapidOCR"] = raw
			report.OCR[name+"ElapsedMs"] = fmt.Sprintf("%.1f", float64(time.Since(started).Microseconds())/1000)
			report.capture("ocr-"+name, sheet.Bounds(), sheet)
		}
		if err != nil {
			return nil, err
		}
		for j := range lines {
			b := lines[j].bounds
			lines[j].bounds = skillRect{(b.Left - pad) / scale, (b.Top - pad) / scale, (b.Right - pad) / scale, (b.Bottom - pad) / scale}
		}
		if i == 0 {
			location, e := selectMiningLocation(lines, crop.Bounds().Dx(), center, tolerance)
			if e != nil {
				return nil, e
			}
			if gate != nil {
				gate.setLocation(location, locationMask, false)
			}
			values = append(values, location)
			continue
		}
		if labeled, _ := ctx.Value(miningLabeledCoordinatesKey{}).(bool); labeled {
			var value string
			for _, line := range lines {
				if candidate := normalizeMiningCoordinate(line.text, i); candidate != "" {
					if value != "" {
						return nil, fmt.Errorf("coordinate text is ambiguous")
					}
					value = candidate
				}
			}
			if value == "" {
				return nil, fmt.Errorf("coordinate text is unclear")
			}
			values = append(values, value)
			continue
		}
		var number string
		for _, line := range combineMiningLocationLines(lines, crop.Bounds().Dx()) {
			text := strings.Join(strings.Fields(line.text), "")
			if text == "" {
				continue
			}
			valid := true
			for _, ch := range text {
				if ch < '0' || ch > '9' {
					valid = false
					break
				}
			}
			if !valid {
				return nil, fmt.Errorf("coordinate digits unclear")
			}
			if number != "" {
				return nil, fmt.Errorf("coordinate digits ambiguous")
			}
			number = text
		}
		if number == "" {
			return nil, fmt.Errorf("coordinate digits unavailable")
		}
		values = append(values, []string{"", "LON ", "LAT "}[i]+number)
	}
	return values, nil
}

func recognizeMiningLocationCrop(ctx context.Context, crop image.Image, center, tolerance int, ocr miningSingleOCR) (string, error) {
	const scale, pad = 2, 24
	bounds := image.Rect(0, 0, crop.Bounds().Dx()*scale+2*pad, crop.Bounds().Dy()*scale+2*pad)
	sheet := image.NewRGBA(bounds)
	draw.Draw(sheet, bounds, image.NewUniform(color.White), image.Point{}, draw.Src)
	xdraw.CatmullRom.Scale(sheet, image.Rect(pad, pad, bounds.Max.X-pad, bounds.Max.Y-pad), crop, crop.Bounds(), draw.Src, nil)
	lines, _, err := ocr(ctx, sheet)
	if err != nil {
		return "", err
	}
	for i := range lines {
		b := lines[i].bounds
		lines[i].bounds = skillRect{(b.Left - pad) / scale, (b.Top - pad) / scale, (b.Right - pad) / scale, (b.Bottom - pad) / scale}
	}
	return selectMiningLocation(lines, crop.Bounds().Dx(), center, tolerance)
}

func prepareMiningDigits(img image.Image) image.Image {
	source := miningTextImageThreshold(img, 35000)
	b := source.Bounds()
	const scale, pad = 4, 16
	dst := image.NewRGBA(image.Rect(0, 0, b.Dx()*scale+2*pad, b.Dy()*scale+2*pad))
	draw.Draw(dst, dst.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
	xdraw.CatmullRom.Scale(dst, image.Rect(pad, pad, dst.Bounds().Dx()-pad, dst.Bounds().Dy()-pad), source, b, draw.Src, nil)
	return dst
}
