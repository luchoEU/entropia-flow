package main

import (
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

type craftingDiagnosticLine struct {
	Text   string    `json:"text"`
	Bounds skillRect `json:"bounds"`
}
type craftingDiagnosticAttempt struct {
	Engine    string                   `json:"engine"`
	ElapsedMs float64                  `json:"elapsedMs"`
	Error     string                   `json:"error,omitempty"`
	Lines     []craftingDiagnosticLine `json:"lines,omitempty"`
	Reading   *craftingScreenReading   `json:"reading,omitempty"`
	// Read inside Entropia Flow's own windows.
	Ignored []craftingDiagnosticLine `json:"ignored,omitempty"`
}
type craftingDiagnosticDisplay struct {
	Bounds   image.Rectangle             `json:"bounds"`
	OCRSize  image.Point                 `json:"ocrSize"`
	Regions  []image.Rectangle           `json:"regions,omitempty"`
	Error    string                      `json:"error,omitempty"`
	Attempts []craftingDiagnosticAttempt `json:"attempts,omitempty"`
	capture  image.Image
}
type craftingDiagnostic struct {
	Time      time.Time                   `json:"time"`
	ElapsedMs float64                     `json:"elapsedMs"`
	Stage     string                      `json:"stage"`
	Outcome   string                      `json:"outcome"`
	Error     string                      `json:"error,omitempty"`
	Displays  []craftingDiagnosticDisplay `json:"displays,omitempty"`
}

var craftingDiagnosticMu sync.Mutex

func writeCraftingDiagnostic(dir string, report craftingDiagnostic) error {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	for _, pattern := range []string{"capture-*.png", "annotated-*.png"} {
		files, err := filepath.Glob(filepath.Join(dir, pattern))
		if err != nil {
			return err
		}
		for _, file := range files {
			if err = os.Remove(file); err != nil && !os.IsNotExist(err) {
				return err
			}
		}
	}
	for i, display := range report.Displays {
		if display.capture == nil {
			continue
		}
		if err := writeMiningDiagnosticPNG(filepath.Join(dir, fmt.Sprintf("capture-%d.png", i)), display.capture); err != nil {
			return err
		}
		bounds := display.capture.Bounds()
		annotated := image.NewRGBA(image.Rect(0, 0, bounds.Dx(), bounds.Dy()))
		draw.Draw(annotated, annotated.Bounds(), display.capture, bounds.Min, draw.Src)
		if display.OCRSize.X > 0 && display.OCRSize.Y > 0 {
			for _, attempt := range display.Attempts {
				for _, line := range attempt.Lines {
					r := image.Rect((line.Bounds.Left-display.Bounds.Min.X)*bounds.Dx()/display.OCRSize.X, (line.Bounds.Top-display.Bounds.Min.Y)*bounds.Dy()/display.OCRSize.Y, (line.Bounds.Right-display.Bounds.Min.X)*bounds.Dx()/display.OCRSize.X, (line.Bounds.Bottom-display.Bounds.Min.Y)*bounds.Dy()/display.OCRSize.Y).Intersect(annotated.Bounds())
					if r.Empty() {
						continue
					}
					ink := color.RGBA{255, 40, 40, 255}
					for x := r.Min.X; x < r.Max.X; x++ {
						annotated.Set(x, r.Min.Y, ink)
						annotated.Set(x, r.Max.Y-1, ink)
					}
					for y := r.Min.Y; y < r.Max.Y; y++ {
						annotated.Set(r.Min.X, y, ink)
						annotated.Set(r.Max.X-1, y, ink)
					}
				}
			}
		}
		for _, region := range display.Regions {
			r := region.Sub(display.Bounds.Min).Intersect(annotated.Bounds())
			if r.Empty() {
				continue
			}
			ink := color.RGBA{40, 255, 40, 255}
			for x := r.Min.X; x < r.Max.X; x++ {
				annotated.Set(x, r.Min.Y, ink)
				annotated.Set(x, r.Max.Y-1, ink)
			}
			for y := r.Min.Y; y < r.Max.Y; y++ {
				annotated.Set(r.Min.X, y, ink)
				annotated.Set(r.Max.X-1, y, ink)
			}
		}
		if err := writeMiningDiagnosticPNG(filepath.Join(dir, fmt.Sprintf("annotated-%d.png", i)), annotated); err != nil {
			return err
		}
	}
	data, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, "diagnostic.json"), data, 0600)
}

const craftingErrorReports = 10

var craftingErrorSlug = regexp.MustCompile(`[^a-z0-9]+`)

// Scans are automatic, so keep the latest failure of each error where later
// scans do not replace it.
func keepCraftingError(root string, report craftingDiagnostic) error {
	name := strings.Trim(craftingErrorSlug.ReplaceAllString(strings.ToLower(report.Error), "-"), "-")
	name = strings.TrimRight(name[:min(len(name), 60)], "-")
	if name == "" {
		name = "unknown"
	}
	if err := writeCraftingDiagnostic(filepath.Join(root, name), report); err != nil {
		return err
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return err
	}
	saved := func(entry os.DirEntry) time.Time {
		info, err := os.Stat(filepath.Join(root, entry.Name(), "diagnostic.json"))
		if err != nil {
			return time.Time{}
		}
		return info.ModTime()
	}
	sort.Slice(entries, func(i, j int) bool { return saved(entries[i]).After(saved(entries[j])) })
	for _, entry := range entries[min(len(entries), craftingErrorReports):] {
		if err := os.RemoveAll(filepath.Join(root, entry.Name())); err != nil {
			return err
		}
	}
	return nil
}
func saveCraftingDiagnostic(documents string, report craftingDiagnostic) (string, error) {
	craftingDiagnosticMu.Lock()
	defer craftingDiagnosticMu.Unlock()
	dir := filepath.Join(skillDiagnosticRoot(documents), "crafting-scan")
	if err := writeCraftingDiagnostic(dir, report); err != nil {
		return "", err
	}
	if report.Outcome != "success" {
		if err := writeCraftingDiagnostic(dir+"-failure", report); err != nil {
			return "", err
		}
	}
	if report.Outcome == "failure" {
		if err := keepCraftingError(filepath.Join(skillDiagnosticRoot(documents), "crafting-scan-errors"), report); err != nil {
			return "", err
		}
	}
	return dir, nil
}
func persistCraftingDiagnostic(report craftingDiagnostic) (string, error) {
	documents, err := getMyDocumentsFolder()
	if err != nil {
		return "", err
	}
	return saveCraftingDiagnostic(documents, report)
}
