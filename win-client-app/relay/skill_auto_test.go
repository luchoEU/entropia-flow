package main

import (
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	xdraw "golang.org/x/image/draw"
)

func TestExtractGridReferenceWithSelectedRow(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_EXTRACT_SELECTED_REFERENCE")
	if path == "" {
		t.Skip("saved selected-row reference not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	window := skillRect{-1920, -1080, 0, 0}
	reference := skillRect{-1920, -1050, -595, -301}
	anchor := skillRect{-644, -375, -621, -354}
	// ============================================================================
	// ACT
	// ============================================================================
	err = primitiveVerifyGridReference(img, window, reference, anchor)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatalf("selected row must not be mistaken for the grid boundary: %v", err)
	}
	wrong := reference
	wrong.Top = -718
	if err := primitiveVerifyGridReference(img, window, wrong, anchor); err == nil {
		t.Fatal("selected row was accepted as the window top")
	}
}

func TestGridReferenceFromClubsSafetyCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/skill-grid-safety-clubs.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	window := skillRect{-1920, -1080, 0, 0}
	reference := skillRect{-1916, -1036, -597, -250}
	anchor := skillRect{-643, -325, -619, -301}
	// ============================================================================
	// ACT
	// ============================================================================
	validErr := primitiveVerifyGridReference(img, window, reference, anchor)
	wrong := reference
	wrong.Top = -705
	wrongErr := primitiveVerifyGridReference(img, window, wrong, anchor)
	shifted := reference
	shifted.Left += 70
	shiftedErr := primitiveVerifyGridReference(img, window, shifted, anchor)
	blank := image.NewRGBA(img.Bounds())
	blankErr := primitiveVerifyGridReference(blank, window, reference, anchor)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if validErr != nil {
		t.Errorf("visible grid reference was rejected: %v", validErr)
	}
	if wrongErr == nil {
		t.Error("selected row must not be accepted as the grid top")
	}
	if shiftedErr == nil || blankErr == nil {
		t.Fatalf("shifted and blank references must be rejected: shifted=%v blank=%v", shiftedErr, blankErr)
	}
}

func TestNextPageArrowCaptureContainsEdgeAndArrow(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/skill-next-page-dim.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	region := skillRect{-653, -907, -585, -879}
	// ============================================================================
	// ACT
	// ============================================================================
	components, err := skillGenericComponents(img, region, skillColorFilter{MinRed: 60, MinGreen: 60, MinBlue: 60})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || len(components) != 2 || components[0]["bounds"] != (skillRect{-628, -896, -624, -889}) || components[1]["bounds"] != (skillRect{-591, -895, -588, -879}) {
		t.Fatalf("unexpected arrow components: %v, %v", components, err)
	}
}

func TestExtractGridDetectionWithSelectedRowAtSmallScale(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_EXTRACT_SELECTED_REFERENCE")
	if path == "" {
		t.Skip("saved selected-row reference not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	scaled := image.NewRGBA(image.Rect(0, 0, 1512, 851))
	xdraw.ApproxBiLinear.Scale(scaled, scaled.Bounds(), img, img.Bounds(), draw.Src, nil)
	button := skillRect{1005, 554, 1024, 572}
	// ============================================================================
	// ACT
	// ============================================================================
	grid, _, err := findSkillGridForButton(scaled, skillPoint{}, button)
	draw.Draw(scaled, image.Rect(1014, 40, 1025, 54), image.Black, image.Point{}, draw.Src)
	_, _, unclear := findSkillGridForButton(scaled, skillPoint{}, button)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !skillRectsNear(grid, skillRect{0, 24, 1044, 613}, 12) {
		t.Fatalf("selected-row grid=%+v err=%v", grid, err)
	}
	if unclear == nil {
		t.Fatal("accepted selected-row bounds without a visible title control")
	}
}

func TestExtractGridDetectionRejectsDockObscuredBoundary(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_EXTRACT_DOCK_REFERENCE")
	if path == "" {
		t.Skip("saved dock reference not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	button := skillRect{1005, 600, 1024, 620}
	// ============================================================================
	// ACT
	// ============================================================================
	grid, _, err := findSkillGridForButton(img, skillPoint{}, button)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatalf("accepted grid with an obscured boundary: %+v", grid)
	}
}

func TestSkillsReferenceWindowGeometry(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILLS_REFERENCE_CAPTURE")
	if path == "" {
		t.Skip("saved Skills & Professions reference not supplied")
	}
	if os.Getenv("ENTROPIA_RAPIDOCR_EXECUTABLE") == "" || os.Getenv("ENTROPIA_RAPIDOCR_MODELS") == "" || os.Getenv("ENTROPIA_RAPIDOCR_WORKER") == "" {
		t.Skip("RapidOCR reference runtime not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := jpeg.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	scaled := image.NewRGBA(image.Rect(0, 0, img.Bounds().Dx()/2, img.Bounds().Dy()/2))
	xdraw.NearestNeighbor.Scale(scaled, scaled.Bounds(), img, img.Bounds(), draw.Src, nil)
	window := skillRect{0, 0, scaled.Bounds().Dx(), scaled.Bounds().Dy()}
	// ============================================================================
	// ACT
	// ============================================================================
	components, err := skillPanelComponents(scaled, skillPoint{}, window, func(r, g, b uint32) bool { return r >= 90*257 && g >= 90*257 && b >= 90*257 })
	if err != nil {
		t.Fatal(err)
	}
	if len(components) > 10000 {
		t.Fatalf("reference has %d white components", len(components))
	}
	purple, err := skillPanelComponents(scaled, skillPoint{}, window, func(r, g, b uint32) bool {
		return r >= 35*257 && b >= 24*257 && uint64(r)*100 >= uint64(g)*105 && b >= g
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(purple) > 10000 {
		t.Fatalf("reference has %d purple components", len(purple))
	}
	var controls []skillRect
	for _, component := range purple {
		b := component.box
		w, h := b.Right-b.Left, b.Bottom-b.Top
		if w >= 8 && h >= 8 && w <= 120 && h <= 120 && w*4 >= h*3 && h*4 >= w*3 && component.pixels >= w*h/4 {
			controls = append(controls, b)
		}
	}
	if len(controls) > 150 {
		t.Fatalf("reference has %d purple control candidates", len(controls))
	}
	matches, pairs := 0, 0
	for _, a := range controls {
		for _, b := range controls {
			aw, ah, bw, bh := a.Right-a.Left, a.Bottom-a.Top, b.Right-b.Left, b.Bottom-b.Top
			if b.Left <= a.Right || b.Left-a.Right > 3*aw || absPanel(aw-bw) > aw/2 || absPanel(ah-bh) > ah/2 || absPanel((a.Top+a.Bottom)-(b.Top+b.Bottom)) > ah {
				continue
			}
			pairs++
			rect, _, err := findSkillGridForButton(scaled, skillPoint{}, b)
			if err == nil && rect.Bottom-rect.Top >= 9*bh && rect.containsRect(a) && rect.containsRect(b) && rect != window {
				matches++
			}
		}
	}
	if pairs > 30 {
		t.Fatalf("reference has %d purple control pairs", pairs)
	}
	if matches != 0 {
		t.Fatalf("reference has %d misleading extraction-button grid matches", matches)
	}
	var grid, anchor skillRect
	candidates := 0
	for _, component := range components {
		b := component.box
		w, h := b.Right-b.Left, b.Bottom-b.Top
		if w < 6 || w > 20 || h < 8 || h > 24 || w*2 < h || w > h+3 || component.pixels < 20 || component.pixels*4 < w*h || component.pixels*4 > 3*w*h {
			continue
		}
		candidates++
		if b.Left < 1210 || b.Right > 1255 || b.Top < 90 || b.Bottom > 130 {
			continue
		}
		candidate, candidateErr := findSkillGridForTitle(scaled, skillPoint{}, b)
		if candidateErr == nil {
			grid, anchor = candidate, b
		}
	}
	if candidates > 500 {
		t.Fatalf("reference has %d close-control candidates", candidates)
	}
	t.Logf("reference has %d close-control candidates", candidates)
	if !grid.valid() {
		t.Fatalf("reference close control did not identify a grid; nearby components: %+v", components)
	}
	var cells [9]int
	for y := anchor.Top; y < anchor.Bottom; y++ {
		for x := anchor.Left; x < anchor.Right; x++ {
			r, g, b, _ := scaled.At(x, y).RGBA()
			if r >= 90*257 && g >= 90*257 && b >= 90*257 {
				cells[3*((y-anchor.Top)*3/(anchor.Bottom-anchor.Top))+(x-anchor.Left)*3/(anchor.Right-anchor.Left)]++
			}
		}
	}
	if cells[0] == 0 || cells[2] == 0 || cells[4] == 0 || cells[6] == 0 || cells[8] == 0 || cells[4] < 2*(cells[3]+cells[5]+1) {
		t.Fatalf("title close control was rejected by shape filtering: anchor=%+v cells=%v", anchor, cells)
	}
	if err := primitiveVerifyGridReference(scaled, window, grid, anchor); err != nil {
		t.Fatalf("could not independently verify the title-anchored grid: %v", err)
	}
	pagePoint := skillPoint{X: 1230, Y: 212}
	forbidden := skillRect{grid.Left + 1, grid.Top + 1, grid.Left + 3, grid.Top + 3}
	panelFound, _, safetyErr := primitivePanelSafetyRegion(scaled, window, grid, anchor, forbidden, grid, func(img image.Image, origin skillPoint, grid, anchor skillRect) (skillRect, error) {
		return findSkillPanelNearPoint(img, origin, grid, anchor, pagePoint)
	})
	if safetyErr != nil || panelFound {
		t.Fatalf("page navigation safety check: panel=%v err=%v", panelFound, safetyErr)
	}
	h := anchor.Bottom - anchor.Top
	titleRegion := skillRect{grid.Left, grid.Top, grid.Right, min(grid.Bottom, grid.Top+max(4*h, (grid.Bottom-grid.Top+9)/10))}
	titleImage, err := skillVerificationCrop(scaled, skillPoint{}, titleRegion)
	if err != nil {
		t.Fatal(err)
	}
	titleLines, err := genericSkillOCRForEngine(context.Background(), titleImage, skillPoint{titleRegion.Left, titleRegion.Top}, "tesseract")
	if err != nil {
		t.Fatal(err)
	}
	var titleText string
	for _, line := range titleLines {
		titleText += normalizeSkillName(line.text)
	}
	t.Logf("reference title OCR: %+v", titleLines)
	if !strings.Contains(titleText, "skillsprofessions") && !strings.Contains(titleText, "skillsandprofessions") {
		t.Fatalf("normal-window title unreadable: %+v", titleLines)
	}
	headerRegion := skillRect{grid.Left, grid.Top, grid.Right, min(grid.Bottom, grid.Top+max((grid.Bottom-grid.Top)*30/100, 9*h))}
	headerImage, err := skillVerificationCrop(scaled, skillPoint{}, headerRegion)
	if err != nil {
		t.Fatal(err)
	}
	headerLines, err := genericSkillOCR(context.Background(), headerImage, skillPoint{headerRegion.Left, headerRegion.Top})
	if err != nil {
		t.Fatal(err)
	}
	var headerText string
	for _, line := range headerLines {
		headerText += " " + normalizeSkillName(line.text)
	}
	t.Logf("reference header OCR: %+v", headerLines)
	if !strings.Contains(headerText, "allcategories") || !strings.Contains(headerText, "skillname") || !strings.Contains(headerText, "points") {
		t.Fatalf("normal-window headers unreadable: %s", headerText)
	}
	pageRegion := skillRect{1158, 200, 1206, 225}
	pageImage, err := skillVerificationCrop(scaled, skillPoint{}, pageRegion)
	if err != nil {
		t.Fatal(err)
	}
	pageText, err := recognizeSkillImage(context.Background(), pageImage, true)
	if err != nil || strings.ReplaceAll(pageText, " ", "") != "1/14" {
		t.Fatalf("page OCR=%q err=%v", pageText, err)
	}
	var pageBounds skillRect
	for _, line := range headerLines {
		if strings.ReplaceAll(line.text, " ", "") == "1/14" {
			pageBounds = line.bounds
			break
		}
	}
	if !pageBounds.valid() {
		t.Fatal("reference page indicator bounds missing")
	}
	arrowRegion := skillRect{pageBounds.Right + 4, max(window.Top, pageBounds.Top-5), min(window.Right, pageBounds.Right+3*h), min(window.Bottom, pageBounds.Bottom+5)}
	arrows, err := skillPanelComponents(scaled, skillPoint{}, arrowRegion, func(r, g, b uint32) bool { return r >= 60*257 && g >= 60*257 && b >= 60*257 })
	if err != nil {
		t.Fatal(err)
	}
	if len(arrows) == 0 {
		t.Fatalf("next-page area had no visible components: %+v", arrowRegion)
	}
	region := skillRect{grid.Left + 2*h, max(265+3*h, grid.Top+(grid.Bottom-grid.Top)*40/100), grid.Right - 2*h, grid.Bottom - 4*h}
	crop, err := skillVerificationCrop(scaled, skillPoint{}, region)
	if err != nil {
		t.Fatal(err)
	}
	edges, err := genericImageEdges(crop, skillPoint{region.Left, region.Top}, "horizontal", 8, 70, 2)
	if err != nil {
		t.Fatal(err)
	}
	last := 0
	for _, edge := range edges {
		if edge.Position > last {
			last = edge.Position
		}
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if last < 677 || last > 684 {
		t.Fatalf("grid=%+v anchor=%+v region=%+v last divider=%d edges=%+v", grid, anchor, region, last, edges)
	}
	pointsRegion := skillRect{1178 - 3*h, 267, min(window.Right, 1215+h), last}
	pointsImage, err := skillVerificationCrop(scaled, skillPoint{}, pointsRegion)
	if err != nil {
		t.Fatal(err)
	}
	pointLines, err := genericSkillOCR(context.Background(), pointsImage, skillPoint{pointsRegion.Left, pointsRegion.Top})
	if err != nil {
		t.Fatal(err)
	}
	if len(pointLines) < 3 {
		t.Fatalf("too few visible points: %+v", pointLines)
	}
	t.Logf("reference points OCR: %+v", pointLines)
	track := skillRect{1215, 253 - h/2, min(window.Right, grid.Right+h/2), last}
	thumbs, err := skillPanelComponents(scaled, skillPoint{}, track, func(r, g, b uint32) bool {
		maximum, minimum := max(r, max(g, b)), min(r, min(g, b))
		return r >= 65*257 && g >= 65*257 && b >= 65*257 && maximum <= 210*257 && maximum-minimum <= 35*257
	})
	if err != nil {
		t.Fatal(err)
	}
	thumbCount := 0
	var thumb skillRect
	for _, item := range thumbs {
		w, h := item.box.Right-item.box.Left, item.box.Bottom-item.box.Top
		if w >= 5 && w <= 30 && h >= 3*w && item.pixels >= 3*w*w {
			thumbCount++
			thumb = item.box
		}
	}
	if thumbCount != 1 {
		t.Fatalf("scrollbar candidates=%d in %+v; components=%+v", thumbCount, track, thumbs)
	}
	if thumb.Top-track.Top > max(3, (thumb.Right-thumb.Left+1)/2) {
		t.Fatalf("reference scrollbar was not recognized at its top: track=%+v thumb=%+v", track, thumb)
	}
	if output := os.Getenv("ENTROPIA_SKILLS_REFERENCE_OBSERVATIONS"); output != "" {
		lines := func(input []skillOCRLine) []map[string]interface{} {
			result := make([]map[string]interface{}, 0, len(input))
			for _, line := range input {
				result = append(result, map[string]interface{}{"text": line.text, "bounds": line.bounds})
			}
			return result
		}
		var thumbOutput []map[string]interface{}
		for _, item := range thumbs {
			thumbOutput = append(thumbOutput, map[string]interface{}{"bounds": item.box, "pixels": item.pixels})
		}
		componentOutput := func(input []skillPanelComponent) []map[string]interface{} {
			out := make([]map[string]interface{}, 0, len(input))
			for _, item := range input {
				out = append(out, map[string]interface{}{"bounds": item.box, "pixels": item.pixels})
			}
			return out
		}
		key := func(r skillRect) string { return fmt.Sprintf("%d,%d,%d,%d", r.Left, r.Top, r.Right, r.Bottom) }
		samples := map[string][]byte{}
		rectangles := map[string]skillRect{}
		titleReadings := map[string]map[string]interface{}{}
		for _, item := range components {
			b := item.box
			w, h := b.Right-b.Left, b.Bottom-b.Top
			if w < 6 || w > 20 || h < 8 || h > 24 || w*2 < h || w > h+3 || item.pixels < 20 || item.pixels*4 < w*h || item.pixels*4 > 3*w*h {
				continue
			}
			rgb, err := sampleSkillVerificationPatch(scaled, skillPoint{}, b)
			if err != nil {
				t.Fatal(err)
			}
			samples[key(b)] = rgb
			var shape [9]int
			for y := 0; y < h; y++ {
				for x := 0; x < w; x++ {
					i := 3 * (y*w + x)
					if rgb[i] >= 90 && rgb[i+1] >= 90 && rgb[i+2] >= 90 {
						shape[3*(y*3/h)+x*3/w]++
					}
				}
			}
			if shape[0] == 0 || shape[2] == 0 || shape[4] == 0 || shape[6] == 0 || shape[8] == 0 || shape[4] < 2*(shape[3]+shape[5]+1) {
				continue
			}
			rect, err := findSkillGridForTitle(scaled, skillPoint{}, b)
			if err != nil {
				continue
			}
			rectangles[key(b)] = rect
			title := skillRect{rect.Left, rect.Top, rect.Right, min(rect.Bottom, rect.Top+max(4*h, (rect.Bottom-rect.Top+9)/10))}
			if _, ok := titleReadings[key(title)]; ok {
				continue
			}
			titleCrop, err := skillVerificationCrop(scaled, skillPoint{}, title)
			if err != nil {
				t.Fatal(err)
			}
			auto, err := genericSkillOCR(context.Background(), titleCrop, skillPoint{title.Left, title.Top})
			if err != nil {
				t.Fatal(err)
			}
			fallback, err := genericSkillOCRForEngine(context.Background(), titleCrop, skillPoint{title.Left, title.Top}, "tesseract")
			if err != nil {
				t.Fatal(err)
			}
			titleReadings[key(title)] = map[string]interface{}{"auto": lines(auto), "fallback": lines(fallback)}
		}
		data, err := json.Marshal(map[string]interface{}{"window": window, "grid": grid, "anchor": anchor, "titleLines": lines(titleLines), "headerLines": lines(headerLines), "pointLines": lines(pointLines), "edges": edges, "thumbs": thumbOutput, "arrows": componentOutput(arrows), "white": componentOutput(components), "purple": componentOutput(purple), "samples": samples, "rectangles": rectangles, "titleReadings": titleReadings})
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(output, data, 0600); err != nil {
			t.Fatal(err)
		}
	}
}

type twoStageTestMouse struct {
	*fakeSkillMouse
	button     skillRect
	opened     bool
	closePoint skillPoint
}

func TestPanelEdgePrefixCountsOnlyStrongEdgesInRange(t *testing.T) {
	// ARRANGE
	gray := make([]uint8, 6*5)
	copy(gray[4*6:], []uint8{0, 20, 16, 15, 255, 3})
	// ACT
	prefix := skillHorizontalEdgePrefix(gray, 6, 2)
	// ASSERT
	if skillHorizontalEdgeCount(prefix, 0, 5) != 3 || skillHorizontalEdgeCount(prefix, 1, 2) != 2 || skillHorizontalEdgeCount(prefix, 3, 5) != 1 || skillHorizontalEdgeCount(prefix, 3, 3) != 0 {
		t.Fatalf("prefix=%v", prefix)
	}
}

func TestPanelLoadingCaptureUsesOuterBorder(t *testing.T) {
	// ARRANGE
	path := os.Getenv("ENTROPIA_SKILL_LOADING_CAPTURE")
	if path == "" {
		t.Skip("loading capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	grid, button := skillRect{0, 3, 1067, 638}, skillRect{1030, 577, 1049, 596}
	// ACT
	panel, err := findSkillOpenPanelRegion(img, skillPoint{}, grid, button)
	// ASSERT
	if err != nil || panel.Top > 365 || panel.Left > 745 || panel.Bottom < 650 {
		t.Fatalf("panel=%+v error=%v", panel, err)
	}
}

func TestMovedPanelWithFaintBorders(t *testing.T) {
	// ARRANGE
	path := os.Getenv("ENTROPIA_SKILL_MOVED_PANEL_CAPTURE")
	if path == "" {
		t.Skip("moved-panel capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	anchor := skillRect{1175, 373, 1194, 392}
	reference := skillRect{0, 0, 1198, 846}
	// ACT
	panel, err := findSkillPanelRegionWithFaintFallback(img, skillPoint{}, reference, anchor, nil)
	protected, protectionErr := skillPanelProtection(img, skillPoint{}, skillRect{830, 419, 1180, 433}, skillRect{1117, 627, 1178, 637})
	forbidden := skillRect{protected.Left - 4, protected.Top - 4, protected.Right + 4, protected.Bottom + 4}
	point := skillPoint{1184, 382}
	found, safetyErr := primitivePanelSafety(img, skillRect{0, 0, 1512, 846}, reference, anchor, forbidden, skillRect{810, 350, 1220, 680}, func(img image.Image, origin skillPoint, grid, button skillRect) (skillRect, error) {
		return findSkillPanelRegionWithFaintFallback(img, origin, grid, button, &point)
	})
	// ASSERT
	if err != nil || panel.Left < 810 || panel.Left > 825 || panel.Right < 1200 || panel.Right > 1215 || panel.Top > 365 || panel.Bottom < 650 || protectionErr != nil || !protected.contains(skillPoint{1150, 632}) || protected.contains(point) || safetyErr != nil || !found {
		t.Fatalf("panel=%+v err=%v protected=%+v protectionErr=%v found=%v safetyErr=%v", panel, err, protected, protectionErr, found, safetyErr)
	}
}

func TestFaintPanelDisambiguatesUnrelatedHud(t *testing.T) {
	// ARRANGE
	path := os.Getenv("ENTROPIA_SKILL_PANEL_HUD_CAPTURE")
	if path == "" {
		t.Skip("panel and HUD capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	grid, anchor := skillRect{0, 3, 1067, 638}, skillRect{1030, 577, 1049, 596}
	// ACT
	panel, err := findSkillPanelRegionWithFaintFallback(img, skillPoint{}, grid, anchor, nil)
	// ASSERT
	if err != nil || !panel.contains(skillPoint{1039, 586}) || panel.Left < 800 || panel.Right < 1200 {
		t.Fatalf("panel=%+v err=%v", panel, err)
	}
}

func TestPanelBorderRejectsBackgroundExtensionOnSavedCapture(t *testing.T) {
	// ARRANGE
	path := os.Getenv("ENTROPIA_SKILL_PANEL_EXTENSION_CAPTURE")
	if path == "" {
		t.Skip("panel extension capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	grid, anchor := skillRect{0, 0, 1360, 770}, skillRect{1307, 693, 1333, 717}
	// ACT
	panel, detectErr := findSkillPanelRegionWithFaintFallback(img, skillPoint{}, grid, anchor, nil)
	// ASSERT
	if detectErr != nil || panel.Left < 1030 || panel.Left > 1045 || panel.Right < 1525 || panel.Right > 1540 || panel.Top < 425 || panel.Top > 445 || panel.Bottom < 785 || panel.Bottom > 805 {
		t.Fatalf("panel=%+v err=%v", panel, detectErr)
	}
}

func TestPanelGrayscaleMatchesImagePixelsIncludingSubimages(t *testing.T) {
	// ARRANGE
	rgba := image.NewRGBA(image.Rect(10, 20, 18, 26))
	nrgba := image.NewNRGBA(image.Rect(3, 7, 8, 11))
	for y := rgba.Bounds().Min.Y; y < rgba.Bounds().Max.Y; y++ {
		for x := rgba.Bounds().Min.X; x < rgba.Bounds().Max.X; x++ {
			rgba.SetRGBA(x, y, color.RGBA{R: uint8(x * 11), G: uint8(y * 7), B: uint8(x + y), A: uint8(x * 9)})
		}
	}
	for y := nrgba.Bounds().Min.Y; y < nrgba.Bounds().Max.Y; y++ {
		for x := nrgba.Bounds().Min.X; x < nrgba.Bounds().Max.X; x++ {
			nrgba.SetNRGBA(x, y, color.NRGBA{R: uint8(x * 19), G: uint8(y * 17), B: uint8(x + y), A: uint8(y * 21)})
		}
	}
	images := []image.Image{rgba, rgba.SubImage(image.Rect(12, 22, 17, 25)), nrgba}
	// ACT AND ASSERT
	for _, img := range images {
		gray := skillPanelGrayscale(img)
		b := img.Bounds()
		if len(gray) != b.Dx()*b.Dy() {
			t.Fatalf("length=%d bounds=%v", len(gray), b)
		}
		for y := 0; y < b.Dy(); y++ {
			for x := 0; x < b.Dx(); x++ {
				r, g, blue, _ := img.At(b.Min.X+x, b.Min.Y+y).RGBA()
				want := uint8((r + g + blue) / (3 * 257))
				if got := gray[y*b.Dx()+x]; got != want {
					t.Fatalf("bounds=%v x=%d y=%d got=%d want=%d", b, x, y, got, want)
				}
			}
		}
	}
}

func TestGenericOCRDoesNotInferPageAndRestoresCoordinates(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img := image.NewRGBA(image.Rect(0, 0, 100, 50))
	calls := 0
	rapid := func(_ context.Context, scaled image.Image) ([]skillOCRLine, error) {
		calls++
		if scaled.Bounds().Dx() != 200 || scaled.Bounds().Dy() != 100 {
			t.Fatal("OCR image was not doubled")
		}
		return []skillOCRLine{{text: "Skill Name", bounds: skillRect{4, 6, 32, 18}}, {text: "Points", bounds: skillRect{120, 6, 150, 18}}}, nil
	}
	fallback := func(context.Context, image.Image) ([]skillOCRLine, error) {
		t.Fatal("unexpected fallback")
		return nil, nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	lines, err := genericSkillOCRWithEngines(context.Background(), img, skillPoint{100, 200}, rapid, fallback)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || calls != 1 || len(lines) != 2 || lines[0].bounds != (skillRect{102, 203, 116, 209}) {
		t.Fatalf("unexpected OCR result: %+v, calls %d, error %v", lines, calls, err)
	}
}

func TestPanelSafetyOCRCanUseOriginalSize(t *testing.T) {
	// ARRANGE
	img := image.NewRGBA(image.Rect(0, 0, 100, 50))
	rapid := func(_ context.Context, input image.Image) ([]skillOCRLine, error) {
		if input.Bounds().Dx() != 100 || input.Bounds().Dy() != 50 {
			t.Fatalf("unexpected input size %v", input.Bounds())
		}
		return []skillOCRLine{{text: "Confirm", bounds: skillRect{4, 6, 32, 18}}}, nil
	}
	ctx := context.WithValue(context.Background(), skillPanelSafetyOriginalSizeKey{}, true)
	// ACT
	lines, err := genericSkillOCRWithEngines(ctx, img, skillPoint{100, 200}, rapid, nil)
	// ASSERT
	if err != nil || len(lines) != 1 || lines[0].bounds != (skillRect{104, 206, 132, 218}) {
		t.Fatalf("lines=%+v err=%v", lines, err)
	}
}

func TestGenericOCRUsesFallbackOnlyWhenRapidFails(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img := image.NewRGBA(image.Rect(0, 0, 20, 20))
	rapid := func(context.Context, image.Image) ([]skillOCRLine, error) {
		return nil, fmt.Errorf("rapid unavailable")
	}
	fallback := func(context.Context, image.Image) ([]skillOCRLine, error) {
		return []skillOCRLine{{text: "Aim", bounds: skillRect{2, 2, 8, 8}}}, nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	lines, err := genericSkillOCRWithEngines(context.Background(), img, skillPoint{}, rapid, fallback)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || len(lines) != 1 || lines[0].text != "Aim" || lines[0].bounds != (skillRect{1, 1, 4, 4}) {
		t.Fatalf("unexpected fallback: %+v, %v", lines, err)
	}
}

func (m *twoStageTestMouse) click() error {
	m.clicks++
	if !m.opened && m.button.contains(m.pos) {
		m.opened = true
		return nil
	}
	if m.opened && absPanel(m.pos.X-m.closePoint.X) <= 5 && absPanel(m.pos.Y-m.closePoint.Y) <= 5 {
		m.opened = false
		return nil
	}
	return fmt.Errorf("unexpected click at %+v", m.pos)
}

func TestSkillCalibrationOverlappingReadingsCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	imagePath, jsonPath := os.Getenv("ENTROPIA_SKILL_OVERLAP_IMAGE"), os.Getenv("ENTROPIA_SKILL_OVERLAP_DIAGNOSTIC")
	if imagePath == "" || jsonPath == "" {
		t.Skip("saved diagnostic not supplied")
	}
	f, err := os.Open(imagePath)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(jsonPath)
	if err != nil {
		t.Fatal(err)
	}
	var diagnostic struct {
		OCRLines []struct {
			Text   string    `json:"text"`
			Bounds skillRect `json:"bounds"`
		} `json:"ocrLines"`
	}
	if err := json.Unmarshal(data, &diagnostic); err != nil {
		t.Fatal(err)
	}
	var lines []skillOCRLine
	for _, line := range diagnostic.OCRLines {
		lines = append(lines, skillOCRLine{text: line.Text, bounds: line.Bounds})
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	// ============================================================================
	// ACT
	// ============================================================================
	cal, _, err := detectSkillCalibrationFromLines(context.Background(), img, window, &fakeSkillMouse{window: window}, lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if !cal.Maximum.contains(skillPoint{X: 1269, Y: 685}) || cal.Input.Increment.X < 1260 || cal.Input.Increment.X > 1278 || cal.Input.Forbidden.contains(cal.Input.Increment) {
		t.Fatalf("incorrect maximum or increment: %+v", cal)
	}
}

func TestSkillOCRRegionsCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_OVERLAP_IMAGE")
	if path == "" {
		t.Skip("saved diagnostic not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	grid, panel, err := findSkillOCRRegions(img, skillPoint{})
	closedGrid, extract, gridErr := findSkillClosedGridRegion(img, skillPoint{})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if gridErr != nil || closedGrid != grid || !grid.containsRect(extract) {
		t.Fatalf("closed grid=%+v extract=%+v error=%v", closedGrid, extract, gridErr)
	}
	for _, p := range []skillPoint{{20, 220}, {1045, 177}, {1073, 698}, {80, 685}} {
		if !grid.contains(p) {
			t.Fatalf("grid %+v does not contain %+v", grid, p)
		}
	}
	for _, p := range []skillPoint{{1130, 550}, {1270, 685}, {1440, 755}} {
		if !panel.contains(p) {
			t.Fatalf("panel %+v does not contain %+v", panel, p)
		}
	}
	if grid.contains(skillPoint{1400, 300}) || panel.contains(skillPoint{1073, 698}) {
		t.Fatalf("regions include unrelated controls: grid=%+v panel=%+v", grid, panel)
	}
	covered := image.NewRGBA(img.Bounds())
	draw.Draw(covered, covered.Bounds(), img, img.Bounds().Min, draw.Src)
	draw.Draw(covered, image.Rect(1485, 475, 1512, 800), image.Black, image.Point{}, draw.Src)
	if _, _, err := findSkillOCRRegions(covered, skillPoint{}); err == nil {
		t.Fatal("accepted an extraction panel without a visible right border")
	}
	for _, scale := range []int{75, 150} {
		scaled := image.NewRGBA(image.Rect(0, 0, img.Bounds().Dx()*scale/100, img.Bounds().Dy()*scale/100))
		xdraw.NearestNeighbor.Scale(scaled, scaled.Bounds(), img, img.Bounds(), xdraw.Src, nil)
		origin := skillPoint{50, 100}
		g, p, err := findSkillOCRRegions(scaled, origin)
		if err != nil || !g.contains(skillPoint{origin.X + 1073*scale/100, origin.Y + 698*scale/100}) || !p.contains(skillPoint{origin.X + 1440*scale/100, origin.Y + 755*scale/100}) {
			t.Fatalf("scale %d: grid=%+v panel=%+v error=%v", scale, g, p, err)
		}
	}
}

func TestSkillPanelRegionFromSavedCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_OVERLAP_IMAGE")
	if path == "" {
		t.Skip("saved diagnostic not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	grid, button, err := findSkillClosedGridRegion(img, skillPoint{})
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	panel, err := findSkillOpenPanelRegion(img, skillPoint{}, grid, button)
	covered := image.NewRGBA(img.Bounds())
	draw.Draw(covered, covered.Bounds(), img, img.Bounds().Min, draw.Src)
	draw.Draw(covered, image.Rect(1120, 477, 1512, 787), image.Black, image.Point{}, draw.Src)
	draw.Draw(covered, image.Rect(900, 477, 1292, 787), img, image.Pt(1120, 477), draw.Src)
	draw.Draw(covered, image.Rect(1290, 477, 1292, 787), &image.Uniform{C: color.RGBA{90, 90, 90, 255}}, image.Point{}, draw.Src)
	overlap, overlapErr := findSkillOpenPanelRegion(covered, skillPoint{}, grid, button)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !panel.contains(skillPoint{1130, 550}) || !panel.contains(skillPoint{1440, 755}) || panel.contains(skillPoint{100, 200}) {
		t.Fatalf("panel=%+v err=%v", panel, err)
	}
	if overlapErr != nil || !overlap.contains(skillPoint{910, 550}) || !overlap.contains(skillPoint{1250, 755}) {
		t.Fatalf("overlapping panel=%+v err=%v", overlap, overlapErr)
	}
}

func TestSkillPanelOCRFromSavedCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_OVERLAP_IMAGE")
	if path == "" {
		t.Skip("saved diagnostic not supplied")
	}
	requireRapidOCR(t)
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	grid, button, err := findSkillClosedGridRegion(img, skillPoint{})
	if err != nil {
		t.Fatal(err)
	}
	panel, err := findSkillOpenPanelRegion(img, skillPoint{}, grid, button)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	lines, err := autoSkillPanelOCR(context.Background(), img, skillPoint{}, panel)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatalf("panel OCR: %v; lines=%+v", err, lines)
	}
	if _, _, err := findSkillPanelLabels(lines); err != nil {
		t.Fatal(err)
	}
}

func TestSeparateCaptureCalibrationWithOverlappingPanel(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_OVERLAP_IMAGE")
	if path == "" {
		t.Skip("saved diagnostic not supplied")
	}
	requireRapidOCR(t)
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	source, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	closed := image.NewRGBA(source.Bounds())
	draw.Draw(closed, closed.Bounds(), source, source.Bounds().Min, draw.Src)
	draw.Draw(closed, image.Rect(1120, 477, 1512, 787), image.Black, image.Point{}, draw.Src)
	opened := image.NewRGBA(source.Bounds())
	draw.Draw(opened, opened.Bounds(), closed, image.Point{}, draw.Src)
	draw.Draw(opened, image.Rect(900, 477, 1292, 787), source, image.Pt(1120, 477), draw.Src)
	draw.Draw(opened, image.Rect(1290, 477, 1292, 787), &image.Uniform{C: color.RGBA{90, 90, 90, 255}}, image.Point{}, draw.Src)
	grid, button, err := findSkillClosedGridRegion(closed, skillPoint{})
	if err != nil {
		t.Fatal(err)
	}
	gridImage, err := skillVerificationCrop(closed, skillPoint{}, grid)
	if err != nil {
		t.Fatal(err)
	}
	gridLines, err := autoSkillOCR(context.Background(), gridImage, skillPoint{grid.Left, grid.Top})
	if err != nil {
		t.Fatal(err)
	}
	panel, err := findSkillOpenPanelRegion(opened, skillPoint{}, grid, button)
	if err != nil {
		t.Fatal(err)
	}
	panelLines, err := autoSkillPanelOCR(context.Background(), opened, skillPoint{}, panel)
	if err != nil {
		t.Fatal(err)
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, source.Bounds().Dx(), source.Bounds().Dy()}}
	// ============================================================================
	// ACT
	// ============================================================================
	cal, _, err := detectSkillCalibrationFromCaptures(context.Background(), closed, opened, window, &fakeSkillMouse{window: window}, gridLines, panelLines, true)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || cal.Input.PanelClose == (skillPoint{}) || !cal.PanelClosed.Region.contains(cal.Input.PanelClose) {
		t.Fatalf("calibration=%+v err=%v", cal.Input, err)
	}
	readPage := func(context.Context, image.Image) (int, error) { return 1, nil }
	if err := quickVerifySkillCalibration(context.Background(), closed, window, cal, readPage); err != nil {
		t.Fatalf("closed panel verification: %v", err)
	}
	if err := quickVerifySkillCalibration(context.Background(), opened, window, cal, readPage); err == nil {
		t.Fatal("open panel passed closed-panel verification")
	}
	mouse := &twoStageTestMouse{fakeSkillMouse: &fakeSkillMouse{window: window}, button: button, closePoint: cal.Input.PanelClose}
	env := &fakeCaptureEnv{game: window, current: window}
	capture := func(skillRect) (image.Image, error) {
		if mouse.opened {
			return opened, nil
		}
		return closed, nil
	}
	staged, _, err := detectAutomaticSkillCalibrationTwoStage(context.Background(), closed, window, mouse, env, capture)
	if err != nil || mouse.opened || mouse.clicks != 2 || staged.Input.PanelClose != cal.Input.PanelClose {
		t.Fatalf("staged=%+v open=%v clicks=%d err=%v grid=%+v button=%+v lines=%+v", staged.Input, mouse.opened, mouse.clicks, err, cal.Input.Grid, button, gridLines)
	}
}

func TestSeparateCaptureCalibrationAtDifferentScales(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_OVERLAP_IMAGE")
	if path == "" {
		t.Skip("saved diagnostic not supplied")
	}
	requireRapidOCR(t)
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	source, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	for _, scale := range []int{75, 150} {
		t.Run(fmt.Sprint(scale), func(t *testing.T) {
			opened := image.NewRGBA(image.Rect(0, 0, source.Bounds().Dx()*scale/100, source.Bounds().Dy()*scale/100))
			xdraw.NearestNeighbor.Scale(opened, opened.Bounds(), source, source.Bounds(), xdraw.Src, nil)
			closed := image.NewRGBA(opened.Bounds())
			draw.Draw(closed, closed.Bounds(), opened, image.Point{}, draw.Src)
			draw.Draw(closed, image.Rect(1120*scale/100, 477*scale/100, 1512*scale/100, 787*scale/100), image.Black, image.Point{}, draw.Src)
			// ============================================================================
			// ACT
			// ============================================================================
			grid, button, err := findSkillClosedGridRegion(closed, skillPoint{})
			if err != nil {
				t.Fatal(err)
			}
			gridImage, err := skillVerificationCrop(closed, skillPoint{}, grid)
			if err != nil {
				t.Fatal(err)
			}
			gridLines, err := autoSkillOCR(context.Background(), gridImage, skillPoint{grid.Left, grid.Top})
			if err != nil {
				t.Fatal(err)
			}
			panel, err := findSkillOpenPanelRegion(opened, skillPoint{}, grid, button)
			if err != nil {
				t.Fatal(err)
			}
			panelLines, err := autoSkillPanelOCR(context.Background(), opened, skillPoint{}, panel)
			if err != nil {
				t.Fatal(err)
			}
			window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, opened.Bounds().Dx(), opened.Bounds().Dy()}}
			cal, _, err := detectSkillCalibrationFromCaptures(context.Background(), closed, opened, window, &fakeSkillMouse{window: window}, gridLines, panelLines, true)
			if err != nil && err.Error() == "could not uniquely identify the extraction value" {
				all := append(append([]skillOCRLine{}, gridLines...), panelLines...)
				anchors, anchorErr := findSkillCalibrationAnchors(all)
				if anchorErr != nil {
					t.Fatal(anchorErr)
				}
				fallback, fallbackErr := tesseractSkillPanelLines(context.Background(), opened, skillPoint{}, anchors)
				if fallbackErr != nil {
					t.Fatal(fallbackErr)
				}
				panelLines = append(panelLines, fallback...)
				cal, _, err = detectSkillCalibrationFromCaptures(context.Background(), closed, opened, window, &fakeSkillMouse{window: window}, gridLines, panelLines, true)
			}
			// ============================================================================
			// ASSERT
			// ============================================================================
			if err != nil || cal.Input.Forbidden.contains(cal.Input.Increment) || cal.Input.PanelClose == (skillPoint{}) {
				t.Fatalf("calibration=%+v err=%v", cal.Input, err)
			}
			if err := quickVerifySkillCalibration(context.Background(), closed, window, cal, func(context.Context, image.Image) (int, error) { return 1, nil }); err != nil {
				t.Fatalf("closed calibration verification: %v", err)
			}
			height := cal.Maximum.Bottom - cal.Maximum.Top
			search := skillRect{max(cal.PanelTitle.Left, cal.Maximum.Left-6*height), max(cal.PanelTitle.Bottom, cal.Input.Increment.Y-2*height), min(window.Bounds.Right, cal.Maximum.Right+6*height), cal.Maximum.Bottom}
			increment, _, err := findCurrentSkillIncrement(opened, skillPoint{}, search, skillRect{search.Left, cal.Maximum.Top, search.Right, search.Bottom})
			if err != nil || increment != cal.Input.Increment {
				t.Fatalf("current increment=%+v calibrated=%+v err=%v", increment, cal.Input.Increment, err)
			}
			mouse := &twoStageTestMouse{fakeSkillMouse: &fakeSkillMouse{window: window}, button: button, closePoint: cal.Input.PanelClose}
			env := &fakeCaptureEnv{game: window, current: window}
			capture := func(skillRect) (image.Image, error) {
				if mouse.opened {
					return opened, nil
				}
				return closed, nil
			}
			staged, _, err := detectAutomaticSkillCalibrationTwoStage(context.Background(), closed, window, mouse, env, capture)
			if err != nil || mouse.opened || mouse.clicks != 2 || staged.Input.PanelClose != cal.Input.PanelClose {
				t.Fatalf("staged=%+v open=%v clicks=%d err=%v", staged.Input, mouse.opened, mouse.clicks, err)
			}
		})
	}
}

func TestScaledPanelDetectionRejectsObscuredBorder(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_OVERLAP_IMAGE")
	if path == "" {
		t.Skip("saved diagnostic not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	source, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	for _, scale := range []int{75, 100, 150} {
		img := image.NewRGBA(image.Rect(0, 0, source.Bounds().Dx()*scale/100, source.Bounds().Dy()*scale/100))
		xdraw.NearestNeighbor.Scale(img, img.Bounds(), source, source.Bounds(), xdraw.Src, nil)
		grid, button, err := findSkillClosedGridRegion(img, skillPoint{})
		if err != nil {
			t.Fatal(err)
		}
		draw.Draw(img, image.Rect(1485*scale/100, 475*scale/100, 1512*scale/100, 800*scale/100), image.Black, image.Point{}, draw.Src)
		// ============================================================================
		// ACT
		// ============================================================================
		_, err = findSkillOpenPanelRegion(img, skillPoint{}, grid, button)
		// ============================================================================
		// ASSERT
		// ============================================================================
		if err == nil {
			t.Fatalf("scale %d accepted an obscured panel", scale)
		}
	}
}

func TestSkillClippedPanelCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_CLIPPED_IMAGE")
	if path == "" {
		t.Skip("clipped capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	grid, panel, err := findSkillOCRRegions(img, skillPoint{})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if !grid.contains(skillPoint{1085, 786}) || !panel.contains(skillPoint{1450, 755}) || panel.Right < 1480 || panel.contains(skillPoint{1085, 786}) {
		t.Fatalf("incorrect regions: grid=%+v panel=%+v", grid, panel)
	}
}

func TestSkillClippedPanelFullDetection(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_CLIPPED_IMAGE")
	if path == "" {
		t.Skip("clipped capture not supplied")
	}
	requireRapidOCR(t)
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	report := &skillDiagnostic{}
	ctx := context.WithValue(context.Background(), skillDiagnosticKey{}, report)
	// ============================================================================
	// ACT
	// ============================================================================
	cal, _, err := detectAutomaticSkillCalibration(ctx, img, window, &fakeSkillMouse{window: window})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatalf("%v; OCR: %+v", err, report.Lines)
	}
	if !cal.Input.Forbidden.contains(skillPoint{1460, 755}) || cal.Input.Forbidden.contains(cal.Input.Increment) || cal.Input.Forbidden.contains(cal.Input.Extract) || cal.Input.Increment.X < 1270 || cal.Input.Increment.X > 1290 {
		t.Fatalf("incorrect controls: %+v", cal.Input)
	}
}

func TestSkillOCRRegionCoordinateMapping(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img := image.NewRGBA(image.Rect(0, 0, 500, 300))
	origin := skillPoint{100, 200}
	grid, panel := skillRect{110, 210, 390, 450}, skillRect{410, 250, 590, 490}
	packed, gridArea, panelArea, err := packSkillOCRRegions(img, origin, grid, panel)
	if err != nil {
		t.Fatal(err)
	}
	lines := []skillOCRLine{{text: "grid", bounds: skillRect{5, 6, 30, 18}}, {text: "panel", bounds: skillRect{7, panelArea.Top + 8, 40, panelArea.Top + 20}}}
	// ============================================================================
	// ACT
	// ============================================================================
	got, err := restoreSkillOCRCoordinates(lines, grid, panel, gridArea, panelArea)
	_, crossing := restoreSkillOCRCoordinates([]skillOCRLine{{text: "bad", bounds: skillRect{0, gridArea.Bottom - 1, 10, panelArea.Top + 1}}}, grid, panel, gridArea, panelArea)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || crossing == nil || packed.Bounds().Dx() != 280 || got[0].bounds != (skillRect{115, 216, 140, 228}) || got[1].bounds != (skillRect{417, 258, 450, 270}) {
		t.Fatalf("unexpected OCR mapping: %+v, error %v, crossing %v", got, err, crossing)
	}
}

func TestSkillLatestCaptureFullDetection(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_OVERLAP_IMAGE")
	if path == "" {
		t.Skip("saved diagnostic not supplied")
	}
	requireRapidOCR(t)
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	// ============================================================================
	// ACT
	// ============================================================================
	report := &skillDiagnostic{}
	ctx := context.WithValue(context.Background(), skillDiagnosticKey{}, report)
	cal, _, err := detectAutomaticSkillCalibration(ctx, img, window, &fakeSkillMouse{window: window})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatalf("%v; OCR lines: %+v", err, report.Lines)
	}
	if cal.Input.Increment.X < 1262 || cal.Input.Increment.X > 1277 || !cal.Maximum.contains(skillPoint{1269, 685}) || !cal.Input.Forbidden.contains(skillPoint{1440, 755}) || cal.Input.Forbidden.contains(cal.Input.Extract) {
		t.Fatalf("wrong controls: increment=%+v maximum=%+v forbidden=%+v extract=%+v", cal.Input.Increment, cal.Maximum, cal.Input.Forbidden, cal.Input.Extract)
	}
}

func TestSkillCalibrationSelectedNameCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	imagePath, jsonPath := os.Getenv("ENTROPIA_SKILL_SELECTED_IMAGE"), os.Getenv("ENTROPIA_SKILL_SELECTED_DIAGNOSTIC")
	if imagePath == "" || jsonPath == "" {
		t.Skip("saved diagnostic not supplied")
	}
	f, err := os.Open(imagePath)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(jsonPath)
	if err != nil {
		t.Fatal(err)
	}
	var diagnostic struct {
		OCRLines []struct {
			Text   string    `json:"text"`
			Bounds skillRect `json:"bounds"`
		} `json:"ocrLines"`
	}
	if err := json.Unmarshal(data, &diagnostic); err != nil {
		t.Fatal(err)
	}
	var lines []skillOCRLine
	for _, line := range diagnostic.OCRLines {
		lines = append(lines, skillOCRLine{text: line.Text, bounds: line.Bounds})
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	// ============================================================================
	// ACT
	// ============================================================================
	cal, _, err := detectSkillCalibrationFromLines(context.Background(), img, window, &fakeSkillMouse{window: window}, lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if !cal.SelectedName.contains(skillPoint{X: 100, Y: 645}) || cal.SelectedName.contains(skillPoint{X: 100, Y: 670}) {
		t.Fatalf("wrong selected name area: %+v", cal.SelectedName)
	}
	if cal.RowHeight < 50 || cal.RowHeight > 58 || cal.RowCount < 7 || cal.Points.Right >= cal.Scrollbar.Left || cal.Input.Forbidden.contains(cal.Input.Increment) {
		t.Fatalf("incorrect grid or controls: %+v", cal)
	}
	if disabledPath := os.Getenv("ENTROPIA_SKILL_DISABLED_IMAGE"); disabledPath != "" {
		f, err := os.Open(disabledPath)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		disabled, err := png.Decode(f)
		if err != nil {
			t.Fatal(err)
		}
		r := cal.ExtractButton
		crop := image.NewRGBA(image.Rect(0, 0, r.Right-r.Left, r.Bottom-r.Top))
		draw.Draw(crop, crop.Bounds(), disabled, image.Pt(r.Left, r.Top), draw.Src)
		enabled, err := classifySkillButton(crop, cal.EnabledButton)
		if err != nil || enabled {
			t.Fatalf("saved disabled button: enabled=%t err=%v", enabled, err)
		}
	}
}

func TestDetectSelectedSkillNameRejectsAmbiguousDetail(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	anchors := skillCalibrationAnchors{PanelTitle: skillRect{600, 400, 900, 420}}
	grid := skillGridDetection{Grid: skillRect{0, 0, 500, 500}, Name: skillRect{40, 100, 200, 120}}
	panel := skillPanelDetection{Extract: skillPoint{450, 600}}
	lines := []skillOCRLine{{text: "Select the amount of Agility skill", bounds: anchors.PanelTitle}, {text: "Agility", bounds: skillRect{50, 520, 100, 535}}}
	// ============================================================================
	// ACT
	// ============================================================================
	area, err := detectSelectedSkillName(lines, anchors, grid, panel)
	_, ambiguous := detectSelectedSkillName(append(lines, skillOCRLine{text: "Agility", bounds: skillRect{50, 550, 100, 565}}), anchors, grid, panel)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !area.contains(skillPoint{60, 525}) || ambiguous == nil {
		t.Fatalf("area=%+v err=%v ambiguous=%v", area, err, ambiguous)
	}
}

func TestFindSelectedSkillDetailFromClosedGrid(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	grid := skillGridDetection{Grid: skillRect{10, 100, 900, 600}, Name: skillRect{20, 120, 200, 140}}
	button := skillRect{850, 700, 870, 720}
	lines := []skillOCRLine{{"Aim", skillRect{40, 620, 80, 640}}, {"Agility", skillRect{40, 130, 100, 145}}}
	// ============================================================================
	// ACT
	// ============================================================================
	name, region, err := findSelectedSkillDetail(lines, grid, button)
	_, _, ambiguous := findSelectedSkillDetail(append(lines, skillOCRLine{"Agility", skillRect{40, 650, 100, 670}}), grid, button)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || name != "Aim" || !region.contains(skillPoint{50, 630}) || ambiguous == nil {
		t.Fatalf("name=%q region=%+v err=%v ambiguous=%v", name, region, err, ambiguous)
	}
}

func TestSkillOCRReportsMissingRapidRuntime(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	dir := t.TempDir()
	t.Setenv("ENTROPIA_RAPIDOCR_EXECUTABLE", filepath.Join(dir, "missing"))
	t.Setenv("ENTROPIA_RAPIDOCR_MODELS", dir)
	t.Setenv("TESSDATA_PREFIX", dir)
	// ============================================================================
	// ACT
	// ============================================================================
	_, err := autoSkillOCR(context.Background(), image.NewRGBA(image.Rect(0, 0, 100, 50)), skillPoint{})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || !strings.Contains(err.Error(), "RapidOCR") {
		t.Fatalf("expected a clear RapidOCR error: %v", err)
	}
}

func TestRapidPageRetryUsesOnlyTheHeaderArea(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	window := skillRect{0, 0, 1512, 846}
	header := skillRect{29, 160, 92, 173}
	points := skillRect{1045, 159, 1078, 174}
	// ============================================================================
	// ACT
	// ============================================================================
	region := rapidSkillPageRetryRegion(window, header, points)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !region.containsRect(skillRect{1032, 114, 1066, 127}) || region.Bottom > header.Top || !window.containsRect(region) {
		t.Fatalf("region=%+v", region)
	}
}

func requireRapidOCR(t *testing.T) {
	t.Helper()
	exe, models, err := rapidSkillPaths()
	if err != nil {
		t.Skip("RapidOCR unavailable")
	}
	if _, err := os.Stat(exe); err != nil {
		t.Skip("RapidOCR executable unavailable")
	}
	if _, err := os.Stat(filepath.Join(models, "ch_PP-OCRv4_rec_infer.onnx")); err != nil {
		t.Skip("RapidOCR models unavailable")
	}
}

func TestSkillPointsOCRReadsSmallOne(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	requireRapidOCR(t)
	f, err := os.Open(filepath.Join("testdata", "skill-points-one.png"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	text, err := recognizeSkillImage(context.Background(), img, true)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || text != "1" {
		t.Fatalf("small points OCR = %q, error %v", text, err)
	}
}

func TestSkillPointsOCRRejectsUncertainSavedDecimal(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	requireRapidOCR(t)
	f, err := os.Open(filepath.Join("testdata", "skill-points-agility.png"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	var readings []string
	for range 2 {
		value, err := recognizeSkillImage(context.Background(), img, true)
		if err != nil {
			t.Fatal(err)
		}
		readings = append(readings, value)
	}
	value, consensusErr := skillPointsConsensus(readings)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if consensusErr == nil && value != "95.19" {
		t.Fatalf("accepted incorrect value %q from %q", value, readings)
	}
}

func TestSkillOCRSmallReferenceHeader(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_SMALL_REFERENCE_IMAGE")
	if path == "" {
		t.Skip("small reference screenshot not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	report := &skillDiagnostic{}
	ctx := context.WithValue(context.Background(), skillDiagnosticKey{}, report)
	// ============================================================================
	// ACT
	// ============================================================================
	lines, err := autoSkillOCR(ctx, img, skillPoint{X: 135, Y: 20})
	match, matchErr := uniqueSkillOCRLine(lines, func(s string) bool { return s == "skill name" }, "skill name")
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || matchErr != nil || report.OCRScale != 2 || match.bounds.Left < 135 || match.bounds.Top < 20 {
		t.Fatalf("small header not detected in screen coordinates: %+v, %v, %v, scale %d", match, err, matchErr, report.OCRScale)
	}
}

func TestSkillAutomaticCalibrationReference(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_REFERENCE_IMAGE")
	if path == "" {
		t.Skip("reference game screenshot not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	b := img.Bounds()
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, b.Dx(), b.Dy()}}
	mouse := &fakeSkillMouse{window: window}
	// ============================================================================
	// ACT
	// ============================================================================
	cal, preview, err := detectAutomaticSkillCalibration(context.Background(), img, window, mouse)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if cal.RowCount < 1 || len(preview.Regions) != 12 || cal.Input.Forbidden.contains(cal.Input.Increment) || cal.Input.Forbidden.contains(cal.Input.Extract) {
		t.Fatalf("invalid detected calibration: %+v", cal)
	}
}

func TestSkillRapidSavedCaptureReads(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_RAPID_REFERENCE")
	if path == "" {
		t.Skip("RapidOCR saved capture not supplied")
	}
	requireRapidOCR(t)
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	cal, _, err := detectAutomaticSkillCalibration(context.Background(), img, window, &fakeSkillMouse{window: window})
	if err != nil {
		t.Fatal(err)
	}
	crop := func(r skillRect) image.Image {
		return img.(interface {
			SubImage(image.Rectangle) image.Image
		}).SubImage(image.Rect(r.Left, r.Top, r.Right, r.Bottom))
	}
	// ============================================================================
	// ACT
	// ============================================================================
	page, pageErr := readSkillPage(context.Background(), crop(cal.PageIndicator), func(ctx context.Context, input image.Image) (string, error) {
		return recognizeSkillImage(ctx, input, true)
	})
	maximum, maxErr := recognizeSkillImage(context.Background(), crop(cal.Maximum), true)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if pageErr != nil || page != 1 || maxErr != nil || maximum != "001" || cal.Input.Increment.X < 1269 || cal.Input.Increment.X > 1280 {
		t.Fatalf("page=%d %v maximum=%q %v increment=%+v", page, pageErr, maximum, maxErr, cal.Input.Increment)
	}
	for i, want := range []string{"1", "95.19", "5,957.51", "3,445.21", "2,236.04"} {
		value, err := recognizeSkillImage(context.Background(), crop(shiftSkillRect(cal.Points, i*cal.RowHeight)), true)
		if err != nil || value != want {
			t.Fatalf("row %d = %q, %v; want %q", i+1, value, err, want)
		}
	}
}

func TestCurrentIncrementOnSavedCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_CURRENT_IMAGE")
	if path == "" {
		t.Skip("saved capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(os.Getenv("ENTROPIA_SKILL_CURRENT_DIAGNOSTIC"))
	if err != nil {
		t.Fatal(err)
	}
	var diagnostic struct {
		OCRLines []struct {
			Text   string    `json:"text"`
			Bounds skillRect `json:"bounds"`
		} `json:"ocrLines"`
	}
	if err := json.Unmarshal(data, &diagnostic); err != nil {
		t.Fatal(err)
	}
	var lines []skillOCRLine
	for _, line := range diagnostic.OCRLines {
		lines = append(lines, skillOCRLine{text: line.Text, bounds: line.Bounds})
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	cal, _, err := detectSkillCalibrationFromLines(context.Background(), img, window, &fakeSkillMouse{window: window}, lines)
	if err != nil {
		t.Fatal(err)
	}
	height := cal.Maximum.Bottom - cal.Maximum.Top
	search := skillRect{max(cal.PanelTitle.Left, cal.Maximum.Left-6*height), max(cal.PanelTitle.Bottom, cal.Input.Increment.Y-2*height), min(window.Bounds.Right, cal.Maximum.Right+6*height), cal.Maximum.Bottom}
	// ============================================================================
	// ACT
	// ============================================================================
	point, _, err := findCurrentSkillIncrement(img, skillPoint{}, search, skillRect{search.Left, cal.Maximum.Top, search.Right, search.Bottom})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || point != cal.Input.Increment {
		t.Fatalf("point=%+v err=%v", point, err)
	}
}

func TestPointsHeaderSavedDiagnosticFullDetection(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	imagePath, diagnosticPath := os.Getenv("ENTROPIA_SKILL_POINTS_IMAGE"), os.Getenv("ENTROPIA_SKILL_POINTS_DIAGNOSTIC")
	if imagePath == "" || diagnosticPath == "" {
		t.Skip("saved capture not supplied")
	}
	f, err := os.Open(imagePath)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(diagnosticPath)
	if err != nil {
		t.Fatal(err)
	}
	var diagnostic struct {
		OCRLines []struct {
			Text   string    `json:"text"`
			Bounds skillRect `json:"bounds"`
		} `json:"ocrLines"`
	}
	if err := json.Unmarshal(data, &diagnostic); err != nil {
		t.Fatal(err)
	}
	var lines []skillOCRLine
	for _, line := range diagnostic.OCRLines {
		lines = append(lines, skillOCRLine{text: line.Text, bounds: line.Bounds})
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	// ============================================================================
	// ACT
	// ============================================================================
	cal, _, err := detectSkillCalibrationFromLines(context.Background(), img, window, &fakeSkillMouse{window: window}, lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || cal.RowCount < 2 || cal.Input.Forbidden.contains(cal.Input.Increment) || cal.Input.Forbidden.contains(cal.Input.Extract) {
		t.Fatalf("cal=%+v err=%v", cal, err)
	}
}

func TestSavedCaptureScrollbarIgnoresBackground(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	imagePath, diagnosticPath := os.Getenv("ENTROPIA_SKILL_SCROLL_IMAGE"), os.Getenv("ENTROPIA_SKILL_SCROLL_DIAGNOSTIC")
	if imagePath == "" || diagnosticPath == "" {
		t.Skip("saved capture not supplied")
	}
	f, err := os.Open(imagePath)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(diagnosticPath)
	if err != nil {
		t.Fatal(err)
	}
	var diagnostic struct {
		OCRLines []struct {
			Text   string    `json:"text"`
			Bounds skillRect `json:"bounds"`
		} `json:"ocrLines"`
	}
	if err := json.Unmarshal(data, &diagnostic); err != nil {
		t.Fatal(err)
	}
	var lines []skillOCRLine
	for _, line := range diagnostic.OCRLines {
		lines = append(lines, skillOCRLine{text: line.Text, bounds: line.Bounds})
	}
	anchors, err := findSkillCalibrationAnchors(lines)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	grid, err := detectSkillGrid(img, skillPoint{}, lines, anchors)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || anchors.ScrollbarSearchRight == 0 || anchors.ScrollbarSearchRight > 1119 || grid.Scrollbar.Left != 1100 || grid.Scrollbar.Right > 1113 {
		t.Fatalf("grid=%+v err=%v", grid, err)
	}
}

func TestSavedCalibrationVerificationRejectsChangedControls(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img := image.NewRGBA(image.Rect(0, 0, 100, 100))
	for y := 10; y < 20; y++ {
		for x := 10; x < 30; x++ {
			img.Set(x, y, color.White)
		}
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, 100, 100}}
	patch := skillVerificationPatch{Name: "header", Region: skillRect{10, 10, 30, 20}}
	patch.Pixels, _ = sampleSkillVerificationPatch(img, skillPoint{}, patch.Region)
	cal := skillVisionCalibration{Input: skillInputCalibration{Window: window}, Verification: []skillVerificationPatch{patch}}
	current := window
	current.ID = 2
	// ============================================================================
	// ACT
	// ============================================================================
	validErr := compareSkillVerification(img, current, cal)
	changed := image.NewRGBA(img.Bounds())
	changedErr := compareSkillVerification(changed, current, cal)
	current.Bounds.Right++
	movedErr := compareSkillVerification(img, current, cal)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if validErr != nil || changedErr == nil || movedErr == nil {
		t.Fatalf("valid=%v changed=%v moved=%v", validErr, changedErr, movedErr)
	}
}

func TestSavedCaptureQuickVerification(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	imagePath, diagnosticPath := os.Getenv("ENTROPIA_SKILL_VERIFY_IMAGE"), os.Getenv("ENTROPIA_SKILL_VERIFY_DIAGNOSTIC")
	if imagePath == "" || diagnosticPath == "" {
		t.Skip("saved capture not supplied")
	}
	f, err := os.Open(imagePath)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(diagnosticPath)
	if err != nil {
		t.Fatal(err)
	}
	var diagnostic struct {
		OCRLines []struct {
			Text   string    `json:"text"`
			Bounds skillRect `json:"bounds"`
		} `json:"ocrLines"`
	}
	if err := json.Unmarshal(data, &diagnostic); err != nil {
		t.Fatal(err)
	}
	var lines []skillOCRLine
	for _, line := range diagnostic.OCRLines {
		lines = append(lines, skillOCRLine{text: line.Text, bounds: line.Bounds})
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	cal, _, err := detectSkillCalibrationFromLines(context.Background(), img, window, &fakeSkillMouse{window: window}, lines)
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(cal)
	if err != nil {
		t.Fatal(err)
	}
	var restored skillVisionCalibration
	if err := json.Unmarshal(encoded, &restored); err != nil {
		t.Fatal(err)
	}
	current := window
	current.ID = 2
	// ============================================================================
	// ACT
	// ============================================================================
	valid := quickVerifySkillCalibration(context.Background(), img, current, restored, func(context.Context, image.Image) (int, error) { return 1, nil })
	wrongPage := quickVerifySkillCalibration(context.Background(), img, current, restored, func(context.Context, image.Image) (int, error) { return 2, nil })
	env := &fakeCaptureEnv{game: current, current: current}
	guarded := verifySkillBeforeScan(context.Background(), env, current, cal, nil, func(skillRect) (image.Image, error) { return img, nil }, func(context.Context, image.Image) (int, error) { return 2, nil })
	// ============================================================================
	// ASSERT
	// ============================================================================
	if valid != nil || wrongPage == nil || guarded == nil {
		t.Fatalf("valid=%v wrongPage=%v guarded=%v", valid, wrongPage, guarded)
	}
}

func TestSavedDetectionUsesCroppedExtractionFallback(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	imagePath, diagnosticPath := os.Getenv("ENTROPIA_SKILL_PANEL_IMAGE"), os.Getenv("ENTROPIA_SKILL_PANEL_DIAGNOSTIC")
	if imagePath == "" || diagnosticPath == "" {
		t.Skip("saved capture not supplied")
	}
	f, err := os.Open(imagePath)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(diagnosticPath)
	if err != nil {
		t.Fatal(err)
	}
	var diagnostic struct {
		OCRLines []struct {
			Text   string    `json:"text"`
			Bounds skillRect `json:"bounds"`
		} `json:"ocrLines"`
	}
	if err := json.Unmarshal(data, &diagnostic); err != nil {
		t.Fatal(err)
	}
	var lines []skillOCRLine
	for _, line := range diagnostic.OCRLines {
		lines = append(lines, skillOCRLine{text: line.Text, bounds: line.Bounds})
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	// ============================================================================
	// ACT
	// ============================================================================
	calls := 0
	cal, _, err := detectSkillCalibrationWithPanelFallback(context.Background(), img, window, &fakeSkillMouse{window: window}, lines, func(ctx context.Context, img image.Image, origin skillPoint, anchors skillCalibrationAnchors) ([]skillOCRLine, error) {
		calls++
		return tesseractSkillPanelLines(ctx, img, origin, anchors)
	})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || calls != 1 || cal.RowCount < 2 || !cal.Maximum.contains(skillPoint{1295, 685}) || cal.Input.Increment.X < 1288 || cal.Input.Increment.X > 1301 || cal.Input.Forbidden.contains(cal.Input.Increment) {
		t.Fatalf("cal=%+v err=%v fallbackCalls=%d", cal, err, calls)
	}
}

func TestSkillCalibrationPreviewScalesPhysicalCoordinates(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img := image.NewRGBA(image.Rect(0, 0, 2400, 1200))
	region := skillPreviewRegion{Label: "Grid", Left: 200, Top: 100, Right: 600, Bottom: 500}
	// ============================================================================
	// ACT
	// ============================================================================
	preview, err := makeSkillCalibrationPreview(img, skillPoint{100, 50}, []skillPreviewRegion{region})
	_, outside := makeSkillCalibrationPreview(img, skillPoint{100, 50}, []skillPreviewRegion{{Label: "bad", Left: 1, Top: 1, Right: 2, Bottom: 2}})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || preview.Width != 1200 || preview.Height != 600 || !strings.HasPrefix(preview.Image, "data:image/png;base64,") {
		t.Fatalf("invalid preview: %+v, %v", preview, err)
	}
	if preview.Regions[0] != (skillPreviewRegion{Label: "Grid", Left: 50, Top: 25, Right: 250, Bottom: 225}) {
		t.Fatalf("invalid region: %+v", preview.Regions[0])
	}
	if outside == nil {
		t.Fatal("out of bounds region accepted")
	}
}

func TestSkillCalibrationSavedWindowsCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path, ocrPath := os.Getenv("ENTROPIA_SKILL_REFERENCE_IMAGE"), os.Getenv("ENTROPIA_SKILL_OCR_REFERENCE")
	if path == "" || ocrPath == "" {
		t.Skip("saved screenshot and OCR not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	tsv, err := os.ReadFile(ocrPath)
	if err != nil {
		t.Fatal(err)
	}
	lines, err := parseSkillOCRLines(string(tsv), skillPoint{})
	if err != nil {
		t.Fatal(err)
	}
	for i := range lines {
		r := &lines[i].bounds
		*r = skillRect{r.Left / 2, r.Top / 2, (r.Right + 1) / 2, (r.Bottom + 1) / 2}
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	// ============================================================================
	// ACT
	// ============================================================================
	cal, preview, err := detectSkillCalibrationFromLines(context.Background(), img, window, &fakeSkillMouse{window: window}, lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if !cal.Name.contains(skillPoint{X: 90, Y: 210}) || !shiftSkillRect(cal.Name, cal.RowHeight).contains(skillPoint{X: 90, Y: 264}) {
		t.Fatalf("missing first row or Agility: %+v", cal)
	}
	if cal.RowCount < 7 || len(preview.Regions) != 12 || cal.Input.Forbidden.contains(cal.Input.Increment) || cal.Input.Forbidden.contains(cal.Input.Extract) {
		t.Fatalf("invalid calibration: %+v", cal)
	}
	annotated, err := annotateSkillDetection(preview)
	if err != nil || annotated.Bounds().Dx() != preview.Width || annotated.Bounds().Dy() != preview.Height {
		t.Fatalf("annotated reference image: %v", err)
	}
	region := preview.Regions[0]
	red, green, _, _ := annotated.At(region.Left, region.Top).RGBA()
	if red < 0x8000 || green < 0x8000 {
		t.Fatal("annotated reference image is missing the grid outline")
	}

	anchors, err := findSkillCalibrationAnchors(lines)
	if err != nil {
		t.Fatal(err)
	}
	if err := verifySkillCalibration(img, skillPoint{}, lines, anchors, cal); err != nil {
		t.Fatalf("reference verification: %v", err)
	}
	unsafe := cal
	unsafe.Input.Increment = skillPoint{X: cal.Input.Forbidden.Left, Y: cal.Input.Forbidden.Top}
	if err := verifySkillCalibration(img, skillPoint{}, lines, anchors, unsafe); err == nil {
		t.Fatal("unsafe target passed independent verification")
	}
	wrong := cal
	wrong.Input.Extract = skillPoint{X: cal.Input.Extract.X - 100, Y: cal.Input.Extract.Y}
	if err := verifySkillCalibration(img, skillPoint{}, lines, anchors, wrong); err == nil {
		t.Fatal("wrong extraction target passed independent verification")
	}
	missingRows := cal
	missingRows.RowHeight *= 2
	if err := verifySkillCalibration(img, skillPoint{}, lines, anchors, missingRows); err == nil {
		t.Fatal("misaligned rows passed independent verification")
	}

	crop := image.NewRGBA(image.Rect(0, 0, cal.Name.Right-cal.Name.Left, cal.Name.Bottom-cal.Name.Top))
	for y := 0; y < crop.Bounds().Dy(); y++ {
		for x := 0; x < crop.Bounds().Dx(); x++ {
			crop.Set(x, y, img.At(cal.Name.Left+x, cal.Name.Top+y))
		}
	}
	if !skillNameAreaIsBlank(crop) {
		count := 0
		for y := 0; y < crop.Bounds().Dy(); y++ {
			for x := 0; x < crop.Bounds().Dx(); x++ {
				r, g, b, _ := crop.At(x, y).RGBA()
				if r > 0x4000 || g > 0x4000 || b > 0x4000 {
					if count < 8 {
						t.Logf("pixel %d,%d = %d,%d,%d", x, y, r>>8, g>>8, b>>8)
					}
					count++
				}
			}
		}
		t.Fatalf("saved name area not blank: %d bright pixels crop %+v", count, cal.Name)
	}
}

func TestSkillCalibrationObservedHeaderCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path, ocrPath := os.Getenv("ENTROPIA_SKILL_OBSERVED_IMAGE"), os.Getenv("ENTROPIA_SKILL_OBSERVED_OCR")
	if path == "" || ocrPath == "" {
		t.Skip("observed capture and OCR not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	tsv, err := os.ReadFile(ocrPath)
	if err != nil {
		t.Fatal(err)
	}
	lines, err := parseSkillOCRLines(string(tsv), skillPoint{})
	if err != nil {
		t.Fatal(err)
	}
	for i := range lines {
		r := &lines[i].bounds
		*r = skillRect{r.Left / 2, r.Top / 2, (r.Right + 1) / 2, (r.Bottom + 1) / 2}
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, img.Bounds().Dx(), img.Bounds().Dy()}}
	// ============================================================================
	// ACT
	// ============================================================================
	cal, preview, err := detectSkillCalibrationFromLines(context.Background(), img, window, &fakeSkillMouse{window: window}, lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if !cal.Name.contains(skillPoint{X: 90, Y: 227}) || !shiftSkillRect(cal.Name, cal.RowHeight).contains(skillPoint{X: 90, Y: 281}) || cal.RowCount < 5 || len(preview.Regions) != 12 || cal.Input.Forbidden.contains(cal.Input.Increment) || cal.Input.Forbidden.contains(cal.Input.Extract) {
		t.Fatalf("invalid observed capture calibration: %+v", cal)
	}
	anchors, err := findSkillCalibrationAnchors(lines)
	if err != nil {
		t.Fatal(err)
	}
	if err := verifySkillCalibration(img, skillPoint{}, lines, anchors, cal); err != nil {
		t.Fatalf("observed capture verification: %v", err)
	}
}

func TestPageIndicatorSavedCrop(t *testing.T) {
	// ARRANGE
	path := os.Getenv("ENTROPIA_SKILL_PAGE_CROP")
	if path == "" {
		t.Skip("saved page crop not supplied")
	}
	file, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	img, err := png.Decode(file)
	if err != nil {
		t.Fatal(err)
	}
	// ACT
	page, err := readSkillPage(context.Background(), img, func(ctx context.Context, input image.Image) (string, error) {
		return recognizeSkillImage(ctx, input, true)
	})
	// ASSERT
	if err != nil || page != 1 {
		t.Fatalf("page=%d error=%v", page, err)
	}
}

func TestClosedGridFaintBorderCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_FAINT_BORDER_IMAGE")
	if path == "" {
		t.Skip("diagnostic capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	grid, button, err := findSkillClosedGridRegion(img, skillPoint{})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if !grid.containsRect(button) || !grid.contains(skillPoint{20, 30}) || !grid.contains(skillPoint{900, 550}) || grid.Right > 960 || grid.Bottom > 590 {
		t.Fatalf("unexpected grid %+v or button %+v", grid, button)
	}
	obscured := image.NewRGBA(img.Bounds())
	draw.Draw(obscured, img.Bounds(), img, img.Bounds().Min, draw.Src)
	draw.Draw(obscured, image.Rect(0, 550, 960, 590), image.NewUniform(color.Black), image.Point{}, draw.Src)
	if _, _, err := findSkillClosedGridRegion(obscured, skillPoint{}); err == nil {
		t.Fatal("accepted an obscured bottom boundary")
	}
}

func TestClosedGridIncludesNamesInLatestCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_LATEST_GRID_IMAGE")
	if path == "" {
		t.Skip("diagnostic capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	grid, _, err := findSkillClosedGridRegion(img, skillPoint{})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !grid.contains(skillPoint{30, 165}) || !grid.contains(skillPoint{1000, 210}) {
		t.Fatalf("grid excludes visible names or points: %+v, %v", grid, err)
	}
}

func TestOpenPanelInLatestCapture(t *testing.T) {
	// ARRANGE
	gridPath, panelPath := os.Getenv("ENTROPIA_SKILL_OPEN_GRID"), os.Getenv("ENTROPIA_SKILL_OPEN_PANEL")
	if gridPath == "" || panelPath == "" {
		t.Skip("diagnostic captures not supplied")
	}
	read := func(path string) image.Image {
		f, err := os.Open(path)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		img, err := png.Decode(f)
		if err != nil {
			t.Fatal(err)
		}
		return img
	}
	closed, opened := read(gridPath), read(panelPath)
	grid, button, err := findSkillClosedGridRegion(closed, skillPoint{})
	if err != nil {
		t.Fatal(err)
	}
	// ACT
	panel, err := findSkillOpenPanelRegion(opened, skillPoint{}, grid, button)
	// ASSERT
	if err != nil || !panel.contains(skillPoint{1103, 382}) || !panel.contains(skillPoint{1060, 631}) {
		t.Fatalf("panel=%+v err=%v", panel, err)
	}
}

func TestRecoverySkillPanelCloseRequiresMatchingEvidence(t *testing.T) {
	// ARRANGE
	window := skillWindow{ID: 1, Bounds: skillRect{0, 0, 1512, 846}, Title: "Entropia"}
	cal := skillVisionCalibration{Input: skillInputCalibration{Window: window, Forbidden: skillRect{739, 597, 1124, 661}, PanelClose: skillPoint{1103, 383}}, PanelTitle: skillRect{747, 415, 1112, 436}, PanelClosed: skillVerificationPatch{Region: skillRect{1059, 413, 1070, 424}}}
	lines := []skillOCRLine{{text: "EXTRACT SKILL", bounds: skillRect{800, 376, 920, 390}}, {text: "X", bounds: skillRect{1097, 376, 1110, 390}}, {text: "Select the amount of Marksmanship skill", bounds: skillRect{750, 418, 1108, 433}}, {text: "CONFIRM", bounds: skillRect{1035, 625, 1100, 639}}}
	// ACT
	point, err := recoverySkillPanelClose(cal, window, lines)
	cal.Input.PanelClose.X -= 30
	_, unsafeErr := recoverySkillPanelClose(cal, window, lines)
	// ASSERT
	if err != nil || point != (skillPoint{1103, 383}) || unsafeErr == nil {
		t.Fatalf("point=%+v error=%v unsafe=%v", point, err, unsafeErr)
	}
}

func TestClosedGridRetryCaptureGeometry(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	before, after := os.Getenv("ENTROPIA_SKILL_RETRY_BEFORE"), os.Getenv("ENTROPIA_SKILL_RETRY_AFTER")
	if before == "" || after == "" {
		t.Skip("retry captures not supplied")
	}
	read := func(path string) image.Image {
		f, e := os.Open(path)
		if e != nil {
			t.Fatal(e)
		}
		defer f.Close()
		img, e := png.Decode(f)
		if e != nil {
			t.Fatal(e)
		}
		return img
	}
	a, b := read(before), read(after)
	// ============================================================================
	// ACT
	// ============================================================================
	first, firstButton, firstErr := findSkillClosedGridRegion(a, skillPoint{})
	second, secondButton, secondErr := findSkillClosedGridRegion(b, skillPoint{})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if firstErr != nil || secondErr != nil || !skillRectsNear(first, second, 4) || firstButton != secondButton || skillRectsNear(first, skillRect{first.Left + 5, first.Top, first.Right, first.Bottom}, 4) {
		t.Fatalf("before=%+v %+v %v after=%+v %+v %v", first, firstButton, firstErr, second, secondButton, secondErr)
	}
}

func TestPanelReadsSeparatedDigitsInLatestCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	panelPath, gridPath, jsonPath := os.Getenv("ENTROPIA_SKILL_PANEL_IMAGE"), os.Getenv("ENTROPIA_SKILL_GRID_IMAGE"), os.Getenv("ENTROPIA_SKILL_PANEL_DIAGNOSTIC")
	if panelPath == "" || gridPath == "" || jsonPath == "" {
		t.Skip("diagnostic captures not supplied")
	}
	read := func(path string) image.Image {
		f, e := os.Open(path)
		if e != nil {
			t.Fatal(e)
		}
		defer f.Close()
		img, e := png.Decode(f)
		if e != nil {
			t.Fatal(e)
		}
		return img
	}
	panel, grid := read(panelPath), read(gridPath)
	data, err := os.ReadFile(jsonPath)
	if err != nil {
		t.Fatal(err)
	}
	var report struct {
		Lines []struct {
			Text   string    `json:"text"`
			Bounds skillRect `json:"bounds"`
		} `json:"ocrLines"`
	}
	if err := json.Unmarshal(data, &report); err != nil {
		t.Fatal(err)
	}
	var lines []skillOCRLine
	for _, line := range report.Lines {
		lines = append(lines, skillOCRLine{text: line.Text, bounds: line.Bounds})
	}
	anchors, err := findSkillCalibrationAnchors(lines)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	got, err := detectSkillPanelCaptures(panel, grid, skillPoint{}, lines, anchors, true)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || got.Increment.X < 910 || got.Increment.X > 925 {
		t.Fatalf("panel=%+v err=%v", got, err)
	}
	visual, err := skillPanelVisualValues(panel, skillPoint{}, anchors, skillRect{0, 0, panel.Bounds().Dx(), panel.Bounds().Dy()})
	if err != nil || len(visual) != 1 {
		t.Fatalf("visual control: %+v %v", visual, err)
	}
	duplicate := image.NewRGBA(panel.Bounds())
	draw.Draw(duplicate, duplicate.Bounds(), panel, panel.Bounds().Min, draw.Src)
	draw.Draw(duplicate, image.Rect(1010, 530, 1066, 593), panel, image.Pt(900, 530), draw.Src)
	if _, err := skillPanelVisualValues(duplicate, skillPoint{}, anchors, skillRect{0, 0, panel.Bounds().Dx(), panel.Bounds().Dy()}); err == nil {
		t.Fatal("accepted multiple possible value controls")
	}
	window := skillWindow{ID: 1, Title: "Entropia Universe", Bounds: skillRect{0, 0, grid.Bounds().Dx(), grid.Bounds().Dy()}}
	split := -1
	for i, line := range lines {
		if line.text == "X" && line.bounds.Left > 1050 && line.bounds.Top > 300 {
			split = i
			break
		}
	}
	if split < 0 {
		t.Fatal("panel OCR is missing")
	}
	cal, _, err := detectSkillCalibrationFromCaptures(context.Background(), grid, panel, window, &fakeSkillMouse{window: window}, lines[:split], lines[split:], true)
	if err != nil {
		t.Fatalf("full calibration: %v", err)
	}
	changed := image.NewRGBA(grid.Bounds())
	draw.Draw(changed, changed.Bounds(), grid, grid.Bounds().Min, draw.Src)
	draw.Draw(changed, image.Rect(1070, 350, 1200, 420), image.White, image.Point{}, draw.Src)
	closed, closedErr := skillVerificationPatchMatches(changed, skillPoint{}, cal.PanelClosed)
	opened, openErr := skillVerificationPatchMatches(panel, skillPoint{}, cal.PanelClosed)
	if closedErr != nil || openErr != nil || !closed || opened {
		t.Fatalf("panel state validation: closed=%v open=%v, %v %v, patch=%+v", closed, opened, closedErr, openErr, cal.PanelClosed.Region)
	}
}

func TestClosedGridDisabledExtractionCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_DISABLED_IMAGE")
	if path == "" {
		t.Skip("disabled extraction capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	grid, button, err := findSkillClosedGridRegion(img, skillPoint{})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if !grid.containsRect(button) || !button.contains(skillPoint{938, 537}) {
		t.Fatalf("grid=%+v button=%+v", grid, button)
	}
}

func TestDetectionSelectsOnlyRecognizedRowsWithPoints(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	grid := skillGridDetection{Grid: skillRect{10, 100, 600, 400}, Name: skillRect{30, 110, 200, 135}, Points: skillRect{500, 110, 590, 135}, RowHeight: 50, RowCount: 5}
	lines := []skillOCRLine{{"Agility", skillRect{35, 160, 90, 175}}, {"95.19", skillRect{525, 160, 570, 175}}, {"Aim", skillRect{35, 210, 65, 225}}, {"5,957.51", skillRect{510, 210, 580, 225}}, {"fake", skillRect{35, 260, 70, 275}}}
	// ============================================================================
	// ACT
	// ============================================================================
	rows := detectionCandidateRows(grid, lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if len(rows) != 2 || rows[0].name != "Agility" || rows[1].name != "Aim" || !grid.Grid.contains(rows[1].point) {
		t.Fatalf("unexpected rows: %+v", rows)
	}
}

func TestDisabledCaptureFindsCandidateRows(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_DISABLED_IMAGE")
	if path == "" || os.Getenv("ENTROPIA_RAPIDOCR_EXECUTABLE") == "" {
		t.Skip("diagnostic capture or OCR unavailable")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	region, _, err := findSkillClosedGridRegion(img, skillPoint{})
	if err != nil {
		t.Fatal(err)
	}
	crop, err := skillVerificationCrop(img, skillPoint{}, region)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	lines, err := autoSkillOCR(context.Background(), crop, skillPoint{region.Left, region.Top})
	if err != nil {
		t.Fatal(err)
	}
	anchors, err := findSkillGridAnchors(lines)
	if err != nil {
		t.Fatal(err)
	}
	grid, err := detectSkillGrid(img, skillPoint{}, lines, anchors)
	if err != nil {
		t.Fatal(err)
	}
	rows := detectionCandidateRows(grid, lines)
	// ============================================================================
	// ASSERT
	// ============================================================================
	found := false
	for _, row := range rows {
		if row.name == "Aim" {
			found = true
		}
	}
	if !found {
		t.Fatalf("Aim missing from candidates: %+v", rows)
	}
}

func TestPanelBorderExtendsIntoBackgroundOnSavedCapture(t *testing.T) {
	// ARRANGE
	path := os.Getenv("ENTROPIA_SKILL_EXTENDED_EDGE_CAPTURE")
	if path == "" {
		t.Skip("extended edge capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	grid, button, target := skillRect{0, 4, 1358, 772}, skillRect{1307, 693, 1333, 717}, skillPoint{1270, 650}
	// ACT
	panel, err := findSkillPanelRegionWithFaintFallback(img, skillPoint{}, grid, button, &target)
	// ASSERT
	if err != nil || panel.Left < 1030 || panel.Left > 1045 || panel.Right < 1525 || panel.Right > 1540 || panel.Top < 425 || panel.Top > 445 || panel.Bottom < 785 || panel.Bottom > 805 {
		t.Fatalf("panel=%+v err=%v", panel, err)
	}
}

func TestAmbiguousPanelCaptureCanBeSafelyVerified(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_LATEST_PANEL_CAPTURE")
	if path == "" {
		t.Skip("latest panel capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	window := skillRect{0, 0, 1920, 1017}
	grid, anchor := skillRect{0, 0, 1292, 730}, skillRect{1243, 658, 1267, 680}
	point := skillPoint{1222, 668}
	forbidden := skillRect{995, 731, 1478, 815}
	crop := skillRect{857, 348, 1653, 902}
	_, borderErr := findSkillPanelRegionWithFaintFallback(img, skillPoint{}, grid, anchor, &point)
	service := newSkillService()
	service.genericOCR = func(ctx context.Context, img image.Image, origin skillPoint) ([]skillOCRLine, error) {
		return genericSkillOCRForEngine(ctx, img, origin, "tesseract")
	}
	panelCrop, err := skillVerificationCrop(img, skillPoint{}, crop)
	if err != nil {
		t.Fatal(err)
	}
	patch := skillRect{1220, 666, 1225, 671}
	proof, err := sampleSkillVerificationPatch(img, skillPoint{}, patch)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	eligible := primitiveCanVerifyAmbiguousPanel(window, grid, anchor, forbidden, crop, borderErr)
	lines, _, ocrErr := service.readPanelSafetyText(context.Background(), panelCrop, skillPoint{crop.Left, crop.Top}, forbidden)
	check := verifyPrimitiveTarget(img, skillWindow{Bounds: window}, point, patch, proof, forbidden, lines, true)
	unsafe := verifyPrimitiveTarget(img, skillWindow{Bounds: window}, point, patch, proof, skillRect{1360, 760, 1440, 780}, lines, true)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !eligible || ocrErr != nil || check != nil || unsafe == nil {
		t.Fatalf("eligible=%v border=%v OCR=%v check=%v unsafe=%v lines=%+v", eligible, borderErr, ocrErr, check, unsafe, lines)
	}
}

func TestRecoveryLabelsOnSavedPanelCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_RECOVERY_CAPTURE")
	if path == "" {
		t.Skip("recovery capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	anchor := skillRect{1430, 477, 1454, 500}
	region := skillRect{max(0, anchor.Left-24*(anchor.Right-anchor.Left)), max(0, anchor.Top-4*(anchor.Bottom-anchor.Top)), min(1920, anchor.Right+4*(anchor.Right-anchor.Left)), min(1017, anchor.Bottom+20*(anchor.Bottom-anchor.Top))}
	crop, err := skillVerificationCrop(img, skillPoint{}, region)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	lines, err := genericSkillOCRForEngine(context.Background(), crop, skillPoint{region.Left, region.Top}, "tesseract")
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	heading, confirm, err := findSkillPanelLabels(lines)
	if err != nil {
		t.Fatalf("labels=%+v error=%v", lines, err)
	}
	protected, err := skillPanelProtection(img, skillPoint{}, heading.bounds, confirm.bounds)
	if err != nil || protected.contains(skillPanelCenter(anchor)) {
		t.Fatalf("protected=%+v error=%v", protected, err)
	}
	t.Logf("region=%+v heading=%+v confirm=%+v protected=%+v", region, heading.bounds, confirm.bounds, protected)
}

func TestRecoveryCandidateCountOnSavedCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	path := os.Getenv("ENTROPIA_SKILL_RECOVERY_CAPTURE")
	if path == "" {
		t.Skip("recovery capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	window := skillRect{0, 0, 1920, 1017}
	// ============================================================================
	// ACT
	// ============================================================================
	components, err := skillPanelComponents(img, skillPoint{}, window, func(r, g, b uint32) bool { return r >= 90*257 && g >= 90*257 && b >= 90*257 })
	if err != nil {
		t.Fatal(err)
	}
	count, closeMatches := 0, 0
	for _, c := range components {
		b, n := c.box, c.pixels
		w, h := b.Right-b.Left, b.Bottom-b.Top
		if b.Left >= 640 && w >= 6 && w <= 14 && h >= 8 && h <= 17 && w*2 >= h && w <= h+2 && n >= 20 && n*4 >= w*h && n*4 <= 3*w*h {
			count++
			if b.Left >= 1430 && b.Right <= 1455 && b.Top >= 475 && b.Bottom <= 500 {
				closeMatches++
			}
		}
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if closeMatches != 1 {
		t.Fatalf("candidates=%d close=%d", count, closeMatches)
	}
	t.Logf("candidates=%d close=%d", count, closeMatches)
}

func TestRecoveryCrossFilterOnSavedCapture(t *testing.T) {
	path := os.Getenv("ENTROPIA_SKILL_RECOVERY_CAPTURE")
	if path == "" {
		t.Skip("capture not supplied")
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	components, err := skillPanelComponents(img, skillPoint{}, skillRect{0, 0, 1920, 1017}, func(r, g, b uint32) bool { return r >= 90*257 && g >= 90*257 && b >= 90*257 })
	if err != nil {
		t.Fatal(err)
	}
	total, matched, actual := 0, 0, 0
	for _, c := range components {
		b, n := c.box, c.pixels
		w, h := b.Right-b.Left, b.Bottom-b.Top
		if !(b.Left >= 640 && w >= 6 && w <= 14 && h >= 8 && h <= 17 && w*2 >= h && w <= h+2 && n >= 20 && n*4 >= w*h && n*4 <= 3*w*h) {
			continue
		}
		total++
		var grid [9]int
		for y := b.Top; y < b.Bottom; y++ {
			for x := b.Left; x < b.Right; x++ {
				r, g, bl, _ := img.At(x, y).RGBA()
				if r >= 90*257 && g >= 90*257 && bl >= 90*257 {
					grid[((y-b.Top)*3/h)*3+(x-b.Left)*3/w]++
				}
			}
		}
		if grid[0] > 0 && grid[2] > 0 && grid[4] > 0 && grid[6] > 0 && grid[8] > 0 && grid[4] >= 2*(grid[3]+grid[5]+1) {
			if b.Left >= 1430 && b.Right <= 1455 && b.Top >= 475 && b.Bottom <= 500 {
				t.Logf("cross=%v bbox=%+v", grid, b)
			}
			matched++
			if b.Left >= 1430 && b.Right <= 1455 && b.Top >= 475 && b.Bottom <= 500 {
				actual++
			}
		}
	}
	if actual != 1 {
		t.Fatalf("total=%d matched=%d actual=%d", total, matched, actual)
	}
	t.Logf("total=%d matched=%d actual=%d", total, matched, actual)
}

func TestGridRectanglePreservesNegativeScreenCoordinates(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img := image.NewRGBA(image.Rect(0, 0, 220, 200))
	draw.Draw(img, image.Rect(0, 20, 180, 170), &image.Uniform{C: color.RGBA{R: 50, G: 50, B: 50, A: 255}}, image.Point{}, draw.Src)
	button := skillRect{160, 140, 170, 150}
	baseline, _, baselineErr := findSkillGridForButton(img, skillPoint{}, button)
	origins := []skillPoint{{-1920, 200}, {100, -1080}, {-1920, -1080}}
	// ============================================================================
	// ACT
	// ============================================================================
	for _, origin := range origins {
		actual, _, err := findSkillGridForButton(img, origin, translateSkillRect(button, origin.X, origin.Y))
		// ============================================================================
		// ASSERT
		// ============================================================================
		expected := translateSkillRect(baseline, origin.X, origin.Y)
		if baselineErr != nil || err != nil || actual != expected {
			t.Fatalf("origin=%+v baseline=%+v %v expected=%+v actual=%+v %v", origin, baseline, baselineErr, expected, actual, err)
		}
	}
}

func TestTitleAnchoredGridIgnoresHighlightedRowAndPreservesOrigins(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img := image.NewRGBA(image.Rect(0, 0, 220, 200))
	draw.Draw(img, image.Rect(0, 20, 180, 170), &image.Uniform{C: color.RGBA{R: 50, G: 50, B: 50, A: 255}}, image.Point{}, draw.Src)
	draw.Draw(img, image.Rect(0, 90, 180, 93), &image.Uniform{C: color.RGBA{G: 255, A: 255}}, image.Point{}, draw.Src)
	anchor := skillRect{160, 30, 170, 42}
	origins := []skillPoint{{0, 0}, {-1920, 200}, {100, -1080}, {-1920, -1080}}
	// ============================================================================
	// ACT & ASSERT
	// ============================================================================
	for _, origin := range origins {
		actual, err := findSkillGridForTitle(img, origin, translateSkillRect(anchor, origin.X, origin.Y))
		expected := translateSkillRect(skillRect{0, 20, 180, 170}, origin.X, origin.Y)
		if err != nil || !skillRectsNear(actual, expected, 6) {
			t.Fatalf("origin=%+v expected=%+v actual=%+v err=%v", origin, expected, actual, err)
		}
		window := translateSkillRect(skillRect{0, 0, 220, 200}, origin.X, origin.Y)
		if err := primitiveVerifyGridReference(img, window, actual, translateSkillRect(anchor, origin.X, origin.Y)); err != nil {
			t.Fatalf("origin=%+v grid verification failed: %v", origin, err)
		}
		shifted := actual
		shifted.Bottom -= 20
		if err := primitiveVerifyGridReference(img, window, shifted, translateSkillRect(anchor, origin.X, origin.Y)); err == nil {
			t.Fatalf("origin=%+v accepted a shifted grid", origin)
		}
	}
}

func TestTitleAnchoredGridCanBeMovedAwayFromScreenEdge(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img := image.NewRGBA(image.Rect(0, 0, 800, 600))
	draw.Draw(img, image.Rect(200, 40, 700, 500), &image.Uniform{C: color.RGBA{R: 50, G: 50, B: 50, A: 255}}, image.Point{}, draw.Src)
	draw.Draw(img, image.Rect(200, 300, 700, 303), &image.Uniform{C: color.RGBA{G: 255, A: 255}}, image.Point{}, draw.Src)
	anchor := skillRect{680, 50, 690, 62}
	// ============================================================================
	// ACT
	// ============================================================================
	actual, err := findSkillGridForTitle(img, skillPoint{}, anchor)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !skillRectsNear(actual, skillRect{200, 40, 700, 500}, 6) {
		t.Fatalf("moved grid=%+v err=%v", actual, err)
	}
}

func TestLiveGridCaptureWithNegativeOrigin(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	file := os.Getenv("ENTROPIA_SKILL_NEGATIVE_GRID_CAPTURE")
	if file == "" {
		t.Skip("live capture not supplied")
	}
	f, err := os.Open(file)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	origin := skillPoint{-1920, -1080}
	// ============================================================================
	// ACT
	// ============================================================================
	baseline, button, baselineErr := findSkillClosedGridRegion(img, skillPoint{})
	actual, actualButton, actualErr := findSkillClosedGridRegion(img, origin)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if baselineErr != nil || actualErr != nil || actual != translateSkillRect(baseline, origin.X, origin.Y) || actualButton != translateSkillRect(button, origin.X, origin.Y) {
		t.Fatalf("baseline=%+v button=%+v err=%v actual=%+v button=%+v err=%v", baseline, button, baselineErr, actual, actualButton, actualErr)
	}
}

func TestGridRectangleAcceptsVerifiedFaintBorders(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img := image.NewRGBA(image.Rect(0, 0, 220, 200))
	draw.Draw(img, image.Rect(0, 20, 180, 170), &image.Uniform{C: color.RGBA{R: 12, G: 12, B: 12, A: 255}}, image.Point{}, draw.Src)
	button := skillRect{160, 140, 170, 150}
	// ============================================================================
	// ACT
	// ============================================================================
	grid, _, err := findSkillGridForButton(img, skillPoint{}, button)
	draw.Draw(img, image.Rect(0, 155, 220, 200), image.Black, image.Point{}, draw.Src)
	_, _, obscured := findSkillGridForButton(img, skillPoint{}, button)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !grid.containsRect(button) || !grid.contains(skillPoint{20, 30}) || grid.Right < 170 || obscured == nil {
		t.Fatalf("faint grid=%+v err=%v obscured=%v", grid, err, obscured)
	}
}

func TestObservedPanelAtAlternativeButtonScale(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/skill-panel-border.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	grid := skillRect{0, 38, 1031, 696}
	button := skillRect{993, 630, 1011, 648}
	// ============================================================================
	// ACT
	// ============================================================================
	panel, err := findSkillPanelForObservation(img, skillPoint{}, grid, button)
	collectedPanel, collectedErr := findSkillPanelForObservation(img, skillPoint{}, grid, button, true)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if collectedErr != nil || collectedPanel != panel {
		t.Fatalf("crowd observation changed a distinct panel: %+v %v", collectedPanel, collectedErr)
	}
	if panel.Left < 1037 || panel.Left > 1047 || panel.Top < 315 || panel.Top > 323 || panel.Right < 1404 || panel.Right > 1415 || panel.Bottom < 618 || panel.Bottom > 626 {
		t.Fatalf("unexpected panel: %+v", panel)
	}
}

func TestObservedPanelFromResponseTimeoutCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/skill-panel-response.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	grid := skillRect{5, 40, 1327, 830}
	button := skillRect{1278, 756, 1300, 778}
	// ============================================================================
	// ACT
	// ============================================================================
	panel, err := findSkillPanelForObservation(img, skillPoint{}, grid, button)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || panel.Left > 1350 || panel.Right < 1800 || panel.Top > 350 || panel.Bottom < 700 {
		t.Fatalf("visible extraction panel was not detected: panel=%+v error=%v", panel, err)
	}
}

func TestPanelFallbackRejectsDistinctRightEdges(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	candidates := []skillRect{{100, 100, 500, 400}, {110, 110, 650, 400}}
	// ============================================================================
	// ACT
	// ============================================================================
	_, ok := selectAlignedPanelCandidate(candidates, 20)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if ok {
		t.Fatal("unrelated right edges must remain ambiguous")
	}
}

func TestPanelFallbackPrefersCompleteAlignedBorderRegardlessOfOrder(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	complete := skillRect{1338, 338, 1811, 709}
	partial := skillRect{1337, 337, 1811, 639}
	// ============================================================================
	// ACT
	// ============================================================================
	first, firstOK := selectAlignedPanelCandidate([]skillRect{complete, partial}, 22)
	second, secondOK := selectAlignedPanelCandidate([]skillRect{partial, complete}, 22)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !firstOK || !secondOK || first != complete || second != complete {
		t.Fatalf("complete border changed with ordering: %+v %v / %+v %v", first, firstOK, second, secondOK)
	}
}

func TestCrowdedPanelCandidatesRequireCompleteBoundedArea(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	window := skillRect{-1920, -1080, 0, 0}
	var crowd skillPanelCrowd
	// ============================================================================
	// ACT
	// ============================================================================
	for i := 0; i < 300; i++ {
		crowd.add(skillRect{-1260 + i, -290, -1000 + i, -80})
	}
	region, ok := crowd.bounded(window)
	var wide skillPanelCrowd
	wide.add(window)
	_, wideOK := wide.bounded(window)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !ok || region != (skillRect{-1260, -290, -701, -80}) || wideOK {
		t.Fatalf("region=%+v ok=%v wide=%v", region, ok, wideOK)
	}
}

func TestMultiplePanelCandidateAreasAreCoveredBeforeOCR(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	window := skillRect{-1920, -1080, 0, 0}
	candidates := []skillRect{{-1259, -284, -877, -6}, {-1249, -285, -831, -6}, {-880, -294, -693, -97}, {-878, -288, -431, -2}}
	// ============================================================================
	// ACT
	// ============================================================================
	region, ok := skillPanelCandidateArea(candidates, window)
	_, tooLarge := skillPanelCandidateArea(append(candidates, window), window)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !ok || region != (skillRect{-1267, -302, -423, 0}) || tooLarge {
		t.Fatalf("region=%+v ok=%v tooLarge=%v", region, ok, tooLarge)
	}
}
