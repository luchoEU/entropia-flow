package main

import (
	"context"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"math"
	"sort"
	"strings"
	"time"
	"unicode"
)

var errMiningRadarAmbiguous = errors.New("radar detection is ambiguous")

type miningRegions struct {
	Radar              image.Rectangle
	Location           image.Rectangle
	Longitude          image.Rectangle
	Latitude           image.Rectangle
	LongitudeNumber    image.Rectangle
	LatitudeNumber     image.Rectangle
	LabeledCoordinates bool
}

// findMiningRadarInterior locates a unique, approximately circular green interior.
func findMiningRadarCandidates(ctx context.Context, img image.Image) ([]image.Rectangle, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	b := img.Bounds()
	report := miningReport(ctx)
	reportStart := 0
	if report != nil {
		reportStart = len(report.Candidates)
	}
	w, h := b.Dx(), b.Dy()
	if w < 100 || h < 100 {
		return nil, fmt.Errorf("radar unavailable")
	}
	// Bridge narrow compass markings and range rings without requiring one
	// uninterrupted green component. Keep the operation bounded to the capture.
	green := make([]bool, w*h)
	for y := 0; y < h; y++ {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		for x := 0; x < w; x++ {
			r, g, blue, _ := img.At(b.Min.X+x, b.Min.Y+y).RGBA()
			green[y*w+x] = g >= 7000 && g >= r*12/10 && g >= blue*11/10
		}
	}
	bridged := make([]bool, w*h)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			for dy := -2; dy <= 2 && !bridged[y*w+x]; dy++ {
				for dx := -2; dx <= 2; dx++ {
					nx, ny := x+dx, y+dy
					if nx >= 0 && nx < w && ny >= 0 && ny < h && green[ny*w+nx] {
						bridged[y*w+x] = true
						break
					}
				}
			}
		}
	}
	visited := make([]bool, w*h)
	var candidates []image.Rectangle
	var queue []int
	for y := 0; y < h; y++ {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		for x := 0; x < w; x++ {
			i := y*w + x
			if visited[i] {
				continue
			}
			visited[i] = true
			if !bridged[i] {
				continue
			}
			queue = append(queue[:0], i)
			minX, maxX, minY, maxY := x, x, y, y
			for n := 0; n < len(queue); n++ {
				if n%4096 == 0 {
					if err := ctx.Err(); err != nil {
						return nil, err
					}
				}
				p := queue[n]
				px, py := p%w, p/w
				for _, d := range [][2]int{{-1, 0}, {1, 0}, {0, -1}, {0, 1}} {
					nx, ny := px+d[0], py+d[1]
					if nx < 0 || nx >= w || ny < 0 || ny >= h {
						continue
					}
					j := ny*w + nx
					if visited[j] {
						continue
					}
					visited[j] = true
					if !bridged[j] {
						continue
					}
					queue = append(queue, j)
					if nx < minX {
						minX = nx
					}
					if nx > maxX {
						maxX = nx
					}
					if ny < minY {
						minY = ny
					}
					if ny > maxY {
						maxY = ny
					}
				}
			}
			rw, rh := maxX-minX+1, maxY-minY+1
			if rw >= 100 && rh >= 100 && rw*100/rh >= 70 && rw*100/rh <= 140 && len(queue) > rw*rh/5 && miningRadarShape(queue, w, minX, minY, rw, rh) {
				rect := image.Rect(b.Min.X+minX, b.Min.Y+minY, b.Min.X+maxX+1, b.Min.Y+maxY+1)
				if minX > 0 {
					rect.Min.X += 2
				}
				if minY > 0 {
					rect.Min.Y += 2
				}
				if maxX < w-1 {
					rect.Max.X -= 2
				}
				if maxY < h-1 {
					rect.Max.Y -= 2
				}
				candidates = append(candidates, rect)
				if report := miningReport(ctx); report != nil && report.Action == "calibration" {
					report.Candidates = append(report.Candidates, miningCandidate{Bounds: rect, Pixels: len(queue)})
				}
			}
		}
	}
	for _, circle := range miningBrightRadarCircles(ctx, img) {
		kept := candidates[:0]
		for _, candidate := range candidates {
			if candidate.In(circle) {
				continue
			}
			kept = append(kept, candidate)
		}
		candidates = append(kept, circle)
		if report := miningReport(ctx); report != nil && report.Action == "calibration" {
			report.Candidates = append(report.Candidates, miningCandidate{Bounds: circle})
		}
	}
	if report != nil && report.Action == "calibration" {
		recorded := append([]miningCandidate(nil), report.Candidates[reportStart:]...)
		report.Candidates = report.Candidates[:reportStart]
		for _, candidate := range candidates {
			for _, entry := range recorded {
				if entry.Bounds == candidate {
					report.Candidates = append(report.Candidates, entry)
					break
				}
			}
		}
	}
	return candidates, nil
}

// Find neutral radar rims; calibration validates each candidate using text OCR.
func miningBrightRadarCircles(ctx context.Context, img image.Image) []image.Rectangle {
	b := img.Bounds()
	bright := func(x, y int) bool {
		if !image.Pt(x, y).In(b) {
			return false
		}
		r, g, bl, _ := img.At(x, y).RGBA()
		return r > 36000 && g > 36000 && bl > 36000 && r < g*3/2 && g < r*3/2 && bl < g*3/2
	}
	type match struct {
		rect  image.Rectangle
		score int
	}
	var matches []match
	for y := b.Min.Y + 50; y < b.Max.Y-50; y += 3 {
		if ctx.Err() != nil {
			return nil
		}
		var xs []int
		for x := b.Min.X; x < b.Max.X; x++ {
			if bright(x, y) && (x == b.Min.X || !bright(x-1, y)) {
				xs = append(xs, x)
			}
		}
		for i, left := range xs {
			for _, right := range xs[i+1:] {
				d := right - left
				if d < 100 {
					continue
				}
				if d > 800 {
					break
				}
				cx, radius := (left+right)/2, float64(d)/2
				if y-int(radius) < b.Min.Y || y+int(radius) >= b.Max.Y {
					continue
				}
				score := 0
				for a := 0; a < 48; a++ {
					theta := float64(a) * 2 * math.Pi / 48
					hit := false
					for delta := -3; delta <= 3 && !hit; delta++ {
						x := cx + int(math.Round((radius+float64(delta))*math.Cos(theta)))
						yy := y + int(math.Round((radius+float64(delta))*math.Sin(theta)))
						hit = bright(x, yy)
					}
					if hit {
						score++
					}
				}
				if score >= 35 {
					// Radar interiors are predominantly dark, even when their rim
					// is drawn over bright scenery. Reject bright scenery circles.
					dark := 0
					for gy := -2; gy <= 2; gy++ {
						for gx := -2; gx <= 2; gx++ {
							x := cx + gx*d/8
							yy := y + gy*d/8
							r, g, bl, _ := img.At(x, yy).RGBA()
							if max(r, max(g, bl)) < 32000 {
								dark++
							}
						}
					}
					if dark >= 18 {
						matches = append(matches, match{image.Rect(left, y-d/2, right+1, y+d/2+1), score})
					}
				}
			}
		}
	}
	sort.Slice(matches, func(i, j int) bool { return matches[i].score > matches[j].score })
	var out []image.Rectangle
	for _, m := range matches {
		duplicate := false
		for _, r := range out {
			if m.rect.Intersect(r).Dx() > min(m.rect.Dx(), r.Dx())*3/4 && m.rect.Intersect(r).Dy() > min(m.rect.Dy(), r.Dy())*3/4 {
				duplicate = true
				break
			}
		}
		if !duplicate {
			out = append(out, m.rect)
		}
	}
	return out
}

func findMiningRadarInterior(ctx context.Context, img image.Image) (image.Rectangle, error) {
	candidates, err := findMiningRadarCandidates(ctx, img)
	if err != nil {
		return image.Rectangle{}, err
	}
	if len(candidates) > 1 {
		return image.Rectangle{}, errMiningRadarAmbiguous
	}
	if len(candidates) == 0 {
		return image.Rectangle{}, fmt.Errorf("radar detection is missing")
	}
	return candidates[0], nil
}

// A radar interior is mostly filled near its center and rounded at its corners.
func miningRadarShape(pixels []int, stride, left, top, width, height int) bool {
	var counts [16]int
	for _, p := range pixels {
		x, y := p%stride-left, p/stride-top
		col, row := min(3, x*4/width), min(3, y*4/height)
		counts[row*4+col]++
	}
	block := width * height / 16
	if block == 0 {
		return false
	}
	for _, i := range []int{5, 6, 9, 10} {
		if counts[i]*100 < block*45 {
			return false
		}
	}
	rounded := 0
	for _, i := range []int{0, 3, 12, 15} {
		if counts[i]*100 < block*65 {
			rounded++
		}
	}
	return rounded >= 3
}

func findMiningRadar(img image.Image) (miningRegions, error) {
	return findMiningRadarContext(context.Background(), img)
}

func findMiningRadarContext(ctx context.Context, img image.Image) (miningRegions, error) {
	b := img.Bounds()
	r, err := findMiningRadarInterior(ctx, img)
	if err != nil {
		return miningRegions{}, err
	}
	return miningRegionsForRadar(b, r)
}

func miningRegionsForRadar(b, r image.Rectangle) (miningRegions, error) {
	width, height := r.Dx(), r.Dy()
	mid := (r.Min.X + r.Max.X) / 2
	result := miningRegions{Radar: r, Location: image.Rect(mid-width, r.Min.Y-height/5, mid+width, r.Min.Y-height/20), Longitude: image.Rect(r.Min.X-width/8, r.Max.Y-height/30, mid, r.Max.Y+height/4), Latitude: image.Rect(mid, r.Max.Y-height/30, r.Max.X+width/8, r.Max.Y+height/4)}
	result.Location = result.Location.Intersect(b)
	result.Longitude = result.Longitude.Intersect(b)
	result.Latitude = result.Latitude.Intersect(b)
	if result.Location.Dy() < height/20 || result.Longitude.Dy() < height/20 || result.Latitude.Dy() < height/20 {
		return miningRegions{}, fmt.Errorf("radar text is outside the capture")
	}
	return result, nil
}

// miningTextImage isolates light UI lettering from the game scene.
func miningTextImage(src image.Image) image.Image { return miningTextImageThreshold(src, 45000) }

func miningTextImageThreshold(src image.Image, threshold uint32) image.Image {
	bounds := src.Bounds()
	dst := image.NewGray(image.Rect(0, 0, bounds.Dx(), bounds.Dy()))
	for y := 0; y < bounds.Dy(); y++ {
		for x := 0; x < bounds.Dx(); x++ {
			r, g, b, _ := src.At(bounds.Min.X+x, bounds.Min.Y+y).RGBA()
			value := uint8(255)
			if r > threshold && g > threshold && b > threshold {
				value = 0
			}
			dst.SetGray(x, y, color.Gray{Y: value})
		}
	}
	return dst
}

// Reject moved, resized, missing, or ambiguous interiors before reading text.
func verifyMiningRadarGeometry(img image.Image, origin image.Point, expected image.Rectangle) error {
	return verifyMiningRadarGeometryContext(context.Background(), img, origin, expected)
}

func verifyMiningRadarGeometryContext(ctx context.Context, img image.Image, origin image.Point, expected image.Rectangle) error {
	found, err := findMiningRadarInterior(ctx, img)
	if err != nil {
		return fmt.Errorf("radar moved or obscured: %w", err)
	}
	found = found.Add(origin.Sub(img.Bounds().Min))
	tolerance := max(4, expected.Dx()/30)
	difference := func(a, b int) int {
		if a < b {
			return b - a
		}
		return a - b
	}
	if difference(found.Min.X, expected.Min.X) > tolerance || difference(found.Min.Y, expected.Min.Y) > tolerance || difference(found.Max.X, expected.Max.X) > tolerance || difference(found.Max.Y, expected.Max.Y) > tolerance {
		return fmt.Errorf("radar moved or changed size")
	}
	return nil
}

func normalizeMiningCoordinate(text string, index int) string {
	if index < 1 || index > 2 {
		return ""
	}
	text = strings.ToUpper(strings.TrimSpace(text))
	label := []string{"", "LON", "LAT"}[index]
	if !strings.HasPrefix(text, label) {
		return ""
	}
	digits := strings.TrimSpace(text[len(label):])
	if digits == "" {
		return ""
	}
	for _, ch := range digits {
		if ch < '0' || ch > '9' {
			return ""
		}
	}
	return label + " " + digits
}
func validMiningCoordinate(text string, index int) bool {
	return normalizeMiningCoordinate(text, index) != ""
}

// OCR can split one label into separate blocks; join only nearby, aligned blocks.
func combineMiningLocationLines(lines []skillOCRLine, width int) []skillOCRLine {
	candidates := make([]skillOCRLine, 0, len(lines))
	for _, line := range lines {
		text := strings.TrimSpace(line.text)
		if !line.bounds.valid() || strings.IndexFunc(text, func(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) }) < 0 {
			continue
		}
		line.text = text
		candidates = append(candidates, line)
	}
	sort.SliceStable(candidates, func(i, j int) bool { return candidates[i].bounds.Left < candidates[j].bounds.Left })
	groups := make([]skillOCRLine, 0, len(candidates))
	for _, line := range candidates {
		best, bestGap := -1, 0
		for i := range groups {
			previous := groups[i].bounds
			gap := line.bounds.Left - previous.Right
			overlap := min(previous.Bottom, line.bounds.Bottom) - max(previous.Top, line.bounds.Top)
			firstHeight, secondHeight := previous.Bottom-previous.Top, line.bounds.Bottom-line.bounds.Top
			if previous.Left <= 1 || line.bounds.Right >= width-1 || gap < 0 || gap > 2*max(firstHeight, secondHeight) || overlap*2 < min(firstHeight, secondHeight) {
				continue
			}
			if best < 0 || gap < bestGap {
				best, bestGap = i, gap
			}
		}
		if best < 0 {
			groups = append(groups, line)
			continue
		}
		group := &groups[best]
		group.text += " " + line.text
		group.bounds.Right = line.bounds.Right
		group.bounds.Top = min(group.bounds.Top, line.bounds.Top)
		group.bounds.Bottom = max(group.bounds.Bottom, line.bounds.Bottom)
	}
	return groups
}

// A location is centered over the radar; ignore unrelated text elsewhere in the band.
func selectMiningLocation(lines []skillOCRLine, width, center, tolerance int) (string, error) {
	if width <= 0 || center < 0 || center > width || tolerance < 0 {
		return "", fmt.Errorf("location crop is empty")
	}
	groups := combineMiningLocationLines(lines, width)
	var selected *skillOCRLine
	for i := range groups {
		line := &groups[i]
		text := strings.TrimSpace(line.text)
		lineCenter := (line.bounds.Left + line.bounds.Right) / 2
		if lineCenter < center-tolerance || lineCenter > center+tolerance || strings.IndexFunc(text, unicode.IsLetter) < 0 {
			continue
		}
		if line.bounds.Left <= 1 || line.bounds.Right >= width-1 {
			return "", fmt.Errorf("location text is clipped")
		}
		if selected != nil {
			return "", fmt.Errorf("location text is ambiguous")
		}
		selected = line
	}
	if selected == nil {
		return "", fmt.Errorf("location text is unavailable")
	}
	return strings.TrimSpace(selected.text), nil
}

func recognizeMiningText(ctx context.Context, img image.Image, index, center, tolerance int) (string, error) {
	if index == 0 {
		output, err := runSkillTesseract(ctx, miningTextImage(img), "11", false, true)
		if err != nil {
			return "", err
		}
		if report := miningReport(ctx); report != nil {
			if report.OCR == nil {
				report.OCR = map[string]string{}
			}
			report.OCR["locationTsv"] = output
		}
		lines, err := parseSkillOCRLines(output, skillPoint{})
		if err != nil {
			return "", err
		}
		return selectMiningLocation(lines, img.Bounds().Dx(), center, tolerance)
	}
	first, err := tesseractSkillText(ctx, img, false)
	if err != nil {
		return "", err
	}
	contrast, err := runSkillTesseract(ctx, prepareRapidSkillCrop(miningTextImageThreshold(img, 35000)), "7", false, false)
	if err != nil {
		return "", err
	}
	if report := miningReport(ctx); report != nil {
		if report.OCR == nil {
			report.OCR = map[string]string{}
		}
		name := []string{"location", "longitude", "latitude"}[index]
		report.OCR[name+"Normal"] = first
		report.OCR[name+"Contrast"] = contrast
	}
	return reconcileMiningCoordinate(first, contrast, index)
}

func reconcileMiningCoordinate(first, contrast string, index int) (string, error) {
	firstValue, contrastValue := normalizeMiningCoordinate(first, index), normalizeMiningCoordinate(contrast, index)
	if firstValue != "" && contrastValue != "" && firstValue != contrastValue {
		return "", fmt.Errorf("coordinate readings disagree")
	}
	if firstValue != "" {
		return firstValue, nil
	}
	if contrastValue != "" {
		return contrastValue, nil
	}
	return "", fmt.Errorf("coordinate text is unclear")
}

type miningCalibration struct {
	Display int
	Regions miningRegions
}

func (s *skillService) storeMiningCalibration(owner *directPeer, calibration miningCalibration) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	select {
	case <-owner.done:
		return false
	default:
	}
	s.mining[owner] = calibration
	return true
}

func allMiningCalibrationDisplays(displays []image.Rectangle) ([]int, error) {
	indices := make([]int, len(displays))
	for i := range displays {
		indices[i] = i
	}
	return indices, nil
}

func miningDisplaysIntersectingWindows(displays, windows []image.Rectangle) ([]int, error) {
	var indices []int
	for i, display := range displays {
		for _, window := range windows {
			if display.Overlaps(window) {
				indices = append(indices, i)
				break
			}
		}
	}
	if len(indices) == 0 {
		return nil, fmt.Errorf("no visible Parallels virtual-machine window on an active display")
	}
	return indices, nil
}

func (s *skillService) handleMining(owner *directPeer, request skillRPC) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	action := "read"
	if request.Action == "mining-calibrate" {
		action = "calibration"
	}
	started := time.Now()
	report := &miningDiagnostic{Time: started.UTC(), Action: action, Stage: "starting"}
	ctx = context.WithValue(ctx, miningDiagnosticKey{}, report)
	defer func() {
		if s.saveMiningDiagnostic != nil && ctx.Err() == nil {
			report.ElapsedMs = float64(time.Since(started).Microseconds()) / 1000
			s.saveMiningDiagnostic(*report)
		}
	}()
	cancelled := ctx.Done()
	go func() {
		select {
		case <-owner.done:
			cancel()
		case <-cancelled:
		}
	}()
	var result interface{}
	var err error
	if request.Action == "mining-calibrate" {
		var matches []miningCalibration
		displays := s.miningDisplays()
		report.Stage = "selecting displays"
		selector := s.miningCalibrationDisplays
		if selector == nil {
			selector = allMiningCalibrationDisplays
		}
		var selected []int
		selected, err = selector(displays)
		if err == nil && len(selected) == 0 {
			err = fmt.Errorf("no eligible displays for mining calibration")
		}
		for _, display := range selected {
			if err != nil {
				break
			}
			if display < 0 || display >= len(displays) {
				err = fmt.Errorf("invalid mining calibration display")
				break
			}
			bounds := displays[display]
			report.Stage = "capturing display"
			if ctx.Err() != nil {
				return
			}
			var img image.Image
			img, err = s.miningCapture(bounds)
			report.capture(fmt.Sprintf("display-%d", display), bounds, img)
			if err != nil {
				break
			}
			if img == nil || img.Bounds().Size() != bounds.Size() {
				err = fmt.Errorf("incomplete display capture")
				break
			}
			report.Stage = "detecting radar"
			candidateStart := len(report.Candidates)
			candidates, detectErr := findMiningRadarCandidates(ctx, img)
			for i := candidateStart; i < len(report.Candidates); i++ {
				report.Candidates[i].Bounds = report.Candidates[i].Bounds.Add(bounds.Min.Sub(img.Bounds().Min))
			}
			if detectErr != nil {
				err = detectErr
				break
			}
			if len(candidates) > 8 {
				err = errMiningRadarAmbiguous
				break
			}
			for candidateIndex, candidate := range candidates {
				regions, regionErr := miningRegionsForRadar(img.Bounds(), candidate)
				if regionErr != nil {
					report.Candidates[candidateStart+candidateIndex].Error = regionErr.Error()
					continue
				}
				report.Stage = "validating radar text"
				regions, regionErr = calibrateMiningCandidate(ctx, img, regions, s.miningBatchOCR, s.miningOCR)
				if regionErr != nil {
					report.Candidates[candidateStart+candidateIndex].Error = regionErr.Error()
					if strings.Contains(regionErr.Error(), "RapidOCR") {
						err = regionErr
						break
					}
					continue
				}
				offset := bounds.Min.Sub(img.Bounds().Min)
				regions.Radar = regions.Radar.Add(offset)
				regions.Location = regions.Location.Add(offset)
				regions.Longitude = regions.Longitude.Add(offset)
				regions.Latitude = regions.Latitude.Add(offset)
				regions.LongitudeNumber = regions.LongitudeNumber.Add(offset)
				regions.LatitudeNumber = regions.LatitudeNumber.Add(offset)
				matches = append(matches, miningCalibration{display, regions})
				report.Regions = &regions
			}
			if err != nil {
				break
			}
		}
		if err == nil && len(matches) != 1 {
			err = fmt.Errorf("radar detection is missing or ambiguous")
		}
		if err == nil && ctx.Err() == nil && s.storeMiningCalibration(owner, matches[0]) {
			result = map[string]bool{"ok": true}
		}
	} else {
		s.mu.Lock()
		calibration, ok := s.mining[owner]
		if s.miningGates == nil {
			s.miningGates = make(map[*directPeer]*miningResultGate)
		}
		if s.miningGates[owner] == nil {
			s.miningGates[owner] = &miningResultGate{done: owner.done, attemptSave: s.saveMiningAttemptDiagnostic}
		}
		gate := s.miningGates[owner]
		s.mu.Unlock()
		ctx = context.WithValue(ctx, miningResultGateKey{}, gate)
		if ok {
			report.Regions = &calibration.Regions
		}
		if !ok {
			err = fmt.Errorf("radar is not calibrated")
		} else {
			result, err = s.readMiningCalibration(ctx, calibration)
		}
		if err != nil {
			s.mu.Lock()
			delete(s.mining, owner)
			s.mu.Unlock()
		}
	}
	if err != nil {
		report.Error = err.Error()
	} else {
		report.Stage = "complete"
		if values, ok := result.(map[string]string); ok {
			report.Values = values
		}
	}
	if ctx.Err() == nil {
		skillRespond(owner, request.RequestID, result, err)
		if values, ok := result.(map[string]string); ok && (values["probeState"] == "found" || values["probeState"] == "empty") {
			s.mu.Lock()
			gate := s.miningGates[owner]
			s.mu.Unlock()
			if gate != nil {
				gate.mu.Lock()
				gate.eventLocked("result-response-issued", values["probeState"])
				gate.mu.Unlock()
			}
		}
	}
}

// Validate each candidate against bounded OCR before choosing a calibration.
func validateMiningCandidate(ctx context.Context, img image.Image, regions miningRegions, batch miningSingleOCR, ocr func(context.Context, image.Image, int, int, int) (string, error)) error {
	_, err := calibrateMiningCandidate(ctx, img, regions, batch, ocr)
	return err
}

func calibrateMiningCandidate(ctx context.Context, img image.Image, regions miningRegions, batch miningSingleOCR, ocr func(context.Context, image.Image, int, int, int) (string, error)) (miningRegions, error) {
	crops := make([]image.Image, 0, 3)
	for _, region := range []image.Rectangle{regions.Location, regions.Longitude, regions.Latitude} {
		crop := image.NewRGBA(image.Rect(0, 0, region.Dx(), region.Dy()))
		draw.Draw(crop, crop.Bounds(), img, region.Min, draw.Src)
		crops = append(crops, crop)
	}
	center := (regions.Radar.Min.X+regions.Radar.Max.X)/2 - regions.Location.Min.X
	tolerance := regions.Radar.Dx() / 8
	var values []string
	if batch != nil {
		var err error
		values, err = recognizeMiningRegions(context.WithValue(ctx, miningDiagnosticKey{}, (*miningDiagnostic)(nil)), crops, center, tolerance, batch)
		if err != nil {
			return regions, err
		}
	} else {
		if ocr == nil {
			return regions, fmt.Errorf("mining OCR unavailable")
		}
		for i, crop := range crops {
			text, err := ocr(ctx, crop, i, center, tolerance)
			if err != nil {
				return regions, err
			}
			if i == 0 && strings.TrimSpace(text) == "" {
				return regions, fmt.Errorf("location text is unavailable")
			}
			if i > 0 && !validMiningCoordinate(text, i) {
				return regions, fmt.Errorf("coordinate text is unclear")
			}
			values = append(values, text)
		}
	}
	var err error
	regions.LongitudeNumber, err = miningCoordinateDigits(img, regions.Longitude, values[1])
	if err != nil {
		return regions, err
	}
	regions.LatitudeNumber, err = miningCoordinateDigits(img, regions.Latitude, values[2])
	if err != nil {
		return regions, err
	}
	if batch != nil {
		verify := func(candidate miningRegions) error {
			numberCrops := make([]image.Image, 0, 3)
			for _, region := range []image.Rectangle{candidate.Location, candidate.LongitudeNumber, candidate.LatitudeNumber} {
				crop := image.NewRGBA(image.Rect(0, 0, region.Dx(), region.Dy()))
				draw.Draw(crop, crop.Bounds(), img, region.Min, draw.Src)
				numberCrops = append(numberCrops, crop)
			}
			verifyCtx := context.WithValue(ctx, miningDiagnosticKey{}, (*miningDiagnostic)(nil))
			verifyCtx = context.WithValue(verifyCtx, miningLabeledCoordinatesKey{}, candidate.LabeledCoordinates)
			verified, verifyErr := recognizeMiningReading(verifyCtx, numberCrops, center, tolerance, batch)
			if verifyErr != nil {
				return fmt.Errorf("number-only calibration failed: %w", verifyErr)
			}
			if verified[1] != normalizeMiningCoordinate(values[1], 1) || verified[2] != normalizeMiningCoordinate(values[2], 2) {
				return fmt.Errorf("number-only calibration disagrees with labeled coordinates")
			}
			return nil
		}
		if verifyErr := verify(regions); verifyErr != nil {
			alternate := regions
			if crop, err := miningCoordinateDigitsFallback(img, regions.Longitude, values[1]); err == nil {
				alternate.LongitudeNumber = crop
			}
			if crop, err := miningCoordinateDigitsFallback(img, regions.Latitude, values[2]); err == nil {
				alternate.LatitudeNumber = crop
			}
			if (alternate.LongitudeNumber != regions.LongitudeNumber || alternate.LatitudeNumber != regions.LatitudeNumber) && verify(alternate) == nil {
				regions = alternate
			} else {
				// If digit-only crops cannot be verified, independently verify
				// the full labeled coordinates and use them for later readings.
				alternate.LongitudeNumber, alternate.LatitudeNumber = regions.Longitude, regions.Latitude
				alternate.LabeledCoordinates = true
				if verify(alternate) != nil {
					return regions, verifyErr
				}
				regions = alternate
			}
		}
	}
	return regions, nil
}

func (s *skillService) readMiningCalibration(ctx context.Context, calibration miningCalibration) (map[string]string, error) {
	displays := s.miningDisplays()
	if calibration.Display < 0 || calibration.Display >= len(displays) {
		return nil, fmt.Errorf("display unavailable")
	}
	if s.miningBatchOCR != nil {
		ctx = context.WithValue(ctx, miningSingleOCRKey{}, s.miningBatchOCR)
	}
	if s.miningNumberOCR != nil {
		ctx = context.WithValue(ctx, miningNumberOCRKey{}, s.miningNumberOCR)
	}
	return readMiningWithFinder(ctx, calibration, displays[calibration.Display], s.miningCapture, s.miningOCR, s.miningBatchOCR)
}

func readMiningFromCapture(ctx context.Context, calibration miningCalibration, bounds image.Rectangle, capture func(image.Rectangle) (image.Image, error), ocr func(context.Context, image.Image, int, int, int) (string, error)) (map[string]string, error) {
	r := calibration.Regions
	if !r.Location.In(bounds) || !r.Longitude.In(bounds) || !r.Latitude.In(bounds) || !r.Radar.In(bounds) {
		return nil, fmt.Errorf("radar moved")
	}
	margin := r.Radar.Dx() / 8
	check := r.Radar.Inset(-margin).Intersect(bounds)
	frameBounds := check.Union(r.Location).Union(r.Longitude).Union(r.Latitude)
	report := miningReport(ctx)
	if report != nil {
		report.Stage = "capturing radar frame"
	}
	frame, err := capture(frameBounds)
	report.capture("radar-frame", frameBounds, frame)
	if err != nil {
		return nil, err
	}
	if frame == nil || frame.Bounds().Size() != frameBounds.Size() {
		return nil, fmt.Errorf("incomplete radar capture")
	}
	if err = ctx.Err(); err != nil {
		return nil, err
	}
	crop := func(region image.Rectangle) image.Image {
		out := image.NewRGBA(image.Rect(0, 0, region.Dx(), region.Dy()))
		source := frame.Bounds().Min.Add(region.Min.Sub(frameBounds.Min))
		draw.Draw(out, out.Bounds(), frame, source, draw.Src)
		return out
	}
	if report != nil {
		report.Stage = "verifying radar geometry"
	}
	if err = verifyMiningRadarGeometryContext(ctx, crop(check), check.Min, r.Radar); err != nil {
		return nil, err
	}
	var values []string
	if r.LongitudeNumber.Empty() != r.LatitudeNumber.Empty() {
		return nil, fmt.Errorf("incomplete calibrated coordinate regions")
	}
	numberOnly := !r.LongitudeNumber.Empty() && !r.LatitudeNumber.Empty()
	if numberOnly && (!r.LongitudeNumber.In(r.Longitude) || !r.LatitudeNumber.In(r.Latitude)) {
		return nil, fmt.Errorf("invalid calibrated coordinate regions")
	}
	if single, ok := ctx.Value(miningSingleOCRKey{}).(miningSingleOCR); ok {
		if report != nil {
			report.Stage = "reading radar text"
		}
		longitude, latitude := r.Longitude, r.Latitude
		if numberOnly {
			longitude, latitude = r.LongitudeNumber, r.LatitudeNumber
		}
		crops := []image.Image{crop(r.Location), crop(longitude), crop(latitude)}
		if numberOnly {
			readCtx := context.WithValue(ctx, miningLabeledCoordinatesKey{}, r.LabeledCoordinates)
			values, err = recognizeMiningReading(readCtx, crops, (r.Radar.Min.X+r.Radar.Max.X)/2-r.Location.Min.X, r.Radar.Dx()/8, single)
		} else {
			values, err = recognizeMiningRegions(ctx, crops, (r.Radar.Min.X+r.Radar.Max.X)/2-r.Location.Min.X, r.Radar.Dx()/8, single)
		}
		if err != nil {
			return nil, err
		}
		if report != nil {
			report.Values = map[string]string{"location": values[0], "longitude": values[1], "latitude": values[2]}
		}
	} else {
		values = make([]string, 0, 3)
		longitude, latitude := r.Longitude, r.Latitude
		if numberOnly {
			longitude, latitude = r.LongitudeNumber, r.LatitudeNumber
		}
		for i, region := range []image.Rectangle{r.Location, longitude, latitude} {
			if err = ctx.Err(); err != nil {
				return nil, err
			}
			if report != nil {
				report.Stage = "reading " + []string{"location", "longitude", "latitude"}[i]
			}
			center := (r.Radar.Min.X+r.Radar.Max.X)/2 - r.Location.Min.X
			var value string
			var readErr error
			if numberOnly && i > 0 {
				if numberOCR, ok := ctx.Value(miningNumberOCRKey{}).(func(context.Context, image.Image, int) (string, error)); ok {
					value, readErr = numberOCR(ctx, crop(region), i)
				} else {
					value, readErr = runSkillTesseract(ctx, prepareMiningDigits(crop(region)), "7", true, false)
				}
				value = strings.TrimSpace(value)
				if report != nil {
					if report.OCR == nil {
						report.OCR = map[string]string{}
					}
					report.OCR[[]string{"", "longitudeDigits", "latitudeDigits"}[i]] = value
				}
				if value == "" || strings.IndexFunc(value, func(ch rune) bool { return ch < '0' || ch > '9' }) >= 0 {
					readErr = fmt.Errorf("coordinate digits unclear")
				} else {
					value = []string{"", "LON ", "LAT "}[i] + value
				}
			} else {
				value, readErr = ocr(ctx, crop(region), i, center, r.Radar.Dx()/8)
			}
			if readErr != nil {
				return nil, readErr
			}
			values = append(values, strings.TrimSpace(value))
			if report != nil {
				if report.Values == nil {
					report.Values = map[string]string{}
				}
				report.Values[[]string{"location", "longitude", "latitude"}[i]] = strings.TrimSpace(value)
			}
		}
	}
	if err = ctx.Err(); err != nil {
		return nil, err
	}
	if report != nil {
		report.Stage = "verifying radar after OCR"
	}
	radarImage, err := capture(check)
	report.capture("verification", check, radarImage)
	if err != nil {
		return nil, err
	}
	if radarImage == nil || radarImage.Bounds().Size() != check.Size() {
		return nil, fmt.Errorf("incomplete radar verification capture")
	}
	if err = ctx.Err(); err != nil {
		return nil, err
	}
	if err = verifyMiningRadarGeometryContext(ctx, radarImage, check.Min, r.Radar); err != nil {
		return nil, err
	}
	return map[string]string{"location": values[0], "longitude": values[1], "latitude": values[2]}, nil
}
