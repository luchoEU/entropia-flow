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
	"sync"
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
var miningClaimSize = regexp.MustCompile(`(?i)est[iIl1]mated\s+s[iIl1]ze\s*[:\-]\s*(.*)$`)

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
	if report := miningReport(ctx); report != nil && report.Action == "" {
		report.capture("result-ocr-input", input.Bounds(), input)
	}
	lines, raw, err := ocr(ctx, input)
	recordMiningFinderOCR(ctx, "finderClaimRapidOCR", raw)
	if err != nil {
		recordMiningFinderOCR(ctx, "finderClaimRapidOCRError", err.Error())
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
	joinedStatus := strings.Join(strings.Fields(lower), "")
	if len(match) != 2 && !strings.Contains(joinedStatus, "foundaresource") {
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

type miningResultGateKey struct{}
type miningResultGate struct {
	mu                    sync.Mutex
	identity              string
	active                bool
	attemptFinderName     string
	attemptFinderMask     []bool
	identityEvidence      map[string]interface{}
	finderName            string
	finderIdentity        string
	finderMask            []bool
	finderNext            time.Time
	finderRefreshing      bool
	locationName          string
	locationMask          []bool
	locationNext          time.Time
	locationRefreshing    bool
	resultRunning         bool
	resultEpoch           uint64
	pendingResult         *miningFinderAsyncResult
	done                  <-chan struct{}
	attempt               *miningAttemptDiagnostic
	attemptSave           func(miningAttemptDiagnostic)
	attemptQueue          chan miningAttemptDiagnostic
	observationFrame      image.Image
	observationBounds     image.Rectangle
	observationCandidates []image.Rectangle
}

type miningFinderAsyncResult struct {
	claim      miningFinderClaim
	state, raw string
}

func (g *miningResultGate) eventLocked(stage, detail string) {
	if g.attempt == nil {
		return
	}
	if stage == "finder-unavailable" {
		detail += "; outcome=unknown"
		g.attempt.IdentityEvidence = g.identityEvidence
		g.attempt.FailureImage = g.observationFrame
		if g.observationFrame != nil {
			bounds := g.observationBounds
			g.attempt.FailureFrameBounds = &bounds
		} else {
			detail += "; failure frame unavailable"
		}
		g.attempt.FailureCandidates = append([]image.Rectangle(nil), g.observationCandidates...)
	}
	g.attempt.Events = append(g.attempt.Events, miningAttemptEvent{Time: time.Now().UTC(), Stage: stage, Detail: detail})
	if len(g.attempt.Events) > 64 {
		g.attempt.Events = append(g.attempt.Events[:1], g.attempt.Events[len(g.attempt.Events)-63:]...)
	}
	if g.attemptSave == nil {
		return
	}
	if g.attemptQueue == nil {
		g.attemptQueue = make(chan miningAttemptDiagnostic, 1)
		queue, save, done := g.attemptQueue, g.attemptSave, g.done
		go func() {
			for {
				select {
				case a := <-queue:
					save(a)
				case <-done:
					select {
					case a := <-queue:
						save(a)
					default:
					}
					return
				}
			}
		}()
	}
	snapshot := *g.attempt
	snapshot.Events = append([]miningAttemptEvent(nil), g.attempt.Events...)
	select {
	case g.attemptQueue <- snapshot:
	default:
		select {
		case <-g.attemptQueue:
		default:
		}
		select {
		case g.attemptQueue <- snapshot:
		default:
		}
	}
}

func (g *miningResultGate) backgroundContext(lane string) (context.Context, context.CancelFunc) {
	ctx, cancel := context.WithTimeout(context.WithValue(context.Background(), rapidWorkerLaneKey{}, lane), 10*time.Second)
	if g.done != nil {
		go func() {
			select {
			case <-g.done:
				cancel()
			case <-ctx.Done():
			}
		}()
	}
	return ctx, cancel
}

func (g *miningResultGate) takeResult(identity string) *miningFinderAsyncResult {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !g.active || g.identity != identity {
		return nil
	}
	result := g.pendingResult
	return result
}

func (g *miningResultGate) scheduleResult(identity string, crop image.Image, ocr miningSingleOCR) {
	g.mu.Lock()
	if !g.active || g.identity != identity || g.resultRunning || g.pendingResult != nil {
		g.mu.Unlock()
		return
	}
	g.resultRunning = true
	if g.attempt != nil {
		g.attempt.FinderImage = crop
	}
	detail := ""
	if g.attempt != nil && g.attempt.ResultFailureReason != "" {
		detail = "retry after result OCR failure or unrecognized output"
	}
	g.eventLocked("result-ocr-scheduled", detail)
	epoch := g.resultEpoch
	g.mu.Unlock()
	go func() {
		ctx, cancel := g.backgroundContext("mining-result")
		defer cancel()
		report := &miningDiagnostic{}
		claim, state := recognizeMiningFinderResult(context.WithValue(ctx, miningDiagnosticKey{}, report), crop, ocr)
		g.mu.Lock()
		defer g.mu.Unlock()
		if epoch != g.resultEpoch {
			return
		}
		if g.attempt != nil {
			g.attempt.OCR = report.OCR["finderClaimRapidOCR"]
			if len(g.attempt.OCR) > 32768 {
				g.attempt.OCR = g.attempt.OCR[:32768]
			}
		}
		detail := state
		if detail == "" {
			detail = "unrecognized"
			if ocrErr := report.OCR["finderClaimRapidOCRError"]; ocrErr != "" {
				detail = "OCR failed: " + ocrErr
			}
		}
		if ctx.Err() != nil {
			detail = ctx.Err().Error()
		}
		if g.attempt != nil && (state == "" || ctx.Err() != nil) {
			g.attempt.ResultFailureOCR = g.attempt.OCR
			g.attempt.ResultFailureReason = detail
			g.attempt.ResultFailureImage = crop
			if len(report.Captures) > 0 {
				g.attempt.ResultFailureImage = report.Captures[0].image
			}
		}
		g.eventLocked("result-ocr-completed", detail)
		g.resultRunning = false
		if ctx.Err() == nil && (state == "found" || state == "empty") {
			g.pendingResult = &miningFinderAsyncResult{claim: claim, state: state, raw: report.OCR["finderClaimRapidOCR"]}
		}
	}()
}

func miningLocationMask(img image.Image) []bool {
	b := img.Bounds()
	mask := make([]bool, 0, 320*28)
	for y := 0; y < 28; y++ {
		for x := 0; x < 320; x++ {
			r, g, blue, _ := img.At(b.Min.X+x*b.Dx()/320, b.Min.Y+y*b.Dy()/28).RGBA()
			mask = append(mask, r > 45000 && g > 45000 && blue > 45000)
		}
	}
	return mask
}

func (g *miningResultGate) cachedLocation(mask []bool) (string, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !miningSameTextMask(g.locationMask, mask) {
		g.locationName, g.locationMask = "", nil
		return "", false
	}
	refresh := !g.locationRefreshing && !time.Now().Before(g.locationNext)
	if refresh {
		g.locationRefreshing = true
	}
	return g.locationName, refresh
}

func (g *miningResultGate) setLocation(name string, mask []bool, refresh bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if refresh && !miningSameTextMask(g.locationMask, mask) {
		g.locationRefreshing = false
		return
	}
	if name != "" {
		g.locationName, g.locationMask, g.locationNext = name, mask, time.Now().Add(2*time.Second)
	}
	g.locationRefreshing = false
}

// miningFinderNameMask keeps blue name and label glyphs so changes to scenery
// visible through the panel do not invalidate an unchanged finder header.
func miningFinderNameMask(img image.Image) []bool {
	b := img.Bounds()
	mask := make([]bool, 0, 320*64)
	for y := 0; y < 64; y++ {
		for x := 0; x < 320; x++ {
			px := b.Min.X + x*b.Dx()/320
			py := b.Min.Y + y*b.Dy()*36/100/64
			r, g, blue, _ := img.At(px, py).RGBA()
			mask = append(mask, g > 40*257 && blue > 40*257 && g > r*11/10 && blue > r*11/10)
		}
	}
	return mask
}

func miningSameTextMask(a, b []bool) bool {
	both, either := miningTextMaskOverlap(a, b)
	return len(a) == len(b) && len(a) > 0 && either >= 20 && either*3 < len(a) && both*100 >= either*80
}

func miningTextMaskOverlap(a, b []bool) (int, int) {
	if len(a) != len(b) || len(a) == 0 {
		return 0, 0
	}
	var both, either int
	for i := range a {
		if a[i] || b[i] {
			either++
		}
		if a[i] && b[i] {
			both++
		}
	}
	return both, either
}

// Preserve an attempt's identity when the same finder header is detected with
// slightly different bounds. Larger changes or a different header remain new identities.
func (g *miningResultGate) stableFinderIdentity(identity string, mask []bool) string {
	g.mu.Lock()
	defer g.mu.Unlock()
	match := miningSameTextMask(g.attemptFinderMask, mask)
	if g.active {
		both, either := miningTextMaskOverlap(g.attemptFinderMask, mask)
		g.identityEvidence = map[string]interface{}{"activeBounds": g.identity, "currentBounds": identity, "activeName": g.attemptFinderName, "cachedName": g.finderName, "cacheBounds": g.finderIdentity, "cacheMatchesActive": g.finderIdentity == g.identity, "boundsNear": miningFinderBoundsNear(g.identity, identity), "maskMatches": match, "maskOverlapPixels": both, "maskUnionPixels": either, "activeMaskSize": len(g.attemptFinderMask), "currentMaskSize": len(mask)}
	}
	if !g.active || !match {
		return identity
	}
	if miningFinderBoundsNear(g.identity, identity) {
		return g.identity
	}
	return identity
}

func miningFinderNameKey(name string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, name)
}

func miningFinderBoundsNear(previous, current string) bool {
	var a, b, c, d, w, x, y, z int
	if n, _ := fmt.Sscanf(previous, "%d,%d,%d,%d", &a, &b, &c, &d); n != 4 {
		return false
	}
	if n, _ := fmt.Sscanf(current, "%d,%d,%d,%d", &w, &x, &y, &z); n != 4 {
		return false
	}
	near := func(a, b int) bool { return a-b >= -8 && a-b <= 8 }
	return near(a, w) && near(b, x) && near(c, y) && near(d, z)
}

func (g *miningResultGate) stableFinderIdentityByName(identity, name string) string {
	g.mu.Lock()
	defer g.mu.Unlock()
	nameMatch := name != "" && g.attemptFinderName != "" && miningFinderNameKey(name) == miningFinderNameKey(g.attemptFinderName)
	if g.active && g.identityEvidence != nil {
		g.identityEvidence["recognizedName"] = name
		g.identityEvidence["nameMatches"] = nameMatch
	}
	if g.active && nameMatch && miningFinderBoundsNear(g.identity, identity) {
		return g.identity
	}
	if g.active && name != "" && g.attemptFinderName != "" && !nameMatch && identity == g.identity {
		g.eventLocked("finder-unavailable", "finder name changed at the same bounds")
		g.active, g.identity = false, ""
		g.resultEpoch++
		g.resultRunning, g.pendingResult = false, nil
	}
	return identity
}

func (g *miningResultGate) cachedFinder(identity string, mask []bool) (string, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.finderIdentity != identity || !miningSameTextMask(g.finderMask, mask) {
		return "", false
	}
	refresh := !g.finderRefreshing && !time.Now().Before(g.finderNext)
	if refresh {
		g.finderRefreshing = true
	}
	return g.finderName, refresh
}

func (g *miningResultGate) setFinder(identity, name string, mask []bool, refresh bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if refresh && (g.finderIdentity != identity || !miningSameTextMask(g.finderMask, mask)) {
		g.finderRefreshing = false
		return
	}
	if name != "" {
		g.finderIdentity, g.finderName, g.finderMask = identity, name, mask
		g.finderNext = time.Now().Add(2 * time.Second)
		if !refresh {
			g.finderNext = time.Now().Add(time.Second)
		}
	}
	g.finderRefreshing = false
}

func (g *miningResultGate) observe(identity, state string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.active && g.identity != identity {
		g.eventLocked("finder-unavailable", fmt.Sprintf("finder identity changed: previous=%s current=%s", g.identity, identity))
		g.identity, g.active = "", false
		g.resultEpoch++
		g.resultRunning = false
		g.pendingResult = nil
	}
	if state == "sending" {
		if !g.active {
			g.identity, g.active = identity, true
			g.attemptFinderName = g.finderName
			g.attemptFinderMask = append([]bool(nil), g.finderMask...)
			g.identityEvidence = nil
			g.resultEpoch++
			g.attempt = &miningAttemptDiagnostic{Started: time.Now().UTC()}
			g.eventLocked("sending-detected", identity)
		}
		return false
	}
	return g.active && g.identity == identity
}
func (g *miningResultGate) finish(identity, state string) {
	if state != "found" && state != "empty" {
		return
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.identity == identity {
		g.eventLocked("result-recognized", state)
		g.active = false
		g.identity = ""
		g.resultEpoch++
		g.resultRunning = false
		g.pendingResult = nil
	}
}

func (g *miningResultGate) invalidateFinder(reasons ...string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.active {
		reason := "finder missing, ambiguous, or unreadable"
		if len(reasons) > 0 {
			reason = reasons[0]
		}
		g.eventLocked("finder-unavailable", reason)
	}
	g.identity, g.active = "", false
	g.finderIdentity, g.finderName, g.finderMask = "", "", nil
	g.finderRefreshing = false
	g.resultEpoch++
	g.resultRunning, g.pendingResult = false, nil
}

func observeMiningFinder(ctx context.Context, frame image.Image, origin image.Point, ocr miningSingleOCR) miningFinderObservation {
	report := miningReport(ctx)
	if report != nil {
		report.Finder = &miningFinderDiagnostic{Outcome: "unavailable"}
	}
	gate, _ := ctx.Value(miningResultGateKey{}).(*miningResultGate)
	if frame == nil || ocr == nil {
		if gate != nil {
			gate.mu.Lock()
			gate.observationFrame = frame
			if frame != nil {
				gate.observationBounds = image.Rectangle{Min: origin, Max: origin.Add(frame.Bounds().Size())}
			}
			gate.observationCandidates = nil
			gate.mu.Unlock()
			gate.invalidateFinder("finder frame or OCR unavailable")
		}
		return miningFinderObservation{}
	}
	candidates := findMiningFinderCandidates(frame)
	if gate != nil {
		gate.mu.Lock()
		if gate.active {
			gate.identityEvidence = map[string]interface{}{"activeBounds": gate.identity, "activeName": gate.attemptFinderName, "cachedName": gate.finderName, "cacheBounds": gate.finderIdentity, "candidateCount": len(candidates), "currentEvidence": "unavailable until candidate recognition"}
		}
		gate.observationFrame = frame
		gate.observationBounds = image.Rectangle{Min: origin, Max: origin.Add(frame.Bounds().Size())}
		gate.observationCandidates = nil
		for _, rect := range candidates {
			gate.observationCandidates = append(gate.observationCandidates, rect.Add(origin.Sub(frame.Bounds().Min)))
		}
		gate.mu.Unlock()
	}
	if gate != nil && len(candidates) != 1 {
		reason := "finder candidate missing"
		if len(candidates) > 1 {
			reason = fmt.Sprintf("finder candidates ambiguous: %d", len(candidates))
		}
		gate.invalidateFinder(reason)
	}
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
		identity := fmt.Sprintf("%d,%d,%d,%d", absolute.Min.X, absolute.Min.Y, absolute.Max.X, absolute.Max.Y)
		var name string
		var mask []bool
		refresh := false
		if gate != nil && len(candidates) == 1 {
			mask = miningFinderNameMask(crop)
			identity = gate.stableFinderIdentity(identity, mask)
			name, refresh = gate.cachedFinder(identity, mask)
		}
		var err error
		if name == "" {
			name, err = recognizeMiningFinderHeader(ctx, crop, ocr)
			if err == nil && gate != nil && len(candidates) == 1 {
				identity = gate.stableFinderIdentityByName(identity, name)
				gate.setFinder(identity, name, mask, false)
			}
		} else if refresh {
			go func() {
				refreshCtx, cancel := gate.backgroundContext("mining-names")
				defer cancel()
				updated, _ := recognizeMiningFinderHeader(refreshCtx, crop, ocr)
				gate.setFinder(identity, updated, mask, true)
			}()
		}
		if err != nil {
			if gate != nil {
				gate.invalidateFinder("finder header unreadable: " + err.Error())
			}
			if report != nil {
				report.Finder.Candidates[i].Error = err.Error()
			}
			continue
		}
		if report != nil && !captured {
			report.capture(fmt.Sprintf("finder-candidate-%d", i+1), absolute, crop)
		}
		state := miningFinderStatus(crop)
		allowResult := gate == nil || (len(candidates) == 1 && gate.observe(identity, state))
		var claim miningFinderClaim
		if state != "sending" && allowResult {
			var resultState string
			if gate == nil {
				claim, resultState = recognizeMiningFinderResult(ctx, crop, ocr)
			} else if result := gate.takeResult(identity); result != nil {
				claim, resultState = result.claim, result.state
				recordMiningFinderOCR(ctx, "finderClaimRapidOCR", result.raw)
			} else {
				gate.scheduleResult(identity, crop, ocr)
			}
			if resultState != "" {
				state = resultState
			}
		}
		observations = append(observations, miningFinderObservation{Name: name, State: state, Claim: claim, Identity: identity})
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
	if gate, ok := ctx.Value(miningResultGateKey{}).(*miningResultGate); ok {
		gate.finish(finder.Identity, finder.State)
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
