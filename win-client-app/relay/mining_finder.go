package main

import (
	"bytes"
	"context"
	_ "embed"
	"fmt"
	"image"
	"image/draw"
	"image/png"
	"math"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"

	xdraw "golang.org/x/image/draw"
)

// The reference contains only the finder window. Its status glyphs are used as
// a visual signature; no OCR or inference from a cleared line is involved.
//
//go:embed testdata/mining-finder-sending.png
var miningSendingReference []byte

func recordMiningFinderOCR(ctx context.Context, key, raw string) {
	report := miningReport(ctx)
	if report == nil {
		return
	}
	if report.OCR == nil {
		report.OCR = map[string]string{}
	}
	if report.OCR[key] != "" {
		report.OCR[key] += "\n"
	}
	report.OCR[key] += raw
}

func recognizeMiningFinderHeader(ctx context.Context, finder image.Image, ocr miningSingleOCR) (string, error) {
	if finder == nil || ocr == nil {
		return "", fmt.Errorf("finder OCR unavailable")
	}
	w, h := finder.Bounds().Dx(), finder.Bounds().Dy()
	header := image.NewRGBA(image.Rect(0, 0, w, h*36/100))
	draw.Draw(header, header.Bounds(), finder, finder.Bounds().Min, draw.Src)
	var input image.Image = header
	scale := 1
	if w < 450 {
		scale = 4
		larger := image.NewRGBA(image.Rect(0, 0, header.Bounds().Dx()*scale, header.Bounds().Dy()*scale))
		xdraw.CatmullRom.Scale(larger, larger.Bounds(), header, header.Bounds(), draw.Src, nil)
		input = larger
	}
	lines, raw, err := ocr(ctx, input)
	recordMiningFinderOCR(ctx, "finderHeaderRapidOCR", raw)
	if err != nil {
		return "", err
	}
	var name string
	labels := map[string]bool{}
	for _, line := range lines {
		text := strings.TrimSpace(line.text)
		if text == "" || strings.ContainsAny(text, "\r\n") {
			continue
		}
		x, y := (line.bounds.Left+line.bounds.Right)/(2*scale), (line.bounds.Top+line.bounds.Bottom)/(2*scale)
		if x > 0 && x < w*47/100 && y > 0 && y < h*16/100 {
			if name != "" {
				return "", fmt.Errorf("ambiguous finder name")
			}
			name = text
		}
		if x >= w*48/100 && y >= 0 && y < h*36/100 {
			switch strings.ToUpper(text) {
			case "RANGE", "DEPTH", "TYPE":
				labels[strings.ToUpper(text)] = true
			}
		}
	}
	hasLetter := false
	for _, r := range name {
		if unicode.IsLetter(r) {
			hasLetter = true
			break
		}
	}
	if !hasLetter || !labels["RANGE"] || !labels["DEPTH"] || !labels["TYPE"] {
		return "", fmt.Errorf("finder header unavailable")
	}
	return name, nil
}

// miningFinderStatus returns no state when the status area contains no
// readable-looking foreground. This prevents an empty or obscured area from
// becoming a baseline for a later probe event.
func miningFinderStatus(finder image.Image) string {
	if miningSendingSignature(finder) {
		return "sending"
	}
	if finder == nil {
		return ""
	}
	b := finder.Bounds()
	if b.Dx() < 200 || b.Dy() < 130 {
		return ""
	}
	var first, second, dark, total int
	for y := b.Min.Y + b.Dy()*39/100; y < b.Min.Y+b.Dy()*54/100; y++ {
		for x := b.Min.X + b.Dx()*49/100; x < b.Min.X+b.Dx()*95/100; x++ {
			r, g, bl, _ := finder.At(x, y).RGBA()
			total++
			if r < 55*257 && g < 55*257 && bl < 55*257 {
				dark++
			}
			if g > 40*257 && bl > 40*257 && g > r*11/10 && bl > r*11/10 {
				if y < b.Min.Y+b.Dy()*46/100 {
					first++
				} else {
					second++
				}
			}
		}
	}
	if first < b.Dx()*b.Dy()/6000 || second < b.Dx()*b.Dy()/12000 || dark*100 < total*85 {
		return ""
	}
	return "idle"
}

type miningFinderClaim struct {
	Active            bool
	Depth, Type, Size string
}

var miningClaimDepth = regexp.MustCompile(`(?i)^(\d+(?:[.,]\d+)?)\s*(m|meters?)$`)
var miningClaimSize = regexp.MustCompile(`(?i)estimated\s+size\s*[:\-]\s*(.*)$`)

func recognizeMiningFinderClaim(ctx context.Context, finder image.Image, ocr miningSingleOCR) miningFinderClaim {
	claim, _ := recognizeMiningFinderResult(ctx, finder, ocr)
	return claim
}

func recognizeMiningFinderResult(ctx context.Context, finder image.Image, ocr miningSingleOCR) (miningFinderClaim, string) {
	if finder == nil || ocr == nil {
		return miningFinderClaim{}, ""
	}
	b := finder.Bounds()
	w, h := b.Dx(), b.Dy()
	if w < 200 || h < 130 {
		return miningFinderClaim{}, ""
	}
	region := image.Rect(b.Min.X+w*48/100, b.Min.Y, b.Max.X, b.Min.Y+h*76/100)
	crop := image.NewRGBA(image.Rect(0, 0, region.Dx(), region.Dy()))
	draw.Draw(crop, crop.Bounds(), finder, region.Min, draw.Src)
	scale := 1
	var input image.Image = crop
	if w < 450 {
		scale = 4
		large := image.NewRGBA(image.Rect(0, 0, crop.Bounds().Dx()*scale, crop.Bounds().Dy()*scale))
		xdraw.CatmullRom.Scale(large, large.Bounds(), crop, crop.Bounds(), draw.Src, nil)
		input = large
	}
	lines, raw, err := ocr(ctx, input)
	recordMiningFinderOCR(ctx, "finderClaimRapidOCR", raw)
	if err != nil {
		return miningFinderClaim{}, ""
	}
	sort.SliceStable(lines, func(i, j int) bool { return lines[i].bounds.Top < lines[j].bounds.Top })
	var depth string
	var types, status []string
	for _, line := range lines {
		text := strings.TrimSpace(line.text)
		if text == "" || strings.ContainsAny(text, "\r\n") {
			continue
		}
		x, y := (line.bounds.Left+line.bounds.Right)/(2*scale), (line.bounds.Top+line.bounds.Bottom)/(2*scale)
		if x >= crop.Bounds().Dx()*45/100 && y >= h*15/100 && y < h*25/100 && miningClaimDepth.MatchString(text) {
			if depth != "" {
				depth = "?"
			} else {
				depth = miningClaimDepth.ReplaceAllString(text, "$1 $2")
			}
		}
		if x >= crop.Bounds().Dx()*45/100 && y >= h*22/100 && y < h*37/100 && !strings.EqualFold(text, "TYPE") && text != "--" && !miningClaimDepth.MatchString(text) {
			letter := false
			for _, r := range text {
				if unicode.IsLetter(r) {
					letter = true
					break
				}
			}
			if letter {
				types = append(types, text)
			}
		}
		if y >= h*39/100 && y < h*76/100 {
			status = append(status, text)
		}
	}
	statusText := strings.Join(status, " ")
	lower := strings.ToLower(statusText)
	if strings.Contains(lower, "searching") {
		return miningFinderClaim{}, "searching"
	}
	if strings.Contains(lower, "no resources found") {
		return miningFinderClaim{}, "empty"
	}
	match := miningClaimSize.FindStringSubmatch(statusText)
	if len(match) != 2 && !strings.Contains(strings.ToLower(statusText), "found a resource") {
		return miningFinderClaim{}, ""
	}
	size := ""
	if len(match) == 2 {
		size = strings.TrimSpace(match[1])
	}
	if depth == "?" {
		depth = ""
	}
	return miningFinderClaim{Active: true, Depth: depth, Type: strings.Join(types, " "), Size: size}, "found"
}

type miningFinderObservation struct {
	Name, State, Identity string
	Claim                 miningFinderClaim
}

func observeMiningFinder(ctx context.Context, frame image.Image, origin image.Point, ocr miningSingleOCR) miningFinderObservation {
	report := miningReport(ctx)
	if report != nil {
		report.Finder = &miningFinderDiagnostic{Outcome: "unavailable"}
	}
	if frame == nil || ocr == nil {
		return miningFinderObservation{}
	}
	candidates := findMiningFinderCandidates(frame)
	if report != nil {
		for _, rect := range candidates {
			report.Finder.Candidates = append(report.Finder.Candidates, miningFinderCandidateDiagnostic{Bounds: rect.Add(origin.Sub(frame.Bounds().Min))})
		}
	}
	if len(candidates) > 8 {
		if report != nil {
			report.Finder.Outcome = "ambiguous"
		}
		return miningFinderObservation{}
	}
	var observations []miningFinderObservation
	for i, rect := range candidates {
		if ctx.Err() != nil {
			return miningFinderObservation{}
		}
		absolute := rect.Add(origin.Sub(frame.Bounds().Min))
		crop := image.NewRGBA(image.Rect(0, 0, rect.Dx(), rect.Dy()))
		draw.Draw(crop, crop.Bounds(), frame, rect.Min, draw.Src)
		captured := report != nil && len(candidates) == 1
		if captured {
			report.capture(fmt.Sprintf("finder-candidate-%d", i+1), absolute, crop)
		}
		name, err := recognizeMiningFinderHeader(ctx, crop, ocr)
		if err != nil {
			if report != nil {
				report.Finder.Candidates[i].Error = err.Error()
			}
			continue
		}
		if report != nil && !captured {
			report.capture(fmt.Sprintf("finder-candidate-%d", i+1), absolute, crop)
		}
		state := miningFinderStatus(crop)
		var claim miningFinderClaim
		if state != "sending" {
			var resultState string
			claim, resultState = recognizeMiningFinderResult(ctx, crop, ocr)
			if resultState != "" {
				state = resultState
			}
		}
		observations = append(observations, miningFinderObservation{Name: name, State: state, Claim: claim, Identity: fmt.Sprintf("%d,%d,%d,%d", absolute.Min.X, absolute.Min.Y, absolute.Max.X, absolute.Max.Y)})
	}
	if len(observations) != 1 {
		if report != nil && len(observations) > 1 {
			report.Finder.Outcome = "ambiguous"
		}
		return miningFinderObservation{}
	}
	if report != nil {
		report.Finder.Outcome = "recognized"
		report.Finder.State = observations[0].State
	}
	return observations[0]
}

// readMiningWithFinder uses one display frame for both finder state and radar
// text. The ordinary follow-up radar verification still checks for movement.
func readMiningWithFinder(ctx context.Context, calibration miningCalibration, bounds image.Rectangle, capture func(image.Rectangle) (image.Image, error), ocr func(context.Context, image.Image, int, int, int) (string, error), finderOCR miningSingleOCR) (map[string]string, error) {
	started := time.Now().UTC()
	frame, err := capture(bounds)
	finished := time.Now().UTC()
	if err != nil {
		return nil, err
	}
	if frame == nil || frame.Bounds().Size() != bounds.Size() {
		return nil, fmt.Errorf("incomplete mining display capture")
	}
	finder := observeMiningFinder(ctx, frame, bounds.Min, finderOCR)
	first := true
	fromFrame := func(region image.Rectangle) (image.Image, error) {
		if !first {
			return capture(region)
		}
		first = false
		if !region.In(bounds) {
			return nil, fmt.Errorf("mining region is outside the captured display")
		}
		crop := image.NewRGBA(image.Rect(0, 0, region.Dx(), region.Dy()))
		draw.Draw(crop, crop.Bounds(), frame, frame.Bounds().Min.Add(region.Min.Sub(bounds.Min)), draw.Src)
		return crop, nil
	}
	reading, err := readMiningFromCapture(ctx, calibration, bounds, fromFrame, ocr)
	if err != nil {
		return nil, err
	}
	reading["captureStart"], reading["captureEnd"] = started.Format(time.RFC3339Nano), finished.Format(time.RFC3339Nano)
	if finder.Name != "" {
		reading["finderName"] = finder.Name
		if finder.Claim.Active {
			reading["claimActive"] = "true"
			reading["claimDepth"] = finder.Claim.Depth
			reading["claimType"] = finder.Claim.Type
			reading["claimSize"] = finder.Claim.Size
		}
		if finder.State != "" {
			reading["probeState"], reading["finderIdentity"] = finder.State, finder.Identity
		}
	}
	return reading, nil
}

// findMiningFinderCandidates bounds dark panels before OCR verifies their
// distinctive labels. The sampled grid keeps the search bounded on displays.
func findMiningFinderCandidates(img image.Image) []image.Rectangle {
	if img == nil {
		return nil
	}
	b := img.Bounds()
	const step = 3
	w, h := b.Dx()/step, b.Dy()/step
	if w == 0 || h == 0 {
		return nil
	}
	mask := make([]bool, w*h)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			r, g, bl, _ := img.At(b.Min.X+x*step, b.Min.Y+y*step).RGBA()
			mask[y*w+x] = r < 55*257 && g < 55*257 && bl < 55*257
		}
	}
	var candidates []image.Rectangle
	queue := make([]int, 0, 4096)
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			start := y*w + x
			if !mask[start] {
				continue
			}
			mask[start] = false
			queue = append(queue[:0], start)
			minX, maxX, minY, maxY := x, x, y, y
			for i := 0; i < len(queue); i++ {
				p := queue[i]
				px, py := p%w, p/w
				minX, maxX = min(minX, px), max(maxX, px)
				minY, maxY = min(minY, py), max(maxY, py)
				for _, d := range [][2]int{{-1, 0}, {1, 0}, {0, -1}, {0, 1}} {
					nx, ny := px+d[0], py+d[1]
					if nx < 0 || nx >= w || ny < 0 || ny >= h {
						continue
					}
					j := ny*w + nx
					if mask[j] {
						mask[j] = false
						queue = append(queue, j)
					}
				}
			}
			rw, rh := maxX-minX+1, maxY-minY+1
			if rw*step < 200 || rh*step < 130 || rw*100 < rh*125 || rw*100 > rh*165 || len(queue)*100 < rw*rh*70 || rw*rh*100 > w*h*90 {
				continue
			}
			candidates = append(candidates, image.Rect(b.Min.X+minX*step, b.Min.Y+minY*step, b.Min.X+(maxX+1)*step, b.Min.Y+(maxY+1)*step).Inset(-3).Intersect(b))
		}
	}
	for _, border := range miningFinderBorderCandidates(img) {
		duplicate := false
		for i, existing := range candidates {
			intersection := existing.Intersect(border)
			if !intersection.Empty() && intersection.Dx()*intersection.Dy()*100 >= max(existing.Dx()*existing.Dy(), border.Dx()*border.Dy())*85 {
				// Prefer the window border to a dark-component bounding box:
				// scenery can change the latter without moving the finder.
				candidates[i] = border
				duplicate = true
				break
			}
		}
		if !duplicate {
			candidates = append(candidates, border)
		}
	}
	return candidates
}

// A dark environment can join the panel interior into the background. In
// that case, find a bounded panel using its horizontal and vertical borders.
func miningFinderBorderCandidates(img image.Image) []image.Rectangle {
	b := img.Bounds()
	edge := func(x, y int) bool {
		if !image.Pt(x, y).In(b) {
			return false
		}
		r, g, bl, _ := img.At(x, y).RGBA()
		r >>= 8
		g >>= 8
		bl >>= 8
		return g >= 55 && g <= 130 && r+4 <= g && bl+15 >= g && bl <= g+15
	}
	var result []image.Rectangle
	for y := b.Min.Y; y < b.Max.Y-130; y++ {
		for x := b.Min.X; x < b.Max.X-200; {
			if !edge(x, y) {
				x += 2
				continue
			}
			start, last, gaps := x, x, 0
			for x += 2; x < b.Max.X; x += 2 {
				if edge(x, y) {
					last = x
					gaps = 0
				} else {
					gaps++
					if gaps > 2 {
						break
					}
				}
			}
			width := last - start + 1
			if width < 200 || width > b.Dx()*9/10 {
				continue
			}
			for height := width * 61 / 100; height <= width*80/100 && y+height < b.Max.Y; height++ {
				good := 0
				for i := 1; i < 20; i++ {
					if edge(start+width*i/20, y+height) {
						good++
					}
				}
				if good < 16 {
					continue
				}
				sides := 0
				for i := 1; i < 5; i++ {
					yy := y + height*i/5
					if edge(start, yy) || edge(start+1, yy) || edge(start-1, yy) {
						sides++
					}
					if edge(last, yy) || edge(last+1, yy) || edge(last-1, yy) {
						sides++
					}
				}
				if sides < 6 {
					continue
				}
				rect := image.Rect(start-1, y-1, last+3, y+height+2).Intersect(b)
				duplicate := false
				for _, existing := range result {
					if rect.Overlaps(existing) {
						duplicate = true
						break
					}
				}
				if !duplicate {
					result = append(result, rect)
				}
				break
			}
		}
	}
	return result
}

// miningSendingSignature compares the status area of an already identified
// finder with the reference at the finder's current scale. A missing or obscured
// finder must be rejected by the caller before using this result.
func miningSendingSignature(finder image.Image) bool {
	if finder == nil || finder.Bounds().Dx() < 200 || finder.Bounds().Dy() < 130 {
		return false
	}
	reference, err := png.Decode(bytes.NewReader(miningSendingReference))
	if err != nil {
		return false
	}
	// Include the complete status line and a margin around it.
	for dy := -4; dy <= 4; dy++ {
		for dx := -4; dx <= 4; dx++ {
			if miningSignatureAt(reference, finder, dx, dy) {
				return true
			}
		}
	}
	return false
}

func miningSignatureAt(reference, finder image.Image, dx, dy int) bool {
	b, rb := finder.Bounds(), reference.Bounds()
	const left, right, top, bottom = 244, 390, 134, 160
	var sumA, sumB, sumAA, sumBB, sumAB, count float64
	for y := top; y < bottom; y++ {
		for x := left; x < right; x++ {
			fx := b.Min.X + x*b.Dx()/rb.Dx() + dx
			fy := b.Min.Y + y*b.Dy()/rb.Dy() + dy
			if !image.Pt(fx, fy).In(b) {
				return false
			}
			r1, g1, b1, _ := reference.At(x, y).RGBA()
			r2, g2, b2, _ := finder.At(fx, fy).RGBA()
			a := float64(r1+g1+b1) / 3
			v := float64(r2+g2+b2) / 3
			sumA += a
			sumB += v
			sumAA += a * a
			sumBB += v * v
			sumAB += a * v
			count++
		}
	}
	varianceA := sumAA - sumA*sumA/count
	varianceB := sumBB - sumB*sumB/count
	if varianceA <= 0 || varianceB <= 0 {
		return false
	}
	return (sumAB-sumA*sumB/count)/math.Sqrt(varianceA*varianceB) >= 0.80
}
