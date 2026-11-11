package main

import (
	"context"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"strings"
	"unicode"
)

func skillVerificationCrop(img image.Image, origin skillPoint, region skillRect) (*image.RGBA, error) {
	if img == nil || !region.valid() || !(skillRect{origin.X, origin.Y, origin.X + img.Bounds().Dx(), origin.Y + img.Bounds().Dy()}).containsRect(region) {
		return nil, fmt.Errorf("verification region is unavailable")
	}
	out := image.NewRGBA(image.Rect(0, 0, region.Right-region.Left, region.Bottom-region.Top))
	draw.Draw(out, out.Bounds(), img, image.Pt(img.Bounds().Min.X+region.Left-origin.X, img.Bounds().Min.Y+region.Top-origin.Y), draw.Src)
	return out, nil
}

func quickVerifySkillCalibration(ctx context.Context, img image.Image, current skillWindow, cal skillVisionCalibration, readPage func(context.Context, image.Image) (int, error)) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := validateSkillVerificationGeometry(cal); err != nil {
		return err
	}
	if err := compareSkillVerification(img, current, cal); err != nil {
		return err
	}
	origin := skillPoint{current.Bounds.Left, current.Bounds.Top}
	pageImg, err := skillVerificationCrop(img, origin, cal.PageIndicator)
	if err != nil {
		return fmt.Errorf("page indicator changed; detect again")
	}
	page, err := readPage(ctx, pageImg)
	if err != nil {
		return fmt.Errorf("could not verify the page indicator: %w", err)
	}
	if page != 1 {
		return fmt.Errorf("game must be on page 1; check the window or detect again")
	}
	thumbImg, err := skillVerificationCrop(img, origin, cal.Scrollbar)
	if err != nil {
		return fmt.Errorf("scrollbar changed; detect again")
	}
	top, _, err := skillThumbBounds(thumbImg, color.RGBA{R: cal.ThumbColor.R, G: cal.ThumbColor.G, B: cal.ThumbColor.B, A: 255})
	if err != nil || !top {
		return fmt.Errorf("scroll the skill list to the top before scanning")
	}
	button, err := skillVerificationCrop(img, origin, cal.ExtractButton)
	if err != nil {
		return fmt.Errorf("extraction button changed; detect again")
	}
	if _, err = classifySkillButton(button, cal.EnabledButton); err != nil {
		return fmt.Errorf("extraction button changed; detect again")
	}
	if cal.Input.PanelClose != (skillPoint{}) {
		closed, err := skillVerificationPatchMatches(img, origin, cal.PanelClosed)
		if err != nil || !closed {
			return fmt.Errorf("close the extraction panel before scanning")
		}
	} else {
		height := cal.Maximum.Bottom - cal.Maximum.Top
		search := skillRect{max(cal.PanelTitle.Left, cal.Maximum.Left-6*height), max(cal.PanelTitle.Bottom, cal.Input.Increment.Y-2*height), min(current.Bounds.Right, cal.Maximum.Right+6*height), cal.Maximum.Bottom}
		digitArea := skillRect{search.Left, cal.Maximum.Top, search.Right, search.Bottom}
		arrow, _, err := findCurrentSkillIncrement(img, origin, search, digitArea)
		if err != nil || cal.Input.Forbidden.contains(arrow) {
			return fmt.Errorf("extraction controls changed; detect again")
		}
	}
	return ctx.Err()
}

func verifySkillBeforeScan(ctx context.Context, env skillCaptureEnvironment, window skillWindow, cal skillVisionCalibration, report *skillScanDiagnostic, capture func(skillRect) (image.Image, error), readPage func(context.Context, image.Image) (int, error)) error {
	var img image.Image
	if err := guardedSkillOperation(ctx, env, window, window.Bounds, func() error {
		var err error
		img, err = capture(window.Bounds)
		return err
	}); err != nil {
		return err
	}
	if report != nil {
		report.image = img
		report.Region = window.Bounds
	}
	if err := quickVerifySkillCalibration(ctx, img, window, cal, readPage); err != nil {
		return err
	}
	if current, err := env.inspect(window); err != nil || current != window {
		return fmt.Errorf("game window or overlays changed; detect again")
	}
	return ctx.Err()
}

type skillVerificationPatch struct {
	Name   string    `json:"name"`
	Region skillRect `json:"region"`
	Pixels []byte    `json:"pixels"`
}

func sampleSkillVerificationPatch(img image.Image, origin skillPoint, region skillRect) ([]byte, error) {
	if img == nil || !region.valid() || int64(region.Right-region.Left)*int64(region.Bottom-region.Top) > 100_000 {
		return nil, fmt.Errorf("invalid verification region")
	}
	bounds := skillRect{origin.X, origin.Y, origin.X + img.Bounds().Dx(), origin.Y + img.Bounds().Dy()}
	if !bounds.containsRect(region) {
		return nil, fmt.Errorf("verification region is outside the game window")
	}
	pixels := make([]byte, 0, (region.Right-region.Left)*(region.Bottom-region.Top)*3)
	for y := region.Top; y < region.Bottom; y++ {
		for x := region.Left; x < region.Right; x++ {
			r, g, b, _ := img.At(img.Bounds().Min.X+x-origin.X, img.Bounds().Min.Y+y-origin.Y).RGBA()
			pixels = append(pixels, byte(r>>8), byte(g>>8), byte(b>>8))
		}
	}
	return pixels, nil
}

func skillVerificationPatchMatches(img image.Image, origin skillPoint, patch skillVerificationPatch) (bool, error) {
	actual, err := sampleSkillVerificationPatch(img, origin, patch.Region)
	if err != nil || len(actual) != len(patch.Pixels) || len(actual) == 0 {
		return false, fmt.Errorf("verification image is unavailable")
	}
	different := 0
	for i := 0; i < len(actual); i += 3 {
		if absPanel(int(actual[i])-int(patch.Pixels[i])) > 40 || absPanel(int(actual[i+1])-int(patch.Pixels[i+1])) > 40 || absPanel(int(actual[i+2])-int(patch.Pixels[i+2])) > 40 {
			different++
		}
	}
	return different*100 <= (len(actual)/3)*12, nil
}

// A closed reference must visibly distinguish the two panel states before it
// can authorize subsequent grid input.
func buildClosedPanelReference(closed, open image.Image, origin, close skillPoint) (skillVerificationPatch, error) {
	if closed == nil || open == nil || closed.Bounds().Dx() != open.Bounds().Dx() || closed.Bounds().Dy() != open.Bounds().Dy() {
		return skillVerificationPatch{}, fmt.Errorf("panel captures do not match")
	}
	window := skillRect{origin.X, origin.Y, origin.X + closed.Bounds().Dx(), origin.Y + closed.Bounds().Dy()}
	region := skillRect{close.X - 5, close.Y - 5, close.X + 6, close.Y + 6}
	// If the close button lies over animated game scenery, use the stable right
	// border of the underlying grid, provided the open panel visibly covers it.
	if grid, _, err := findSkillClosedGridRegion(closed, origin); err == nil && !grid.contains(close) {
		for y := close.Y; y < min(grid.Bottom-6, close.Y+150); y += 5 {
			candidate := skillRect{grid.Right - 10, y - 5, grid.Right + 1, y + 6}
			if window.containsRect(candidate) {
				if pixels, e := sampleSkillVerificationPatch(closed, origin, candidate); e == nil {
					if same, e := skillVerificationPatchMatches(open, origin, skillVerificationPatch{Region: candidate, Pixels: pixels}); e == nil && !same {
						region = candidate
						break
					}
				}
			}
		}
	}
	if !window.containsRect(region) {
		return skillVerificationPatch{}, fmt.Errorf("panel close target is too close to the screen edge")
	}
	pixels, err := sampleSkillVerificationPatch(closed, origin, region)
	if err != nil {
		return skillVerificationPatch{}, err
	}
	patch := skillVerificationPatch{Name: "closed extraction panel", Region: region, Pixels: pixels}
	same, err := skillVerificationPatchMatches(open, origin, patch)
	if err != nil || same {
		return skillVerificationPatch{}, fmt.Errorf("open and closed panel states are indistinguishable")
	}
	return patch, nil
}

func compareSkillVerification(img image.Image, current skillWindow, cal skillVisionCalibration) error {
	if !isSkillGameWindow(current) || current.Title != cal.Input.Window.Title || current.Bounds != cal.Input.Window.Bounds {
		return fmt.Errorf("game window changed; detect again")
	}
	if len(cal.Verification) == 0 || len(cal.Verification) > 8 {
		return fmt.Errorf("saved detection lacks verification data; detect again")
	}
	for _, patch := range cal.Verification {
		if !current.Bounds.containsRect(patch.Region) {
			return fmt.Errorf("invalid saved detection; detect again")
		}
		matches, err := skillVerificationPatchMatches(img, skillPoint{current.Bounds.Left, current.Bounds.Top}, patch)
		if err != nil {
			return fmt.Errorf("saved detection cannot be verified; detect again")
		}
		if !matches {
			return fmt.Errorf("%s changed; detect again", patch.Name)
		}
	}
	return nil
}

func buildSkillVerification(img image.Image, anchors skillCalibrationAnchors, cal skillVisionCalibration) ([]skillVerificationPatch, error) {
	window := cal.Input.Window.Bounds
	point := cal.Input.NextPage
	regions := []skillVerificationPatch{
		{Name: "skill header", Region: anchors.NameHeader},
		{Name: "points header", Region: anchors.PointsHeader},
		{Name: "page control", Region: skillRect{max(window.Left, point.X-6), max(window.Top, point.Y-6), min(window.Right, point.X+7), min(window.Bottom, point.Y+7)}},
		{Name: "extraction panel", Region: skillRect{cal.PanelTitle.Left, cal.PanelTitle.Top, min(cal.PanelTitle.Right, cal.PanelTitle.Left+70), cal.PanelTitle.Bottom}},
	}
	if cal.Input.PanelClose != (skillPoint{}) {
		regions[3] = cal.PanelClosed
	}
	for i := range regions {
		pixels, err := sampleSkillVerificationPatch(img, skillPoint{window.Left, window.Top}, regions[i].Region)
		if err != nil {
			return nil, err
		}
		regions[i].Pixels = pixels
	}
	return regions, nil
}

func validateSkillVerificationGeometry(cal skillVisionCalibration) error {
	if len(cal.Verification) != 4 {
		return fmt.Errorf("saved detection lacks verification data; detect again")
	}
	seen := map[string]bool{}
	for _, patch := range cal.Verification {
		if seen[patch.Name] || !cal.Input.Window.Bounds.containsRect(patch.Region) {
			return fmt.Errorf("invalid saved detection; detect again")
		}
		seen[patch.Name] = true
		switch patch.Name {
		case "skill header":
			if patch.Region.Bottom > cal.Input.Grid.Top+cal.RowHeight/2 || patch.Region.Left < cal.Input.Grid.Left-10 || patch.Region.Right > cal.Name.Right {
				return fmt.Errorf("invalid saved skill header; detect again")
			}
		case "points header":
			if patch.Region.Bottom > cal.Input.Grid.Top+cal.RowHeight/2 || patch.Region.Left < cal.Points.Left-cal.RowHeight || patch.Region.Right > cal.Input.Grid.Right {
				return fmt.Errorf("invalid saved points header; detect again")
			}
		case "page control":
			if !patch.Region.contains(cal.Input.NextPage) || cal.Input.Forbidden.contains(cal.Input.NextPage) {
				return fmt.Errorf("invalid saved page control; detect again")
			}
		case "extraction panel":
			if !cal.PanelTitle.containsRect(patch.Region) || patch.Region.Left != cal.PanelTitle.Left {
				return fmt.Errorf("invalid saved extraction panel; detect again")
			}
		case "closed extraction panel":
			if cal.Input.PanelClose == (skillPoint{}) || patch.Region != cal.PanelClosed.Region {
				return fmt.Errorf("invalid saved closed panel; detect again")
			}
		default:
			return fmt.Errorf("invalid saved verification data; detect again")
		}
	}
	return nil
}

// verifySkillCalibration independently checks OCR alignment, pixel evidence,
// control relationships, and the protected area before input can be enabled.
func verifySkillCalibration(img image.Image, origin skillPoint, lines []skillOCRLine, anchors skillCalibrationAnchors, cal skillVisionCalibration) error {
	return verifySkillCalibrationCaptures(img, img, origin, lines, anchors, cal)
}

func verifySkillCalibrationCaptures(img, panelImage image.Image, origin skillPoint, lines []skillOCRLine, anchors skillCalibrationAnchors, cal skillVisionCalibration) error {
	if img == nil || cal.RowHeight <= 0 || cal.RowCount < 2 || !cal.Input.Grid.containsRect(cal.Name) || !cal.Input.Grid.containsRect(cal.Points) || !cal.Input.Grid.containsRect(shiftSkillRect(cal.Name, (cal.RowCount-1)*cal.RowHeight)) || !cal.Input.Grid.containsRect(shiftSkillRect(cal.Points, (cal.RowCount-1)*cal.RowHeight)) {
		return fmt.Errorf("skill grid geometry failed verification")
	}
	if !cal.PageIndicator.containsRect(anchors.PageIndicator) || !cal.PanelTitle.containsRect(anchors.PanelTitle) || !cal.Input.Forbidden.containsRect(anchors.Confirm) || !cal.Input.Grid.contains(cal.ScrollPoint) || cal.Input.Grid.Right >= cal.Scrollbar.Right || cal.Scrollbar.Left < cal.Input.Grid.Right {
		return fmt.Errorf("grid or navigation controls failed verification")
	}
	for _, p := range []skillPoint{cal.Input.Extract, cal.Input.Increment, cal.Input.NextPage} {
		if !cal.Input.Window.Bounds.contains(p) || cal.Input.Forbidden.contains(p) {
			return fmt.Errorf("unsafe control target")
		}
	}
	pageHeight := anchors.PageIndicator.Bottom - anchors.PageIndicator.Top
	if cal.Input.NextPage.X <= anchors.PageIndicator.Right || absIntGrid(cal.Input.NextPage.Y-(anchors.PageIndicator.Top+anchors.PageIndicator.Bottom)/2) > max(8, pageHeight*2) {
		return fmt.Errorf("page navigation target failed verification")
	}
	if cal.Input.Increment.Y >= cal.Maximum.Top || cal.Input.Increment.X < cal.Maximum.Left-10 || cal.Input.Increment.X > cal.Maximum.Right+10 || (cal.Input.PanelClose == (skillPoint{}) && cal.Input.Extract.X >= cal.PanelTitle.Left) || cal.Input.Extract.Y <= cal.Input.Grid.Top {
		return fmt.Errorf("extraction controls failed verification")
	}
	rowNames, rowValues := map[int]bool{}, map[int]bool{}
	center := (cal.Name.Top + cal.Name.Bottom) / 2
	for _, line := range lines {
		y := (line.bounds.Top+line.bounds.Bottom)/2 - center
		if y < -cal.RowHeight/3 {
			continue
		}
		index := (y + cal.RowHeight/2) / cal.RowHeight
		if index < 0 || index >= cal.RowCount || absIntGrid(y-index*cal.RowHeight) > max(6, cal.RowHeight/4) {
			continue
		}
		if line.bounds.Left >= cal.Name.Left-3 && line.bounds.Right <= cal.Name.Right+3 && strings.IndexFunc(line.text, unicode.IsLetter) >= 0 {
			rowNames[index] = true
		}
		if line.bounds.Left >= cal.Points.Left-3 && line.bounds.Right <= cal.Points.Right+3 && skillPointsPattern.MatchString(strings.TrimSpace(line.text)) {
			rowValues[index] = true
		}
	}
	matches := 0
	for i := range rowNames {
		if rowValues[i] {
			matches++
		}
	}
	if matches < 3 {
		return fmt.Errorf("skill row alignment failed verification")
	}
	count := func(source image.Image, r skillRect, match func(uint32, uint32, uint32) bool) int {
		n := 0
		for y := r.Top; y < r.Bottom; y++ {
			for x := r.Left; x < r.Right; x++ {
				p := image.Pt(source.Bounds().Min.X+x-origin.X, source.Bounds().Min.Y+y-origin.Y)
				if !p.In(source.Bounds()) {
					continue
				}
				red, green, blue, _ := source.At(p.X, p.Y).RGBA()
				if match(red, green, blue) {
					n++
				}
			}
		}
		return n
	}
	window := cal.Input.Window.Bounds
	extract := skillRect{max(window.Left, cal.Input.Extract.X-8), max(window.Top, cal.Input.Extract.Y-8), min(window.Right, cal.Input.Extract.X+9), min(window.Bottom, cal.Input.Extract.Y+9)}
	if count(img, extract, skillPanelPurple) < 8 {
		return fmt.Errorf("extract button failed visual verification")
	}
	arrow := skillRect{max(window.Left, cal.Input.Increment.X-7), max(window.Top, cal.Input.Increment.Y-7), min(window.Right, cal.Input.Increment.X+8), min(window.Bottom, cal.Input.Increment.Y+8)}
	components, err := skillPanelComponents(panelImage, origin, arrow, skillPanelArrowWhite)
	if err != nil {
		return fmt.Errorf("increment arrow failed verification: %w", err)
	}
	validArrow := false
	for _, component := range components {
		if skillPanelIsUpArrow(panelImage, origin, component) && component.box.contains(cal.Input.Increment) {
			validArrow = true
		}
	}
	if !validArrow || count(panelImage, cal.Maximum, skillPanelDigit) < 4 {
		return fmt.Errorf("increment arrow or value failed visual verification")
	}
	sample := cal.ThumbColor
	if count(img, cal.Scrollbar, func(r, g, b uint32) bool {
		return skillColorDistance(skillRGB{int(r >> 8), int(g >> 8), int(b >> 8)}, skillRGB{int(sample.R), int(sample.G), int(sample.B)}) <= 12
	}) < 8 {
		return fmt.Errorf("scrollbar failed visual verification")
	}
	return nil
}
