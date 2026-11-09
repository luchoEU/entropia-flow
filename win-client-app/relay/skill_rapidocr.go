package main

import (
	"context"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"golang.org/x/image/draw"
)

var rapidBoxPattern = regexp.MustCompile(`^TextBox\[(\d+)\].*\[x: (-?\d+), y: (-?\d+)\], \[x: (-?\d+), y: (-?\d+)\], \[x: (-?\d+), y: (-?\d+)\], \[x: (-?\d+), y: (-?\d+)\]`)
var rapidTextPattern = regexp.MustCompile(`^textLine\[(\d+)\]\((.*)\)$`)
var rapidScoresPattern = regexp.MustCompile(`(?m)^textScores\[(\d+)\]\{([^}]*)\}`)
var rapidRecognitionTimingPattern = regexp.MustCompile(`FullDetectTime\(([0-9]+(?:\.[0-9]+)?)ms\)`)

func rapidSkillRecognitionTime(output string) *float64 {
	match := rapidRecognitionTimingPattern.FindStringSubmatch(output)
	if len(match) != 2 {
		return nil
	}
	value, err := strconv.ParseFloat(match[1], 64)
	if err != nil {
		return nil
	}
	return &value
}

func rapidSkillNumericConfidence(output string) bool {
	matches := rapidScoresPattern.FindAllStringSubmatch(output, -1)
	if len(matches) == 0 {
		return false
	}
	texts := map[string][]rune{}
	for _, line := range strings.Split(output, "\n") {
		if m := rapidTextPattern.FindStringSubmatch(strings.TrimSpace(line)); m != nil {
			texts[m[1]] = []rune(m[2])
		}
	}
	for _, match := range matches {
		chars, ok := texts[match[1]]
		if !ok {
			return false
		}
		scores := strings.Split(match[2], ",")
		if len(scores) != len(chars) {
			return false
		}
		for i, raw := range scores {
			if chars[i] == ' ' || chars[i] == '\t' {
				continue
			}
			v, err := strconv.ParseFloat(strings.TrimSpace(raw), 64)
			if err != nil || v < 0.75 || v > 1 {
				return false
			}
		}
	}
	return true
}

func parseRapidSkillOutput(output string) ([]skillOCRLine, error) {
	boxes := map[int]skillRect{}
	texts := map[int]string{}
	complete := false
	for _, line := range strings.Split(output, "\n") {
		line = strings.TrimSpace(line)
		if line == "=====End detect=====" {
			complete = true
		}
		if m := rapidBoxPattern.FindStringSubmatch(line); m != nil {
			id, _ := strconv.Atoi(m[1])
			var values [8]int
			for i := range values {
				values[i], _ = strconv.Atoi(m[i+2])
			}
			r := skillRect{values[0], values[1], values[0], values[1]}
			for i := 2; i < 8; i += 2 {
				r.Left = min(r.Left, values[i])
				r.Top = min(r.Top, values[i+1])
				r.Right = max(r.Right, values[i])
				r.Bottom = max(r.Bottom, values[i+1])
			}
			if r.Right <= r.Left || r.Bottom <= r.Top {
				return nil, fmt.Errorf("invalid RapidOCR bounds")
			}
			if _, ok := boxes[id]; ok {
				return nil, fmt.Errorf("duplicate RapidOCR box")
			}
			boxes[id] = r
		}
		if m := rapidTextPattern.FindStringSubmatch(line); m != nil {
			id, _ := strconv.Atoi(m[1])
			if _, ok := texts[id]; ok {
				return nil, fmt.Errorf("duplicate RapidOCR text")
			}
			texts[id] = strings.TrimSpace(m[2])
		}
	}
	if !complete || len(boxes) != len(texts) {
		return nil, fmt.Errorf("incomplete RapidOCR output")
	}
	ids := make([]int, 0, len(boxes))
	for id := range boxes {
		if _, ok := texts[id]; !ok {
			return nil, fmt.Errorf("unmatched RapidOCR text")
		}
		ids = append(ids, id)
	}
	sort.Ints(ids)
	result := make([]skillOCRLine, 0, len(ids))
	for _, id := range ids {
		if texts[id] != "" {
			result = append(result, skillOCRLine{texts[id], boxes[id]})
		}
	}
	return result, nil
}

func rapidSkillPaths() (string, string, error) {
	if exe, models := os.Getenv("ENTROPIA_RAPIDOCR_EXECUTABLE"), os.Getenv("ENTROPIA_RAPIDOCR_MODELS"); exe != "" && models != "" {
		return exe, models, nil
	}
	exe, err := os.Executable()
	if err != nil {
		return "", "", err
	}
	root := filepath.Join(filepath.Dir(exe), "rapidocr")
	return filepath.Join(root, "RapidOcrOnnx.exe"), filepath.Join(root, "models"), nil
}

func runRapidSkillOCR(ctx context.Context, img image.Image) ([]skillOCRLine, string, error) {
	timing := skillOCRProcessTiming{Engine: "rapidocr"}
	if report := skillDiagnosticFromContext(ctx); report != nil && report.OCRTiming != nil {
		defer func() { report.OCRTiming.Processes = append(report.OCRTiming.Processes, timing) }()
	}
	exe, models, err := rapidSkillPaths()
	if err != nil {
		return nil, "", fmt.Errorf("RapidOCR unavailable: %w", err)
	}
	for _, p := range []string{exe, filepath.Join(models, "ch_PP-OCRv4_det_infer.onnx"), filepath.Join(models, "ch_ppocr_mobile_v2.0_cls_infer.onnx"), filepath.Join(models, "ch_PP-OCRv4_rec_infer.onnx"), filepath.Join(models, "ppocr_keys_v1.txt")} {
		if info, e := os.Stat(p); e != nil || info.IsDir() {
			return nil, "", fmt.Errorf("RapidOCR runtime or model is missing: %s", filepath.Base(p))
		}
	}
	dir, err := os.MkdirTemp("", "entropia-rapidocr-")
	if err != nil {
		return nil, "", err
	}
	defer os.RemoveAll(dir)
	path := filepath.Join(dir, "capture.png")
	f, err := os.Create(path)
	if err != nil {
		return nil, "", err
	}
	started := time.Now()
	err = png.Encode(f, img)
	timing.EncodeMs = float64(time.Since(started).Microseconds()) / 1000
	closeErr := f.Close()
	if err != nil {
		return nil, "", err
	}
	if closeErr != nil {
		return nil, "", closeErr
	}
	cmd := exec.CommandContext(ctx, exe, "--models", models, "--det", "ch_PP-OCRv4_det_infer.onnx", "--cls", "ch_ppocr_mobile_v2.0_cls_infer.onnx", "--rec", "ch_PP-OCRv4_rec_infer.onnx", "--keys", "ppocr_keys_v1.txt", "--image", path, "--numThread", "2", "--padding", "0", "--maxSideLen", "4096", "--boxScoreThresh", "0.5", "--boxThresh", "0.3", "--unClipRatio", "1.6", "--doAngle", "0", "--mostAngle", "0", "--GPU", "-1")
	configureRapidProcess(cmd)
	started = time.Now()
	output, err := cmd.Output()
	timing.ProcessMs = float64(time.Since(started).Microseconds()) / 1000
	timing.RecognitionMs = rapidSkillRecognitionTime(string(output))
	if err != nil {
		return nil, "", fmt.Errorf("RapidOCR failed: %w", err)
	}
	lines, err := parseRapidSkillOutput(string(output))
	return lines, string(output), err
}

func prepareRapidSkillCrop(img image.Image) image.Image {
	b := img.Bounds()
	const scale, padding = 4, 16
	dst := image.NewRGBA(image.Rect(0, 0, b.Dx()*scale+2*padding, b.Dy()*scale+2*padding))
	for y := 0; y < dst.Bounds().Dy(); y++ {
		for x := 0; x < dst.Bounds().Dx(); x++ {
			dst.Set(x, y, color.Black)
		}
	}
	draw.CatmullRom.Scale(dst, image.Rect(padding, padding, padding+b.Dx()*scale, padding+b.Dy()*scale), img, b, draw.Over, nil)
	return dst
}
