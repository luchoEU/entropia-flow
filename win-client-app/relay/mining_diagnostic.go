package main

import (
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"log"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"
)

type miningDiagnosticKey struct{}
type miningDiagnosticCapture struct {
	Name   string          `json:"name"`
	Bounds image.Rectangle `json:"bounds"`
	image  image.Image
}
type miningCandidate struct {
	Bounds image.Rectangle `json:"bounds"`
	Pixels int             `json:"pixels"`
	Error  string          `json:"error,omitempty"`
}
type miningFinderCandidateDiagnostic struct {
	Bounds image.Rectangle `json:"bounds"`
	Error  string          `json:"error,omitempty"`
}
type miningFinderDiagnostic struct {
	Outcome    string                            `json:"outcome"`
	State      string                            `json:"state,omitempty"`
	Candidates []miningFinderCandidateDiagnostic `json:"candidates,omitempty"`
}
type miningDiagnostic struct {
	Time       time.Time                 `json:"time"`
	ElapsedMs  float64                   `json:"elapsedMs"`
	Action     string                    `json:"action"`
	Stage      string                    `json:"stage"`
	Error      string                    `json:"error,omitempty"`
	Regions    *miningRegions            `json:"regions,omitempty"`
	Values     map[string]string         `json:"values,omitempty"`
	OCR        map[string]string         `json:"ocr,omitempty"`
	Candidates []miningCandidate         `json:"candidates,omitempty"`
	Finder     *miningFinderDiagnostic   `json:"finder,omitempty"`
	Captures   []miningDiagnosticCapture `json:"captures,omitempty"`
}

func miningReport(ctx context.Context) *miningDiagnostic {
	report, _ := ctx.Value(miningDiagnosticKey{}).(*miningDiagnostic)
	return report
}
func (r *miningDiagnostic) capture(name string, bounds image.Rectangle, img image.Image) {
	if r != nil && img != nil {
		r.Captures = append(r.Captures, miningDiagnosticCapture{Name: name, Bounds: bounds, image: img})
	}
}

var miningDiagnosticMu sync.Mutex

func saveMiningDiagnostic(documents string, report miningDiagnostic) (string, error) {
	miningDiagnosticMu.Lock()
	defer miningDiagnosticMu.Unlock()
	if report.Action != "calibration" && report.Action != "read" {
		return "", fmt.Errorf("invalid mining diagnostic action")
	}
	dir := filepath.Join(skillDiagnosticRoot(documents), "mining-"+report.Action)
	if report.Action == "calibration" {
		if err := saveMiningCalibrationHistory(dir, report); err != nil {
			return "", err
		}
	}
	if _, err := writeMiningDiagnostic(dir, report); err != nil {
		return "", err
	}
	if report.Error != "" {
		if _, err := writeMiningDiagnostic(dir+"-failure", report); err != nil {
			return "", err
		}
	}
	return dir, nil
}

type miningCalibrationTiming struct {
	Time      time.Time `json:"time"`
	ElapsedMs float64   `json:"elapsedMs"`
	Outcome   string    `json:"outcome"`
}

func saveMiningCalibrationHistory(dir string, report miningDiagnostic) error {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	path := filepath.Join(dir, "timings.json")
	var history []miningCalibrationTiming
	data, err := os.ReadFile(path)
	if err == nil {
		if err := json.Unmarshal(data, &history); err != nil {
			return fmt.Errorf("invalid mining timing history: %w", err)
		}
	} else if !os.IsNotExist(err) {
		return err
	}
	outcome := "success"
	if report.Error != "" {
		outcome = "failure"
	}
	history = append(history, miningCalibrationTiming{Time: report.Time, ElapsedMs: report.ElapsedMs, Outcome: outcome})
	sort.SliceStable(history, func(i, j int) bool { return history[i].Time.Before(history[j].Time) })
	if len(history) > 5 {
		history = history[len(history)-5:]
	}
	data, err = json.MarshalIndent(history, "", "  ")
	if err != nil {
		return err
	}
	file, err := os.CreateTemp(dir, ".timings-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	if err := file.Chmod(0600); err != nil {
		file.Close()
		return err
	}
	if _, err := file.Write(data); err != nil {
		file.Close()
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	return os.Rename(file.Name(), path)
}

func writeMiningDiagnostic(dir string, report miningDiagnostic) (string, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	// Only application-owned capture files are replaced.
	for _, pattern := range []string{"capture-*.png", "annotated-*.png"} {
		paths, err := filepath.Glob(filepath.Join(dir, pattern))
		if err != nil {
			return "", err
		}
		for _, path := range paths {
			if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
				return "", err
			}
		}
	}
	for i, capture := range report.Captures {
		if capture.image == nil {
			continue
		}
		img := capture.image
		if err := writeMiningDiagnosticPNG(filepath.Join(dir, fmt.Sprintf("capture-%d.png", i)), img); err != nil {
			return "", err
		}
		if report.Regions != nil || len(report.Candidates) > 0 || report.Finder != nil && len(report.Finder.Candidates) > 0 {
			annotated := image.NewRGBA(image.Rect(0, 0, img.Bounds().Dx(), img.Bounds().Dy()))
			draw.Draw(annotated, annotated.Bounds(), img, img.Bounds().Min, draw.Src)
			regions := []image.Rectangle{}
			if report.Regions != nil {
				regions = append(regions, report.Regions.Radar, report.Regions.Location, report.Regions.Longitude, report.Regions.Latitude)
			}
			for _, candidate := range report.Candidates {
				regions = append(regions, candidate.Bounds)
			}
			colors := []color.RGBA{{255, 0, 0, 255}, {255, 255, 0, 255}, {0, 255, 255, 255}, {255, 0, 255, 255}}
			for j, region := range regions {
				r := region.Sub(capture.Bounds.Min).Intersect(annotated.Bounds())
				if r.Empty() {
					continue
				}
				for x := r.Min.X; x < r.Max.X; x++ {
					annotated.Set(x, r.Min.Y, colors[j%len(colors)])
					annotated.Set(x, r.Max.Y-1, colors[j%len(colors)])
				}
				for y := r.Min.Y; y < r.Max.Y; y++ {
					annotated.Set(r.Min.X, y, colors[j%len(colors)])
					annotated.Set(r.Max.X-1, y, colors[j%len(colors)])
				}
			}
			if report.Finder != nil {
				for _, candidate := range report.Finder.Candidates {
					r := candidate.Bounds.Sub(capture.Bounds.Min).Intersect(annotated.Bounds())
					if r.Empty() {
						continue
					}
					white := color.RGBA{255, 255, 255, 255}
					for x := r.Min.X; x < r.Max.X; x++ {
						annotated.Set(x, r.Min.Y, white)
						annotated.Set(x, r.Max.Y-1, white)
					}
					for y := r.Min.Y; y < r.Max.Y; y++ {
						annotated.Set(r.Min.X, y, white)
						annotated.Set(r.Max.X-1, y, white)
					}
				}
			}
			if err := writeMiningDiagnosticPNG(filepath.Join(dir, fmt.Sprintf("annotated-%d.png", i)), annotated); err != nil {
				return "", err
			}
		}
	}
	data, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		return "", err
	}
	if err := os.WriteFile(filepath.Join(dir, "diagnostic.json"), data, 0600); err != nil {
		return "", err
	}
	return dir, nil
}
func writeMiningDiagnosticPNG(path string, img image.Image) error {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	err = png.Encode(f, img)
	closeErr := f.Close()
	if err != nil {
		return err
	}
	return closeErr
}
func persistMiningDiagnostic(report miningDiagnostic) {
	documents, err := getMyDocumentsFolder()
	if err == nil {
		_, err = saveMiningDiagnostic(documents, report)
	}
	if err != nil {
		log.Printf("Mining diagnostic could not be saved: %v", err)
	}
}

type miningAttemptEvent struct {
	Time   time.Time `json:"time"`
	Stage  string    `json:"stage"`
	Detail string    `json:"detail,omitempty"`
}
type miningAttemptDiagnostic struct {
	Started             time.Time              `json:"started"`
	Events              []miningAttemptEvent   `json:"events"`
	OCR                 string                 `json:"ocr,omitempty"`
	FinderImage         image.Image            `json:"-"`
	FailureImage        image.Image            `json:"-"`
	FailureFrameBounds  *image.Rectangle       `json:"failureFrameBounds,omitempty"`
	FailureCandidates   []image.Rectangle      `json:"failureCandidates,omitempty"`
	IdentityEvidence    map[string]interface{} `json:"identityEvidence,omitempty"`
	ResultFailureOCR    string                 `json:"resultFailureOCR,omitempty"`
	ResultFailureReason string                 `json:"resultFailureReason,omitempty"`
	ResultFailureImage  image.Image            `json:"-"`
}

func saveMiningAttemptDiagnostic(documents string, a miningAttemptDiagnostic) error {
	miningDiagnosticMu.Lock()
	defer miningDiagnosticMu.Unlock()
	dir := filepath.Join(skillDiagnosticRoot(documents), "mining-attempt")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	path := filepath.Join(dir, "finder-result.png")
	if a.FinderImage != nil {
		if err := writeMiningDiagnosticPNG(path, a.FinderImage); err != nil {
			return err
		}
	} else if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
		return err
	}
	path = filepath.Join(dir, "finder-failure.png")
	if a.FailureImage != nil {
		if err := writeMiningDiagnosticPNG(path, a.FailureImage); err != nil {
			return err
		}
	} else if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
		return err
	}
	path = filepath.Join(dir, "result-ocr-failure.png")
	if a.ResultFailureImage != nil {
		if err := writeMiningDiagnosticPNG(path, a.ResultFailureImage); err != nil {
			return err
		}
	} else if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
		return err
	}
	data, err := json.MarshalIndent(a, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, "diagnostic.json"), data, 0600)
}
func persistMiningAttemptDiagnostic(a miningAttemptDiagnostic) {
	documents, err := getMyDocumentsFolder()
	if err == nil {
		err = saveMiningAttemptDiagnostic(documents, a)
	}
	if err != nil {
		log.Printf("Mining attempt diagnostic: %v", err)
	}
}
